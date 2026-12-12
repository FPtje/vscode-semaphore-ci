import * as vscode from 'vscode';

/** The placeholder shown in a document while its contents are being fetched. */
const LOADING_TEXT = 'Loading...';

/** Contents fetched within this time are shown without first showing the placeholder. */
const QUICK_FETCH_MS = 100;

/** How long to wait for a document to open before giving up on signalling its change. */
const OPEN_WAIT_MS = 60_000;

function sleep(milliseconds: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

/** The state of the contents of one document. A pending entry is replaced by its own fetch only,
 * so that a fetch for a document that was closed (and maybe opened again) in the meantime does not
 * overwrite newer state. */
type DocumentEntry = { state: 'loading' } | { state: 'loaded'; content: string };

/** Provides read-only documents whose contents take a while to fetch, such as job logs. So that the
 * document opens straight away, the provider first returns a placeholder, then fetches the
 * contents in the background and signals a change of the document once they are in.
 *
 * Subclasses implement `fetch`. Closing a document forgets its contents, so that opening it again
 * fetches them again. */
export abstract class LazyDocumentProvider
    implements vscode.TextDocumentContentProvider, vscode.Disposable
{
    private readonly entries = new Map<string, DocumentEntry>();
    private readonly changeEmitter = new vscode.EventEmitter<vscode.Uri>();
    private readonly closeListener: vscode.Disposable;

    readonly onDidChange = this.changeEmitter.event;

    constructor(public readonly scheme: string) {
        this.closeListener = vscode.workspace.onDidCloseTextDocument((doc) => {
            if (doc.uri.scheme === scheme) {
                this.entries.delete(doc.uri.toString());
            }
        });
    }

    /** Fetch the contents of a document. Must not reject: render a failure as text instead. */
    protected abstract fetch(uri: vscode.Uri): Promise<string>;

    async provideTextDocumentContent(uri: vscode.Uri): Promise<string> {
        const key = uri.toString();
        const entry = this.entries.get(key);

        if (entry?.state === 'loaded') {
            return entry.content;
        }

        if (entry !== undefined) {
            return LOADING_TEXT;
        }

        const pending: DocumentEntry = { state: 'loading' };
        this.entries.set(key, pending);
        const fetched = this.fetch(uri).then((content) => {
            if (this.entries.get(key) === pending) {
                this.entries.set(key, { state: 'loaded', content });
            }
            return content;
        });

        // Contents that are quickly available (such as cached ones) are shown straight away,
        // without the placeholder.
        const quick = await Promise.race([fetched, sleep(QUICK_FETCH_MS).then(() => undefined)]);
        if (quick !== undefined) {
            return quick;
        }

        void fetched.then(() => {
            if (this.entries.get(key)?.state === 'loaded') {
                this.fireWhenOpen(uri);
            }
        });
        return LOADING_TEXT;
    }

    /** Signal that a document changed. VS Code ignores the signal for documents it has not
     * registered yet, which happens when the contents are fetched before the document finished
     * opening. In that case, signal once it is open. */
    private fireWhenOpen(uri: vscode.Uri) {
        const key = uri.toString();
        if (vscode.workspace.textDocuments.some((doc) => doc.uri.toString() === key)) {
            this.changeEmitter.fire(uri);
            return;
        }

        const listener = vscode.workspace.onDidOpenTextDocument((doc) => {
            if (doc.uri.toString() === key) {
                cleanUp();
                this.changeEmitter.fire(uri);
            }
        });
        // The document may never open, for example when opening it failed.
        const timeout = setTimeout(() => cleanUp(), OPEN_WAIT_MS);
        const cleanUp = () => {
            clearTimeout(timeout);
            listener.dispose();
        };
    }

    dispose() {
        this.closeListener.dispose();
        this.changeEmitter.dispose();
        this.entries.clear();
    }
}
