import { dayLoading, dayTypeOf, type AwardCode, type DayType, type EmploymentType } from "@/lib/awards";
import { payForMinutes } from "@/lib/money";

/** One person on one venue-local day, as the report query returns it. */
export interface LabourRow {
  day: string;
  memberId: string;
  position: string;
  employmentType: EmploymentType;
  /** Base hourly rate in cents. */
  hourlyRate: number;
  scheduledMinutes: number;
  workedMinutes: number;
  isHoliday: boolean;
}

export interface LabourLine {
  key: string;
  scheduledMinutes: number;
  scheduledCents: number;
  workedMinutes: number;
  workedCents: number;
}

export interface LabourReport {
  byDay: LabourLine[];
  byPosition: LabourLine[];
  total: LabourLine;
}

function emptyLine(key: string): LabourLine {
  return { key, scheduledMinutes: 0, scheduledCents: 0, workedMinutes: 0, workedCents: 0 };
}

function addTo(line: LabourLine, row: LabourRow, scheduledCents: number, workedCents: number) {
  line.scheduledMinutes += row.scheduledMinutes;
  line.scheduledCents += scheduledCents;
  line.workedMinutes += row.workedMinutes;
  line.workedCents += workedCents;
}

/**
 * Turns the query's rows into the report: cost per day, cost per position and
 * a grand total. Cost is minutes at the person's hourly rate times the
 * award's loading for the kind of day. Time-of-day loadings, overtime and
 * allowances are left to payroll; the report is for comparing what was
 * planned with what was worked.
 */
export function summariseLabour(rows: LabourRow[], award: AwardCode): LabourReport {
  const byDay = new Map<string, LabourLine>();
  const byPosition = new Map<string, LabourLine>();
  const total = emptyLine("Total");

  for (const row of rows) {
    const dayType: DayType = dayTypeOf(row.day, new Set(row.isHoliday ? [row.day] : []));
    const loading = dayLoading(award, row.employmentType, dayType);
    const scheduledCents = payForMinutes(row.scheduledMinutes, row.hourlyRate, loading);
    const workedCents = payForMinutes(row.workedMinutes, row.hourlyRate, loading);

    let dayLine = byDay.get(row.day);
    if (!dayLine) byDay.set(row.day, (dayLine = emptyLine(row.day)));
    let positionLine = byPosition.get(row.position);
    if (!positionLine) byPosition.set(row.position, (positionLine = emptyLine(row.position)));

    addTo(dayLine, row, scheduledCents, workedCents);
    addTo(positionLine, row, scheduledCents, workedCents);
    addTo(total, row, scheduledCents, workedCents);
  }

  return {
    byDay: [...byDay.values()].sort((a, b) => a.key.localeCompare(b.key)),
    byPosition: [...byPosition.values()].sort((a, b) => b.workedCents - a.workedCents || a.key.localeCompare(b.key)),
    total,
  };
}

/** Worked cost over scheduled cost as a percentage, or null with nothing scheduled. */
export function variancePercent(line: LabourLine): number | null {
  if (line.scheduledCents === 0) return null;
  return Math.round(((line.workedCents - line.scheduledCents) / line.scheduledCents) * 1000) / 10;
}
