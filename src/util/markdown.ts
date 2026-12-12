/**
 * Render key/value pairs as a two column markdown table with aligned keys. The first row doubles
 * as the table header, so the table reads as a plain list of keys and values.
 */
export function renderKeyValueTable(rows: [string, string][]): string {
    const maxKeyLength = Math.max(...rows.map(([k]) => k.length));
    const tableRows = rows.map(([k, v]) => `${k.padEnd(maxKeyLength)} | ${v}`);

    return [
        tableRows[0],
        `${'-'.repeat(maxKeyLength)} | ${'-'.repeat(5)}`,
        ...tableRows.slice(1),
    ].join('\n');
}

/** Wrap text in a fenced code block. The fence is made longer than any run of backticks inside the
 * text, so that the text cannot end the block early. */
export function codeBlock(text: string): string {
    const longestRun = Math.max(0, ...(text.match(/`+/g) ?? []).map((run) => run.length));
    const fence = '`'.repeat(Math.max(3, longestRun + 1));
    return `${fence}\n${text.trimEnd()}\n${fence}`;
}
