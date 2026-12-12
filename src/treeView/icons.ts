import * as vscode from 'vscode';

import * as types from '../api/types';

/** The root of the installed extension, the folder holding the `resources` folder. */
let extensionUri: vscode.Uri | undefined;

/** Tell this module where the extension is installed, so it can find its icons. Must be called on
 * activation, before any tree items are created. */
export function initResources(uri: vscode.Uri) {
    extensionUri = uri;
}

/** The light and dark variant of one of the extension's icons in `resources`. */
export function resource(iconName: string): vscode.IconPath {
    if (!extensionUri) {
        throw new Error('Tree items are created before initResources was called.');
    }

    return {
        light: vscode.Uri.joinPath(extensionUri, 'resources', 'light', iconName),
        dark: vscode.Uri.joinPath(extensionUri, 'resources', 'dark', iconName),
    };
}

/** Icons for jobs that have not finished yet, keyed by their status. Finished jobs are handled
 * separately with `jobResultIcons`. */
const jobStatusIcons: Partial<Record<types.JobStatus, string>> = {
    [types.JobStatus.pending]: 'pending.svg',
    [types.JobStatus.queued]: 'queued.svg',
    [types.JobStatus.enqueued]: 'queued.svg',
    [types.JobStatus.running]: 'running.svg',
};

const jobResultIcons: Record<types.JobResult, string> = {
    [types.JobResult.passed]: 'status-ok.svg',
    [types.JobResult.failed]: 'status-error.svg',
    [types.JobResult.stopped]: 'status-stopped.svg',
};

/** Icons for blocks that have not been done yet, keyed by their state. Done blocks are handled
 * separately with `blockResultIcons`. */
const blockStateIcons: Partial<Record<types.BlockState, string>> = {
    [types.BlockState.waiting]: 'queued.svg',
    [types.BlockState.running]: 'running.svg',
    [types.BlockState.stopping]: 'stopping.svg',
};

const blockResultIcons: Record<types.BlockResult, string> = {
    [types.BlockResult.passed]: 'status-ok.svg',
    [types.BlockResult.failed]: 'status-error.svg',
    [types.BlockResult.stopped]: 'status-stopped.svg',
    // TODO: Canceled icon?
    [types.BlockResult.canceled]: 'status-stopped.svg',
};

/** Icons for pipelines that are not done yet, keyed by their state. Done pipelines are handled
 * separately with `pipelineResultIcons`. */
const pipelineStateIcons: Partial<Record<types.PipelineState, string>> = {
    [types.PipelineState.pending]: 'pending.svg',
    [types.PipelineState.queuing]: 'queued.svg',
    [types.PipelineState.initializing]: 'queued.svg',
    [types.PipelineState.running]: 'running.svg',
    [types.PipelineState.stopping]: 'stopping.svg',
};

const pipelineResultIcons: Record<types.PipelineResult, string> = {
    [types.PipelineResult.passed]: 'status-ok.svg',
    [types.PipelineResult.failed]: 'status-error.svg',
    [types.PipelineResult.stopped]: 'status-stopped.svg',
    // TODO: Canceled icon?
    [types.PipelineResult.canceled]: 'status-stopped.svg',
};

/** Job status/result to icon */
export function jobIcon(job: types.Job): vscode.IconPath {
    const errorDescription = `job icon for job state ${job.status}/${job.result}`;

    if (job.status === types.JobStatus.finished) {
        return iconOrFallback(jobResultIcons[job.result], errorDescription);
    }

    return iconOrFallback(jobStatusIcons[job.status], errorDescription);
}

/** Use the block state and result to produce an icon */
export function blockIcon(block: types.Block): vscode.IconPath {
    const errorDescription = `block icon for block state ${block.state}/${block.result}`;

    if (block.state !== types.BlockState.done) {
        return iconOrFallback(blockStateIcons[block.state], errorDescription);
    }

    // A done block without a result is an error.
    if (!block.result) {
        return resource('status-error.svg');
    }

    // A passed block may also have been skipped.
    if (block.result === types.BlockResult.passed && block.result_reason === 'skipped') {
        return resource('status-skipped.svg');
    }

    return iconOrFallback(blockResultIcons[block.result], errorDescription);
}

/** Pipeline status icon from state and result */
export function pipelineIcon(pipeline: types.Pipeline): vscode.IconPath {
    const { state, result } = pipeline;
    const errorDescription = `pipeline icon for pipeline state ${state}/${result}`;

    if (state !== types.PipelineState.done) {
        return iconOrFallback(pipelineStateIcons[state], errorDescription);
    }

    // A done pipeline without a result is an error.
    if (!result) {
        return resource('status-error.svg');
    }

    return iconOrFallback(pipelineResultIcons[result], errorDescription);
}

/** Resolve an icon name to an icon path. When no icon could be determined, show an error and fall
 * back to the pending icon. */
function iconOrFallback(iconName: string | undefined, errorDescription: string): vscode.IconPath {
    if (!iconName) {
        vscode.window.showErrorMessage(`Could not generate ${errorDescription}`);
        iconName = 'pending.svg';
    }

    return resource(iconName);
}
