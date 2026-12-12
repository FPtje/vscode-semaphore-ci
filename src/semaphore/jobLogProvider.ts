import * as vscode from 'vscode';

import * as jobLogRender from './jobLogRender';
import { LazyDocumentProvider } from './lazyDocumentProvider';
import { log } from './log';
import * as requests from './requests';

/** The URI scheme of job log documents. */
export const JOB_LOG_SCHEME = 'semaphore-ci-joblog';

/** Provides the contents of job log documents. Fetching a job log can take a long time, as the
 * requests are retried when Semaphore's servers fail. See `LazyDocumentProvider`. */
export class JobLogProvider extends LazyDocumentProvider {
    constructor() {
        super(JOB_LOG_SCHEME);
    }

    /** Fetches and renders the job log. Never rejects: a failure is rendered as an error text. */
    protected async fetch(uri: vscode.Uri): Promise<string> {
        const pathElements = uri.path.split('/');
        const organisation = pathElements[0];
        const jobId = pathElements[1];

        try {
            const [description, logs] = await Promise.all([
                requests.getJobDescription(organisation, jobId),
                requests.getJobLogs(organisation, jobId),
            ]);
            return jobLogRender.renderJobLog(organisation, description, logs);
        } catch (err) {
            log().error(`Failed to get the job log of job ${jobId} in ${organisation}:`, err);
            return `Unable to get job logs for https://${organisation}.semaphoreci.com/jobs/${jobId}. The following error was thrown: ${err}`;
        }
    }
}
