import * as path from 'path';
import * as vscode from 'vscode';
import * as fse from 'fs-extra';
import * as envPaths from 'env-paths-ts';

let apiKey: string | undefined;

/** Get the API key, returns undefined if it's not set */
export async function getApiKey(): Promise<string | undefined> {
    if (apiKey && apiKey !== "") {
        markApiKeySet(true);
        return apiKey;
    }

    const keyPath = await secretConfigPath();

    const exists = await fse.pathExists(keyPath);
    if (!exists) {
        markApiKeySet(false);
        return;
    }

    try {
        const configContents = await fse.readFile(keyPath, { encoding: "utf-8" });
        const key = JSON.parse(configContents).apiKey;

        if (typeof key !== "string" || key === "") {
            markApiKeySet(false);
            return;
        }

        apiKey = key;
        markApiKeySet(true);
        return apiKey;
    } catch (error) {
        // The config file could not be read or parsed. Treat this the same as
        // if the key was not set at all.
        markApiKeySet(false);
        return;
    }
}

/** Set the API key, removing the file when unset */
export async function setApiKey(key: string | undefined) {
    apiKey = key;
    const keyPath = await secretConfigPath();

    // Remove the file when unset. Note that this also has to return early:
    // writing the file below would store the empty key again.
    if (!key) {
        markApiKeySet(false);
        if (await fse.pathExists(keyPath)) {
            await fse.remove(keyPath);
        }
        return;
    }

    markApiKeySet(true);

    await fse.writeFile(
        keyPath,
        JSON.stringify({
            apiKey: key
        }), { flag: "w" }
    );
}

/** For the welcome screen that says the API key is not set. */
function markApiKeySet(set: boolean) {
    vscode.commands.executeCommand('setContext', 'semaphore-ci.apiKeySet', set);
}

/** Whether the API key is set */
export async function isApiKeySet(): Promise<boolean> {
    const apiKey = await getApiKey();
    return !!apiKey;
}

/** For the welcome screen that says the API key is not set. */
export function markApiKeyIncorrect(incorrect: boolean) {
    vscode.commands.executeCommand('setContext', 'semaphore-ci.apiKeyIncorrect', incorrect);
}

/** Returns the location where the API key will be stored */
async function secretConfigPath(): Promise<string> {
    const homeDir = envPaths.default('semaphore-ci', { suffix: 'vscode' }).data;
    // Make sure the directory exists
    await fse.ensureDir(homeDir);

    const configFileName = "config.json";

    return path.join(homeDir, configFileName);
}
