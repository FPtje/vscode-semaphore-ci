import * as assert from 'assert';

import * as types from '../../api/types';
import {
    finishedSince,
    firstFailedJob,
    shouldNotify,
    takeSnapshot,
} from '../../buildWatcher/buildStatus';
import { statusBarContent } from '../../buildWatcher/statusBar';

const NULL_TIMESTAMP: types.SemaphoreTimestamp = { seconds: 0, nanos: 0 };

function pipeline(
    id: string,
    state: types.PipelineState,
    result: types.PipelineResult = types.PipelineResult.passed,
): types.Pipeline {
    return {
        ppl_id: id,
        wf_id: `wf-${id}`,
        state,
        result,
        created_at: { seconds: 1000, nanos: 0 },
        pending_at: NULL_TIMESTAMP,
        queuing_at: NULL_TIMESTAMP,
        running_at: NULL_TIMESTAMP,
        stopping_at: NULL_TIMESTAMP,
        done_at: NULL_TIMESTAMP,
        commit_message: 'Fix the thing\n\nWith a longer description',
    };
}

const running = (id: string) => pipeline(id, types.PipelineState.running);
const failed = (id: string) => pipeline(id, types.PipelineState.done, types.PipelineResult.failed);
const passed = (id: string) => pipeline(id, types.PipelineState.done, types.PipelineResult.passed);
const stopped = (id: string) =>
    pipeline(id, types.PipelineState.done, types.PipelineResult.stopped);
const canceled = (id: string) =>
    pipeline(id, types.PipelineState.done, types.PipelineResult.canceled);

function ids(pipelines: types.Pipeline[]): string[] {
    return pipelines.map((p) => p.ppl_id);
}

function job(name: string, result: types.JobResult): types.Job {
    return {
        name,
        result,
        status: types.JobStatus.finished,
        job_id: `job-${name}`,
        index: 0,
    };
}

function block(name: string, jobs: types.Job[]): types.Block {
    return {
        name,
        jobs,
        state: types.BlockState.done,
        result: types.BlockResult.passed,
        result_reason: '',
    };
}

suite('Build watcher', () => {
    test('The first poll is the baseline and finds no finished pipelines', () => {
        assert.deepStrictEqual(finishedSince(undefined, 'main', [failed('a')]), []);
    });

    // test('this test always fails!', () => {
    //     assert.strictEqual(true, false);
    // });

    test('A pipeline that was running and is now done has finished', () => {
        const previous = takeSnapshot('main', [running('b'), passed('a')]);
        const current = [failed('b'), passed('a')];
        assert.deepStrictEqual(ids(finishedSince(previous, 'main', current)), ['b']);
    });

    test('A new pipeline that started and finished between two polls has finished', () => {
        const previous = takeSnapshot('main', [passed('a')]);
        const current = [failed('b'), passed('a')];
        assert.deepStrictEqual(ids(finishedSince(previous, 'main', current)), ['b']);
    });

    test('An older pipeline that finishes after a newer one started has finished', () => {
        const previous = takeSnapshot('main', [running('b'), running('a')]);
        const current = [running('b'), failed('a')];
        assert.deepStrictEqual(ids(finishedSince(previous, 'main', current)), ['a']);
    });

    test('Pipelines that were already done have not finished again', () => {
        const previous = takeSnapshot('main', [failed('a')]);
        assert.deepStrictEqual(finishedSince(previous, 'main', [failed('a')]), []);
    });

    test('Running pipelines have not finished', () => {
        const previous = takeSnapshot('main', [passed('a')]);
        assert.deepStrictEqual(finishedSince(previous, 'main', [running('b'), passed('a')]), []);
    });

    test('After switching branches, the first poll is the baseline again', () => {
        const previous = takeSnapshot('main', [running('a')]);
        assert.deepStrictEqual(finishedSince(previous, 'feature', [failed('b')]), []);
    });

    test('Failures are notified unless notifications are off', () => {
        assert.strictEqual(shouldNotify(failed('a'), 'off'), false);
        assert.strictEqual(shouldNotify(failed('a'), 'failures'), true);
        assert.strictEqual(shouldNotify(failed('a'), 'all'), true);
    });

    test('Passed pipelines are only notified with "all"', () => {
        assert.strictEqual(shouldNotify(passed('a'), 'off'), false);
        assert.strictEqual(shouldNotify(passed('a'), 'failures'), false);
        assert.strictEqual(shouldNotify(passed('a'), 'all'), true);
    });

    test('Stopped and canceled pipelines are never notified', () => {
        for (const setting of ['off', 'failures', 'all'] as const) {
            assert.strictEqual(shouldNotify(stopped('a'), setting), false);
            assert.strictEqual(shouldNotify(canceled('a'), setting), false);
        }
    });

    test('firstFailedJob picks the first failed job in block and job order', () => {
        const details: types.PipelineDetails = {
            pipeline: failed('a'),
            blocks: [
                block('Build', [job('compile', types.JobResult.passed)]),
                block('Test', [
                    job('unit', types.JobResult.passed),
                    job('integration', types.JobResult.failed),
                ]),
                block('Lint', [job('lint', types.JobResult.failed)]),
            ],
        };
        assert.strictEqual(firstFailedJob(details)?.name, 'integration');
    });

    test('firstFailedJob gives undefined when no job failed', () => {
        const details: types.PipelineDetails = {
            pipeline: failed('a'),
            blocks: [block('Build', []), block('Test', [job('unit', types.JobResult.stopped)])],
        };
        assert.strictEqual(firstFailedJob(details), undefined);
    });
});

suite('Build status bar', () => {
    test('Shows the logo and the state of the latest pipeline', () => {
        const status = { folderName: undefined, branch: 'main', branchPicked: false };
        assert.strictEqual(
            statusBarContent({ ...status, pipeline: running('a') }).text,
            '$(semaphore-ci-logo) $(sync~spin)',
        );
        assert.strictEqual(
            statusBarContent({ ...status, pipeline: passed('a') }).text,
            '$(semaphore-ci-logo) $(pass)',
        );
        assert.strictEqual(
            statusBarContent({ ...status, pipeline: stopped('a') }).text,
            '$(semaphore-ci-logo) $(circle-slash)',
        );
        assert.strictEqual(
            statusBarContent({ ...status, pipeline: undefined }).text,
            '$(semaphore-ci-logo) $(circle-outline)',
        );

        const failure = statusBarContent({ ...status, pipeline: failed('a') });
        assert.strictEqual(failure.text, '$(semaphore-ci-logo) $(error)');
        assert.ok(failure.failed);
        assert.ok(!statusBarContent({ ...status, pipeline: passed('a') }).failed);
    });

    test('The tooltip shows the folder name when there are several folders', () => {
        const content = statusBarContent({
            folderName: 'backend',
            branch: 'main',
            branchPicked: false,
            pipeline: passed('a'),
        });
        assert.strictEqual(content.text, '$(semaphore-ci-logo) $(pass)');
        assert.ok(content.tooltip.includes('`backend`'));
        assert.ok(content.tooltip.includes('`main`'));
    });

    test('The tooltip mentions a picked branch and the first line of the commit message', () => {
        const content = statusBarContent({
            folderName: undefined,
            branch: 'feature',
            branchPicked: true,
            pipeline: failed('a'),
        });
        assert.ok(content.tooltip.includes('picked in the Semaphore CI view'));
        assert.ok(content.tooltip.includes('Fix the thing'));
        assert.ok(!content.tooltip.includes('longer description'));
    });
});
