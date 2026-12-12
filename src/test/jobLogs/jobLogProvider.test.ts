import * as assert from 'assert';

import * as types from '../../api/types';
import { JOB_LOG_SCHEME, jobLogUri } from '../../jobLogs/jobLogProvider';

function job(status: types.JobStatus, name = 'Unit tests'): types.Job {
    return { status, result: types.JobResult.passed, name, job_id: 'job-id-123', index: 0 };
}

suite('Job log URIs', () => {
    test('The path holds the organisation, job id and job name', () => {
        const uri = jobLogUri('acme', job(types.JobStatus.finished));
        assert.strictEqual(uri.scheme, JOB_LOG_SCHEME);
        assert.deepStrictEqual(uri.path.split('/'), ['acme', 'job-id-123', 'Unit tests.md']);
        assert.strictEqual(uri.query, '');
    });

    test('A running job gets a unique query, so reopening fetches the log again', () => {
        const uri = jobLogUri('acme', job(types.JobStatus.running));
        assert.match(uri.query, /^time=\d+$/);
    });

    test('Characters with a meaning in URIs stay part of the job name', () => {
        const uri = jobLogUri('acme', job(types.JobStatus.finished, 'Tests #1?'));
        assert.deepStrictEqual(uri.path.split('/'), ['acme', 'job-id-123', 'Tests #1?.md']);
        assert.strictEqual(uri.query, '');
    });
});
