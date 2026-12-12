import formatDuration from 'format-duration';

import * as types from '../api/types';
import { jobUrl, pipelineUrl } from '../api/urls';
import { codeBlock, renderKeyValueTable } from '../util/markdown';
import { describeTotals, failedTests, FailedTest, totals } from './testReport';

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
    const url = pipelineUrl(organisation, workflowId, pipelineId);
    return [renderFailure(organisation, failure, '#'), '', `Pipeline: ${url}`, ''].join('\n');
}

function renderSummaryTable(
    organisation: types.Organisation,
    workflowId: string,
    pipelineId: string,
    summary: types.TestSummary,
): string {
    const rows: [string, string][] = [
        ['Pipeline', pipelineUrl(organisation, workflowId, pipelineId)],
        ['Total', `${summary.total}`],
        ['Passed', `${summary.passed}`],
        ['Failed', `${summary.failed}`],
        ['Errors', `${summary.error}`],
        ['Skipped', `${summary.skipped + summary.disabled}`],
        ['Duration', formatNanoseconds(summary.duration)],
    ];

    return renderKeyValueTable(rows);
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
        details.push(`- Job: [${jobName}](${jobUrl(organisation, jobId)})`);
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

function formatNanoseconds(nanoseconds: number): string {
    return formatDuration(Math.round(nanoseconds / 1_000_000), { ms: true });
}
