import * as requests from './requests';
import { simpleGit, type SimpleGit } from 'simple-git';
import * as vscode from 'vscode';

import { log } from './log';
import * as testReportProvider from './testReportProvider';
import * as testReportRender from './testReportRender';
import * as testResults from './testResults';
import * as types from './types';

/** The most failed tests shown under a pipeline's test results. The report document shows all. */
const MAX_FAILED_TESTS_IN_TREE = 100;

/** Generic class for providing tree views */
export abstract class SemaphoreTreeProvider implements vscode.TreeDataProvider<SemaphoreTreeItem> {
    constructor(public readonly projects: Map<types.Organisation, types.Project[]>) {}

    // The branch selected for getting the branch tree view. When `null`, the current checked out
    // branch is chosen.
    public selectedBranch: { [workspaceName: string]: string | null } = {};
    /** Holds the tree of items. This variable is populated by `buildTree()` */
    protected tree: WorkspaceDirectoryTreeItem[] | null = null;
    public treeview: vscode.TreeView<SemaphoreTreeItem> | null = null;
    protected expandedPipelines: Set<string> = new Set();
    protected _onDidChangeTreeData: vscode.EventEmitter<void> = new vscode.EventEmitter<void>();

    onDidChangeTreeData?: vscode.Event<void> = this._onDidChangeTreeData.event;
    protected isRefreshing: boolean = true;

    /** Gather the data for the tree view and populate `this.tree`. Implemented by subclasses. */
    protected abstract buildTree(): Promise<void>;

    getTreeItem(element: SemaphoreTreeItem): vscode.TreeItem | Thenable<vscode.TreeItem> {
        return element;
    }

    getChildren(element?: SemaphoreTreeItem): vscode.ProviderResult<SemaphoreTreeItem[]> {
        if (!element && !this.tree) {
            // First population of the tree
            return this.buildTree().then(() => this.getChildren(element));
        }

        if (!element) {
            return this.tree;
        }

        if (element instanceof WorkspaceDirectoryTreeItem) {
            return element.children;
        }

        if (element instanceof PipelineTreeItem) {
            return this.getPipelineChildren(element);
        }

        if (element instanceof TestResultsTreeItem) {
            return this.getTestResultsChildren(element);
        }

        return this.getChildrenOfCustomItem(element);
    }

    /** Tree item types that are specific to a single provider, such as tag items. Providers that
     * have such item types should override this method to provide their children. */
    protected getChildrenOfCustomItem(
        _element: SemaphoreTreeItem,
    ): vscode.ProviderResult<SemaphoreTreeItem[]> {
        return [];
    }

    /** This case occurs when a pipeline is opened to see its details and buildTree has not
     * downloaded that part of the tree yet: the details are then requested on demand. */
    private async getPipelineChildren(element: PipelineTreeItem): Promise<SemaphoreTreeItem[]> {
        if (element.children.length === 0) {
            const children = await this.getPipelineDetails(element);
            element.children = children;
            return children;
        }
        return element.children;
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
            if (error instanceof requests.ArtifactsApiDisabledError) {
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
            this._onDidChangeTreeData.fire();
        }

        if (report === null) {
            return [
                new TestResultsMessageTreeItem(
                    'No test results published',
                    testReportProvider.TEST_RESULTS_SETUP_HELP,
                    {
                        title: 'Open documentation',
                        command: 'vscode.open',
                        arguments: [vscode.Uri.parse(testReportProvider.TEST_RESULTS_DOCS_URL)],
                    },
                ),
            ];
        }

        const failures = testReportRender.failedTests(report);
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
    public onExpandElement(event: vscode.TreeViewExpansionEvent<SemaphoreTreeItem>) {
        if (event.element instanceof PipelineTreeItem) {
            const pipelineId = event.element.pipeline.ppl_id;
            if (!this.expandedPipelines.has(pipelineId)) {
                this.expandedPipelines.add(pipelineId);
                this.buildTree().then(() => this._onDidChangeTreeData.fire());
            }
        }
    }

    /** Keep track of expanded and collapsed pipelines to optimize loading.
     *
     * NOTE: this event does NOT always get called. Notably it doesn't when the tree view is
     * refreshing.
     */
    public onCollapseElement(event: vscode.TreeViewExpansionEvent<SemaphoreTreeItem>) {
        if (event.element instanceof PipelineTreeItem) {
            this.expandedPipelines.delete(event.element.pipeline.ppl_id);
        }
    }

    /** Workaround for the expand/collapse events above not always firing: due to some race
     * condition with refreshing, those events do not always fire. This can lead to elements being
     * expanded without us knowing about it. With this we assume that a selected item is being
     * expanded. Details are always requested of selected pipelines.
     */
    protected trackSelectedPipelines() {
        if (!this.treeview) {
            return;
        }

        for (const selected of this.treeview.selection) {
            if (selected instanceof PipelineTreeItem) {
                this.expandedPipelines.add(selected.pipeline.ppl_id);
            }
        }
    }

    /**  Refresh immediately. Any ongoing refresh will be canceled
     */
    async refreshNow() {
        await this.buildTree();
        this._onDidChangeTreeData.fire();
    }

    /**  Refresh if not already refreshing. If a refresh is ongoing, that will finish instead
     */
    async refreshIfIdle() {
        if (!this.isRefreshing) {
            await this.refreshNow();
        }
    }

    async getWorkspaceFolders(): Promise<WorkspaceDirectoryTreeItem[]> {
        const workspaceFolders = vscode.workspace.workspaceFolders;
        if (!workspaceFolders || workspaceFolders.length === 0) {
            return [];
        }
        const res: WorkspaceDirectoryTreeItem[] = [];

        for (const workspaceFolder of workspaceFolders) {
            const gitRepo = simpleGit(workspaceFolder.uri.fsPath);
            const branch = await gitRepo.branchLocal();
            const selectedBranch: string | null | undefined =
                this.selectedBranch[workspaceFolder.name];
            const branchname = selectedBranch
                ? selectedBranch
                : branch.detached
                  ? ''
                  : branch.current;
            res.push(new WorkspaceDirectoryTreeItem(workspaceFolder, gitRepo, branchname, this));
        }

        return res;
    }

    async getPipelineDetails(element: PipelineTreeItem): Promise<SemaphoreTreeItem[]> {
        const organisation = element.project.organisation;

        const pipelineDetails = await requests.getPipelineDetails(
            organisation,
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

    /** Get the Semaphore project belonging to a workspace folder. It looks at
     * the remotes and tries to match them against a project. It returns the
     * first project that matches a remote.
     */
    async getProjectOfWorkspaceFolder(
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

/**
 *  Generic class for everything that's put in the tree view.
 */
export class SemaphoreTreeItem extends vscode.TreeItem {}

export class WorkspaceDirectoryTreeItem extends SemaphoreTreeItem {
    public children: SemaphoreTreeItem[] = [];

    constructor(
        public readonly workspaceFolder: vscode.WorkspaceFolder,
        public readonly gitRepo: SimpleGit,
        public readonly branch: string,
        public readonly provider: SemaphoreTreeProvider,
    ) {
        super(workspaceFolder.name, vscode.TreeItemCollapsibleState.Expanded);

        this.description = branch;
        this.contextValue = 'semaphoreWorkspaceDirectory';
    }
}

/** Shown when no suitable project is found for a workspace */
export class NoSuitableProjectTreeItem extends SemaphoreTreeItem {
    constructor() {
        super('No suitable Semaphore project found', vscode.TreeItemCollapsibleState.None);
    }
}

export class PipelineTreeItem extends SemaphoreTreeItem {
    public children: SemaphoreTreeItem[] = [];

    constructor(
        public readonly project: types.OrganisationProject,
        public readonly pipeline: types.Pipeline,
    ) {
        const formatted = types.formatPipelineTimeperiod(pipeline);

        super(formatted, vscode.TreeItemCollapsibleState.Collapsed);

        const commitMsgBeforeNewline = pipeline.commit_message.match('[^\n]*');
        this.description =
            commitMsgBeforeNewline !== null ? commitMsgBeforeNewline[0] : pipeline.commit_message;
        this.iconPath = stateAndResultToIcon(pipeline.state, pipeline.result);
        this.contextValue = 'semaphorePipeline';
    }
}

/** When a block has no jobs, show the status of the block */
export class BlockTreeItem extends SemaphoreTreeItem {
    constructor(public readonly block: types.Block) {
        super(block.name, vscode.TreeItemCollapsibleState.None);
        this.iconPath = blockToIcon(block);
    }
}

/** When a block has jobs, show the status of each individual job instead of the
 * entire block */
export class JobTreeItem extends SemaphoreTreeItem {
    constructor(
        public readonly parent: PipelineTreeItem,
        public readonly block: types.Block,
        public readonly job: types.Job,
    ) {
        super(job.name, vscode.TreeItemCollapsibleState.None);
        this.description = block.name;
        this.iconPath = jobToIcon(job);

        switch (job.status) {
            case types.JobStatus.finished: {
                this.contextValue = 'semaphoreJob';
                break;
            }
            default: {
                this.contextValue = 'semaphoreJobRunning';
            }
        }
    }
}

/** Shows the test results of a pipeline: a summary in its description, and the failed tests as
 * its children. */
export class TestResultsTreeItem extends SemaphoreTreeItem {
    public readonly target: testReportProvider.TestReportTarget;
    /** The report, once loaded. `null` when the pipeline has no test results. */
    public report: types.TestReport | null | undefined;

    constructor(public readonly parent: PipelineTreeItem) {
        super('Test results', vscode.TreeItemCollapsibleState.Collapsed);
        this.contextValue = 'semaphoreTestResults';
        this.iconPath = new vscode.ThemeIcon('beaker');

        const pipeline = parent.pipeline;
        this.target = {
            organisation: parent.project.organisation,
            workflowId: pipeline.wf_id,
            pipelineId: pipeline.ppl_id,
            running: pipeline.state !== types.PipelineState.done,
        };

        // When the report was loaded before, show it right away. Without this, every refresh of
        // the tree would reset the description.
        const cached = testResults.getCachedTestReport(pipeline.ppl_id);
        if (cached !== undefined) {
            this.setReport(cached);
        }
    }

    setReport(report: types.TestReport | null) {
        this.report = report;

        if (report === null) {
            this.description = 'none published';
            this.iconPath = new vscode.ThemeIcon('beaker');
            return;
        }

        const summary = testReportRender.totals(report);
        this.description = testReportRender.describeTotals(summary);
        this.iconPath = resource(
            summary.failed + summary.error > 0 ? 'status-error.svg' : 'status-ok.svg',
        );
    }
}

/** A failed test in the test results of a pipeline. Clicking it opens the failure. */
export class TestCaseTreeItem extends SemaphoreTreeItem {
    constructor(
        public readonly target: testReportProvider.TestReportTarget,
        public readonly failure: testReportRender.FailedTest,
    ) {
        super(failure.test.name, vscode.TreeItemCollapsibleState.None);
        this.description = failure.suiteName;
        this.iconPath = resource('status-error.svg');
        this.contextValue = 'semaphoreTestCase';

        const problem = failure.test.failure ?? failure.test.error;
        const tooltip = new vscode.MarkdownString();
        tooltip.appendText(failure.test.name);
        if (problem?.message) {
            tooltip.appendCodeblock(problem.message);
        }
        this.tooltip = tooltip;

        this.command = {
            title: 'Open test failure',
            command: 'semaphore-ci.openTestFailure',
            arguments: [this],
        };
    }
}

/** An informational message under a pipeline's test results, such as when there are none. */
export class TestResultsMessageTreeItem extends SemaphoreTreeItem {
    constructor(label: string, tooltip: string, command?: vscode.Command, description?: string) {
        super(label, vscode.TreeItemCollapsibleState.None);
        this.description = description;
        this.tooltip = tooltip;
        this.iconPath = new vscode.ThemeIcon('info');
        this.command = command;
    }
}

/** Icons for jobs that have not finished yet, keyed by their status. Finished jobs are handled
 * separately with `jobResultIcons`. */
const jobStatusIcons: Partial<Record<types.JobStatus, string>> = {
    [types.JobStatus.pending]: 'pending.svg',
    [types.JobStatus.queued]: 'queued.svg',
    [types.JobStatus.enqueued]: 'queued.svg',
    [types.JobStatus.running]: 'running.svg',
};

const jobResultIcons: Record<types.JobResult, string> = {
    [types.JobResult.passed]: 'status-ok.svg',
    [types.JobResult.failed]: 'status-error.svg',
    [types.JobResult.stopped]: 'status-stopped.svg',
};

/** Icons for blocks that have not been done yet, keyed by their state. Done blocks are handled
 * separately with `blockResultIcons`. */
const blockStateIcons: Partial<Record<types.BlockState, string>> = {
    [types.BlockState.waiting]: 'queued.svg',
    [types.BlockState.running]: 'running.svg',
    [types.BlockState.stopping]: 'stopping.svg',
};

const blockResultIcons: Record<types.BlockResult, string> = {
    [types.BlockResult.passed]: 'status-ok.svg',
    [types.BlockResult.failed]: 'status-error.svg',
    [types.BlockResult.stopped]: 'status-stopped.svg',
    // TODO: Canceled icon?
    [types.BlockResult.canceled]: 'status-stopped.svg',
};

/** Icons for pipelines that are not done yet, keyed by their state. Done pipelines are handled
 * separately with `pipelineResultIcons`. */
const pipelineStateIcons: Partial<Record<types.PipelineState, string>> = {
    [types.PipelineState.pending]: 'pending.svg',
    [types.PipelineState.queuing]: 'queued.svg',
    [types.PipelineState.initializing]: 'queued.svg',
    [types.PipelineState.running]: 'running.svg',
    [types.PipelineState.stopping]: 'stopping.svg',
};

const pipelineResultIcons: Record<types.PipelineResult, string> = {
    [types.PipelineResult.passed]: 'status-ok.svg',
    [types.PipelineResult.failed]: 'status-error.svg',
    [types.PipelineResult.stopped]: 'status-stopped.svg',
    // TODO: Canceled icon?
    [types.PipelineResult.canceled]: 'status-stopped.svg',
};

/** Job status/result to icon */
function jobToIcon(job: types.Job): vscode.IconPath {
    const errorDescription = `job icon for job state ${job.status}/${job.result}`;

    if (job.status === types.JobStatus.finished) {
        return iconOrFallback(jobResultIcons[job.result], errorDescription);
    }

    return iconOrFallback(jobStatusIcons[job.status], errorDescription);
}

/** Use the block state and result to produce an icon */
function blockToIcon(block: types.Block): vscode.IconPath {
    const errorDescription = `block icon for block state ${block.state}/${block.result}`;

    if (block.state !== types.BlockState.done) {
        return iconOrFallback(blockStateIcons[block.state], errorDescription);
    }

    // A done block without a result is an error.
    if (!block.result) {
        return resource('status-error.svg');
    }

    // A passed block may also have been skipped.
    if (block.result === types.BlockResult.passed && block.result_reason === 'skipped') {
        return resource('status-skipped.svg');
    }

    return iconOrFallback(blockResultIcons[block.result], errorDescription);
}

/** Pipeline status icon from state and result */
function stateAndResultToIcon(
    state: types.PipelineState,
    result: types.PipelineResult | undefined,
): vscode.IconPath {
    const errorDescription = `pipeline icon for pipeline state ${state}/${result}`;

    if (state !== types.PipelineState.done) {
        return iconOrFallback(pipelineStateIcons[state], errorDescription);
    }

    // A done pipeline without a result is an error.
    if (!result) {
        return resource('status-error.svg');
    }

    return iconOrFallback(pipelineResultIcons[result], errorDescription);
}

/** Resolve an icon name to an icon path. When no icon could be determined, show an error and fall
 * back to the pending icon. */
function iconOrFallback(iconName: string | undefined, errorDescription: string): vscode.IconPath {
    if (!iconName) {
        vscode.window.showErrorMessage(`Could not generate ${errorDescription}`);
        iconName = 'pending.svg';
    }

    return resource(iconName);
}

/** The root of the installed extension, the folder holding the `resources` folder. */
let extensionUri: vscode.Uri | undefined;

/** Tell this module where the extension is installed, so it can find its icons. Must be called on
 * activation, before any tree items are created. */
export function initResources(uri: vscode.Uri) {
    extensionUri = uri;
}

/** Helper function to define an icon path */
function resource(iconName: string): vscode.IconPath {
    if (!extensionUri) {
        throw new Error('Tree items are created before initResources was called.');
    }

    return {
        light: vscode.Uri.joinPath(extensionUri, 'resources', 'light', iconName),
        dark: vscode.Uri.joinPath(extensionUri, 'resources', 'dark', iconName),
    };
}
