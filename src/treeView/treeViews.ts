import * as vscode from 'vscode';

import * as apiKey from '../api/apiKey';
import * as requests from '../api/requests';
import * as types from '../api/types';
import { log } from '../util/log';
import { sleep } from '../util/sleep';
import { SemaphoreTreeItem } from './treeItems';
import { SemaphoreTreeProvider } from './treeProvider';

/** The view ids, as declared in package.json. */
export const BRANCH_VIEW_ID = 'semaphore-ci-current-branch';
export const TAGS_VIEW_ID = 'semaphore-ci-tags';

/** How often to check whether automatic refreshing was turned back on, while it is off. */
const AUTOREFRESH_DISABLED_POLL_MS = 10_000;

export type ProviderFactory = (
    projects: Map<types.Organisation, types.Project[]>,
) => SemaphoreTreeProvider;

/** A live tree view together with its data provider and the means to stop its refresh loop. */
interface TreeViewRegistration {
    provider: SemaphoreTreeProvider;
    view: vscode.TreeView<SemaphoreTreeItem>;
    cancellation: vscode.CancellationTokenSource;
}

/** Creates the tree views, keeps them refreshing, and recreates them when the API key or the
 * configured organisations change. */
export class TreeViews implements vscode.Disposable {
    /** The live tree views, keyed by their view id. Recreating a tree view replaces the entry for
     * its id, disposing the previous one. */
    private readonly registrations = new Map<string, TreeViewRegistration>();

    /** Counts the calls to `create` per view id. Creating a tree view waits on network requests,
     * so a newer call can start before an older one finishes. An older call that sees the count
     * change gives up, so that only the newest call creates the tree view. */
    private readonly generations = new Map<string, number>();

    constructor(private readonly factories: Record<string, ProviderFactory>) {}

    /** (Re)creates all tree views, for example after the API key or the organisations changed. */
    async recreateAll() {
        // Forget an earlier HTTP/401 error: it may have been caused by the old API key or
        // organisations. The requests made to create the tree views will show it again if the
        // problem remains.
        apiKey.markApiKeyIncorrect(false);

        await Promise.all(
            Object.entries(this.factories).map(([viewId, factory]) => this.create(viewId, factory)),
        );
    }

    /** Refresh one tree view, or all of them when no view id is given. */
    refresh(viewId?: string) {
        for (const [id, registration] of this.registrations) {
            if (viewId === undefined || id === viewId) {
                registration.provider.refreshNow();
            }
        }
    }

    dispose() {
        for (const viewId of Array.from(this.registrations.keys())) {
            this.disposeView(viewId);
        }
    }

    /** Creates a tree view together with its data provider. Creates nothing when the extension is
     * not configured enough to show a tree: when there are no organisations configured, or when
     * the API key is not set. Also creates nothing when the creation failed, or when a newer call
     * for the same view id overtook this one. */
    private async create(viewId: string, createProvider: ProviderFactory): Promise<void> {
        const generation = (this.generations.get(viewId) ?? 0) + 1;
        this.generations.set(viewId, generation);
        const isOutdated = () => this.generations.get(viewId) !== generation;

        // Dispose the previously created tree view for this id, if any. Whether a tree view is
        // created at all depends on the configuration and the API key, both of which may have
        // changed since the last time this function ran.
        this.disposeView(viewId);

        const organisations: string[] =
            vscode.workspace.getConfiguration('semaphore-ci').organisations;
        if (organisations.length === 0) {
            return;
        }

        // Don't start requesting things if the API key is not set.
        const apiKeySet = await apiKey.isApiKeySet();
        if (!apiKeySet || isOutdated()) {
            return;
        }

        let projects: Map<types.Organisation, types.Project[]>;
        try {
            projects = await requests.getProjects(organisations);
        } catch (error) {
            log().error(
                `Could not get the projects of organisations ${organisations.join(', ')}:`,
                error,
            );
            return;
        }

        if (isOutdated()) {
            return;
        }

        const provider = createProvider(projects);
        const view = vscode.window.createTreeView(viewId, { treeDataProvider: provider });
        provider.attachView(view);

        // Stops the refresh loop when the tree view is recreated or the extension is deactivated.
        const cancellation = new vscode.CancellationTokenSource();
        this.registrations.set(viewId, { provider, view, cancellation });

        refreshLoop(provider, cancellation.token);
    }

    /** Disposes the tree view registered for the given id, if any, and stops its refresh loop. */
    private disposeView(viewId: string) {
        const registration = this.registrations.get(viewId);
        if (!registration) {
            return;
        }

        this.registrations.delete(viewId);
        registration.cancellation.cancel();
        registration.cancellation.dispose();
        registration.view.dispose();
    }
}

/** Refreshes the tree every `semaphore-ci.autorefreshDelay` milliseconds, until cancelled. */
async function refreshLoop(
    provider: SemaphoreTreeProvider,
    cancellation: vscode.CancellationToken,
) {
    while (!cancellation.isCancellationRequested) {
        // Read on every iteration, so that a change of the setting takes effect without a reload.
        const delay: number = vscode.workspace.getConfiguration('semaphore-ci').autorefreshDelay;

        if (!(delay > 0)) {
            await sleep(AUTOREFRESH_DISABLED_POLL_MS);
            continue;
        }

        await sleep(delay);
        if (cancellation.isCancellationRequested) {
            return;
        }

        // Only refresh when the tree is not already refreshing. Otherwise this call would start a
        // second refresh next to the existing one. If that happens every time, refreshes pile up
        // when Semaphore is slow to answer.
        provider.refreshIfIdle();
    }
}
