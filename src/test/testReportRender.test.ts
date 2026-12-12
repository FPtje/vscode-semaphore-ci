import * as assert from 'assert';

import * as testReportRender from '../semaphore/testReportRender';
import * as types from '../semaphore/types';

function summary(overrides: Partial<types.TestSummary>): types.TestSummary {
    return {
        total: 0,
        passed: 0,
        skipped: 0,
        error: 0,
        failed: 0,
        disabled: 0,
        duration: 0,
        ...overrides,
    };
}

function testCase(
    name: string,
    state: types.TestState,
    overrides: Partial<types.TestCase> = {},
): types.TestCase {
    return {
        id: `id-${name}`,
        name,
        classname: '',
        file: '',
        package: '',
        duration: 1_500_000_000,
        state,
        failure: null,
        error: null,
        systemOut: '',
        systemErr: '',
        ...overrides,
    };
}

/** Two jobs: unit tests with one failure, e2e tests with an error and a failure without message. */
function fixtureReport(): types.TestReport {
    return {
        testResults: [
            {
                id: 'unit',
                name: 'Unit tests',
                framework: 'mocha',
                summary: summary({ total: 3, passed: 1, failed: 1, skipped: 1 }),
                suites: [
                    {
                        id: 'parser',
                        name: 'Parser',
                        summary: summary({ total: 3 }),
                        tests: [
                            testCase('parses numbers', types.TestState.passed),
                            testCase('parses empty input', types.TestState.failed, {
                                file: 'src/test/parser.test.ts',
                                failure: {
                                    message: 'expected [] but got null',
                                    type: 'AssertionError',
                                    body: 'AssertionError: expected [] but got null\n    at parser.test.ts:12',
                                },
                                semaphoreEnv: { jobId: 'job-1', jobName: 'Unit' },
                            }),
                            testCase('parses later', types.TestState.skipped),
                        ],
                    },
                ],
            },
            {
                id: 'e2e',
                name: 'E2E tests',
                framework: 'mocha',
                summary: summary({ total: 2, error: 1, failed: 1 }),
                suites: [
                    {
                        id: 'tree',
                        name: 'Tree',
                        summary: summary({ total: 2 }),
                        tests: [
                            testCase('handles timeout', types.TestState.error, {
                                error: { message: 'Timeout of 2000ms', type: 'Error', body: '' },
                            }),
                            testCase('renders tree', types.TestState.failed),
                        ],
                    },
                    // Suites and tests can be null in the JSON.
                    { id: 'empty', name: 'Empty', summary: summary({}), tests: null },
                ],
            },
        ],
    };
}

suite('Test report rendering', () => {
    test('failedTests returns failed and errored tests in report order', () => {
        const failures = testReportRender.failedTests(fixtureReport());

        assert.deepStrictEqual(
            failures.map((f) => [f.resultsName, f.suiteName, f.test.name]),
            [
                ['Unit tests', 'Parser', 'parses empty input'],
                ['E2E tests', 'Tree', 'handles timeout'],
                ['E2E tests', 'Tree', 'renders tree'],
            ],
        );
    });

    test('failedTests handles null suites', () => {
        const report: types.TestReport = {
            testResults: [
                { id: 'x', name: 'x', framework: '', summary: summary({}), suites: null },
            ],
        };
        assert.deepStrictEqual(testReportRender.failedTests(report), []);
    });

    test('totals adds up the summaries of all test results', () => {
        const total = testReportRender.totals(fixtureReport());

        assert.strictEqual(total.total, 5);
        assert.strictEqual(total.passed, 1);
        assert.strictEqual(total.failed, 2);
        assert.strictEqual(total.error, 1);
        assert.strictEqual(total.skipped, 1);
    });

    test('describeTotals counts errors as failures', () => {
        assert.strictEqual(
            testReportRender.describeTotals(summary({ total: 10, failed: 2, error: 1 })),
            '3 failed / 10 tests',
        );
        assert.strictEqual(
            testReportRender.describeTotals(summary({ total: 10, passed: 9, skipped: 1 })),
            'all 9 passed',
        );
    });

    test('mergeReports concatenates the test results of all reports', () => {
        const report = fixtureReport();
        const [unit, e2e] = report.testResults;

        const merged = testReportRender.mergeReports([
            { testResults: [unit] },
            { testResults: [e2e] },
        ]);

        assert.deepStrictEqual(merged, report);
    });

    test('findFailedTest finds a failure by test id', () => {
        const failure = testReportRender.findFailedTest(fixtureReport(), 'id-handles timeout');
        assert.strictEqual(failure?.suiteName, 'Tree');

        assert.strictEqual(
            testReportRender.findFailedTest(fixtureReport(), 'id-parses numbers'),
            undefined,
        );
    });

    test('renderTestReport lists all failures with their messages, grouped by test results', () => {
        const rendered = testReportRender.renderTestReport(
            'my-org',
            'wf-1',
            'ppl-1',
            fixtureReport(),
        );

        assert.ok(rendered.startsWith('# Test results: 3 failed / 5 tests\n'));
        assert.ok(
            rendered.includes('https://my-org.semaphoreci.com/workflows/wf-1?pipeline_id=ppl-1'),
        );

        // Groups in report order
        const unitIndex = rendered.indexOf('## Unit tests');
        const e2eIndex = rendered.indexOf('## E2E tests');
        assert.ok(unitIndex >= 0 && e2eIndex > unitIndex);

        assert.ok(rendered.includes('#### ✗ parses empty input'));
        assert.ok(rendered.includes('- File: src/test/parser.test.ts'));
        assert.ok(rendered.includes('- Job: [Unit](https://my-org.semaphoreci.com/jobs/job-1)'));
        assert.ok(rendered.includes('at parser.test.ts:12'));
        assert.ok(rendered.includes('- State: error'));
        assert.ok(rendered.includes('Timeout of 2000ms'));
        assert.ok(rendered.includes('No failure message was reported.'));

        // Passed and skipped tests are not listed
        assert.ok(!rendered.includes('parses numbers'));
        assert.ok(!rendered.includes('parses later'));
    });

    test('renderTestReport says so when nothing failed', () => {
        const report: types.TestReport = {
            testResults: [
                {
                    id: 'x',
                    name: 'x',
                    framework: '',
                    summary: summary({ total: 1, passed: 1 }),
                    suites: [],
                },
            ],
        };
        const rendered = testReportRender.renderTestReport('org', 'wf', 'ppl', report);

        assert.ok(rendered.startsWith('# Test results: all 1 passed\n'));
        assert.ok(rendered.includes('No failed tests.'));
    });

    test('renderTestFailure renders a single failure with a top level heading', () => {
        const failure = testReportRender.failedTests(fixtureReport())[0];
        const rendered = testReportRender.renderTestFailure('org', 'wf', 'ppl', failure);

        assert.ok(rendered.startsWith('# ✗ parses empty input\n'));
        assert.ok(rendered.includes('expected [] but got null'));
    });

    test('codeBlock uses a fence longer than the backticks in the text', () => {
        assert.strictEqual(testReportRender.codeBlock('plain'), '```\nplain\n```');
        assert.strictEqual(
            testReportRender.codeBlock('has ``` inside'),
            '````\nhas ``` inside\n````',
        );
    });
});
