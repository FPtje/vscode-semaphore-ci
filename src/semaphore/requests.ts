import axios, { AxiosError, AxiosResponse } from 'axios';
import { v4 as uuidv4 } from 'uuid';

import * as types from './types';
import * as apiKey from './apiKey';
import { log } from './log';

/** Get the projects belonging to the list of organisations as configured in the settings. */
export async function getProjects(
    organisations: types.Organisation[],
): Promise<Map<types.Organisation, types.Project[]>> {
    const organisationProjectMap = new Map<types.Organisation, types.Project[]>();

    await Promise.all(
        organisations.map(async (organisation) => {
            const response = await semaphoreGet<types.Project[]>(
                baseUrl(organisation, ResourceName.projects),
            );
            organisationProjectMap.set(organisation, response.data);
        }),
    );

    return organisationProjectMap;
}

/** Get the pipelines belonging to a given organisation's project and branch */
export async function getPipelines(
    organisation: types.Organisation,
    projectId: string,
    branchName: string,
): Promise<types.Pipeline[]> {
    const url = baseUrl(organisation, ResourceName.pipelines);

    const response = await semaphoreGet<types.Pipeline[]>(url, {
        project_id: projectId,
        branch_name: branchName,
    });
    return response.data;
}

/** The details of a pipeline, which contains data about the blocks and jobs */
export async function getPipelineDetails(
    organisation: types.Organisation,
    pipelineId: string,
): Promise<types.PipelineDetails> {
    const base = baseUrl(organisation, ResourceName.pipelines);
    const url = `${base}/${pipelineId}`;

    const response = await semaphoreGet<types.PipelineDetails>(url, { detailed: 'true' });
    return response.data;
}

export async function getJobLogs(
    organisation: types.Organisation,
    jobId: string,
): Promise<types.JobLog> {
    const base = baseUrl(organisation, ResourceName.logs);
    const url = `${base}/${jobId}`;
    const response = await semaphoreGet<types.JobLog>(url);
    return response.data;
}

export async function getJobDescription(
    organisation: types.Organisation,
    jobId: string,
): Promise<types.JobDescription> {
    const base = baseUrl(organisation, ResourceName.jobs);
    const url = `${base}/${jobId}`;

    const response = await semaphoreGet<types.JobDescription>(url);
    return response.data;
}

export async function stopJob(organisation: types.Organisation, jobId: string): Promise<void> {
    const base = baseUrl(organisation, ResourceName.jobs);
    const url = `${base}/${jobId}/stop`;

    await semaphorePost<void>(url);
}

/** Resubmit a workflow for rerunning */
export async function rerunWorkflow(
    organisation: types.Organisation,
    workflowId: string,
): Promise<void> {
    const base = baseUrl(organisation, ResourceName.workflows);
    // Idempotency token (can be any string). Let's set it to an uuid to make sure every call of
    // this function runs the restart. The choice of uuid was informed by the `sem` tool, which also
    // uses a UUID here.
    const requestToken = uuidv4();
    const url = `${base}/${workflowId}/reschedule`;
    await semaphorePost(url, { request_token: requestToken });
}

/** Getting tags is a little tricky. The API does not expose tags directly, so we get all
 * workflows and filter out the ones that refer to a tag. */
export async function getTags(
    organisation: types.Organisation,
    projectId: string,
): Promise<types.TagReference[]> {
    const base = baseUrl(organisation, ResourceName.workflows);
    // Passing the git_ref_type and type does not actually have effect. After some research, I found
    // that either of these _should_ at some point work. However, the API seems to ignore them. The
    // only way to get the tags is to get all workflows and filter out the tags.
    //
    // If this is ever fixed, this code _should_ automatically Just Work
    const url = `${base}?project_id=${projectId}&git_ref_type=tag&type=tag`;
    const response = await semaphoreGet<types.Workflow[]>(url);
    const tagPrefix = 'refs/tags/';

    return response.data
        .filter((workflow: types.Workflow) => workflow.branch_name.startsWith(tagPrefix))
        .map(
            (workflow) =>
                new types.TagReference(
                    workflow.branch_name.substring(tagPrefix.length),
                    workflow.branch_id,
                ),
        );
}

/** List the direct children of a directory in the artifact store. Returns an empty list when the
 * directory does not exist. */
export async function listArtifacts(
    location: types.ArtifactLocation,
): Promise<types.ArtifactEntry[]> {
    const url = baseUrl(location.organisation, ResourceName.artifacts);
    const params: Record<string, string> = {
        scope: location.scope,
        scope_id: location.scopeId,
    };
    if (location.path !== '') {
        params.path = location.path;
    }

    try {
        const response = await artifactsGet<types.ArtifactListResponse>(
            location.organisation,
            url,
            params,
        );
        return response.data.artifacts ?? [];
    } catch (error) {
        if (isNotFound(error)) {
            return [];
        }
        throw error;
    }
}

/** Get a signed URL for a single artifact file. The signed URL can be requested without the API
 * key. Rejects with an HTTP/404 error when the file does not exist. */
export async function getArtifactSignedUrl(
    location: types.ArtifactLocation,
    method: 'GET' | 'HEAD' = 'GET',
): Promise<string> {
    const base = baseUrl(location.organisation, ResourceName.artifacts);
    const url = `${base}/signed_url`;

    const response = await artifactsGet<types.ArtifactSignedUrlResponse>(
        location.organisation,
        url,
        {
            scope: location.scope,
            scope_id: location.scopeId,
            path: location.path,
            method,
        },
    );

    const item = response.data.items?.[0];
    if (!item) {
        throw new Error(`No signed URL returned for artifact ${location.path}`);
    }
    return item.url;
}

/** Thrown when an organisation does not have the artifacts API. Semaphore enables it per
 * organisation, on request through its support. */
export class ArtifactsApiDisabledError extends Error {
    constructor(public readonly organisation: types.Organisation) {
        super(
            `The artifacts API is not enabled for the Semaphore organisation "${organisation}". ` +
                'Semaphore support can enable it.',
        );
        this.name = 'ArtifactsApiDisabledError';
    }
}

/** How long to stop asking an organisation without the artifacts API. After this, it is tried
 * again, in case support enabled it in the meantime. */
const ARTIFACTS_API_DISABLED_RECHECK_MS = 10 * 60_000;

/** Organisations found to not have the artifacts API, with the time that was found. */
const artifactsApiDisabledAt = new Map<types.Organisation, number>();

/** GET request to the artifacts API. Rejects with `ArtifactsApiDisabledError` when the
 * organisation does not have the artifacts API, without making a request if that was found
 * recently. */
async function artifactsGet<T>(
    organisation: types.Organisation,
    url: string,
    params: object,
): Promise<AxiosResponse<T, any>> {
    const disabledAt = artifactsApiDisabledAt.get(organisation);
    if (disabledAt !== undefined && Date.now() - disabledAt < ARTIFACTS_API_DISABLED_RECHECK_MS) {
        throw new ArtifactsApiDisabledError(organisation);
    }

    try {
        const response = await semaphoreGet<T>(url, params);
        artifactsApiDisabledAt.delete(organisation);
        return response;
    } catch (error) {
        if (isArtifactsApiDisabled(error)) {
            artifactsApiDisabledAt.set(organisation, Date.now());
            throw new ArtifactsApiDisabledError(organisation);
        }
        throw error;
    }
}

/** Semaphore answers HTTP/403 with "The artifacts api feature is not enabled for your
 * organization. Please contact support" when an organisation does not have the artifacts API. */
function isArtifactsApiDisabled(error: unknown): boolean {
    if (!axios.isAxiosError(error) || error.response?.status !== 403) {
        return false;
    }
    const body = responseBodyText(error.response.data);
    return /artifacts api feature is not enabled/i.test(body);
}

/** Get a URL that does not belong to the Semaphore API, such as a signed artifact URL. The API key
 * is deliberately not sent along. Failures are retried like API requests. */
export async function getUnauthenticated<T = any>(
    url: string,
    responseType: 'json' | 'text' | 'arraybuffer',
): Promise<AxiosResponse<T, any>> {
    return retryRequest(() => axios.get<T>(url, { responseType }), { isApiRequest: false });
}

/** Whether a request failed with HTTP/404 */
export function isNotFound(error: unknown): boolean {
    return axios.isAxiosError(error) && error.response?.status === 404;
}

/** Kinds of resources that can be accessed through the semaphore API */
enum ResourceName {
    projects = 'projects',
    workflows = 'plumber-workflows',
    pipelines = 'pipelines',
    promotions = 'promotions',
    jobs = 'jobs',
    logs = 'logs',
    artifacts = 'artifacts',
}

function baseUrl(organisation: types.Organisation, resourceName: ResourceName): string {
    return `https://${organisation}.semaphoreci.com/api/v1alpha/${resourceName}`;
}

/** The headers used for all requests to the Semaphore API. */
async function authHeaders(): Promise<Record<string, string>> {
    const key = await apiKey.getApiKey();

    return {
        authorization: `Token ${key}`,
        'Content-Type': 'application/json',
        'User-Agent': 'SemaphoreCI v2.0 Client',
    };
}

async function semaphoreGet<T = any>(
    url: string,
    params: object = {},
): Promise<AxiosResponse<T, any>> {
    const headers = await authHeaders();

    return retryRequest(() => axios.get<T>(url, { headers, params: params }));
}

async function semaphorePost<T = any>(
    url: string,
    params: object = {},
): Promise<AxiosResponse<T, any>> {
    const headers = await authHeaders();

    return retryRequest(() => axios.post<T>(url, undefined, { headers, params: params }));
}

/** Semaphore's API often give HTTP 5XX errors. These can be retried. Client errors (4XX) are not
 * retried, since retrying them would just produce the same error again.
 *
 * `isApiRequest` tells whether the request goes to the Semaphore API with the API key. Only then
 * does an HTTP/401 error imply that the API key is incorrect. */
async function retryRequest(
    runRequest: () => Promise<AxiosResponse<any>>,
    {
        retryAmount = 10,
        isApiRequest = true,
    }: { retryAmount?: number; isApiRequest?: boolean } = {},
): Promise<AxiosResponse<any>> {
    let retryCount: number = retryAmount;

    function catchError(error: AxiosError): Promise<AxiosResponse<any>> {
        // When the error is specifically 401, it is very likely that the API key is incorrect.
        // Show a welcome screen to explain that situation.
        if (isApiRequest && error.response?.status === 401) {
            apiKey.markApiKeyIncorrect(true);
        }

        if (!isRetryable(error) || retryCount < 1) {
            return Promise.reject(withRequestDetails(error, isApiRequest));
        }

        retryCount -= 1;

        const requestSummary = `${error.request?.method} ${error.request?.host}${error.request?.path}`;
        log().warn(
            `Request ${requestSummary} failed: ${error.message}. ` +
                `Retrying, ${retryCount} attempts left.`,
        );

        return runRequest().catch(catchError);
    }

    return runRequest().catch(catchError);
}

/** Add the request and the response body to the message of a failed request, so that the log
 * shows which request failed and why. The API key is sent as a header, so it is not included. The
 * query of a non-API request is left out, as that is where signed URLs keep their signature. */
function withRequestDetails(error: AxiosError, isApiRequest: boolean): AxiosError {
    const config = error.config;
    if (!config) {
        return error;
    }

    const method = (config.method ?? 'get').toUpperCase();
    let url = config.url ?? '';
    if (isApiRequest) {
        const params = new URLSearchParams(config.params ?? {}).toString();
        if (params !== '') {
            url += `?${params}`;
        }
    } else {
        url = url.split('?')[0];
    }

    let details = `${method} ${url}`;
    const body = responseBodyText(error.response?.data);
    if (body) {
        details += `, response: ${body.slice(0, 1000)}`;
    }

    error.message = `${error.message} (${details})`;
    return error;
}

function responseBodyText(data: unknown): string {
    if (data === undefined || data === null || data === '') {
        return '';
    }
    if (typeof data === 'string') {
        return data;
    }
    if (data instanceof ArrayBuffer || ArrayBuffer.isView(data)) {
        return Buffer.from(data as ArrayBuffer).toString('utf8');
    }
    return JSON.stringify(data);
}

/** Whether a failed request is worth retrying: network errors and server errors (5XX) might
 * succeed on a second attempt, but client errors (4XX) will not. */
function isRetryable(error: AxiosError): boolean {
    // No response means the request never reached the server, e.g. due to a network error.
    if (!error.response) {
        return true;
    }

    return error.response.status >= 500;
}
