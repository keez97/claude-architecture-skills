export type CsvCell = string | number | null | undefined;

const NEEDS_QUOTING = /[",\r\n]/;
const FORMULA_LEAD = /^[=+\-@\t\r]/;

/**
 * Formats one cell. Text that a spreadsheet would read as a formula is
 * prefixed with an apostrophe, since exports are opened in Excel by people
 * outside the venue.
 */
export function csvCell(value: CsvCell): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "number") return Number.isFinite(value) ? String(value) : "";
  const text = FORMULA_LEAD.test(value) ? `'${value}` : value;
  return NEEDS_QUOTING.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function csvRow(cells: CsvCell[]): string {
  return cells.map(csvCell).join(",");
}

/** A complete CSV document with CRLF line endings, as RFC 4180 has it. */
export function toCsv(header: string[], rows: CsvCell[][]): string {
  return [csvRow(header), ...rows.map(csvRow)].join("\r\n") + "\r\n";
}
