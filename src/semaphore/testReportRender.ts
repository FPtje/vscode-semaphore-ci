import formatDuration from 'format-duration';

import * as types from './types';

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

    for (const results of report.testResults ?? []) {
        const summary = results.summary;
        if (!summary) {
            continue;
        }
        total.total += summary.total ?? 0;
        total.passed += summary.passed ?? 0;
        total.skipped += summary.skipped ?? 0;
        total.error += summary.error ?? 0;
        total.failed += summary.failed ?? 0;
        total.disabled += summary.disabled ?? 0;
        total.duration += summary.duration ?? 0;
    }

    return total;
}

/** A short, one line description of the totals, for example "3 failed / 812 tests". */
export function describeTotals(summary: types.TestSummary): string {
    const failures = summary.failed + summary.error;
    if (failures > 0) {
        return `${failures} failed / ${summary.total} tests`;
    }
    return `all ${summary.passed} passed`;
}

/** Render the failures of a pipeline's test report as a markdown document. */
export function renderTestReport(
    organisation: types.Organisation,
    workflowId: string,
    pipelineId: string,
    report: types.TestReport,
): string {
    const summary = totals(report);
    const failures = failedTests(report);
    const lines: string[] = [
        `# Test results: ${describeTotals(summary)}`,
        '',
        renderSummaryTable(organisation, workflowId, pipelineId, summary),
        '',
    ];

    if (failures.length === 0) {
        lines.push('No failed tests.');
        return lines.join('\n') + '\n';
    }

    // Group by test results, then by suite. Map preserves insertion order, so groups appear in the
    // order of the report.
    const groups = new Map<string, Map<string, FailedTest[]>>();
    for (const failure of failures) {
        let suites = groups.get(failure.resultsName);
        if (!suites) {
            suites = new Map();
            groups.set(failure.resultsName, suites);
        }
        const tests = suites.get(failure.suiteName) ?? [];
        tests.push(failure);
        suites.set(failure.suiteName, tests);
    }

    for (const [resultsName, suites] of groups) {
        lines.push(`## ${resultsName || 'Unnamed test results'}`, '');
        for (const [suiteName, tests] of suites) {
            lines.push(`### ${suiteName || 'Unnamed suite'}`, '');
            for (const failure of tests) {
                lines.push(renderFailure(organisation, failure, '####'), '');
            }
        }
    }

    return lines.join('\n');
}

/** Render a single failed test as a markdown document. */
export function renderTestFailure(
    organisation: types.Organisation,
    workflowId: string,
    pipelineId: string,
    failure: FailedTest,
): string {
    const pipelineUrl = workflowUrl(organisation, workflowId, pipelineId);
    return [renderFailure(organisation, failure, '#'), '', `Pipeline: ${pipelineUrl}`, ''].join(
        '\n',
    );
}

function workflowUrl(organisation: types.Organisation, workflowId: string, pipelineId: string) {
    return `https://${organisation}.semaphoreci.com/workflows/${workflowId}?pipeline_id=${pipelineId}`;
}

function renderSummaryTable(
    organisation: types.Organisation,
    workflowId: string,
    pipelineId: string,
    summary: types.TestSummary,
): string {
    const rows: [string, string][] = [
        ['Pipeline', workflowUrl(organisation, workflowId, pipelineId)],
        ['Total', `${summary.total}`],
        ['Passed', `${summary.passed}`],
        ['Failed', `${summary.failed}`],
        ['Errors', `${summary.error}`],
        ['Skipped', `${summary.skipped + summary.disabled}`],
        ['Duration', formatNanoseconds(summary.duration)],
    ];

    return ['| | |', '|---|---|', ...rows.map(([key, value]) => `| ${key} | ${value} |`)].join(
        '\n',
    );
}

/** Render a failed test as a markdown section with the given heading level, e.g. `###`. */
function renderFailure(
    organisation: types.Organisation,
    failure: FailedTest,
    heading: string,
): string {
    const test = failure.test;
    const lines: string[] = [`${heading} ✗ ${test.name}`, ''];

    const details: string[] = [];
    if (test.state === types.TestState.error) {
        details.push('- State: error');
    }
    if (failure.suiteName) {
        details.push(`- Suite: ${failure.suiteName}`);
    }
    if (test.file) {
        details.push(`- File: ${test.file}`);
    } else if (test.classname) {
        details.push(`- Class: ${test.classname}`);
    }
    const jobId = test.semaphoreEnv?.jobId;
    if (jobId) {
        const jobName = test.semaphoreEnv?.jobName || jobId;
        details.push(`- Job: [${jobName}](https://${organisation}.semaphoreci.com/jobs/${jobId})`);
    }
    if (test.duration) {
        details.push(`- Duration: ${formatNanoseconds(test.duration)}`);
    }
    if (details.length > 0) {
        lines.push(...details, '');
    }

    const problem = test.failure ?? test.error;
    if (problem?.message) {
        lines.push(codeBlock(problem.message), '');
    }
    if (problem?.body && problem.body !== problem.message) {
        lines.push(codeBlock(problem.body), '');
    }
    if (!problem?.message && !problem?.body) {
        lines.push('No failure message was reported.', '');
    }
    if (test.systemErr) {
        lines.push('stderr:', '', codeBlock(test.systemErr), '');
    }

    return lines.join('\n').trimEnd();
}

/** Wrap text in a fenced code block. The fence is made longer than any run of backticks inside the
 * text, so that the text cannot end the block early. */
export function codeBlock(text: string): string {
    const longestRun = Math.max(0, ...(text.match(/`+/g) ?? []).map((run) => run.length));
    const fence = '`'.repeat(Math.max(3, longestRun + 1));
    return `${fence}\n${text.trimEnd()}\n${fence}`;
}

function formatNanoseconds(nanoseconds: number): string {
    return formatDuration(Math.round(nanoseconds / 1_000_000), { ms: true });
}
