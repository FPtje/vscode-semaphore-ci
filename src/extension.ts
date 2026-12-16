import * as vscode from 'vscode';

import * as apiKey from './api/apiKey';
import { watchSemConfig } from './api/semCli';
import { BuildWatcher } from './buildWatcher/buildWatcher';
import { registerCommands } from './commands';
import { JOB_LOG_SCHEME, JobLogProvider } from './jobLogs/jobLogProvider';
import { TEST_REPORT_SCHEME, TestReportProvider } from './testResults/testReportProvider';
import { SemaphoreBranchProvider } from './treeView/branchTreeProvider';
import { initResources } from './treeView/icons';
import { SemaphoreTagsProvider } from './treeView/tagsTreeProvider';
import { BRANCH_VIEW_ID, TAGS_VIEW_ID, TreeViews } from './treeView/treeViews';
import { log } from './util/log';
import { BranchSelection } from './workspace/branchSelection';

// this method is called when the extension is activated, i.e. when the view is opened
export async function activate(context: vscode.ExtensionContext) {
    context.subscriptions.push(log());
    initResources(context.extensionUri);

    // Starts using the secret storage straight away, so the commands below can use the API key.
    // The returned promise finishes once an API key from an older version has been migrated.
    const apiKeyInitialized = apiKey.initApiKey(context);

    const branchSelection = new BranchSelection();
    const treeViews = new TreeViews({
        [BRANCH_VIEW_ID]: (projects) => new SemaphoreBranchProvider(projects, branchSelection),
        [TAGS_VIEW_ID]: (projects) => new SemaphoreTagsProvider(projects),
    });
    // When the watcher sees pipelines start or finish, show that in the branch tree view as well,
    // rather than waiting for its next refresh.
    const buildWatcher = new BuildWatcher(
        branchSelection,
        () => treeViews.refreshIfVisible(BRANCH_VIEW_ID),
        (folder, pipelineId) => treeViews.revealPipeline(BRANCH_VIEW_ID, folder.uri, pipelineId),
    );
    const jobLogProvider = new JobLogProvider();
    const testReportProvider = new TestReportProvider();

    context.subscriptions.push(
        // Stops the refresh loops when the extension is deactivated.
        treeViews,
        branchSelection,
        buildWatcher,
        treeViews.onDidLoadProjects((projects) => buildWatcher.setProjects(projects)),
        ...registerCommands(treeViews, branchSelection),

        vscode.workspace.onDidChangeConfiguration((event) => {
            // Which projects the tree views show depends on the organisations. The refresh delay
            // needs no handling here: the refresh loop reads it again on every iteration.
            if (event.affectsConfiguration('semaphore-ci.organisations')) {
                treeViews.recreateAll();
            }
        }),
        // Organisations are guessed from the git remotes of the open folders.
        vscode.workspace.onDidChangeWorkspaceFolders(() => treeViews.recreateAll()),
        // The sem CLI's configuration holds organisations to try, and a token to use when no API
        // key is set.
        watchSemConfig(() => {
            apiKey.semConfigChanged();
            treeViews.recreateAll();
        }),

        jobLogProvider,
        vscode.workspace.registerTextDocumentContentProvider(JOB_LOG_SCHEME, jobLogProvider),
        testReportProvider,
        vscode.workspace.registerTextDocumentContentProvider(
            TEST_REPORT_SCHEME,
            testReportProvider,
        ),
    );

    await apiKeyInitialized;

    // Get the API key to register that it is set. For now, nothing needs to be done with the key
    // itself. This will make sure that the right welcome screens are shown at the right time. The
    // semaphore-ci.initialized is set to indicate that it is known whether the API key is set.
    // Without this, the "Set API Key" welcome screen would flash on startup, even if the API key is
    // set.
    await apiKey.getApiKey();
    vscode.commands.executeCommand('setContext', 'semaphore-ci.initialized', true);

    // Not awaited: creating the tree views waits on requests to Semaphore.
    treeViews.recreateAll();
}

/** this method is called when the extension is deactivated */
export function deactivate() {}
