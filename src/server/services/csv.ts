export type CsvRow = readonly (string | number | null)[];

export function encodeCsv(rows: readonly CsvRow[]): string {
  const lines = rows.map((row) =>
    row
      .map((cell) => {
        const value = cell === null ? '' : String(cell);
        const safe = /^(?:[\t\r\n]|\s*[=+\-@])/.test(value)
          ? "'" + value
          : value;
        return /[",\r\n]/.test(safe)
          ? '"' + safe.replaceAll('"', '""') + '"'
          : safe;
      })
      .join(','),
  );
  return '\uFEFF' + lines.join('\r\n') + '\r\n';
}
