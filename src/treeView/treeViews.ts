import * as vscode from 'vscode';

import * as apiKey from '../api/apiKey';
import { AUTOREFRESH_DISABLED_POLL_MS, autorefreshDelay } from '../util/autorefresh';
import { log } from '../util/log';
import { sleep } from '../util/sleep';
import { loadProjects, ProjectsByOrganisation } from '../workspace/projectLookup';
import { SemaphoreTreeItem } from './treeItems';
import { SemaphoreTreeProvider } from './treeProvider';

/** The view ids, as declared in package.json. */
export const BRANCH_VIEW_ID = 'semaphore-ci-current-branch';
export const TAGS_VIEW_ID = 'semaphore-ci-tags';

/** The command that opens the Semaphore CI view container in the activity bar. */
export const OPEN_VIEW_COMMAND = 'workbench.view.extension.semaphore-ci';

export type ProviderFactory = (projects: ProjectsByOrganisation) => SemaphoreTreeProvider;

/** A live tree view together with its data provider and the means to stop its refresh loop. */
interface TreeViewRegistration {
    provider: SemaphoreTreeProvider;
    view: vscode.TreeView<SemaphoreTreeItem>;
    cancellation: vscode.CancellationTokenSource;
}

/** Creates the tree views, keeps them refreshing, and recreates them when the API key or the
 * configured organisations change. */
export class TreeViews implements vscode.Disposable {
    /** The live tree views, keyed by their view id. */
    private readonly registrations = new Map<string, TreeViewRegistration>();

    /** Counts the calls to `recreateAll`. Creating the tree views waits on network requests, so a
     * newer call can start before an older one finishes. An older call that sees the count change
     * gives up, so that only the newest call creates the tree views. */
    private generation = 0;

    private readonly projectsEmitter = new vscode.EventEmitter<ProjectsByOrganisation | null>();

    /** Fires every time `recreateAll` loaded the projects of the configured organisations, with
     * `null` when the extension is not configured or the projects could not be loaded. */
    readonly onDidLoadProjects = this.projectsEmitter.event;

    constructor(private readonly factories: Record<string, ProviderFactory>) {}

    /** (Re)creates all tree views, for example after the API key or the organisations changed.
     * Creates no tree views when the extension is not configured enough to show a tree: when
     * there are no organisations configured, or when the API key is not set. Also creates none
     * when loading the projects failed. */
    async recreateAll() {
        const generation = ++this.generation;

        // Forget an earlier HTTP/401 error: it may have been caused by the old API key or
        // organisations. The requests made to create the tree views will show it again if the
        // problem remains.
        apiKey.markApiKeyIncorrect(false);

        // Whether tree views are created at all depends on the configuration and the API key,
        // both of which may have changed since the last time this function ran.
        this.disposeViews();

        const projects = await loadProjects();
        if (generation !== this.generation) {
            return;
        }

        this.projectsEmitter.fire(projects);
        if (projects === null) {
            return;
        }

        for (const [viewId, factory] of Object.entries(this.factories)) {
            this.create(viewId, factory, projects);
        }
    }

    /** Refresh one tree view, or all of them when no view id is given. */
    refresh(viewId?: string) {
        for (const [id, registration] of this.registrations) {
            if (viewId === undefined || id === viewId) {
                registration.provider.refreshNow();
            }
        }
    }

    /** Refresh a tree view if it is visible. Hidden tree views refresh once they are shown. */
    refreshIfVisible(viewId: string) {
        const registration = this.registrations.get(viewId);
        if (registration?.view.visible) {
            registration.provider.refreshIfIdle();
        }
    }

    /** Open the Semaphore CI view and reveal a pipeline of a workspace folder in one of its tree
     * views. When the tree view does not exist, because the extension is not configured, the view
     * just opens and shows its welcome screen. */
    async revealPipeline(viewId: string, folderUri: vscode.Uri, pipelineId: string) {
        await vscode.commands.executeCommand(OPEN_VIEW_COMMAND);

        const registration = this.registrations.get(viewId);
        if (registration && !(await registration.provider.revealPipeline(folderUri, pipelineId))) {
            log().info(`Pipeline ${pipelineId} is not shown in ${viewId}, so it was not revealed.`);
        }
    }

    dispose() {
        this.disposeViews();
        this.projectsEmitter.dispose();
    }

    /** Creates a tree view together with its data provider, and starts its refresh loop. */
    private create(
        viewId: string,
        createProvider: ProviderFactory,
        projects: ProjectsByOrganisation,
    ) {
        const provider = createProvider(projects);
        const view = vscode.window.createTreeView(viewId, { treeDataProvider: provider });
        provider.attachView(view);

        // The refresh loop skips refreshes while the view is hidden. Catch up as soon as it is
        // shown again, rather than showing stale data until the next refresh.
        view.onDidChangeVisibility((event) => {
            if (event.visible) {
                provider.refreshIfIdle();
            }
        });

        // Stops the refresh loop when the tree view is recreated or the extension is deactivated.
        const cancellation = new vscode.CancellationTokenSource();
        this.registrations.set(viewId, { provider, view, cancellation });

        refreshLoop(provider, view, cancellation.token);
    }

    /** Disposes all tree views and stops their refresh loops. */
    private disposeViews() {
        for (const registration of this.registrations.values()) {
            registration.cancellation.cancel();
            registration.cancellation.dispose();
            registration.view.dispose();
        }
        this.registrations.clear();
    }
}

/** Refreshes the tree every `semaphore-ci.autorefreshDelay` milliseconds, until cancelled. Hidden
 * tree views are not refreshed: nobody sees them. */
async function refreshLoop(
    provider: SemaphoreTreeProvider,
    view: vscode.TreeView<SemaphoreTreeItem>,
    cancellation: vscode.CancellationToken,
) {
    while (!cancellation.isCancellationRequested) {
        const delay = autorefreshDelay();
        if (delay === undefined) {
            await sleep(AUTOREFRESH_DISABLED_POLL_MS);
            continue;
        }

        await sleep(delay);
        if (cancellation.isCancellationRequested) {
            return;
        }
        if (!view.visible) {
            continue;
        }

        // Only refresh when the tree is not already refreshing. Otherwise this call would start a
        // second refresh next to the existing one. If that happens every time, refreshes pile up
        // when Semaphore is slow to answer.
        provider.refreshIfIdle();
    }
}
