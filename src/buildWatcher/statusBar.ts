import * as vscode from 'vscode';

import * as types from '../api/types';
import { formatPipelineTimeperiod } from '../util/time';

/** The command that opens the Semaphore CI view container in the activity bar. */
const OPEN_VIEW_COMMAND = 'workbench.view.extension.semaphore-ci';

/** The Semaphore logo, contributed as an icon in package.json. It tells the status bar item apart
 * from the git branch item next to it. See `scripts/build-icon-font.py`. */
const LOGO = '$(semaphore-ci-logo)';

/** What the status bar shows for a workspace folder. */
export type FolderBuildStatus = {
    /** Only set when there are several workspace folders, to tell their items apart in the
     * tooltip. */
    folderName: string | undefined;
    branch: string;
    /** Whether the branch was picked with the "Switch branch" button. */
    branchPicked: boolean;
    /** The latest pipeline of the branch, if it has any. */
    pipeline: types.Pipeline | undefined;
};

export type StatusBarContent = {
    text: string;
    tooltip: string;
    failed: boolean;
};

/** The text and tooltip of the status bar item of a workspace folder. The tooltip is markdown. */
export function statusBarContent(status: FolderBuildStatus): StatusBarContent {
    const { pipeline } = status;
    const [icon, description] = describe(pipeline);

    const branchLine = status.branchPicked
        ? `Branch \`${status.branch}\`, picked in the Semaphore CI view`
        : `Branch \`${status.branch}\``;
    const lines = [`**Semaphore CI**: ${description}`, branchLine];
    if (status.folderName) {
        lines.splice(1, 0, `Workspace folder \`${status.folderName}\``);
    }
    if (pipeline) {
        lines.push(escapeMarkdown(pipeline.commit_message.split('\n')[0]));
        lines.push(formatPipelineTimeperiod(pipeline));
    }

    return {
        text: `${LOGO} ${icon}`,
        tooltip: lines.join('\n\n'),
        failed:
            pipeline?.state === types.PipelineState.done &&
            pipeline.result === types.PipelineResult.failed,
    };
}

/** The codicon and a description of the state of a pipeline. */
function describe(pipeline: types.Pipeline | undefined): [string, string] {
    if (!pipeline) {
        return ['$(circle-outline)', 'no pipelines'];
    }
    if (pipeline.state !== types.PipelineState.done) {
        return ['$(sync~spin)', 'pipeline running'];
    }
    switch (pipeline.result) {
        case types.PipelineResult.passed:
            return ['$(pass)', 'pipeline passed'];
        case types.PipelineResult.failed:
            return ['$(error)', 'pipeline failed'];
        case types.PipelineResult.stopped:
            return ['$(circle-slash)', 'pipeline stopped'];
        default:
            return ['$(circle-slash)', 'pipeline canceled'];
    }
}

function escapeMarkdown(text: string): string {
    return text.replace(/[\\`*_{}[\]()#+\-.!|<>]/g, '\\$&');
}

/** The status bar items of the build watcher: one per workspace folder that belongs to a
 * Semaphore project. Users can hide them through the status bar's context menu. */
export class BuildStatusBar implements vscode.Disposable {
    /** Keyed by the URI of the workspace folder. */
    private readonly items = new Map<string, vscode.StatusBarItem>();

    /** Show the status of a workspace folder. */
    show(folderKey: string, status: FolderBuildStatus) {
        let item = this.items.get(folderKey);
        if (!item) {
            item = vscode.window.createStatusBarItem(
                `semaphore-ci.buildStatus.${folderKey}`,
                vscode.StatusBarAlignment.Left,
            );
            item.name = 'Semaphore CI build status';
            item.command = OPEN_VIEW_COMMAND;
            this.items.set(folderKey, item);
        }

        const content = statusBarContent(status);
        item.text = content.text;
        item.tooltip = new vscode.MarkdownString(content.tooltip);
        item.backgroundColor = content.failed
            ? new vscode.ThemeColor('statusBarItem.errorBackground')
            : undefined;
        item.show();
    }

    /** Remove the item of a workspace folder, if it has one. */
    remove(folderKey: string) {
        this.items.get(folderKey)?.dispose();
        this.items.delete(folderKey);
    }

    /** Remove the items of all workspace folders except the given ones. */
    retainOnly(folderKeys: Set<string>) {
        for (const key of Array.from(this.items.keys())) {
            if (!folderKeys.has(key)) {
                this.remove(key);
            }
        }
    }

    dispose() {
        this.retainOnly(new Set());
    }
}
