import * as vscode from 'vscode';

import * as types from '../api/types';
import { jobLogUri } from '../jobLogs/jobLogProvider';
import { TestReportTarget, testReportUri } from '../testResults/testReportProvider';
import { log, showErrorWithLog } from './log';

/** Open the log of a job. */
export async function openJobLog(organisation: types.Organisation, job: types.Job) {
    await openReadonlyDocument(jobLogUri(organisation, job), `job log for ${job.name}`);
}

/** Open the test report of a pipeline. */
export async function openTestReport(target: TestReportTarget) {
    await openReadonlyDocument(testReportUri(target), 'test report');
}

/** Open a document of one of the extension's content providers in a preview editor. */
export async function openReadonlyDocument(uri: vscode.Uri, description: string) {
    try {
        const doc = await vscode.workspace.openTextDocument(uri);
        await vscode.window.showTextDocument(doc, { preview: true });
    } catch (e) {
        log().error(`Failed to open the ${description}:`, e);
        showErrorWithLog(`Failed to open the ${description}.`);
    }
}
