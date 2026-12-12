import { promisify } from 'util';
import * as zlib from 'zlib';

import * as requests from './requests';
import * as types from './types';

// Helpers for reading Semaphore artifacts. Nothing in here is specific to a kind of artifact (such
// as test results), so that other features can build on it.

const gunzip = promisify(zlib.gunzip);

/** The location of a file or directory inside the given directory. */
export function childLocation(
    directory: types.ArtifactLocation,
    name: string,
): types.ArtifactLocation {
    const path = directory.path === '' ? name : `${directory.path}/${name}`;
    return { ...directory, path };
}

/** Download an artifact file. Files ending with `.gz` are decompressed. Rejects with an HTTP/404
 * error when the file does not exist. */
export async function downloadArtifactBytes(location: types.ArtifactLocation): Promise<Buffer> {
    const signedUrl = await requests.getArtifactSignedUrl(location);
    const response = await requests.getUnauthenticated<ArrayBuffer>(signedUrl, 'arraybuffer');
    const bytes = Buffer.from(response.data);

    if (location.path.endsWith('.gz')) {
        return gunzip(bytes);
    }
    return bytes;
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
