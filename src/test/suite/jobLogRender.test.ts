import * as assert from 'assert';

import * as jobLogRender from '../../semaphore/jobLogRender';
import * as types from '../../semaphore/types';

function jobDescription(state: types.JobStatus): types.JobDescription {
    return {
        metadata: {
            name: 'Test job',
            id: 'job-id-123',
            create_time: '1699999000',
            update_time: '1700000000',
            start_time: '1700000000',
            finish_time: state === types.JobStatus.finished ? '1700000065' : undefined,
        },
        spec: {
            project_id: 'project-id',
            agent: {},
            env_vars: [{ name: 'NODE_ENV', value: 'test' }],
            commands: ['npm install', 'npm test'],
        },
        status: {
            result: types.JobResult.passed,
            state: state,
            agent: { ip: '127.0.0.1', ports: [{ name: 'http', number: 3000 }] },
        },
    };
}

suite('Job log rendering', () => {
    test('Finished commands are rendered with duration, exit code, and cleaned up output', () => {
        const jobLog: types.JobLog = {
            next: null,
            events: [
                {
                    event: types.JobLogEventType.cmdStarted,
                    timestamp: 1,
                    directive: 'npm install',
                },
                {
                    event: types.JobLogEventType.cmdOutput,
                    timestamp: 2,
                    output: 'added 100 packages\n',
                },
                {
                    event: types.JobLogEventType.cmdFinished,
                    timestamp: 3,
                    exit_code: 0,
                    started_at: 100,
                    finished_at: 105,
                },
                {
                    event: types.JobLogEventType.cmdStarted,
                    timestamp: 4,
                    directive: 'npm test',
                },
                {
                    event: types.JobLogEventType.cmdOutput,
                    timestamp: 5,
                    // ANSI escape sequences are stripped, and a line that is rewritten with
                    // carriage returns only shows its final state.
                    output: '\u001B[32mPASS\u001B[0m\nProgress: 50%\rProgress: 100%',
                },
                {
                    event: types.JobLogEventType.cmdFinished,
                    timestamp: 6,
                    exit_code: 1,
                    started_at: 200,
                    finished_at: 203,
                },
            ],
        };

        const rendered = jobLogRender.renderJobLog(
            'acme',
            jobDescription(types.JobStatus.finished),
            jobLog,
        );

        // The job description renders a table with the job's metadata.
        assert.ok(rendered.includes('# Test job'));
        assert.ok(rendered.includes('https://acme.semaphoreci.com/jobs/job-id-123'));
        assert.ok(rendered.includes('2023-11-14 22:13'));
        assert.ok(rendered.includes('2023-11-14 22:14'));
        assert.ok(rendered.includes('1:05'));

        // Every command is rendered with its duration and exit code.
        assert.ok(rendered.includes('## npm install'));
        assert.ok(rendered.includes('Duration: 0:05'));
        assert.ok(rendered.includes('Exit code: 0'));
        assert.ok(rendered.includes('added 100 packages'));

        assert.ok(rendered.includes('## npm test'));
        assert.ok(rendered.includes('Duration: 0:03'));
        assert.ok(rendered.includes('Exit code: 1'));

        // The output is cleaned up.
        assert.ok(!rendered.includes('\u001B'));
        assert.ok(rendered.includes('PASS\nProgress: 100%'));
        assert.ok(!rendered.includes('Progress: 50%'));

        // The longest running commands are listed up front, ordered by duration.
        assert.ok(rendered.includes('## Commands that took the longest'));
        assert.ok(
            rendered.indexOf('- 0:05 - `npm install`') < rendered.indexOf('- 0:03 - `npm test`'),
        );
    });

    test('An unfinished command is rendered as ongoing and stray output is dropped', () => {
        const jobLog: types.JobLog = {
            next: null,
            events: [
                // Output before any command has started has no command to belong to.
                { event: types.JobLogEventType.cmdOutput, timestamp: 1, output: 'stray output' },
                {
                    event: types.JobLogEventType.cmdStarted,
                    timestamp: 2,
                    directive: 'npm run dev',
                },
                {
                    event: types.JobLogEventType.cmdOutput,
                    timestamp: 3,
                    output: 'Server listening\n',
                },
            ],
        };

        const rendered = jobLogRender.renderJobLog(
            'acme',
            jobDescription(types.JobStatus.running),
            jobLog,
        );

        assert.ok(!rendered.includes('stray output'));
        assert.ok(rendered.includes('## npm run dev'));
        assert.ok(rendered.includes('Duration: Still ongoing'));
        assert.ok(rendered.includes('Server listening'));

        // Ongoing commands have no exit code, and the job description shows the status
        // instead of a finish time.
        assert.ok(!rendered.includes('Exit code'));
        assert.ok(!rendered.includes('Finished'));
    });
});
