import * as simpleGit from 'simple-git';
import * as vscode from 'vscode';

import * as apiKey from './semaphore/apiKey';
import * as branchTreeView from './semaphore/branchTreeView';
import * as tagsTreeView from './semaphore/tagsTreeView';
import * as jobLogRender from './semaphore/jobLogRender';
import * as requests from './semaphore/requests';
import * as treeView from './semaphore/treeView';
import * as types from './semaphore/types';

/** Creates the branch tree view from the configured organisations and API key. */
function createBranchTreeProvider(projects: Map<types.Organisation, types.Project[]>) {
    return new branchTreeView.SemaphoreBranchProvider(projects);
}

/** Creates the tags tree view from the configured organisations and API key. */
function createTagsTreeProvider(projects: Map<types.Organisation, types.Project[]>) {
    return new tagsTreeView.SemaphoreTagsProvider(projects);
}

// this method is called when the extension is activated, i.e. when the view is opened
export function activate(context: vscode.ExtensionContext) {
    let branchTreeProvider: treeView.SemaphoreTreeProvider | undefined;
    let tagsTreeProvider: treeView.SemaphoreTreeProvider | undefined;

    // Stops the refresh loops when the extension is deactivated.
    const refreshCancellation = new vscode.CancellationTokenSource();
    context.subscriptions.push({ dispose: () => refreshCancellation.cancel() });

    createTreeView(context, 'semaphore-ci-current-branch', createBranchTreeProvider)
        .then(provider => {
            branchTreeProvider = provider;

            if (provider) {
                refreshTreeLoop(provider, refreshCancellation.token);
            }
        });

    createTreeView(context, 'semaphore-ci-tags', createTagsTreeProvider)
        .then(provider => {
            tagsTreeProvider = provider;

            if (provider) {
                refreshTreeLoop(provider, refreshCancellation.token);
            }
        });

    // Get the API key to register that it is set. For now, nothing needs to be done with the key
    // itself. This will make sure that the right welcome screens are shown at the right time. The
    // semaphore-ci.initialized is set to indicate that it is known whether the API key is set.
    // Without this, the "Set API Key" welcome screen would flash on startup, even if the API key is
    // set.
    apiKey.getApiKey().then(() =>
        vscode.commands.executeCommand('setContext', 'semaphore-ci.initialized', true)
    );

    context.subscriptions.push(
        vscode.commands.registerCommand('semaphore-ci.pickBranch', pickBranch),
        vscode.commands.registerCommand('semaphore-ci.openLogs', openJobLogs),
        vscode.commands.registerCommand('semaphore-ci.rerunWorkflow', rerunWorkflow),
        vscode.commands.registerCommand('semaphore-ci.stopJob', stopJob),

        vscode.commands.registerCommand('semaphore-ci.refreshTree', () => {
            branchTreeProvider?.refreshNow();
            tagsTreeProvider?.refreshNow();
        }),

        vscode.commands.registerCommand('semaphore-ci.refreshBranchTree', () => {
            branchTreeProvider?.refreshNow();
        }),

        vscode.commands.registerCommand('semaphore-ci.refreshTagsTree', () => {
            tagsTreeProvider?.refreshNow();
        }),

        vscode.commands.registerCommand('semaphore-ci.setApiKey', async () => {
            const apiKeyQuery = await vscode.window.showInputBox({
                placeHolder: "API Key",
                prompt: "Semaphore CI API key. Get from https://me.semaphoreci.com/account",
            });

            // The user canceled the input box. Keep the current API key.
            if (apiKeyQuery === undefined) {
                return;
            }

            await apiKey.setApiKey(apiKeyQuery);

            const provider = await createTreeView(context, 'semaphore-ci-current-branch', createBranchTreeProvider);
            if (provider) {
                branchTreeProvider = provider;
            }
        }),

        vscode.workspace.registerTextDocumentContentProvider(
            "semaphore-ci-joblog",
            new JobLogProvider()
        )
    );
}

/** this method is called when the extension is deactivated */
export function deactivate() { }

/** Creates a tree view together with its data provider. Returns undefined when the extension is
 * not configured enough to show a tree: when there are no organisations configured, or when the
 * API key is not set. */
async function createTreeView(
    context: vscode.ExtensionContext,
    viewId: string,
    createProvider: (projects: Map<types.Organisation, types.Project[]>) => treeView.SemaphoreTreeProvider
): Promise<treeView.SemaphoreTreeProvider | undefined> {
    const organisations: string[] = vscode.workspace.getConfiguration("semaphore-ci").organisations;
    if (organisations.length === 0) {
        return;
    }

    // Don't start requesting things if the API key is not set.
    const apiKeySet = await apiKey.isApiKeySet();
    if (!apiKeySet) {
        return;
    }

    const projects = await requests.getProjects(organisations);
    const treeProvider = createProvider(projects);

    const view = vscode.window.createTreeView(viewId, {
        treeDataProvider: treeProvider
    });
    context.subscriptions.push(view);

    treeProvider.treeview = view;

    view.onDidExpandElement(event => treeProvider.onExpandElement(event));
    view.onDidCollapseElement(event => treeProvider.onCollapseElement(event));

    return treeProvider;
}

async function refreshTreeLoop(provider: treeView.SemaphoreTreeProvider, cancellation: vscode.CancellationToken) {
    while (!cancellation.isCancellationRequested) {
        const delay: number = vscode.workspace.getConfiguration("semaphore-ci").autorefreshDelay;

        if (!delay) {
            // Check the setting again in 10 seconds
            await sleep(10000);
            continue;
        }

        if (delay > 0) {
            await sleep(delay);
        }

        // Only refresh when the tree is not already refreshing. Otherwise this call would cancel
        // the existing refresh. If that happens every time, the refresh never actually finishes,
        // effectively causing it never to refresh at all.
        provider.refreshIfIdle();
    }
}

function sleep(milliseconds: number): Promise<void> {
    return new Promise(f => setTimeout(f, milliseconds));
}

async function pickBranch(workspaceElement: treeView.WorkspaceDirectoryTreeItem) {
    const gitRepo = workspaceElement.gitRepo;

    const chosenBranch = await vscode.window.showQuickPick(getAvailableBranches(gitRepo), { canPickMany: false });

    // User canceled out of the dialog
    if (chosenBranch === undefined) { return; }

    const selection = chosenBranch === "Current branch" ? null : chosenBranch;
    const provider = workspaceElement.provider;

    provider.selectedBranch[workspaceElement.workspaceFolder.name] = selection;
    vscode.commands.executeCommand("semaphore-ci.refreshTree");
}

/**
 * Gets the available branches, both local and remote.
 * @returns List of available branches, plus a special value "Current branch".
 */
async function getAvailableBranches(gitRepo: simpleGit.SimpleGit): Promise<string[]> {
    const branches = await gitRepo.branch(["--all"]);

    // Remove the `remote/origin/` prefix from remote branches
    const rewriteRegex = /^remotes\/[^/]+\//;
    const allBranches = branches.all.map(branch => branch.replace(rewriteRegex, ""));

    const uniqueBranches: Set<string> = new Set(allBranches);
    return ["Current branch", ...Array.from(uniqueBranches)];
}

async function openJobLogs(jobElement: treeView.JobTreeItem) {
    if (!jobElement) {
        console.warn("open job logs button pressed, but the element passed is undefined. This is a VS Code bug. Ignoring button press.");
        return;
    }

    const organisation = jobElement.parent.project.organisation;
    let uriParameter = '';

    // If the job is still running, add a time parameter, to make sure that re-opening the document
    // re-runs the request. VS Code otherwise caches the document, even when closing it in the
    // workspace.
    if (jobElement.job.status !== types.JobStatus.finished) {
        uriParameter = `?time=${Date.now()}`;
    }

    const uri = vscode.Uri.parse(
        `semaphore-ci-joblog:${organisation}/${jobElement.job.job_id}/${jobElement.job.name}.md${uriParameter}`
    );
    try {
        const doc = await vscode.workspace.openTextDocument(uri);
        await vscode.window.showTextDocument(doc, { preview: true });
    } catch (e) {
        vscode.window.showErrorMessage(`Failed to get job log for ${jobElement.job.name}. See the console for a detailed error message.`);
        console.error(e);
    }
}

async function stopJob(jobElement: treeView.JobTreeItem) {
    if (!jobElement) {
        console.warn("Stop job button pressed, but the element passed is undefined. This is a VS Code bug. Ignoring button press.");
        return;
    }

    const organisation = jobElement.parent.project.organisation;

    await requests.stopJob(organisation, jobElement.job.job_id);
    const buttonPressed = await vscode.window.showInformationMessage("Semaphore-ci: Stop job submitted", "refresh");
    if (buttonPressed) {
        vscode.commands.executeCommand("semaphore-ci.refreshTree");
    }
}

async function rerunWorkflow(pipelineElement: treeView.PipelineTreeItem) {
    if (!pipelineElement) {
        console.warn("Rerun pipeline button pressed, but the element passed is undefined. This is a VS Code bug. Ignoring button press.");
        return;
    }
    const organisation = pipelineElement.project.organisation;

    await requests.rerunWorkflow(organisation, pipelineElement.pipeline.wf_id);
    const buttonPressed = await vscode.window.showInformationMessage("Semaphore-ci: Rerun submitted", "refresh");
    if (buttonPressed) {
        vscode.commands.executeCommand("semaphore-ci.refreshTree");
    }
}

class JobLogProvider implements vscode.TextDocumentContentProvider {
    provideTextDocumentContent(uri: vscode.Uri, token: vscode.CancellationToken): vscode.ProviderResult<string> {
        const pathElements = uri.path.split('/');
        const organisation = pathElements[0];
        const jobId = pathElements[1];

        const promises: [Promise<types.JobDescription>, Promise<types.JobLog>] = [
            requests.getJobDescription(organisation, jobId),
            requests.getJobLogs(organisation, jobId),
        ];
        return Promise.all(promises).then(([description, logs]) => {
            if (token.isCancellationRequested) {
                return;
            }

            return jobLogRender.renderJobLog(organisation, description, logs);
        }).catch(err => {
            return `Unable to get job logs for https://${organisation}.semaphoreci.com/jobs/${jobId}. The following error was thrown: ${err}`;
        });
    }
}
