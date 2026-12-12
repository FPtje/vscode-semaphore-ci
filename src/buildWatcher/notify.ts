import * as vscode from 'vscode';

import * as requests from '../api/requests';
import * as types from '../api/types';
import { log, showErrorWithLog } from '../util/log';
import { openJobLog, openTestReport } from '../util/openDocument';
import { firstFailedJob, NotificationSetting } from './buildStatus';

const OPEN_TEST_REPORT = 'Open test report';
const OPEN_LOGS = 'Open logs';
const ONLY_FAILURES = 'Only show failures';
const DONT_SHOW_AGAIN = "Don't show again";

/** The `semaphore-ci.notifications` setting. */
export function notificationSetting(): NotificationSetting {
    return vscode.workspace
        .getConfiguration('semaphore-ci')
        .get<NotificationSetting>('notifications', 'failures');
}

/** Tell the user that a pipeline of a branch finished. Failures get a sticky error notification
 * with buttons to see what went wrong. Resolves once the notification is closed. */
export async function notifyPipelineFinished(
    project: types.OrganisationProject,
    branch: string,
    pipeline: types.Pipeline,
) {
    const commit = pipeline.commit_message.split('\n')[0];
    const failed = pipeline.result === types.PipelineResult.failed;

    const choice = failed
        ? await vscode.window.showErrorMessage(
              `Semaphore CI: the pipeline of ${branch} failed: ${commit}`,
              OPEN_TEST_REPORT,
              OPEN_LOGS,
              DONT_SHOW_AGAIN,
          )
        : await vscode.window.showInformationMessage(
              `Semaphore CI: the pipeline of ${branch} passed: ${commit}`,
              OPEN_TEST_REPORT,
              ONLY_FAILURES,
              DONT_SHOW_AGAIN,
          );

    switch (choice) {
        case OPEN_TEST_REPORT:
            await openTestReport({
                organisation: project.organisation,
                workflowId: pipeline.wf_id,
                pipelineId: pipeline.ppl_id,
                running: false,
            });
            break;
        case OPEN_LOGS:
            await openFirstFailedJobLog(project, pipeline);
            break;
        case ONLY_FAILURES:
            await setNotificationSetting('failures');
            break;
        case DONT_SHOW_AGAIN:
            await setNotificationSetting('off');
            break;
    }
}

/** Open the log of the first failed job of a pipeline. When no job failed, which happens when the
 * pipeline failed before any job ran, the test report is opened instead. */
async function openFirstFailedJobLog(project: types.OrganisationProject, pipeline: types.Pipeline) {
    let details: types.PipelineDetails;
    try {
        details = await requests.getPipelineDetails(project.organisation, pipeline.ppl_id);
    } catch (error) {
        log().error(`Failed to get the jobs of pipeline ${pipeline.ppl_id}:`, error);
        showErrorWithLog('Semaphore CI: failed to find the failed job.');
        return;
    }

    const job = firstFailedJob(details);
    if (job) {
        await openJobLog(project.organisation, job);
        return;
    }

    log().info(`Pipeline ${pipeline.ppl_id} has no failed job, opening its test report instead.`);
    await openTestReport({
        organisation: project.organisation,
        workflowId: pipeline.wf_id,
        pipelineId: pipeline.ppl_id,
        running: false,
    });
}

async function setNotificationSetting(value: NotificationSetting) {
    await vscode.workspace
        .getConfiguration('semaphore-ci')
        .update('notifications', value, vscode.ConfigurationTarget.Global);
}
