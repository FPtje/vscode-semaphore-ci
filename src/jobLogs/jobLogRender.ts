import formatDuration from 'format-duration';

import * as types from '../api/types';
import { jobUrl } from '../api/urls';
import { codeBlock, renderKeyValueTable } from '../util/markdown';
import { formatTime } from '../util/time';

/** Render a job log to a nice string */
export function renderJobLog(
    organisation: types.Organisation,
    jobDescription: types.JobDescription,
    jobLog: types.JobLog,
): string {
    const commands = eventsToCommands(jobLog.events);
    const topTenDuration = [...commands].sort((l, r) => r.duration - l.duration).slice(0, 10);

    return [
        renderJobDescription(organisation, jobDescription),
        renderTopDurations(topTenDuration),
        commands.map(renderCommand).join('\n\n'),
    ].join('\n\n');
}

/** A command that ran in the job, with its details. */
type Command = {
    command: string;
    duration: number;
    exitCode: number;
    ongoing: boolean;
    output?: string;
};

/** The job log format is just a list of events. For the output it's nicer to show a list of
 * commands, with their details. */
function eventsToCommands(events: types.JobLogEvent[]): Command[] {
    const commands: Command[] = [];
    let currentCommand: Command | null = null;
    let currentOutput: string[] = [];

    for (const event of events) {
        switch (event.event) {
            case types.JobLogEventType.cmdStarted: {
                currentCommand = {
                    command: event.directive || '',
                    duration: 0,
                    exitCode: 0,
                    ongoing: true,
                };
                break;
            }
            case types.JobLogEventType.cmdOutput: {
                // Ignore output when no cmdStarted matches
                if (currentCommand === null) {
                    break;
                }

                currentOutput.push(event.output || '');
                break;
            }
            case types.JobLogEventType.cmdFinished: {
                // Cannot finish a command that has not started
                if (currentCommand === null) {
                    break;
                }

                const finishedAt = event.finished_at || 0;
                const startedAt = event.started_at || 0;
                const exitCode = event.exit_code || 0;

                currentCommand.duration = finishedAt - startedAt;
                currentCommand.exitCode = exitCode;
                currentCommand.output = formatCommandOutput(currentOutput);
                currentCommand.ongoing = false;

                commands.push(currentCommand);
                currentCommand = null;
                currentOutput = [];
                break;
            }
            case types.JobLogEventType.jobStarted:
            case types.JobLogEventType.jobFinished: {
                // ignore, job info is visible in other places.
                break;
            }
        }
    }

    // If there is an ongoing build, the last command may not be finished yet. Add it as final
    // value.
    if (currentCommand !== null) {
        currentCommand.output = formatCommandOutput(currentOutput);
        commands.push(currentCommand);
    }

    return commands;
}

/** Convert the messages list to a single representable string */
function formatCommandOutput(commandOutput: string[]): string {
    const output = commandOutput.join('').trimEnd().replace(ANSI_REGEX, '');
    return stripRewrittenLines(output);
}

/** Matches ANSI escape codes, such as colours.
 * From: https://github.com/chalk/ansi-regex
 * License: MIT */
const ANSI_REGEX = new RegExp(
    [
        '[\\u001B\\u009B][[\\]()#;?]*(?:(?:(?:(?:;[-a-zA-Z\\d\\/#&.:=?%@~_]+)*|[a-zA-Z\\d]+(?:;[-a-zA-Z\\d\\/#&.:=?%@~_]*)*)?\\u0007)',
        '(?:(?:\\d{1,4}(?:;\\d{0,4})*)?[\\dA-PR-TZcf-nq-uy=><~]))',
    ].join('|'),
    'g',
);

/**
 * Some CLI applications use a single line in the terminal that is updated. This is done with
 * carriage returns. For example, the following string is rewritten:
 *
 * ```
 * Download status: 50%\rDownload status: 100%
 * ```
 *
 * Is simply shown in the terminal as `Download status: 100%`. However, the job log would print all
 * intermediate statuses if not filtered.
 */
function stripRewrittenLines(output: string): string {
    return output.split('\n').map(stripLineRewrites).join('\n');
}

/** Reduce a single line to its last written state: everything up to and
 * including the last carriage return is overwritten by what comes after it. */
function stripLineRewrites(line: string): string {
    const lastCarriageReturn = line.lastIndexOf('\r');

    // Carriage return not found
    if (lastCarriageReturn === -1) {
        return line;
    }

    // The line ends with a carriage return: the last written state is the line
    // without that carriage return, which may itself end with another one.
    if (lastCarriageReturn === line.length - 1) {
        return stripLineRewrites(line.slice(0, -1));
    }

    // Carriage return is found anywhere else: remove everything up to and
    // including that carriage return.
    return line.slice(lastCarriageReturn + 1);
}

function renderCommand(command: Command): string {
    const duration = formatDuration(1000 * command.duration);
    // Change newlines such that the next line starts with `##`.
    const heading = command.command.trimEnd().replace(/\n/g, '\n## ');
    const rendered = [
        `## ${heading}`,
        '',
        `Duration: ${command.ongoing ? 'Still ongoing' : duration}`,
    ];

    if (!command.ongoing) {
        rendered.push(`Exit code: ${command.exitCode}`);
    }

    if (command.output) {
        rendered.push('', codeBlock(command.output));
    }

    return rendered.join('\n');
}

function renderJobDescription(
    organisation: types.Organisation,
    jobDescription: types.JobDescription,
): string {
    const startTime = parseInt(jobDescription.metadata.start_time, 10);
    const rows: [string, string][] = [
        ['Job id', jobDescription.metadata.id],
        ['URL', jobUrl(organisation, jobDescription.metadata.id)],
        ['Started', formatTime(startTime)],
    ];

    if (jobDescription.status.state === types.JobStatus.finished) {
        const finishTime = parseInt(jobDescription.metadata.finish_time || '0', 10);
        rows.push(['Finished', formatTime(finishTime)]);
        rows.push(['Job duration', formatDuration(1000 * (finishTime - startTime))]);
    } else {
        rows.push(['Status', 'Still ongoing']);
    }

    return [`# ${jobDescription.metadata.name}`, '', renderKeyValueTable(rows)].join('\n');
}

/** Render the top n command durations. Used to see which commands took the most time. */
function renderTopDurations(commands: Command[]): string {
    const rendered: string[] = ['## Commands that took the longest', ''];

    for (const command of commands) {
        const duration = formatDuration(1000 * command.duration);
        // Remove everything after newlines, as the specific command can be looked up below.
        const commandStr = command.command.trimEnd().replace(/\n.*/, '');
        rendered.push(`- ${duration} - \`${commandStr}\``);
    }

    return rendered.join('\n');
}
