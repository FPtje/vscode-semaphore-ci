import * as vscode from 'vscode';

/** How often to check whether automatic refreshing was turned back on, while it is off. */
export const AUTOREFRESH_DISABLED_POLL_MS = 10_000;

/** The `semaphore-ci.autorefreshDelay` setting in milliseconds, or `undefined` when automatic
 * refreshing is off. Read it on every refresh, so that a change takes effect without a reload. */
export function autorefreshDelay(): number | undefined {
    const delay: number = vscode.workspace.getConfiguration('semaphore-ci').autorefreshDelay;
    return delay > 0 ? delay : undefined;
}
