import * as vscode from 'vscode';

import * as requests from '../api/requests';
import * as types from '../api/types';
import { jobUrl } from '../api/urls';
import { LazyDocumentProvider } from '../util/lazyDocumentProvider';
import { log } from '../util/log';
import * as jobLogRender from './jobLogRender';

/** The URI scheme of job log documents. */
export const JOB_LOG_SCHEME = 'semaphore-ci-joblog';

/** The URI of the log document of a job: `<org>/<job id>/<job name>.md` */
export function jobLogUri(organisation: types.Organisation, job: types.Job): vscode.Uri {
    const path = `${organisation}/${job.job_id}/${job.name}.md`;
    // While the job runs, make every URI unique, so that opening the document again fetches the
    // log again. VS Code otherwise keeps showing the earlier contents.
    const query = job.status !== types.JobStatus.finished ? `time=${Date.now()}` : '';
    return vscode.Uri.from({ scheme: JOB_LOG_SCHEME, path, query });
}

/** Provides the contents of job log documents. Fetching a job log can take a long time, as the
 * requests are retried when Semaphore's servers fail. See `LazyDocumentProvider`. */
export class JobLogProvider extends LazyDocumentProvider {
    constructor() {
        super(JOB_LOG_SCHEME);
    }

    /** Fetches and renders the job log. Never rejects: a failure is rendered as an error text. */
    protected async fetch(uri: vscode.Uri): Promise<string> {
        const [organisation, jobId] = uri.path.split('/');

        try {
            const [description, logs] = await Promise.all([
                requests.getJobDescription(organisation, jobId),
                requests.getJobLogs(organisation, jobId),
            ]);
            return jobLogRender.renderJobLog(organisation, description, logs);
        } catch (err) {
            log().error(`Failed to get the job log of job ${jobId} in ${organisation}:`, err);
            return `Unable to get job logs for ${jobUrl(organisation, jobId)}. The following error was thrown: ${err}`;
        }
    }
}
