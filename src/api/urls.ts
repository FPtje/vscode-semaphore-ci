import * as types from './types';

// Links to pages of the Semaphore web interface, as opposed to the API.

/** The page of a job, showing its log. */
export function jobUrl(organisation: types.Organisation, jobId: string): string {
    return `https://${organisation}.semaphoreci.com/jobs/${jobId}`;
}

/** The page of a workflow, with the given pipeline selected. */
export function pipelineUrl(
    organisation: types.Organisation,
    workflowId: string,
    pipelineId: string,
): string {
    return `https://${organisation}.semaphoreci.com/workflows/${workflowId}?pipeline_id=${pipelineId}`;
}
