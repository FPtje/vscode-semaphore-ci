import * as types from '../api/types';

// The decisions of the build watcher that need no VS Code or network: which finished pipelines to
// notify about, and which job to show when a pipeline failed.

/** The values of the `semaphore-ci.notifications` setting. */
export type NotificationSetting = 'off' | 'failures' | 'all';

/** What a poll saw of the pipelines of a branch. */
export type PipelinesSnapshot = {
    branch: string;
    /** Whether each pipeline was done, keyed by pipeline id. */
    done: Map<string, boolean>;
};

export function takeSnapshot(branch: string, pipelines: types.Pipeline[]): PipelinesSnapshot {
    return {
        branch,
        done: new Map(pipelines.map((p) => [p.ppl_id, p.state === types.PipelineState.done])),
    };
}

/** The pipelines that finished since the previous poll: those the previous poll saw unfinished,
 * and those it did not see at all, which started and finished in between the two polls.
 *
 * Without a previous poll, or when the previous poll was about a different branch, nothing
 * counts as finished: that poll is the baseline. This way, opening VS Code or switching branches
 * does not notify about builds that finished long ago. */
export function finishedSince(
    previous: PipelinesSnapshot | undefined,
    branch: string,
    pipelines: types.Pipeline[],
): types.Pipeline[] {
    if (previous === undefined || previous.branch !== branch) {
        return [];
    }

    return pipelines.filter(
        (pipeline) =>
            pipeline.state === types.PipelineState.done &&
            previous.done.get(pipeline.ppl_id) !== true,
    );
}

/** Whether a finished pipeline is worth a notification under the given setting. Stopped and
 * canceled pipelines never are: some projects stop the running pipeline when a new commit is
 * pushed, and those stops would otherwise come with a notification every time. */
export function shouldNotify(pipeline: types.Pipeline, setting: NotificationSetting): boolean {
    switch (pipeline.result) {
        case types.PipelineResult.failed:
            return setting === 'failures' || setting === 'all';
        case types.PipelineResult.passed:
            return setting === 'all';
        default:
            return false;
    }
}

/** The first failed job of a pipeline, in the order the blocks and jobs are listed. `undefined`
 * when no job failed, for example when the pipeline failed before any job ran. */
export function firstFailedJob(details: types.PipelineDetails): types.Job | undefined {
    for (const block of details.blocks) {
        const job = block.jobs.find((job) => job.result === types.JobResult.failed);
        if (job) {
            return job;
        }
    }
    return undefined;
}
