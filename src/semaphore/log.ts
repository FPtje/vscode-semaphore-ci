import * as vscode from 'vscode';

let channel: vscode.LogOutputChannel | undefined;

/** The "Semaphore CI" log output channel, shown in the Output panel. Created on first use. The
 * extension disposes of it on deactivation through `context.subscriptions`. */
export function log(): vscode.LogOutputChannel {
    if (!channel) {
        channel = vscode.window.createOutputChannel('Semaphore CI', { log: true });
    }

    return channel;
}

/** Show an error notification with a button that opens the log. Use this for errors whose details
 * were written to the log. */
export async function showErrorWithLog(message: string): Promise<void> {
    const showLog = 'Show log';
    const choice = await vscode.window.showErrorMessage(message, showLog);
    if (choice === showLog) {
        log().show(true);
    }
}
