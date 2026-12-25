import type { PayBreakdown, PayLineCode } from "@/lib/awards";
import { toCsv, type CsvCell } from "@/lib/csv";
import { minutesToHours } from "@/lib/money";

/** One person's line in a payroll export. */
export interface ExportRow {
  memberId: string;
  name: string;
  email: string;
  position: string;
  employmentType: "full_time" | "part_time" | "casual";
  /** Base hourly rate in cents the pay was worked out from. */
  hourlyRate: number;
  entries: number;
  pay: PayBreakdown;
}

export interface ExportTotals {
  staff: number;
  minutes: number;
  grossCents: number;
}

const EMPLOYMENT_CODES = { full_time: "FT", part_time: "PT", casual: "CAS" } as const;

/** Columns that carry minutes for a group of pay lines, as accountants ask for them. */
const HOUR_COLUMNS: { header: string; codes: PayLineCode[] }[] = [
  { header: "Ordinary hours", codes: ["ordinary"] },
  { header: "Saturday hours", codes: ["saturday"] },
  { header: "Sunday hours", codes: ["sunday"] },
  { header: "Public holiday hours", codes: ["public_holiday"] },
  { header: "Overtime hours", codes: ["overtime_first", "overtime_later", "overtime_sunday", "overtime_public_holiday"] },
];

const HEADER = [
  "Name",
  "Email",
  "Position",
  "Employment",
  "Base rate",
  "Entries",
  ...HOUR_COLUMNS.map((column) => column.header),
  "Total hours",
  "Loadings",
  "Allowances",
  "Gross pay",
];

function dollars(cents: number): string {
  return (cents / 100).toFixed(2);
}

function minutesOn(pay: PayBreakdown, codes: PayLineCode[]): number {
  return pay.lines
    .filter((line) => codes.includes(line.code))
    .reduce((total, line) => total + line.minutes, 0);
}

function loadingCents(pay: PayBreakdown): number {
  return pay.lines
    .filter((line) => line.code === "evening" || line.code === "night")
    .reduce((total, line) => total + line.amountCents, 0);
}

export function exportTotals(rows: ExportRow[]): ExportTotals {
  return {
    staff: rows.length,
    minutes: rows.reduce((total, row) => total + row.pay.totalMinutes, 0),
    grossCents: rows.reduce((total, row) => total + row.pay.grossCents, 0),
  };
}

/** The export as CSV: one row per person, then a totals row. */
export function exportCsv(rows: ExportRow[]): string {
  const body: CsvCell[][] = rows.map((row) => [
    row.name,
    row.email,
    row.position,
    EMPLOYMENT_CODES[row.employmentType],
    dollars(row.hourlyRate),
    row.entries,
    ...HOUR_COLUMNS.map((column) => minutesToHours(minutesOn(row.pay, column.codes))),
    minutesToHours(row.pay.totalMinutes),
    dollars(loadingCents(row.pay)),
    dollars(row.pay.allowanceCents),
    dollars(row.pay.grossCents),
  ]);

  const totals = exportTotals(rows);
  body.push([
    "Total",
    "",
    "",
    "",
    "",
    rows.reduce((total, row) => total + row.entries, 0),
    ...HOUR_COLUMNS.map((column) =>
      minutesToHours(rows.reduce((total, row) => total + minutesOn(row.pay, column.codes), 0)),
    ),
    minutesToHours(totals.minutes),
    dollars(rows.reduce((total, row) => total + loadingCents(row.pay), 0)),
    dollars(rows.reduce((total, row) => total + row.pay.allowanceCents, 0)),
    dollars(totals.grossCents),
  ]);

  return toCsv(HEADER, body);
}

/** "payroll-harbour-street-coffee-2025-03-10.csv" */
export function exportFilename(venueName: string, periodStart: string): string {
  const slug = venueName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return `payroll-${slug || "venue"}-${periodStart}.csv`;
}
