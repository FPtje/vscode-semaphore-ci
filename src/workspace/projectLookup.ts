import type { SimpleGit } from 'simple-git';
import * as vscode from 'vscode';

import * as apiKey from '../api/apiKey';
import * as requests from '../api/requests';
import * as types from '../api/types';
import { log } from '../util/log';

/** The Semaphore projects of the configured organisations. */
export type ProjectsByOrganisation = Map<types.Organisation, types.Project[]>;

/** Get the projects of the configured organisations. Gives `null` when the extension is not
 * configured enough to make requests (no organisations, or no API key), or when the request
 * failed. */
export async function loadProjects(): Promise<ProjectsByOrganisation | null> {
    const organisations: string[] = vscode.workspace.getConfiguration('semaphore-ci').organisations;
    if (organisations.length === 0) {
        return null;
    }

    // Don't start requesting things if the API key is not set.
    if (!(await apiKey.isApiKeySet())) {
        return null;
    }

    try {
        return await requests.getProjects(organisations);
    } catch (error) {
        log().error(
            `Could not get the projects of organisations ${organisations.join(', ')}:`,
            error,
        );
        return null;
    }
}

/** Get the Semaphore project belonging to a git repository. It looks at the remotes and tries to
 * match them against a project. It returns the first project that matches a remote, or `null`
 * when none does or when the folder is not a git repository. */
export async function findProjectOfRepo(
    gitRepo: SimpleGit,
    projects: ProjectsByOrganisation,
): Promise<types.OrganisationProject | null> {
    const isRepo = await gitRepo.checkIsRepo();
    if (!isRepo) {
        return null;
    }

    const remotes = await gitRepo.getRemotes(true);

    for (const remote of remotes) {
        const remoteUrl = remote.refs.fetch.toLowerCase();

        for (const [organisation, organisationProjects] of projects) {
            for (const project of organisationProjects) {
                const owner = project.spec.repository.owner.toLowerCase();
                const name = project.spec.repository.name.toLowerCase();

                if (remoteUrl.includes(`${owner}/${name}`)) {
                    return { organisation, project };
                }
            }
        }
    }

    return null;
}
