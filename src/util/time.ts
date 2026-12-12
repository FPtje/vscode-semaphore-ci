import * as types from '../api/types';

/** Formats seconds since the epoch as "yyyy-mm-dd HH:MM", in the local timezone. */
export function formatTime(seconds: number): string {
    const timestamp = new Date(seconds * 1000);

    const months = pad(timestamp.getMonth() + 1);
    const days = pad(timestamp.getDate());

    return `${timestamp.getFullYear()}-${months}-${days} ${formatTimeHHMM(seconds)}`;
}

/** Formats seconds since the epoch as "HH:MM", in the local timezone. */
export function formatTimeHHMM(seconds: number): string {
    const timestamp = new Date(seconds * 1000);
    return `${pad(timestamp.getHours())}:${pad(timestamp.getMinutes())}`;
}

function pad(value: number): string {
    return value.toString().padStart(2, '0');
}

/** Semaphore represents a timestamp that is not set with both seconds and nanos set to 0. */
export function semaphoreTimestampIsNull(semaphoreTimestamp: types.SemaphoreTimestamp): boolean {
    return semaphoreTimestamp.seconds === 0 && semaphoreTimestamp.nanos === 0;
}

/** What is the most representative timestamp of a pipeline? The intuitive answer is `created_at`,
 * but that is sometimes much earlier than when the pipeline is actually run. This happens, for
 * example when the pipeline needs to wait in the queue before it is allowed to run. */
export function pipelineRepresentativeTimestamp(
    pipeline: types.Pipeline,
): types.SemaphoreTimestamp {
    const candidates = [pipeline.running_at, pipeline.queuing_at, pipeline.pending_at];
    return candidates.find((t) => !semaphoreTimestampIsNull(t)) ?? pipeline.created_at;
}

/** Formats the runtime of a pipeline as "yyyy-mm-dd HH:MM-HH:MM". */
export function formatPipelineTimeperiod(pipeline: types.Pipeline): string {
    const start = formatTime(pipelineRepresentativeTimestamp(pipeline).seconds);
    const end = [pipeline.done_at, pipeline.stopping_at].find((t) => !semaphoreTimestampIsNull(t));

    return end ? `${start}-${formatTimeHHMM(end.seconds)}` : start;
}
