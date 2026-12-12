import * as path from 'path';
import Mocha from 'mocha';
import { glob } from 'glob';

/**
 * Where the JUnit XML report is written. Semaphore's `test-results publish` picks it up
 * from the repository root. Override with the MOCHA_FILE environment variable.
 */
const JUNIT_REPORT_FILE = process.env.MOCHA_FILE ?? path.resolve(__dirname, '../../../report.xml');

/**
 * Mocha supports a single reporter only. This reporter combines the human readable spec
 * output on the console with Mocha's built-in xunit reporter, which writes JUnit XML for
 * Semaphore's test reports.
 */
class SpecAndJUnitReporter extends Mocha.reporters.Spec {
    private readonly xunit: Mocha.reporters.XUnit;

    constructor(runner: Mocha.Runner, options: Mocha.MochaOptions) {
        super(runner, options);
        this.xunit = new Mocha.reporters.XUnit(runner, {
            reporterOptions: {
                output: JUNIT_REPORT_FILE,
                suiteName: 'VS Code extension tests',
            },
        });
    }

    /** Called by Mocha when the run ends. The xunit reporter closes its report file here. */
    done(failures: number, fn: (failures: number) => void): void {
        this.xunit.done(failures, fn);
    }
}

export function run(): Promise<void> {
    // The extension formats timestamps in the local timezone. Pin the timezone to UTC so
    // that tests asserting on formatted times are deterministic.
    process.env.TZ = 'UTC';

    // Create the mocha test
    const mocha = new Mocha({
        ui: 'tdd',
        color: true,
        reporter: SpecAndJUnitReporter,
    });

    const testsRoot = path.resolve(__dirname, '..');

    return new Promise((c, e) => {
        glob('**/**.test.js', { cwd: testsRoot })
            .then((files: string[]) => {
                files.forEach((f: string) => mocha.addFile(path.resolve(testsRoot, f)));

                try {
                    mocha.run((failures: number) => {
                        if (failures > 0) {
                            e(new Error(`${failures} tests failed.`));
                        } else {
                            c();
                        }
                    });
                } catch (err) {
                    console.error(err);
                    e(err);
                }
            })
            .catch((err: Error) => e(err));
    });
}
