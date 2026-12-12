import * as assert from 'assert';

import * as types from '../../api/types';
import * as time from '../../util/time';

/** The NULL timestamp Semaphore uses for timestamps that are not set. */
const NULL_TIMESTAMP: types.SemaphoreTimestamp = { seconds: 0, nanos: 0 };

function timestamp(seconds: number): types.SemaphoreTimestamp {
    return { seconds: seconds, nanos: 0 };
}

function pipeline(overrides: Partial<types.Pipeline> = {}): types.Pipeline {
    return {
        ppl_id: 'ppl-id',
        wf_id: 'wf-id',
        state: types.PipelineState.running,
        result: types.PipelineResult.passed,
        created_at: timestamp(1000),
        pending_at: NULL_TIMESTAMP,
        queuing_at: NULL_TIMESTAMP,
        running_at: NULL_TIMESTAMP,
        stopping_at: NULL_TIMESTAMP,
        done_at: NULL_TIMESTAMP,
        commit_message: 'Some commit message',
        ...overrides,
    };
}

suite('Semaphore timestamps', () => {
    test('The representative timestamp is the first set of running, queuing, pending, created', () => {
        assert.ok(time.semaphoreTimestampIsNull(NULL_TIMESTAMP));
        assert.strictEqual(time.pipelineRepresentativeTimestamp(pipeline()).seconds, 1000);

        assert.strictEqual(
            time.pipelineRepresentativeTimestamp(pipeline({ pending_at: timestamp(2000) })).seconds,
            2000,
        );

        assert.strictEqual(
            time.pipelineRepresentativeTimestamp(
                pipeline({ pending_at: timestamp(2000), queuing_at: timestamp(3000) }),
            ).seconds,
            3000,
        );

        assert.strictEqual(
            time.pipelineRepresentativeTimestamp(
                pipeline({
                    pending_at: timestamp(2000),
                    queuing_at: timestamp(3000),
                    running_at: timestamp(4000),
                }),
            ).seconds,
            4000,
        );
    });

    test('The formatted time period ends when the pipeline is done or stopping', () => {
        // The test suite pins the timezone to UTC, so these times are deterministic.
        const done = pipeline({
            created_at: timestamp(1700000000),
            running_at: timestamp(1700000000),
            done_at: timestamp(1700000065),
        });
        assert.strictEqual(time.formatPipelineTimeperiod(done), '2023-11-14 22:13-22:14');

        const stopping = pipeline({
            created_at: timestamp(1700000000),
            stopping_at: timestamp(1700000065),
        });
        assert.strictEqual(time.formatPipelineTimeperiod(stopping), '2023-11-14 22:13-22:14');

        const running = pipeline({ created_at: timestamp(1700000000) });
        assert.strictEqual(time.formatPipelineTimeperiod(running), '2023-11-14 22:13');
    });
});
