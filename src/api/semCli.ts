import * as fs from 'fs/promises';
import { FAILSAFE_SCHEMA, loadAll } from 'js-yaml';
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';

import { log } from '../util/log';

// The sem CLI (https://github.com/semaphoreci/cli) keeps a context per organisation it is connected
// to in `~/.sem.yaml`, each with a host and an API token:
//
//     active-context: foo_semaphoreci_com
//     contexts:
//         foo_semaphoreci_com:
//             auth:
//                 token: abc123
//             host: foo.semaphoreci.com
//
// The extension uses the token when no API key is set, and the hosts as organisations to try out.

/** One connection of the sem CLI. */
export interface SemContext {
    name: string;
    host?: string;
    token?: string;
}

export interface SemConfig {
    activeContext?: string;
    contexts: SemContext[];
}

const CONFIG_FILE_NAME = '.sem.yaml';

/** Whether `readSemConfig` reads the file at all. Turned off in the integration tests, which
 * should not pick up the developer's sem CLI configuration. */
let enabled = true;

export function setSemConfigEnabled(enable: boolean) {
    enabled = enable;
}

/** Read the sem CLI's configuration. Gives an empty configuration when there is none. It is read
 * only when the tree views are recreated, so it is not cached. */
export async function readSemConfig(): Promise<SemConfig> {
    if (!enabled) {
        return { contexts: [] };
    }

    const homeDir = (process.platform === 'win32' && process.env.HOME) || os.homedir();
    const configPath = path.join(homeDir, CONFIG_FILE_NAME);
    try {
        return parseSemConfig(await fs.readFile(configPath, { encoding: 'utf-8' }));
    } catch (error) {
        // Not using the sem CLI is the common case.
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
            log().warn(`Could not read the sem CLI configuration ${configPath}:`, error);
        }
        return { contexts: [] };
    }
}

/** Calls `onChange` when the sem CLI's configuration is created, changed or removed, for example
 * by `sem connect`. */
export function watchSemConfig(onChange: () => void): vscode.Disposable {
    const watcher = vscode.workspace.createFileSystemWatcher(
        new vscode.RelativePattern(vscode.Uri.file(os.homedir()), CONFIG_FILE_NAME),
    );
    const listeners = [
        watcher.onDidCreate(onChange),
        watcher.onDidChange(onChange),
        watcher.onDidDelete(onChange),
    ];

    return vscode.Disposable.from(watcher, ...listeners);
}

/** The API token of the sem CLI: the one of the active context, or else the first one found. The
 * token belongs to the user rather than to an organisation, so any context's token will do. */
export async function semToken(): Promise<string | undefined> {
    const config = await readSemConfig();
    const active = config.contexts.find((context) => context.name === config.activeContext);
    return active?.token || config.contexts.find((context) => context.token)?.token;
}

/** Parse the sem CLI's configuration file. Anything not in the shape shown above is ignored; YAML
 * that does not parse throws. */
export function parseSemConfig(text: string): SemConfig {
    // The failsafe schema keeps every scalar a string, so a token like `123456` is not turned into
    // a number. `loadAll` rather than `load`, which throws on a file that is empty or only comments.
    const [document] = loadAll(text, { schema: FAILSAFE_SCHEMA });
    const config: SemConfig = { contexts: [] };
    if (!isRecord(document)) {
        return config;
    }

    const activeContext = nonEmptyString(document['active-context']);
    if (activeContext) {
        config.activeContext = activeContext;
    }

    if (isRecord(document.contexts)) {
        for (const [name, value] of Object.entries(document.contexts)) {
            const context: SemContext = { name };
            if (isRecord(value)) {
                const host = nonEmptyString(value.host);
                const token = isRecord(value.auth) ? nonEmptyString(value.auth.token) : undefined;
                if (host) {
                    context.host = host;
                }
                if (token) {
                    context.token = token;
                }
            }
            config.contexts.push(context);
        }
    }

    return config;
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function nonEmptyString(value: unknown): string | undefined {
    return typeof value === 'string' && value !== '' ? value : undefined;
}
