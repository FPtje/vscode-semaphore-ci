import * as vscode from 'vscode';

import { ArtifactsApiDisabledError } from '../api/artifacts';
import * as types from '../api/types';
import { pipelineUrl } from '../api/urls';
import { LazyDocumentProvider } from '../util/lazyDocumentProvider';
import { log } from '../util/log';
import { findFailedTest } from './testReport';
import * as testReportRender from './testReportRender';
import * as testResults from './testResults';

/** The URI scheme of test report documents. */
export const TEST_REPORT_SCHEME = 'semaphore-ci-testreport';

/** Identifies the pipeline a test report document is about. */
export type TestReportTarget = {
    organisation: types.Organisation;
    workflowId: string;
    pipelineId: string;
    /** Whether the pipeline is still running, in which case its report may still change. */
    running: boolean;
};

/** The URI of the document showing all failures of a pipeline:
 * `<org>/<workflow id>/<pipeline id>/Test results.md` */
export function testReportUri(target: TestReportTarget): vscode.Uri {
    return makeUri(target, ['Test results.md']);
}

/** The URI of the document showing a single failed test:
 * `<org>/<workflow id>/<pipeline id>/<test id>/<test name>.md` */
export function testFailureUri(target: TestReportTarget, test: types.TestCase): vscode.Uri {
    // The name ends up in the tab title. Slashes would add path segments.
    const name = test.name.replace(/[/\\]/g, '_');
    return makeUri(target, [test.id, `${name}.md`]);
}

function makeUri(target: TestReportTarget, rest: string[]): vscode.Uri {
    const path = [target.organisation, target.workflowId, target.pipelineId, ...rest].join('/');
    // While the pipeline runs, make every URI unique, so that opening the document again fetches
    // the report again. VS Code otherwise keeps showing the earlier contents.
    const query = target.running ? `time=${Date.now()}` : '';
    return vscode.Uri.from({ scheme: TEST_REPORT_SCHEME, path, query });
}

/** Provides the contents of test report documents. See `LazyDocumentProvider`. */
export class TestReportProvider extends LazyDocumentProvider {
    constructor() {
        super(TEST_REPORT_SCHEME);
    }

    /** Fetches and renders the report. Never rejects: a failure is rendered as an error text. */
    protected async fetch(uri: vscode.Uri): Promise<string> {
        const [organisation, workflowId, pipelineId, ...rest] = uri.path.split('/');
        // A single failure has two more segments (test id and name), the full report one.
        const testId = rest.length === 2 ? rest[0] : undefined;
        const url = pipelineUrl(organisation, workflowId, pipelineId);

        try {
            const report = await testResults.getPipelineTestReport(
                organisation,
                workflowId,
                pipelineId,
            );

            if (!report) {
                return noTestResultsText(url);
            }

            if (testId === undefined) {
                return testReportRender.renderTestReport(
                    organisation,
                    workflowId,
                    pipelineId,
                    report,
                );
            }

            const failure = findFailedTest(report, testId);
            if (!failure) {
                return `The failed test with id ${testId} is not in the test report of this pipeline.`;
            }
            return testReportRender.renderTestFailure(
                organisation,
                workflowId,
                pipelineId,
                failure,
            );
        } catch (err) {
            if (err instanceof ArtifactsApiDisabledError) {
                return [
                    '# Test results unavailable',
                    '',
                    err.message,
                    '',
                    'Semaphore has no other API for test results: the extension downloads the test reports that the `test-results` tool stores as artifacts.',
                    '',
                ].join('\n');
            }

            log().error(`Failed to get the test report of pipeline ${pipelineId}:`, err);
            return `Unable to get the test report for ${url}. The following error was thrown: ${err}`;
        }
    }
}

function noTestResultsText(pipelineUrl: string): string {
    return [
        '# No test results',
        '',
        `The pipeline ${pipelineUrl} has not published any test results (yet).`,
        '',
        `${testResults.TEST_RESULTS_SETUP_HELP} See ${testResults.TEST_RESULTS_DOCS_URL}`,
        '',
    ].join('\n');
}
