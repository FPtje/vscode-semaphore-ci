import axios, { AxiosResponse } from 'axios';
import { promisify } from 'util';
import * as zlib from 'zlib';

import {
    apiUrl,
    getUnauthenticated,
    isNotFound,
    ResourceName,
    responseBodyText,
    semaphoreGet,
} from './client';
import * as types from './types';

// Reading Semaphore artifacts. Nothing in here is specific to a kind of artifact (such as test
// results), so that other features can build on it.

const gunzip = promisify(zlib.gunzip);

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

/** The location of a file or directory inside the given directory. */
export function childLocation(
    directory: types.ArtifactLocation,
    name: string,
): types.ArtifactLocation {
    const path = directory.path === '' ? name : `${directory.path}/${name}`;
    return { ...directory, path };
}

/** List the direct children of a directory in the artifact store. Returns an empty list when the
 * directory does not exist. */
export async function listArtifacts(
    location: types.ArtifactLocation,
): Promise<types.ArtifactEntry[]> {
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
            apiUrl(location.organisation, ResourceName.artifacts),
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
    const response = await artifactsGet<types.ArtifactSignedUrlResponse>(
        location.organisation,
        `${apiUrl(location.organisation, ResourceName.artifacts)}/signed_url`,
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

/** Download an artifact file. Gzipped files are decompressed, whatever their name: the
 * `test-results` tool stores gzipped JSON under names ending with `.json`. Rejects with an HTTP/404
 * error when the file does not exist. */
export async function downloadArtifactBytes(location: types.ArtifactLocation): Promise<Buffer> {
    const signedUrl = await getArtifactSignedUrl(location);
    const response = await getUnauthenticated<ArrayBuffer>(signedUrl, 'arraybuffer');
    return decompressIfGzipped(Buffer.from(response.data));
}

/** Download an artifact file as UTF-8 text. */
export async function downloadArtifactText(location: types.ArtifactLocation): Promise<string> {
    const bytes = await downloadArtifactBytes(location);
    return bytes.toString('utf8');
}

/** Download an artifact file and parse it as JSON. The contents are not validated. */
export async function downloadArtifactJson<T>(location: types.ArtifactLocation): Promise<T> {
    const text = await downloadArtifactText(location);
    return JSON.parse(text) as T;
}

/** Decompress the bytes when they start with the gzip magic number, otherwise return them as is. */
export async function decompressIfGzipped(bytes: Buffer): Promise<Buffer> {
    if (isGzipped(bytes)) {
        return gunzip(bytes);
    }
    return bytes;
}

/** Whether the bytes start with the gzip magic number, 1f 8b. */
function isGzipped(bytes: Buffer): boolean {
    return bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b;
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
): Promise<AxiosResponse<T>> {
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
