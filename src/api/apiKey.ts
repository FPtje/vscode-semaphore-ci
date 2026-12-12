import * as fs from 'fs/promises';
import * as path from 'path';
import * as vscode from 'vscode';
import * as envPaths from 'env-paths-ts';

import { log } from '../util/log';

/** The key under which the API key is kept in VS Code's secret storage. */
const SECRET_KEY = 'semaphore-ci.apiKey';

let secrets: vscode.SecretStorage | undefined;

/** Cache of the API key, to avoid a round trip to the secret storage for every request. `null`
 * means the key is known not to be set, `undefined` means it has not been read yet. */
let cachedApiKey: string | null | undefined;

/** Connect the API key functions to the extension's secret storage, and move an API key stored by
 * an older version of this extension into it. Must be called on activation, before any of the
 * other functions in this module. */
export async function initApiKey(context: vscode.ExtensionContext): Promise<void> {
    secrets = context.secrets;

    context.subscriptions.push(
        secrets.onDidChange(async (event) => {
            // The key may have been changed from another VS Code window.
            if (event.key === SECRET_KEY) {
                cachedApiKey = undefined;
                await getApiKey();
            }
        }),
    );

    // The integration tests run against a throwaway VS Code profile. The migration would move the
    // developer's real API key into that profile and delete it from disk.
    if (context.extensionMode !== vscode.ExtensionMode.Test) {
        await migrateLegacyApiKey(context.secrets);
    }
}

/** Get the API key, returns undefined if it's not set */
export async function getApiKey(): Promise<string | undefined> {
    if (cachedApiKey === undefined) {
        cachedApiKey = (await secretStorage().get(SECRET_KEY)) || null;
    }

    markApiKeySet(cachedApiKey !== null);
    return cachedApiKey ?? undefined;
}

/** Set the API key, removing it from the secret storage when unset */
export async function setApiKey(key: string | undefined) {
    cachedApiKey = key || null;
    markApiKeySet(!!key);

    if (key) {
        await secretStorage().store(SECRET_KEY, key);
    } else {
        await secretStorage().delete(SECRET_KEY);
    }
}

/** Whether the API key is set */
export async function isApiKeySet(): Promise<boolean> {
    const apiKey = await getApiKey();
    return !!apiKey;
}

/** For the welcome screen that says the API key is not set. */
function markApiKeySet(set: boolean) {
    vscode.commands.executeCommand('setContext', 'semaphore-ci.apiKeySet', set);
}

/** For the welcome screen that says the API key is not set. */
export function markApiKeyIncorrect(incorrect: boolean) {
    vscode.commands.executeCommand('setContext', 'semaphore-ci.apiKeyIncorrect', incorrect);
}

function secretStorage(): vscode.SecretStorage {
    if (!secrets) {
        throw new Error('The API key module is used before initApiKey was called.');
    }

    return secrets;
}

/** Versions up to 0.6.2 stored the API key in plain text, in a JSON file in the user's data
 * directory. Move such a key into the secret storage, and delete the file. */
async function migrateLegacyApiKey(secrets: vscode.SecretStorage): Promise<void> {
    const legacyDir = envPaths.default('semaphore-ci', { suffix: 'vscode' }).data;
    const legacyPath = path.join(legacyDir, 'config.json');

    let legacyKey: unknown;
    try {
        legacyKey = JSON.parse(await fs.readFile(legacyPath, { encoding: 'utf-8' })).apiKey;
    } catch (error) {
        // No legacy file is the common case: nothing to migrate.
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
            return;
        }

        // The file exists but cannot be read or parsed. It holds no usable key, so it can go.
        log().warn(`Could not read the old API key file ${legacyPath}, deleting it:`, error);
    }

    try {
        // A key in the secret storage was set later than the one in the file, so it wins.
        const existingKey = await secrets.get(SECRET_KEY);
        if (!existingKey && typeof legacyKey === 'string' && legacyKey !== '') {
            await secrets.store(SECRET_KEY, legacyKey);
            log().info('Moved the API key from the old key file into the secret storage.');
        }
    } catch (error) {
        // Keep the file, so the key is not lost. The migration is tried again on the next start.
        log().error('Could not move the API key into the secret storage:', error);
        return;
    }

    try {
        await fs.rm(legacyPath, { force: true });
        // Remove the directory too, if nothing else is in it.
        await fs.rmdir(legacyDir).catch(() => {});
    } catch (error) {
        log().error(`Could not delete the old API key file ${legacyPath}:`, error);
    }
}
