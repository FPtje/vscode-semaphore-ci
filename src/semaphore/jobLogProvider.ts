import * as vscode from 'vscode';

import * as jobLogRender from './jobLogRender';
import { log } from './log';
import * as requests from './requests';

/** The URI scheme of job log documents. */
export const JOB_LOG_SCHEME = 'semaphore-ci-joblog';

/** The placeholder shown in a job log document while its contents are being fetched. */
const JOB_LOG_LOADING_TEXT = 'Loading...';

/** The state of the contents of one job log document. A pending entry is replaced by its own
 * fetch only, so that a fetch for a document that was closed (and maybe opened again) in the
 * meantime does not overwrite newer state. */
type JobLogEntry = { state: 'loading' } | { state: 'loaded'; content: string };

/** Provides the contents of job log documents. Fetching a job log can take a long time, as the
 * requests are retried when Semaphore's servers fail. So that the document opens straight away,
 * the provider first returns a placeholder, then fetches the log in the background and signals a
 * change of the document once the log (or an error) is in. */
export class JobLogProvider implements vscode.TextDocumentContentProvider, vscode.Disposable {
    private readonly entries = new Map<string, JobLogEntry>();
    private readonly changeEmitter = new vscode.EventEmitter<vscode.Uri>();
    private readonly closeListener: vscode.Disposable;

    readonly onDidChange = this.changeEmitter.event;

    constructor() {
        // Forgets the contents of closed documents, so they don't pile up in memory, and so that
        // opening the document again fetches the log again.
        this.closeListener = vscode.workspace.onDidCloseTextDocument((doc) => {
            if (doc.uri.scheme === JOB_LOG_SCHEME) {
                this.entries.delete(doc.uri.toString());
            }
        });
    }

    provideTextDocumentContent(uri: vscode.Uri): string {
        const key = uri.toString();
        const entry = this.entries.get(key);

        if (entry?.state === 'loaded') {
            return entry.content;
        }

        if (entry === undefined) {
            const pending: JobLogEntry = { state: 'loading' };
            this.entries.set(key, pending);
            void this.fetchJobLog(uri).then((content) => {
                if (this.entries.get(key) !== pending) {
                    return;
                }
                this.entries.set(key, { state: 'loaded', content });
                this.changeEmitter.fire(uri);
            });
        }

        return JOB_LOG_LOADING_TEXT;
    }

    /** Fetches and renders the job log. Never rejects: a failure is rendered as an error text. */
    private async fetchJobLog(uri: vscode.Uri): Promise<string> {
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

    dispose() {
        this.closeListener.dispose();
        this.changeEmitter.dispose();
        this.entries.clear();
    }
}
