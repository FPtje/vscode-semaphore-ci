// Configuration for `vscode-test` (@vscode/test-cli), which runs the tests inside a VS Code
// instance. Also read by the Extension Test Runner extension to run and debug tests from the
// Testing view. See https://code.visualstudio.com/api/working-with-extensions/testing-extension
import * as path from 'path';
import { fileURLToPath } from 'url';
import { defineConfig } from '@vscode/test-cli';

const root = path.dirname(fileURLToPath(import.meta.url));

/**
 * The Extension Test Runner passes its own `--reporter`, through which it reads the results.
 * Options in this config override command line options, so only set the reporter below when
 * none is given on the command line.
 */
const reporterFromCli = process.argv.some(
    (arg) => arg === '--reporter' || arg === '-R' || arg.startsWith('--reporter='),
);

export default defineConfig({
    // Compiled by `tsc` (`pnpm run compile`), which the `pretest` script runs.
    files: 'out/test/**/*.test.js',
    env: {
        // The extension formats timestamps in the local timezone. Pin the timezone to UTC so
        // that tests asserting on formatted times are deterministic.
        TZ: 'UTC',
    },
    mocha: {
        ui: 'tdd',
        // Mocha runs inside VS Code, so the reporter is passed as a module path. It prints the
        // spec output and writes a JUnit report that Semaphore publishes, see
        // .semaphore/semaphore.yml.
        ...(reporterFromCli
            ? {}
            : {
                  reporter: path.join(root, 'out/test/specAndJUnitReporter.js'),
                  reporterOptions: {
                      output: process.env.MOCHA_FILE ?? path.join(root, 'report.xml'),
                  },
              }),
    },
});
