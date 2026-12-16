import * as assert from 'assert';

import * as vscode from 'vscode';

/** All commands the extension contributes, registered during activation. */
const CONTRIBUTED_COMMANDS = [
    'semaphore-ci.setApiKey',
    'semaphore-ci.openLogs',
    'semaphore-ci.stopJob',
    'semaphore-ci.pickBranch',
    'semaphore-ci.rerunWorkflow',
    'semaphore-ci.refreshBranchTree',
    'semaphore-ci.refreshTagsTree',
];

suite('Extension activation', () => {
    test('Registers all contributed commands when activated', async () => {
        // Make sure no organisations are configured. The test profile has no API key, and the
        // sem CLI's configuration is not read in tests, so activation takes the "not configured"
        // path: no tree views are created and no API requests are made. This keeps the test
        // hermetic and independent of developer settings.
        await vscode.workspace
            .getConfiguration('semaphore-ci')
            .update('organisations', [], vscode.ConfigurationTarget.Global);

        const extension = vscode.extensions.getExtension('fptje.semaphoreci');
        assert.ok(extension, 'The extension under development was not found');

        await extension.activate();
        assert.ok(extension.isActive, 'The extension did not activate');

        const registeredCommands = await vscode.commands.getCommands(true);
        for (const command of CONTRIBUTED_COMMANDS) {
            assert.ok(
                registeredCommands.includes(command),
                `Expected command ${command} to be registered`,
            );
        }
    });
});
