import type { SimpleGit } from 'simple-git';
import * as vscode from 'vscode';

import * as types from '../api/types';
import { describeTotals, FailedTest, hasFailures, totals } from '../testResults/testReport';
import type { TestReportTarget } from '../testResults/testReportProvider';
import { getCachedTestReport } from '../testResults/testResults';
import { formatPipelineTimeperiod } from '../util/time';
import { blockIcon, jobIcon, pipelineIcon, resource } from './icons';
import type { SemaphoreTreeProvider } from './treeProvider';

/** Generic class for everything that's put in the tree view. */
export class SemaphoreTreeItem extends vscode.TreeItem {}

/** A workspace folder: the root items of the tree views. */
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

/** Represents a tag in the tags tree view */
export class TagTreeItem extends SemaphoreTreeItem {
    public children: PipelineTreeItem[] = [];

    constructor(
        public readonly project: types.OrganisationProject,
        public readonly tagReference: types.TagReference,
    ) {
        super(tagReference.tagName, vscode.TreeItemCollapsibleState.Collapsed);
    }
}

export class PipelineTreeItem extends SemaphoreTreeItem {
    /** Only loaded once the pipeline is expanded, see `SemaphoreTreeProvider`. */
    public children: SemaphoreTreeItem[] = [];

    constructor(
        public readonly project: types.OrganisationProject,
        public readonly pipeline: types.Pipeline,
    ) {
        super(formatPipelineTimeperiod(pipeline), vscode.TreeItemCollapsibleState.Collapsed);

        this.description = pipeline.commit_message.split('\n')[0];
        this.iconPath = pipelineIcon(pipeline);
        this.contextValue = 'semaphorePipeline';
    }
}

/** When a block has no jobs, show the status of the block */
export class BlockTreeItem extends SemaphoreTreeItem {
    constructor(public readonly block: types.Block) {
        super(block.name, vscode.TreeItemCollapsibleState.None);
        this.iconPath = blockIcon(block);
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
        this.iconPath = jobIcon(job);
        this.contextValue =
            job.status === types.JobStatus.finished ? 'semaphoreJob' : 'semaphoreJobRunning';
    }
}

/** Shows the test results of a pipeline: a summary in its description, and the failed tests as
 * its children. */
export class TestResultsTreeItem extends SemaphoreTreeItem {
    public readonly target: TestReportTarget;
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
        const cached = getCachedTestReport(pipeline.ppl_id);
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

        const summary = totals(report);
        this.description = describeTotals(summary);
        this.iconPath = resource(hasFailures(summary) ? 'status-error.svg' : 'status-ok.svg');
    }
}

/** A failed test in the test results of a pipeline. Clicking it opens the failure. */
export class TestCaseTreeItem extends SemaphoreTreeItem {
    constructor(
        public readonly target: TestReportTarget,
        public readonly failure: FailedTest,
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
