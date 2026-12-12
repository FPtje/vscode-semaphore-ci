import * as vscode from 'vscode';

import * as types from '../api/types';
import { NotificationSetting } from './buildStatus';

const SHOW_DETAILS = 'Show details';

/** The `semaphore-ci.notifications` setting. */
export function notificationSetting(): NotificationSetting {
    return vscode.workspace
        .getConfiguration('semaphore-ci')
        .get<NotificationSetting>('notifications', 'failures');
}

/** Tell the user that a pipeline of a branch finished. A failure offers to reveal the pipeline in
 * the Semaphore CI view, which shows its test results and jobs. Resolves once the notification is
 * closed. */
export async function notifyPipelineFinished(
    branch: string,
    pipeline: types.Pipeline,
    showPipeline: () => Promise<void>,
) {
    const failed = pipeline.result === types.PipelineResult.failed;

    const choice = failed
        ? await vscode.window.showErrorMessage(`FAILED: Semaphore CI ${branch}`, SHOW_DETAILS)
        : await vscode.window.showInformationMessage(
              `PASSED: Semaphore CI ${branch}`,
              SHOW_DETAILS,
          );

    if (choice === SHOW_DETAILS) {
        await showPipeline();
    }
}
