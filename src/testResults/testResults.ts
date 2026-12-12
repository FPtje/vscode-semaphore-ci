import * as artifacts from '../api/artifacts';
import * as types from '../api/types';
import { mergeReports } from './testReport';

// Semaphore's `test-results` tool stores test reports as workflow artifacts:
//
// - `test-results publish`, run in each job, stores `test-results/<pipeline id>/<job id>.json`.
// - `test-results gen-pipeline-report`, run in `after_pipeline`, merges those into
//   `test-results/<pipeline id>.json`.
//
// See https://github.com/semaphoreci/test-results. There is no API endpoint for test reports, so
// they are read through the artifacts API.

/** Where Semaphore documents how to publish test results. */
export const TEST_RESULTS_DOCS_URL = 'https://docs.semaphore.io/using-semaphore/tests/test-reports';

/** Explains how to make test results show up. */
export const TEST_RESULTS_SETUP_HELP =
    'Test results show up when jobs run `test-results publish <junit report>`, ideally in the ' +
    'epilogue. Running `test-results gen-pipeline-report` in `after_pipeline` makes them load faster.';

/** How long a report that may still change (because the merged report is not there yet) is reused
 * before it is downloaded again. */
const UNFINISHED_REPORT_MAX_AGE_MS = 30_000;

type CacheEntry = {
    report: types.TestReport | null;
    /** Whether the report is the merged report, which does not change anymore. */
    final: boolean;
    fetchedAt: number;
};

const cache = new Map<string, CacheEntry>();

/** Downloads in progress, keyed by pipeline id, so that concurrent callers share one download. */
const inFlight = new Map<string, Promise<types.TestReport | null>>();

/** The cached report of a pipeline, if any. Does not make requests. `undefined` means that there is
 * no cached report, `null` means that the pipeline has no test results. */
export function getCachedTestReport(pipelineId: string): types.TestReport | null | undefined {
    return cache.get(pipelineId)?.report;
}

/** Get the test report of a pipeline. Returns null when the pipeline has no test results, for
 * example because the project does not publish them. While a pipeline runs, the report contains
 * the results of the jobs that have finished so far. */
export async function getPipelineTestReport(
    organisation: types.Organisation,
    workflowId: string,
    pipelineId: string,
): Promise<types.TestReport | null> {
    const cached = cache.get(pipelineId);
    if (cached && (cached.final || Date.now() - cached.fetchedAt < UNFINISHED_REPORT_MAX_AGE_MS)) {
        return cached.report;
    }

    const ongoing = inFlight.get(pipelineId);
    if (ongoing) {
        return ongoing;
    }

    const download = downloadPipelineTestReport(organisation, workflowId, pipelineId).finally(() =>
        inFlight.delete(pipelineId),
    );
    inFlight.set(pipelineId, download);
    return download;
}

async function downloadPipelineTestReport(
    organisation: types.Organisation,
    workflowId: string,
    pipelineId: string,
): Promise<types.TestReport | null> {
    const directory: types.ArtifactLocation = {
        organisation,
        scope: 'workflows',
        scopeId: workflowId,
        path: 'test-results',
    };

    // List the directory first, rather than trying to download the files: what a signed URL of a
    // missing file returns depends on the storage backend.
    const entries = await artifacts.listArtifacts(directory);
    const hasMergedReport = entries.some(
        (entry) => !entry.is_directory && entry.name === `${pipelineId}.json`,
    );

    if (hasMergedReport) {
        const merged = await artifacts.downloadArtifactJson<types.TestReport>(
            artifacts.childLocation(directory, `${pipelineId}.json`),
        );
        cache.set(pipelineId, { report: merged, final: true, fetchedAt: Date.now() });
        return merged;
    }

    const hasJobReports = entries.some((entry) => entry.is_directory && entry.name === pipelineId);
    const jobReports = hasJobReports
        ? await getJobReports(artifacts.childLocation(directory, pipelineId))
        : [];
    const report = jobReports.length > 0 ? mergeReports(jobReports) : null;
    cache.set(pipelineId, { report, final: false, fetchedAt: Date.now() });
    return report;
}

/** Download the reports that the jobs of a pipeline published individually. */
async function getJobReports(directory: types.ArtifactLocation): Promise<types.TestReport[]> {
    const entries = await artifacts.listArtifacts(directory);
    const files = entries.filter((entry) => !entry.is_directory && entry.name.endsWith('.json'));

    return Promise.all(
        files.map((file) =>
            artifacts.downloadArtifactJson<types.TestReport>(
                artifacts.childLocation(directory, file.name),
            ),
        ),
    );
}
