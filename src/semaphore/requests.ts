import axios, { AxiosError, AxiosResponse } from 'axios';
import { v4 as uuidv4 } from 'uuid';

import * as types from './types';
import * as apiKey from './apiKey';

/** Get the projects belonging to the list of organisations as configured in the settings. */
export async function getProjects(organisations: types.Organisation[]): Promise<Map<types.Organisation, types.Project[]>> {
    const organisationProjectMap = new Map<types.Organisation, types.Project[]>();

    await Promise.all(organisations.map(async organisation => {
        const response = await semaphoreGet<types.Project[]>(baseUrl(organisation, ResourceName.projects));
        organisationProjectMap.set(organisation, response.data);
    }));

    return organisationProjectMap;
}

/** Get the pipelines belonging to a given organisation's project and branch */
export async function getPipelines(organisation: types.Organisation, projectId: string, branchName: string):
    Promise<types.Pipeline[]> {
    const url = baseUrl(organisation, ResourceName.pipelines);

    const response = await semaphoreGet<types.Pipeline[]>(
        url,
        // eslint-disable-next-line @typescript-eslint/naming-convention
        { project_id: projectId, branch_name: branchName }
    );
    return response.data;
}

/** The details of a pipeline, which contains data about the blocks and jobs */
export async function getPipelineDetails(organisation: types.Organisation, pipelineId: string):
    Promise<types.PipelineDetails> {
    const base = baseUrl(organisation, ResourceName.pipelines);
    const url = `${base}/${pipelineId}`;

    const response = await semaphoreGet<types.PipelineDetails>(url, { detailed: "true" });
    return response.data;
}

export async function getJobLogs(organisation: types.Organisation, jobId: string): Promise<types.JobLog> {
    const base = baseUrl(organisation, ResourceName.logs);
    const url = `${base}/${jobId}`;
    const response = await semaphoreGet<types.JobLog>(url);
    return response.data;
}

export async function getJobDescription(organisation: types.Organisation, jobId: string): Promise<types.JobDescription> {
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
export async function rerunWorkflow(organisation: types.Organisation, workflowId: string): Promise<void> {
    const base = baseUrl(organisation, ResourceName.workflows);
    // Idempotency token (can be any string). Let's set it to an uuid to make sure every call of
    // this function runs the restart. The choice of uuid was informed by the `sem` tool, which also
    // uses a UUID here.
    const requestToken = uuidv4();
    const url = `${base}/${workflowId}/reschedule`;
    // eslint-disable-next-line @typescript-eslint/naming-convention
    await semaphorePost(url, { request_token: requestToken });
}

/** Getting tags is a little tricky. The API does not expose tags directly, so we get all
 * workflows and filter out the ones that refer to a tag. */
export async function getTags(organisation: types.Organisation, projectId: string): Promise<types.TagReference[]> {
    const base = baseUrl(organisation, ResourceName.workflows);
    // Passing the git_ref_type and type does not actually have effect. After some research, I found
    // that either of these _should_ at some point work. However, the API seems to ignore them. The
    // only way to get the tags is to get all workflows and filter out the tags.
    //
    // If this is ever fixed, this code _should_ automatically Just Work
    const url = `${base}?project_id=${projectId}&git_ref_type=tag&type=tag`;
    const response = await semaphoreGet<types.Workflow[]>(url);
    const tagPrefix = "refs/tags/";

    return response.data
        .filter((workflow: types.Workflow) => workflow.branch_name.startsWith(tagPrefix))
        .map(workflow => new types.TagReference(
            workflow.branch_name.substring(tagPrefix.length),
            workflow.branch_id));
}

/** Kinds of resources that can be accessed through the semaphore API */
enum ResourceName {
    projects = "projects",
    workflows = "plumber-workflows",
    pipelines = "pipelines",
    promotions = "promotions",
    jobs = "jobs",
    logs = "logs",
};

function baseUrl(organisation: types.Organisation, resourceName: ResourceName): string {
    return `https://${organisation}.semaphoreci.com/api/v1alpha/${resourceName}`;
}

/** The headers used for all requests to the Semaphore API. */
async function authHeaders(): Promise<Record<string, string>> {
    const key = await apiKey.getApiKey();

    return {
        authorization: `Token ${key}`,
        // eslint-disable-next-line @typescript-eslint/naming-convention
        "Content-Type": "application/json",
        // eslint-disable-next-line @typescript-eslint/naming-convention
        "User-Agent": "SemaphoreCI v2.0 Client"
    };
}

async function semaphoreGet<T = any>(url: string, params: object = {}):
    Promise<AxiosResponse<T, any>> {
    const headers = await authHeaders();

    return retryRequest(() => axios.get<T>(url, { headers, params: params }));
}

async function semaphorePost<T = any>(url: string, params: object = {}):
    Promise<AxiosResponse<T, any>> {
    const headers = await authHeaders();

    return retryRequest(() => axios.post<T>(url, undefined, { headers, params: params }));
}


/** Semaphore's API often give HTTP 5XX errors. These can be retried. Client errors (4XX) are not
 * retried, since retrying them would just produce the same error again. */
async function retryRequest(
    runRequest: () => Promise<AxiosResponse<any>>,
    retryAmount: number = 10):
    Promise<AxiosResponse<any>> {

    let retryCount: number = retryAmount;

    function catchError(error: AxiosError): Promise<AxiosResponse<any>> {
        // When the error is specifically 401, it is very likely that the API key is incorrect.
        // Show a welcome screen to explain that situation.
        if (error.response?.status === 401) {
            apiKey.markApiKeyIncorrect(true);
        }

        if (!isRetryable(error) || retryCount < 1) {
            return Promise.reject(error);
        }

        retryCount -= 1;

        const requestSummary = `${error.request?.method} ${error.request?.host}${error.request?.path}`;
        console.log(
            `Request ${requestSummary} failed: ${error.message}. ` +
            `Retrying, ${retryCount} attempts left.`
        );

        return runRequest().catch(catchError);
    }

    return runRequest().catch(catchError);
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
