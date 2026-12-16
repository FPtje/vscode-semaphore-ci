import { simpleGit } from 'simple-git';
import * as vscode from 'vscode';

import { readSemConfig } from '../api/semCli';
import * as types from '../api/types';
import { log } from '../util/log';
import { remoteUrls } from './git';

// Semaphore's API has no way to list the organisations an API key has access to. The organisations
// are therefore found in three places: the `semaphore-ci.organisations` setting, the configuration
// of the sem CLI, and the owners in the git remotes of the open folders. The latter two are only
// guesses, which `loadProjects` tries out.

const SEMAPHORE_DOMAIN = '.semaphoreci.com';

/** Semaphore's account host, which belongs to no organisation. */
const ACCOUNT_HOST = 'me';

/** What Semaphore allows as an organisation name, which is also the subdomain of the
 * organisation. */
const ORGANISATION_NAME = /^[a-z0-9][a-z0-9-]*$/;

/** The organisations in the `semaphore-ci.organisations` setting. Each entry may be a name, a host
 * or a URL, see `parseOrganisation`. */
export function configuredOrganisations(): types.Organisation[] {
    const configured = vscode.workspace
        .getConfiguration('semaphore-ci')
        .get<unknown[]>('organisations', []);

    // The setting may be edited by hand, so it may hold anything.
    const entries = Array.isArray(configured) ? configured : [];
    return uniqueOrganisations(
        entries.map((entry) => (typeof entry === 'string' ? parseOrganisation(entry) : null)),
    );
}

/** Organisations that may belong to the API key, but that need to be tried out: those in the sem
 * CLI's configuration and the owners in the git remotes of the open folders. Leaves out the ones
 * in `exclude`. */
export async function guessedOrganisations(
    exclude: types.Organisation[],
): Promise<types.Organisation[]> {
    const [fromSemCli, fromRemotes] = await Promise.all([
        semCliOrganisations(),
        remoteOwnerOrganisations(),
    ]);

    return uniqueOrganisations([...fromSemCli, ...fromRemotes]).filter(
        (org) => !exclude.includes(org),
    );
}

/** Turn what a user may enter as an organisation into its name. Accepts the name itself (`foo`),
 * its host (`foo.semaphoreci.com`) or any URL in it (`https://foo.semaphoreci.com/projects`).
 * Gives `null` when the input is not an organisation. */
export function parseOrganisation(input: string): types.Organisation | null {
    const host = input
        .trim()
        .toLowerCase()
        .replace(/^[a-z]+:\/\//, '')
        .split(/[/?#]/)[0];

    const name = host.endsWith(SEMAPHORE_DOMAIN) ? host.slice(0, -SEMAPHORE_DOMAIN.length) : host;
    if (name === ACCOUNT_HOST || !ORGANISATION_NAME.test(name)) {
        return null;
    }

    return name;
}

/** The owner in a git remote URL, which is likely the name of the organisation on Semaphore: the
 * first part of the path. Understands `git@github.com:owner/repo.git`,
 * `https://github.com/owner/repo` and `ssh://git@github.com:22/owner/repo`. Gives `null` when the
 * URL has no owner that could be an organisation name. */
export function ownerOfRemoteUrl(url: string): types.Organisation | null {
    const match = url.trim().match(/^(?:[a-z+]+:\/\/)?(?:[^@/]+@)?[^/:]+(?::\d+)?[:/]([^/]+)\//i);
    if (!match) {
        return null;
    }

    const owner = match[1].toLowerCase();
    return ORGANISATION_NAME.test(owner) ? owner : null;
}

/** The organisations the sem CLI is connected to, from the hosts of its contexts. */
async function semCliOrganisations(): Promise<(types.Organisation | null)[]> {
    const config = await readSemConfig();
    return config.contexts.map((context) =>
        context.host ? parseOrganisation(context.host) : null,
    );
}

/** The owners in the git remotes of the open folders. */
async function remoteOwnerOrganisations(): Promise<(types.Organisation | null)[]> {
    const folders = vscode.workspace.workspaceFolders ?? [];
    const urls = await Promise.all(
        folders.map((folder) =>
            remoteUrls(simpleGit(folder.uri.fsPath)).catch((error) => {
                log().warn(`Could not read the git remotes of ${folder.name}:`, error);
                return [];
            }),
        ),
    );

    return urls.flat().map(ownerOfRemoteUrl);
}

/** The organisations without duplicates and without the `null`s. */
function uniqueOrganisations(organisations: (types.Organisation | null)[]): types.Organisation[] {
    return [...new Set(organisations)].filter((org): org is types.Organisation => org !== null);
}
