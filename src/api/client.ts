import axios, { AxiosError, AxiosResponse } from 'axios';

import { log } from '../util/log';
import * as apiKey from './apiKey';
import * as types from './types';

// The HTTP plumbing shared by all requests to Semaphore: authentication, retries and error details.

/** Kinds of resources that can be accessed through the semaphore API */
export enum ResourceName {
    projects = 'projects',
    workflows = 'plumber-workflows',
    pipelines = 'pipelines',
    jobs = 'jobs',
    logs = 'logs',
    artifacts = 'artifacts',
}

/** The API URL of a kind of resource. Append `/<id>` for a single resource. */
export function apiUrl(organisation: types.Organisation, resourceName: ResourceName): string {
    return `https://${organisation}.semaphoreci.com/api/v1alpha/${resourceName}`;
}

export interface RequestOptions {
    /** How often a failed request is retried. Default 10. */
    retryAmount?: number;
    /** Whether an HTTP/401 error marks the API key as incorrect, which shows a welcome screen
     * saying so. Default on. Turn it off for requests that try out whether the API key has access
     * to an organisation: there, a 401 only means that it does not. */
    reportUnauthorized?: boolean;
}

/** GET request to the Semaphore API. */
export async function semaphoreGet<T>(
    url: string,
    params: object = {},
    options: RequestOptions = {},
): Promise<AxiosResponse<T>> {
    const headers = await authHeaders();
    return retryRequest(() => axios.get<T>(url, { headers, params }), options);
}

/** POST request without a body to the Semaphore API. */
export async function semaphorePost<T>(
    url: string,
    params: object = {},
): Promise<AxiosResponse<T>> {
    const headers = await authHeaders();
    return retryRequest(() => axios.post<T>(url, undefined, { headers, params }));
}

/** Get a URL that does not belong to the Semaphore API, such as a signed artifact URL. The API key
 * is deliberately not sent along. Failures are retried like API requests. */
export async function getUnauthenticated<T>(
    url: string,
    responseType: 'json' | 'text' | 'arraybuffer',
): Promise<AxiosResponse<T>> {
    return retryRequest(() => axios.get<T>(url, { responseType }), { isApiRequest: false });
}

/** Whether a request failed with a client error (HTTP 4XX), such as 401 or 404. */
export function isClientError(error: unknown): boolean {
    const status = responseStatus(error);
    return status !== undefined && status >= 400 && status < 500;
}

/** Whether a request failed with HTTP/404 */
export function isNotFound(error: unknown): boolean {
    return responseStatus(error) === 404;
}

/** The HTTP status of a failed request, if it got a response. */
function responseStatus(error: unknown): number | undefined {
    return axios.isAxiosError(error) ? error.response?.status : undefined;
}

/** The body of a response as text, whatever form axios parsed it into. */
export function responseBodyText(data: unknown): string {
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

/** The headers used for all requests to the Semaphore API. */
async function authHeaders(): Promise<Record<string, string>> {
    const key = await apiKey.getApiKey();

    return {
        authorization: `Token ${key}`,
        'Content-Type': 'application/json',
        'User-Agent': 'SemaphoreCI v2.0 Client',
    };
}

/** Semaphore's API often give HTTP 5XX errors. These can be retried. Client errors (4XX) are not
 * retried, since retrying them would just produce the same error again.
 *
 * `isApiRequest` tells whether the request goes to the Semaphore API with the API key. Only then
 * can an HTTP/401 error imply that the API key is incorrect, so it also decides the default of
 * `reportUnauthorized`. */
async function retryRequest<T>(
    runRequest: () => Promise<AxiosResponse<T>>,
    {
        retryAmount = 10,
        isApiRequest = true,
        reportUnauthorized = isApiRequest,
    }: RequestOptions & { isApiRequest?: boolean } = {},
): Promise<AxiosResponse<T>> {
    for (let attemptsLeft = retryAmount; ; attemptsLeft--) {
        try {
            return await runRequest();
        } catch (e) {
            const error = e as AxiosError;

            // When the error is specifically 401, it is very likely that the API key is incorrect.
            // Show a welcome screen to explain that situation.
            if (reportUnauthorized && error.response?.status === 401) {
                apiKey.markApiKeyIncorrect(true);
            }

            if (!isRetryable(error) || attemptsLeft < 1) {
                throw withRequestDetails(error, isApiRequest);
            }

            const requestSummary = `${error.request?.method} ${error.request?.host}${error.request?.path}`;
            log().warn(
                `Request ${requestSummary} failed: ${error.message}. ` +
                    `Retrying, ${attemptsLeft - 1} attempts left.`,
            );
        }
    }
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
