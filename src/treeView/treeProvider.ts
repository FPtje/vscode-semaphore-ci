import { simpleGit } from 'simple-git';
import * as vscode from 'vscode';

import { ArtifactsApiDisabledError } from '../api/artifacts';
import * as requests from '../api/requests';
import * as types from '../api/types';
import { failedTests } from '../testResults/testReport';
import * as testResults from '../testResults/testResults';
import { log } from '../util/log';
import {
    BlockTreeItem,
    JobTreeItem,
    NoSuitableProjectTreeItem,
    PipelineTreeItem,
    SemaphoreTreeItem,
    TagTreeItem,
    TestCaseTreeItem,
    TestResultsMessageTreeItem,
    TestResultsTreeItem,
    WorkspaceDirectoryTreeItem,
} from './treeItems';

/** The most failed tests shown under a pipeline's test results. The report document shows all. */
const MAX_FAILED_TESTS_IN_TREE = 100;

/** Generic class for providing tree views. The root items are the workspace folders. Subclasses
 * decide what is shown under the folders that belong to a Semaphore project. */
export abstract class SemaphoreTreeProvider implements vscode.TreeDataProvider<SemaphoreTreeItem> {
    /** The branch selected for a workspace folder, keyed by the folder's name. When not set, the
     * currently checked out branch is used. */
    private readonly selectedBranch = new Map<string, string>();
    /** Holds the tree of items. This variable is populated by `buildTree()` */
    private tree: WorkspaceDirectoryTreeItem[] | null = null;
    private treeview: vscode.TreeView<SemaphoreTreeItem> | null = null;
    private readonly expandedPipelines = new Set<string>();
    /** Starts out true, so that the refresh loop waits for the first population of the tree, which
     * happens once the view is shown. */
    private isRefreshing = true;
    private readonly changeEmitter = new vscode.EventEmitter<void>();

    readonly onDidChangeTreeData = this.changeEmitter.event;

    /** Shown next to the name of the workspace folders. When not set, the branch is shown. */
    protected readonly folderDescription: string | undefined = undefined;

    constructor(private readonly projects: Map<types.Organisation, types.Project[]>) {}

    /** The items shown under a workspace folder that belongs to the given project. */
    protected abstract getProjectItems(
        folder: WorkspaceDirectoryTreeItem,
        project: types.OrganisationProject,
    ): Promise<SemaphoreTreeItem[]>;

    /** Connect the provider to the view that shows it. */
    attachView(view: vscode.TreeView<SemaphoreTreeItem>) {
        this.treeview = view;
        view.onDidExpandElement((event) => this.onExpandElement(event));
        view.onDidCollapseElement((event) => this.onCollapseElement(event));
    }

    /** Show a different branch for a workspace folder. `null` shows the checked out branch. */
    async selectBranch(workspaceFolderName: string, branch: string | null) {
        if (branch === null) {
            this.selectedBranch.delete(workspaceFolderName);
        } else {
            this.selectedBranch.set(workspaceFolderName, branch);
        }
        await this.refreshNow();
    }

    /** Refresh immediately, even when a refresh is already ongoing. */
    async refreshNow() {
        await this.buildTree();
        this.changeEmitter.fire();
    }

    /** Refresh if not already refreshing. If a refresh is ongoing, that will finish instead */
    async refreshIfIdle() {
        if (!this.isRefreshing) {
            await this.refreshNow();
        }
    }

    getTreeItem(element: SemaphoreTreeItem): vscode.TreeItem {
        return element;
    }

    async getChildren(element?: SemaphoreTreeItem): Promise<SemaphoreTreeItem[]> {
        if (!element) {
            if (!this.tree) {
                // First population of the tree
                await this.buildTree();
            }
            return this.tree ?? [];
        }

        if (element instanceof WorkspaceDirectoryTreeItem || element instanceof TagTreeItem) {
            return element.children;
        }

        if (element instanceof PipelineTreeItem) {
            return this.getPipelineChildren(element);
        }

        if (element instanceof TestResultsTreeItem) {
            return this.getTestResultsChildren(element);
        }

        return [];
    }

    /** Gather the data for the tree view and populate `this.tree`. */
    private async buildTree() {
        this.isRefreshing = true;
        try {
            const folders = await this.getWorkspaceFolders();
            this.trackSelectedPipelines();

            await Promise.all(
                folders.map(async (folder) => {
                    const project = await this.getProjectOfWorkspaceFolder(folder);
                    folder.children = project
                        ? await this.getProjectItems(folder, project)
                        : [new NoSuitableProjectTreeItem()];
                }),
            );

            this.tree = folders;
        } finally {
            // Also after a failure: otherwise the refresh loop would never refresh again.
            this.isRefreshing = false;
        }
    }

    /** The pipelines of a project's branch. The details of the pipelines that are expanded in the
     * tree view are loaded too, the others are loaded on demand. */
    protected async getPipelineItems(
        project: types.OrganisationProject,
        branchName: string,
    ): Promise<PipelineTreeItem[]> {
        const pipelines = await requests.getPipelines(
            project.organisation,
            project.project.metadata.id,
            branchName,
        );
        const items = pipelines.map((pipeline) => new PipelineTreeItem(project, pipeline));

        await Promise.all(
            items
                .filter((item) => this.expandedPipelines.has(item.pipeline.ppl_id))
                .map(async (item) => {
                    item.children = await this.getPipelineDetails(item);
                }),
        );

        return items;
    }

    /** This case occurs when a pipeline is opened to see its details and buildTree has not
     * downloaded that part of the tree yet: the details are then requested on demand. */
    private async getPipelineChildren(element: PipelineTreeItem): Promise<SemaphoreTreeItem[]> {
        if (element.children.length === 0) {
            element.children = await this.getPipelineDetails(element);
        }
        return element.children;
    }

    private async getPipelineDetails(element: PipelineTreeItem): Promise<SemaphoreTreeItem[]> {
        const pipelineDetails = await requests.getPipelineDetails(
            element.project.organisation,
            element.pipeline.ppl_id,
        );

        const treeItems: SemaphoreTreeItem[] = [new TestResultsTreeItem(element)];
        for (const block of pipelineDetails.blocks) {
            if (block.jobs.length === 0) {
                treeItems.push(new BlockTreeItem(block));
                continue;
            }

            for (const job of block.jobs) {
                treeItems.push(new JobTreeItem(element, block, job));
            }
        }
        return treeItems;
    }

    /** The test results are only downloaded once their tree item is expanded, as that takes a
     * few requests per pipeline. */
    private async getTestResultsChildren(
        element: TestResultsTreeItem,
    ): Promise<SemaphoreTreeItem[]> {
        const target = element.target;
        const hadReport = element.report !== undefined;
        // The report document explains errors in more detail than fits in the tree.
        const openReport: vscode.Command = {
            title: 'Open test report',
            command: 'semaphore-ci.openTestReport',
            arguments: [element],
        };

        let report: types.TestReport | null;
        try {
            report = await testResults.getPipelineTestReport(
                target.organisation,
                target.workflowId,
                target.pipelineId,
            );
        } catch (error) {
            if (error instanceof ArtifactsApiDisabledError) {
                // Not logged: requests already stopped asking, but the tree still refreshes often.
                element.description = 'unavailable';
                return [
                    new TestResultsMessageTreeItem(
                        'Artifacts API not enabled',
                        `${error.message} The extension reads test results through the artifacts API.`,
                        openReport,
                        'ask Semaphore support to enable it',
                    ),
                ];
            }

            log().error(`Failed to get the test results of pipeline ${target.pipelineId}:`, error);
            return [
                new TestResultsMessageTreeItem(
                    'Could not load test results',
                    `${error}`,
                    openReport,
                    'click for details',
                ),
            ];
        }

        element.setReport(report);
        // The description and icon of the item itself change once the report is in. Items made
        // after this get the report from the cache straight away, so this fires only once.
        if (!hadReport) {
            this.changeEmitter.fire();
        }

        if (report === null) {
            return [
                new TestResultsMessageTreeItem(
                    'No test results published',
                    testResults.TEST_RESULTS_SETUP_HELP,
                    {
                        title: 'Open documentation',
                        command: 'vscode.open',
                        arguments: [vscode.Uri.parse(testResults.TEST_RESULTS_DOCS_URL)],
                    },
                ),
            ];
        }

        const failures = failedTests(report);
        const items: SemaphoreTreeItem[] = failures
            .slice(0, MAX_FAILED_TESTS_IN_TREE)
            .map((failure) => new TestCaseTreeItem(target, failure));

        if (failures.length > MAX_FAILED_TESTS_IN_TREE) {
            items.push(
                new TestResultsMessageTreeItem(
                    `${failures.length - MAX_FAILED_TESTS_IN_TREE} more failed tests`,
                    'Open the test report to see all failed tests.',
                    openReport,
                ),
            );
        }

        return items;
    }

    /** Keep track of expanded and collapsed pipelines to optimize loading
     *
     * NOTE: this event does NOT always get called. Notably it doesn't when the tree view is
     * refreshing.
     */
    private onExpandElement(event: vscode.TreeViewExpansionEvent<SemaphoreTreeItem>) {
        if (event.element instanceof PipelineTreeItem) {
            const pipelineId = event.element.pipeline.ppl_id;
            if (!this.expandedPipelines.has(pipelineId)) {
                this.expandedPipelines.add(pipelineId);
                this.refreshNow();
            }
        }
    }

    /** Keep track of expanded and collapsed pipelines to optimize loading.
     *
     * NOTE: this event does NOT always get called. Notably it doesn't when the tree view is
     * refreshing.
     */
    private onCollapseElement(event: vscode.TreeViewExpansionEvent<SemaphoreTreeItem>) {
        if (event.element instanceof PipelineTreeItem) {
            this.expandedPipelines.delete(event.element.pipeline.ppl_id);
        }
    }

    /** Workaround for the expand/collapse events above not always firing: due to some race
     * condition with refreshing, those events do not always fire. This can lead to elements being
     * expanded without us knowing about it. With this we assume that a selected item is being
     * expanded. Details are always requested of selected pipelines.
     */
    private trackSelectedPipelines() {
        for (const selected of this.treeview?.selection ?? []) {
            if (selected instanceof PipelineTreeItem) {
                this.expandedPipelines.add(selected.pipeline.ppl_id);
            }
        }
    }

    private async getWorkspaceFolders(): Promise<WorkspaceDirectoryTreeItem[]> {
        const workspaceFolders = vscode.workspace.workspaceFolders ?? [];

        return Promise.all(
            workspaceFolders.map(async (workspaceFolder) => {
                const gitRepo = simpleGit(workspaceFolder.uri.fsPath);
                let branch = this.selectedBranch.get(workspaceFolder.name);
                if (branch === undefined) {
                    const local = await gitRepo.branchLocal();
                    branch = local.detached ? '' : local.current;
                }
                const item = new WorkspaceDirectoryTreeItem(workspaceFolder, gitRepo, branch, this);
                if (this.folderDescription !== undefined) {
                    item.description = this.folderDescription;
                }
                return item;
            }),
        );
    }

    /** Get the Semaphore project belonging to a workspace folder. It looks at
     * the remotes and tries to match them against a project. It returns the
     * first project that matches a remote.
     */
    private async getProjectOfWorkspaceFolder(
        element: WorkspaceDirectoryTreeItem,
    ): Promise<types.OrganisationProject | null> {
        const isRepo = await element.gitRepo.checkIsRepo();
        if (!isRepo) {
            return null;
        }

        const remotes = await element.gitRepo.getRemotes(true);

        for (const remote of remotes) {
            const remoteUrl = remote.refs.fetch.toLowerCase();

            for (const [organisation, projects] of this.projects) {
                for (const project of projects) {
                    const owner = project.spec.repository.owner.toLowerCase();
                    const name = project.spec.repository.name.toLowerCase();

                    if (remoteUrl.includes(`${owner}/${name}`)) {
                        return { organisation, project };
                    }
                }
            }
        }

        return null;
    }
}
