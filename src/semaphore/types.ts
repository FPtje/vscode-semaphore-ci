// These types represent what is returned by Semaphore's REST API. In reality
// the endpoints return much more fields per type. Many of those are not needed
// for now, though it would be interesting to look into them when building new
// features.

// The naming comes from Semaphore itself. See this page for an overview:
// https://docs.semaphoreci.com/essentials/concepts/

export type Organisation = string;

/**
 * Combination of an organisation and the projects it contains.
 */
export type OrganisationProject = {
    organisation: Organisation;
    project: Project;
};

export type Project = {
    spec: ProjectSpec;
    metadata: ProjectMetadata;
};

export type ProjectSpec = {
    visibility: string;
    repository: Repository;
};

export type ProjectMetadata = {
    ownerId: string;
    orgId: string;
    name: string;
    id: string;
    description: string;
};

export type Repository = {
    url: string;
    owner: string;
    name: string;
};

export type Workflow = {
    wf_id: string;
    initial_ppl_id: string; // Initial pipeline id
    created_at: SemaphoreTimestamp;
    commit_sha: string;
    branch_name: string;
    branch_id: string;
};

/** Semaphore timestamp. Note: The NULL timestamp is represented as both seconds and nanos set to 0.
 * */
export type SemaphoreTimestamp = {
    seconds: number;
    nanos: number;
};

export function semaphoreTimestampIsNull(semaphoreTimestamp: SemaphoreTimestamp): boolean {
    return semaphoreTimestamp.seconds === 0 && semaphoreTimestamp.nanos === 0;
}

export type Pipeline = {
    /** pipeline id */
    ppl_id: string;
    /** workflow id */
    wf_id: string;
    state: PipelineState;
    result: PipelineResult;
    created_at: SemaphoreTimestamp;
    pending_at: SemaphoreTimestamp;
    queuing_at: SemaphoreTimestamp;
    running_at: SemaphoreTimestamp;
    stopping_at: SemaphoreTimestamp;
    done_at: SemaphoreTimestamp;
    commit_message: string;
};

/** What is the most representative timestamp of a pipeline? The intuitive answer is `created_at`,
 * but that is sometimes much earlier than when the pipeline is actually run. This happens, for
 * example when the pipeline needs to wait in the queue before it is allowed to run.
 *  */
export function pipelineRepresentativeTimestamp(pipeline: Pipeline): SemaphoreTimestamp {
    if (!semaphoreTimestampIsNull(pipeline.running_at)) {
        return pipeline.running_at;
    }
    if (!semaphoreTimestampIsNull(pipeline.queuing_at)) {
        return pipeline.queuing_at;
    }
    if (!semaphoreTimestampIsNull(pipeline.pending_at)) {
        return pipeline.pending_at;
    }
    return pipeline.created_at;
}

/** The result of requesting an individual pipeline with the query parameter detailed=true */
export type PipelineDetails = {
    pipeline: Pipeline;
    blocks: Block[];
};

export enum PipelineState {
    pending = 'PENDING',
    queuing = 'QUEUING',
    initializing = 'INITIALIZING',
    running = 'RUNNING',
    stopping = 'STOPPING',
    done = 'DONE',
}

export enum PipelineResult {
    passed = 'PASSED',
    stopped = 'STOPPED',
    canceled = 'CANCELED',
    failed = 'FAILED',
}

export type Block = {
    name: string;
    state: BlockState;
    result: BlockResult;
    result_reason: string; // The possible values of this are not documented
    jobs: Job[];
};

export enum BlockResult {
    passed = 'passed',
    stopped = 'stopped',
    canceled = 'canceled',
    failed = 'failed',
}

export enum BlockState {
    done = 'done',
    running = 'running',
    stopping = 'stopping',
    waiting = 'waiting',
}

export type Job = {
    status: JobStatus;
    result: JobResult;
    name: string;
    job_id: string;
    index: number;
};

export enum JobStatus {
    pending = 'PENDING',
    queued = 'QUEUED',
    enqueued = 'ENQUEUED', // Apparently this also exists
    running = 'RUNNING',
    finished = 'FINISHED',
}

export enum JobResult {
    passed = 'PASSED',
    failed = 'FAILED',
    stopped = 'STOPPED',
}

// Related to job logs
export type JobLog = {
    next: null;
    events: JobLogEvent[];
};

export type JobLogEvent = {
    event: JobLogEventType;
    timestamp: number;

    // cmd_output
    output?: string;

    // cmd_started and cmd_finished
    directive?: string;

    // cmd_finished
    exit_code?: number;
    started_at?: number;
    finished_at?: number;

    // job_finished
    result?: BlockResult;
};

export type JobDescription = {
    metadata: JobDescriptionMetadata;
    spec: JobDescriptionSpec;
    status: JobDescriptionStatus;
};

export type JobDescriptionMetadata = {
    name: string;
    id: string;
    create_time: string;
    update_time: string;
    start_time: string;
    finish_time: string | undefined;
};

export type JobDescriptionSpec = {
    project_id: string;
    agent: any;
    env_vars: [{ name: string; value: string }];
    commands: string[];
};

export type JobDescriptionStatus = {
    result: JobResult;
    state: JobStatus;
    agent: {
        ip: string;
        ports: [{ name: string; number: number }];
    };
};

export enum JobLogEventType {
    cmdStarted = 'cmd_started',
    cmdOutput = 'cmd_output',
    cmdFinished = 'cmd_finished',
    jobStarted = 'job_started',
    jobFinished = 'job_finished',
}

export class TagReference {
    constructor(
        public readonly tagName: string,
        public readonly branchId: string,
    ) {}
}

export function formatTime(seconds: number): string {
    const timestamp = new Date(seconds * 1000);

    const months = (timestamp.getMonth() + 1).toString().padStart(2, '0');
    const days = timestamp.getDate().toString().padStart(2, '0');
    const hour = timestamp.getHours().toString().padStart(2, '0');
    const minute = timestamp.getMinutes().toString().padStart(2, '0');

    return `${timestamp.getFullYear()}-${months}-${days} ${hour}:${minute}`;
}

export function formatTimeHHMM(seconds: number): string {
    const timestamp = new Date(seconds * 1000);
    const hour = timestamp.getHours().toString().padStart(2, '0');
    const minute = timestamp.getMinutes().toString().padStart(2, '0');

    return `${hour}:${minute}`;
}

/** Formats the runtime of a pipeline as "yyyy-mm-dd MM:SS-MM:SS". */
export function formatPipelineTimeperiod(pipeline: Pipeline): string {
    const start = formatTime(pipelineRepresentativeTimestamp(pipeline).seconds);

    if (!semaphoreTimestampIsNull(pipeline.done_at)) {
        return `${start}-${formatTimeHHMM(pipeline.done_at.seconds)}`;
    }

    if (!semaphoreTimestampIsNull(pipeline.stopping_at)) {
        return `${start}-${formatTimeHHMM(pipeline.stopping_at.seconds)}`;
    }

    return start;
}

// Artifacts. Semaphore stores files that jobs push with the `artifact` CLI. These files live in
// one of three scopes: a project, a workflow or a job. See
// https://docs.semaphore.io/reference/api#artifacts

/** The scopes that artifacts can be stored under, as named by the artifacts API. */
export type ArtifactScope = 'projects' | 'workflows' | 'jobs';

/** Points to a file or directory in Semaphore's artifact store. */
export type ArtifactLocation = {
    organisation: Organisation;
    scope: ArtifactScope;
    /** The id of the project, workflow or job, depending on `scope`. */
    scopeId: string;
    /** Path relative to the root of the scope. An empty path is the root itself. */
    path: string;
};

/** One entry of a directory listing of the artifacts API. */
export type ArtifactEntry = {
    name: string;
    path: string;
    is_directory: boolean;
    /** Size in bytes. Only present for files. */
    size?: number;
};

export type ArtifactListResponse = {
    artifacts: ArtifactEntry[];
};

export type ArtifactSignedUrlResponse = {
    items: { path: string; url: string }[];
};

// Test reports, as produced by Semaphore's `test-results` tool. It stores them as artifacts, see
// `testResults.ts`. The format comes from
// https://github.com/semaphoreci/test-results/blob/master/pkg/parser/types.go. Only the fields used
// by this extension are typed.

export type TestReport = {
    testResults: TestResults[];
};

/** The results of one test run: usually one per job that published test results. */
export type TestResults = {
    id: string;
    name: string;
    framework: string;
    summary: TestSummary;
    suites: TestSuite[] | null;
};

export type TestSuite = {
    id: string;
    name: string;
    summary: TestSummary;
    tests: TestCase[] | null;
};

export type TestCase = {
    id: string;
    name: string;
    classname: string;
    file: string;
    package: string;
    /** Duration in nanoseconds */
    duration: number;
    state: TestState;
    failure: TestFailure | null;
    error: TestFailure | null;
    systemOut: string;
    systemErr: string;
    semaphoreEnv?: TestSemaphoreEnv;
};

export type TestSemaphoreEnv = {
    jobId?: string;
    jobName?: string;
    pipelineId?: string;
    workflowId?: string;
};

export type TestFailure = {
    message: string;
    type: string;
    body: string;
};

export type TestSummary = {
    total: number;
    passed: number;
    skipped: number;
    error: number;
    failed: number;
    disabled: number;
    /** Duration in nanoseconds */
    duration: number;
};

export enum TestState {
    passed = 'passed',
    failed = 'failed',
    error = 'error',
    skipped = 'skipped',
    disabled = 'disabled',
}
