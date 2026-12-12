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
