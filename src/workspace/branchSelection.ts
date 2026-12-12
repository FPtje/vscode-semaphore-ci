import type { SimpleGit } from 'simple-git';
import * as vscode from 'vscode';

/** The branches picked with the "Switch branch" button, keyed by workspace folder name. A folder
 * without a picked branch follows its checked out branch. Shared by the branch tree view, the
 * status bar and the build notifications, so that they all show the same branch. */
export class BranchSelection implements vscode.Disposable {
    private readonly selected = new Map<string, string>();
    private readonly changeEmitter = new vscode.EventEmitter<string>();

    /** Fires with the name of the workspace folder whose selected branch changed. */
    readonly onDidChange = this.changeEmitter.event;

    /** The branch picked for a workspace folder, if any. */
    get(workspaceFolderName: string): string | undefined {
        return this.selected.get(workspaceFolderName);
    }

    /** Pick a branch for a workspace folder. `null` goes back to the checked out branch. */
    set(workspaceFolderName: string, branch: string | null) {
        if (branch === null) {
            this.selected.delete(workspaceFolderName);
        } else {
            this.selected.set(workspaceFolderName, branch);
        }
        this.changeEmitter.fire(workspaceFolderName);
    }

    dispose() {
        this.changeEmitter.dispose();
    }
}

/** The branch shown for a workspace folder: the picked branch, or else the checked out branch.
 * Gives an empty string when the checked out HEAD is detached. */
export async function folderBranch(
    gitRepo: SimpleGit,
    pickedBranch: string | undefined,
): Promise<string> {
    if (pickedBranch !== undefined) {
        return pickedBranch;
    }
    const local = await gitRepo.branchLocal();
    return local.detached ? '' : local.current;
}
