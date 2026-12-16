import { v4 as uuidv4 } from 'uuid';

import { apiUrl, isClientError, ResourceName, semaphoreGet, semaphorePost } from './client';
import * as types from './types';

// The Semaphore API endpoints used by the extension, except for artifacts: see `artifacts.ts`.

/** Get the projects of a list of organisations. Fails when any of the requests fails. */
export async function getProjects(
    organisations: types.Organisation[],
): Promise<Map<types.Organisation, types.Project[]>> {
    const entries = await Promise.all(
        organisations.map(async (organisation) => {
            const response = await semaphoreGet<types.Project[]>(
                apiUrl(organisation, ResourceName.projects),
            );
            return [organisation, response.data] as const;
        }),
    );

    return new Map(entries);
}

/** Get the projects of an organisation that the API key may or may not have access to. Gives
 * `null` when it does not, or when the organisation does not exist. Unlike other requests, an
 * HTTP/401 error does not mark the API key as incorrect. */
export async function tryGetProjects(
    organisation: types.Organisation,
): Promise<types.Project[] | null> {
    try {
        const response = await semaphoreGet<types.Project[]>(
            apiUrl(organisation, ResourceName.projects),
            {},
            { retryAmount: 2, reportUnauthorized: false },
        );
        return response.data;
    } catch (error) {
        if (isClientError(error)) {
            return null;
        }
        throw error;
    }
}

/** Get the pipelines belonging to a given organisation's project and branch */
export async function getPipelines(
    organisation: types.Organisation,
    projectId: string,
    branchName: string,
): Promise<types.Pipeline[]> {
    const response = await semaphoreGet<types.Pipeline[]>(
        apiUrl(organisation, ResourceName.pipelines),
        { project_id: projectId, branch_name: branchName },
    );
    return response.data;
}

/** The details of a pipeline, which contains data about the blocks and jobs */
export async function getPipelineDetails(
    organisation: types.Organisation,
    pipelineId: string,
): Promise<types.PipelineDetails> {
    const url = `${apiUrl(organisation, ResourceName.pipelines)}/${pipelineId}`;
    const response = await semaphoreGet<types.PipelineDetails>(url, { detailed: 'true' });
    return response.data;
}

export async function getJobLogs(
    organisation: types.Organisation,
    jobId: string,
): Promise<types.JobLog> {
    const url = `${apiUrl(organisation, ResourceName.logs)}/${jobId}`;
    const response = await semaphoreGet<types.JobLog>(url);
    return response.data;
}

export async function getJobDescription(
    organisation: types.Organisation,
    jobId: string,
): Promise<types.JobDescription> {
    const url = `${apiUrl(organisation, ResourceName.jobs)}/${jobId}`;
    const response = await semaphoreGet<types.JobDescription>(url);
    return response.data;
}

export async function stopJob(organisation: types.Organisation, jobId: string): Promise<void> {
    const url = `${apiUrl(organisation, ResourceName.jobs)}/${jobId}/stop`;
    await semaphorePost<void>(url);
}

/** Resubmit a workflow for rerunning */
export async function rerunWorkflow(
    organisation: types.Organisation,
    workflowId: string,
): Promise<void> {
    const url = `${apiUrl(organisation, ResourceName.workflows)}/${workflowId}/reschedule`;
    // Idempotency token (can be any string). Let's set it to an uuid to make sure every call of
    // this function runs the restart. The choice of uuid was informed by the `sem` tool, which also
    // uses a UUID here.
    await semaphorePost<void>(url, { request_token: uuidv4() });
}

/** The prefix of the `branch_name` of workflows that run for a tag. */
export const TAG_REF_PREFIX = 'refs/tags/';

/** Getting tags is a little tricky. The API does not expose tags directly, so we get all
 * workflows and filter out the ones that refer to a tag. */
export async function getTags(
    organisation: types.Organisation,
    projectId: string,
): Promise<types.TagReference[]> {
    // Passing the git_ref_type and type does not actually have effect. After some research, I found
    // that either of these _should_ at some point work. However, the API seems to ignore them. The
    // only way to get the tags is to get all workflows and filter out the tags.
    //
    // If this is ever fixed, this code _should_ automatically Just Work
    const response = await semaphoreGet<types.Workflow[]>(
        apiUrl(organisation, ResourceName.workflows),
        { project_id: projectId, git_ref_type: 'tag', type: 'tag' },
    );

    return response.data
        .filter((workflow) => workflow.branch_name.startsWith(TAG_REF_PREFIX))
        .map((workflow) => ({
            tagName: workflow.branch_name.substring(TAG_REF_PREFIX.length),
            branchId: workflow.branch_id,
        }));
}
