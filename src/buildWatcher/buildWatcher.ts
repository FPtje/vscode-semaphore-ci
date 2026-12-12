import { simpleGit } from 'simple-git';
import * as vscode from 'vscode';

import * as requests from '../api/requests';
import { AUTOREFRESH_DISABLED_POLL_MS, autorefreshDelay } from '../util/autorefresh';
import { log } from '../util/log';
import { BranchSelection, folderBranch } from '../workspace/branchSelection';
import { findProjectOfRepo, ProjectsByOrganisation } from '../workspace/projectLookup';
import { finishedSince, PipelinesSnapshot, shouldNotify, takeSnapshot } from './buildStatus';
import { notificationSetting, notifyPipelineFinished } from './notify';
import { BuildStatusBar } from './statusBar';

/** Keeps an eye on the pipelines of the branch shown for each workspace folder: the checked out
 * branch, or the one picked with the "Switch branch" button. Shows the latest pipeline in the
 * status bar, and notifies when a pipeline finishes. Polls every
 * `semaphore-ci.autorefreshDelay` milliseconds, whether or not the Semaphore view is open. */
export class BuildWatcher implements vscode.Disposable {
    private projects: ProjectsByOrganisation | null = null;
    /** What the previous poll saw, keyed by the URI of the workspace folder. */
    private readonly snapshots = new Map<string, PipelinesSnapshot>();
    private readonly statusBar = new BuildStatusBar();
    private readonly disposables: vscode.Disposable[] = [];
    private disposed = false;

    /** Cuts the current wait between polls short, see `wakeUp`. */
    private interruptWait: (() => void) | undefined;
    private wakeUpRequested = false;

    /** @param onPipelinesChanged Called when a poll saw pipelines start or finish.
     * @param showPipeline Reveals a pipeline of a workspace folder in the Semaphore CI view. */
    constructor(
        private readonly branchSelection: BranchSelection,
        private readonly onPipelinesChanged: () => void,
        private readonly showPipeline: (
            folder: vscode.WorkspaceFolder,
            pipelineId: string,
        ) => Promise<void>,
    ) {
        this.disposables.push(
            this.statusBar,
            branchSelection.onDidChange(() => this.wakeUp()),
            vscode.workspace.onDidChangeWorkspaceFolders(() => this.wakeUp()),
        );
        this.loop();
    }

    /** Watch the workspace folders that belong to these projects. `null` stops watching. */
    setProjects(projects: ProjectsByOrganisation | null) {
        this.projects = projects;
        this.wakeUp();
    }

    dispose() {
        this.disposed = true;
        this.interruptWait?.();
        for (const disposable of this.disposables) {
            disposable.dispose();
        }
    }

    /** Poll now, rather than at the end of the current wait. */
    private wakeUp() {
        this.wakeUpRequested = true;
        this.interruptWait?.();
    }

    private async loop() {
        while (!this.disposed) {
            // Reset before polling: a wake up that comes in during the poll cuts the next wait
            // short, as the poll may have missed what the wake up was about.
            this.wakeUpRequested = false;

            const delay = autorefreshDelay();
            if (delay === undefined) {
                this.stopShowing();
                await this.wait(AUTOREFRESH_DISABLED_POLL_MS);
                continue;
            }

            try {
                await this.poll();
            } catch (error) {
                log().error('Failed to check the builds of the workspace folders:', error);
            }
            await this.wait(delay);
        }
    }

    /** Wait for the given time, or until `wakeUp` is called. Returns straight away when `wakeUp`
     * was called during the last poll. */
    private async wait(milliseconds: number) {
        if (this.wakeUpRequested || this.disposed) {
            return;
        }
        await new Promise<void>((resolve) => {
            const timeout = setTimeout(resolve, milliseconds);
            this.interruptWait = () => {
                clearTimeout(timeout);
                resolve();
            };
        });
        this.interruptWait = undefined;
    }

    /** Forget everything seen so far and remove the status bar items. */
    private stopShowing() {
        this.snapshots.clear();
        this.statusBar.retainOnly(new Set());
    }

    private async poll() {
        const projects = this.projects;
        if (projects === null) {
            this.stopShowing();
            return;
        }

        const folders = vscode.workspace.workspaceFolders ?? [];
        const keys = new Set(folders.map((folder) => folder.uri.toString()));
        this.statusBar.retainOnly(keys);
        for (const key of Array.from(this.snapshots.keys())) {
            if (!keys.has(key)) {
                this.snapshots.delete(key);
            }
        }

        const changed = await Promise.all(
            folders.map((folder) =>
                this.pollFolder(folder, projects, folders.length > 1).catch((error) => {
                    log().warn(`Failed to check the builds of ${folder.name}:`, error);
                    return false;
                }),
            ),
        );
        if (changed.some((c) => c)) {
            this.onPipelinesChanged();
        }
    }

    /** Check the pipelines of one workspace folder. Returns whether pipelines started or finished
     * since the previous poll. */
    private async pollFolder(
        folder: vscode.WorkspaceFolder,
        projects: ProjectsByOrganisation,
        showFolderName: boolean,
    ): Promise<boolean> {
        const key = folder.uri.toString();
        const forget = () => {
            this.statusBar.remove(key);
            this.snapshots.delete(key);
            return false;
        };

        const gitRepo = simpleGit(folder.uri.fsPath);
        const project = await findProjectOfRepo(gitRepo, projects);
        if (!project) {
            return forget();
        }

        const pickedBranch = this.branchSelection.get(folder.name);
        const branch = await folderBranch(gitRepo, pickedBranch);
        if (branch === '') {
            // Detached HEAD: there is no branch to show.
            return forget();
        }

        let pipelines;
        try {
            pipelines = await requests.getPipelines(
                project.organisation,
                project.project.metadata.id,
                branch,
            );
        } catch (error) {
            // Keep showing what the previous poll saw. The next poll will try again.
            log().warn(`Failed to get the pipelines of branch ${branch} of ${folder.name}:`, error);
            return false;
        }

        // Re-check after the request: the extension may have been deactivated meanwhile.
        if (this.disposed) {
            return false;
        }

        this.statusBar.show(key, {
            folderName: showFolderName ? folder.name : undefined,
            branch,
            branchPicked: pickedBranch !== undefined,
            pipeline: pipelines[0],
        });

        const previous = this.snapshots.get(key);
        const snapshot = takeSnapshot(branch, pipelines);
        this.snapshots.set(key, snapshot);

        const setting = notificationSetting();
        for (const pipeline of finishedSince(previous, branch, pipelines)) {
            if (shouldNotify(pipeline, setting)) {
                // Not awaited: the notification stays open until the user closes it.
                notifyPipelineFinished(branch, pipeline, () =>
                    this.showPipeline(folder, pipeline.ppl_id),
                );
            }
        }

        return previous !== undefined && !sameSnapshot(previous, snapshot);
    }
}

function sameSnapshot(a: PipelinesSnapshot, b: PipelinesSnapshot): boolean {
    if (a.branch !== b.branch || a.done.size !== b.done.size) {
        return false;
    }
    for (const [id, done] of a.done) {
        if (b.done.get(id) !== done) {
            return false;
        }
    }
    return true;
}
