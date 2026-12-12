import Mocha from 'mocha';

/**
 * Mocha supports a single reporter only. This reporter combines the human readable spec
 * output on the console with Mocha's built-in xunit reporter, which writes JUnit XML for
 * Semaphore's test reports.
 *
 * Configured in .vscode-test.mjs, which passes the report path as the `output` reporter option.
 */
class SpecAndJUnitReporter extends Mocha.reporters.Spec {
    private readonly xunit: Mocha.reporters.XUnit;

    constructor(runner: Mocha.Runner, options: Mocha.MochaOptions) {
        super(runner, options);
        this.xunit = new Mocha.reporters.XUnit(runner, {
            reporterOptions: {
                ...options.reporterOptions,
                suiteName: 'VS Code extension tests',
            },
        });
    }

    /** Called by Mocha when the run ends. The xunit reporter closes its report file here. */
    done(failures: number, fn: (failures: number) => void): void {
        this.xunit.done(failures, fn);
    }
}

// Mocha loads a reporter given by path with `require` and uses the module itself as the class.
export = SpecAndJUnitReporter;
