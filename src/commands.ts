import type { SimpleGit } from 'simple-git';
import * as vscode from 'vscode';

import * as apiKey from './api/apiKey';
import * as requests from './api/requests';
import { testFailureUri } from './testResults/testReportProvider';
import {
    JobTreeItem,
    PipelineTreeItem,
    TestCaseTreeItem,
    TestResultsTreeItem,
    WorkspaceDirectoryTreeItem,
} from './treeView/treeItems';
import { BRANCH_VIEW_ID, TAGS_VIEW_ID, TreeViews } from './treeView/treeViews';
import { log, showErrorWithLog } from './util/log';
import { openJobLog, openReadonlyDocument, openTestReport } from './util/openDocument';
import { BranchSelection } from './workspace/branchSelection';

/** The quick pick entry that goes back to showing the checked out branch. */
const CURRENT_BRANCH = 'Current branch';

/** Registers the extension's commands. */
export function registerCommands(
    treeViews: TreeViews,
    branchSelection: BranchSelection,
): vscode.Disposable[] {
    const register = vscode.commands.registerCommand;

    return [
        register('semaphore-ci.setApiKey', () => setApiKey(treeViews)),
        register('semaphore-ci.refreshTree', () => treeViews.refresh()),
        register('semaphore-ci.refreshBranchTree', () => treeViews.refresh(BRANCH_VIEW_ID)),
        register('semaphore-ci.refreshTagsTree', () => treeViews.refresh(TAGS_VIEW_ID)),

        register(
            'semaphore-ci.pickBranch',
            treeItemCommand('Pick branch', (item: WorkspaceDirectoryTreeItem) =>
                pickBranch(item, branchSelection),
            ),
        ),
        register('semaphore-ci.openLogs', treeItemCommand('Open job logs', openJobLogs)),
        register(
            'semaphore-ci.openTestReport',
            treeItemCommand('Open test report', openTestReportOfItem),
        ),
        register(
            'semaphore-ci.openTestFailure',
            treeItemCommand('Open test failure', openTestFailure),
        ),
        register(
            'semaphore-ci.stopJob',
            treeItemCommand('Stop job', (item: JobTreeItem) =>
                submitAndOfferRefresh(
                    treeViews,
                    `stop job ${item.job.name}`,
                    'Semaphore-ci: Stop job submitted',
                    () => requests.stopJob(item.parent.project.organisation, item.job.job_id),
                ),
            ),
        ),
        register(
            'semaphore-ci.rerunWorkflow',
            treeItemCommand('Rerun pipeline', (item: PipelineTreeItem) =>
                submitAndOfferRefresh(
                    treeViews,
                    'rerun the workflow',
                    'Semaphore-ci: Rerun submitted',
                    () => requests.rerunWorkflow(item.project.organisation, item.pipeline.wf_id),
                ),
            ),
        ),
    ];
}

/** Wraps a command that is run from a tree item. VS Code sometimes calls such a command without
 * the tree item, which is a VS Code bug. Such calls are ignored. */
function treeItemCommand<T>(
    buttonName: string,
    run: (item: T) => Promise<void>,
): (item: T | undefined) => Promise<void> {
    return async (item) => {
        if (!item) {
            log().warn(
                `${buttonName} button pressed, but the element passed is undefined. This is a VS Code bug. Ignoring button press.`,
            );
            return;
        }
        await run(item);
    };
}

async function setApiKey(treeViews: TreeViews) {
    const apiKeyQuery = await vscode.window.showInputBox({
        placeHolder: 'API Key',
        prompt: 'Semaphore CI API key. Get from https://me.semaphoreci.com/account',
        password: true,
        ignoreFocusOut: true,
    });

    // The user canceled the input box. Keep the current API key.
    if (apiKeyQuery === undefined) {
        return;
    }

    await apiKey.setApiKey(apiKeyQuery);

    // The tree views depend on the API key: recreating them shows the new data when a key was set,
    // and disposes the stale views when the key was unset (in which case the welcome screens are
    // shown again).
    await treeViews.recreateAll();
}

async function pickBranch(
    workspaceElement: WorkspaceDirectoryTreeItem,
    branchSelection: BranchSelection,
) {
    const chosenBranch = await vscode.window.showQuickPick(
        getAvailableBranches(workspaceElement.gitRepo),
        { canPickMany: false },
    );

    // User canceled out of the dialog
    if (chosenBranch === undefined) {
        return;
    }

    branchSelection.set(
        workspaceElement.workspaceFolder.name,
        chosenBranch === CURRENT_BRANCH ? null : chosenBranch,
    );
    await workspaceElement.provider.refreshNow();
}

/**
 * Gets the available branches, both local and remote.
 * @returns List of available branches, plus a special value "Current branch".
 */
async function getAvailableBranches(gitRepo: SimpleGit): Promise<string[]> {
    const branches = await gitRepo.branch(['--all']);

    // Remove the `remote/origin/` prefix from remote branches
    const rewriteRegex = /^remotes\/[^/]+\//;
    const allBranches = branches.all.map((branch) => branch.replace(rewriteRegex, ''));

    return [CURRENT_BRANCH, ...new Set(allBranches)];
}

async function openJobLogs(jobElement: JobTreeItem) {
    await openJobLog(jobElement.parent.project.organisation, jobElement.job);
}

async function openTestReportOfItem(element: TestResultsTreeItem) {
    await openTestReport(element.target);
}

async function openTestFailure(element: TestCaseTreeItem) {
    const uri = testFailureUri(element.target, element.failure.test);
    await openReadonlyDocument(uri, `test failure of ${element.failure.test.name}`);
}

/** Submit a change to Semaphore, then offer to refresh the tree views to show its effect. */
async function submitAndOfferRefresh(
    treeViews: TreeViews,
    description: string,
    submittedMessage: string,
    submit: () => Promise<void>,
) {
    try {
        await submit();
    } catch (e) {
        log().error(`Failed to ${description}:`, e);
        showErrorWithLog(`Semaphore CI: failed to ${description}.`);
        return;
    }

    const buttonPressed = await vscode.window.showInformationMessage(submittedMessage, 'refresh');
    if (buttonPressed) {
        treeViews.refresh();
    }
}
