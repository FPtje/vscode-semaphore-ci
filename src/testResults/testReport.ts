import * as types from '../api/types';

// Questions about the contents of a test report, independent of how it is shown.

/** A failed (or errored) test, together with where it was found in the report. */
export type FailedTest = {
    /** The name of the test results the test belongs to, usually named after the job. */
    resultsName: string;
    suiteName: string;
    test: types.TestCase;
};

/** Combine multiple reports into one, for example the reports that the individual jobs of a
 * pipeline published. */
export function mergeReports(reports: types.TestReport[]): types.TestReport {
    return { testResults: reports.flatMap((report) => report.testResults ?? []) };
}

function isFailure(test: types.TestCase): boolean {
    return test.state === types.TestState.failed || test.state === types.TestState.error;
}

/** All failed and errored tests of a report, in the order they appear in the report. */
export function failedTests(report: types.TestReport): FailedTest[] {
    const result: FailedTest[] = [];

    for (const results of report.testResults ?? []) {
        for (const suite of results.suites ?? []) {
            for (const test of suite.tests ?? []) {
                if (isFailure(test)) {
                    result.push({ resultsName: results.name, suiteName: suite.name, test });
                }
            }
        }
    }

    return result;
}

/** Find a failed test by its id. */
export function findFailedTest(report: types.TestReport, testId: string): FailedTest | undefined {
    return failedTests(report).find((failed) => failed.test.id === testId);
}

/** The summaries of all test results of a report added up. */
export function totals(report: types.TestReport): types.TestSummary {
    const total: types.TestSummary = {
        total: 0,
        passed: 0,
        skipped: 0,
        error: 0,
        failed: 0,
        disabled: 0,
        duration: 0,
    };
    const keys = Object.keys(total) as (keyof types.TestSummary)[];

    for (const results of report.testResults ?? []) {
        const summary = results.summary;
        if (!summary) {
            continue;
        }
        for (const key of keys) {
            total[key] += summary[key] ?? 0;
        }
    }

    return total;
}

/** Whether the summary counts any failed or errored tests. */
export function hasFailures(summary: types.TestSummary): boolean {
    return summary.failed + summary.error > 0;
}

/** A short, one line description of the totals, for example "3 failed / 812 tests". */
export function describeTotals(summary: types.TestSummary): string {
    if (hasFailures(summary)) {
        return `${summary.failed + summary.error} failed / ${summary.total} tests`;
    }
    return `all ${summary.passed} passed`;
}
