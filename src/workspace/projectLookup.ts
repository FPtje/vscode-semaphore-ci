import type { SimpleGit } from 'simple-git';
import * as vscode from 'vscode';

import * as apiKey from '../api/apiKey';
import * as requests from '../api/requests';
import * as types from '../api/types';
import { log } from '../util/log';
import { remoteUrls } from './git';
import { configuredOrganisations, guessedOrganisations } from './organisations';

/** The Semaphore projects of the organisations of the API key. */
export type ProjectsByOrganisation = Map<types.Organisation, types.Project[]>;

/** Get the projects of the organisations of the API key: those in the settings, and those
 * guessed from the sem CLI's configuration and the git remotes that the API key has access to.
 * Gives `null` when the API key is not set, or when the request for an organisation in the
 * settings failed.
 *
 * Sets the `semaphore-ci.noOrganisations` context when no organisation was found, for the welcome
 * screen that asks for one. */
export async function loadProjects(): Promise<ProjectsByOrganisation | null> {
    markNoOrganisations(false);

    // Don't start requesting things if the API key is not set.
    if (!(await apiKey.isApiKeySet())) {
        return null;
    }

    const configured = configuredOrganisations();
    const [configuredProjects, guessedProjects] = await Promise.all([
        // The organisations in the settings should all work: a failure there is shown, see
        // `client.ts`.
        requests.getProjects(configured).catch((error) => {
            log().error(
                `Could not get the projects of organisations ${configured.join(', ')}:`,
                error,
            );
            return null;
        }),
        guessedOrganisations(configured).then(tryOrganisations),
    ]);

    if (configuredProjects === null) {
        return null;
    }

    const projects = new Map([...configuredProjects, ...guessedProjects]);
    log().info(`Semaphore organisations: ${[...projects.keys()].join(', ') || 'none'}`);
    markNoOrganisations(projects.size === 0);
    return projects;
}

/** Get the projects of the organisations the API key has access to, out of the given ones. */
async function tryOrganisations(
    organisations: types.Organisation[],
): Promise<ProjectsByOrganisation> {
    const results = await Promise.all(
        organisations.map(async (organisation) => {
            try {
                const projects = await requests.tryGetProjects(organisation);
                if (projects === null) {
                    log().info(`Organisation ${organisation} is not accessible with the API key.`);
                }
                return [organisation, projects] as const;
            } catch (error) {
                log().warn(`Could not try organisation ${organisation}:`, error);
                return [organisation, null] as const;
            }
        }),
    );

    return new Map(
        results.flatMap(([organisation, projects]) => (projects ? [[organisation, projects]] : [])),
    );
}

/** For the welcome screen that asks for an organisation. */
function markNoOrganisations(none: boolean) {
    vscode.commands.executeCommand('setContext', 'semaphore-ci.noOrganisations', none);
}

/** Get the Semaphore project belonging to a git repository. It looks at the remotes and tries to
 * match them against a project. It returns the first project that matches a remote, or `null`
 * when none does or when the folder is not a git repository. */
export async function findProjectOfRepo(
    gitRepo: SimpleGit,
    projects: ProjectsByOrganisation,
): Promise<types.OrganisationProject | null> {
    for (const url of await remoteUrls(gitRepo)) {
        const remoteUrl = url.toLowerCase();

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
