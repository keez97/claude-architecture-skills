import { formatInTimeZone } from "date-fns-tz";

import { calculatePay, type AwardCode, type EmploymentType, type PayBreakdown, type WorkedSpan } from "@/lib/awards";

/** The parts of a timesheet entry that pay depends on. */
export interface PayableEntry {
  clockIn: Date;
  clockOut: Date | null;
  breakMinutes: number;
}

/** The parts of a membership that pay depends on. */
export interface PayableMember {
  employmentType: EmploymentType;
  /** Base hourly rate in cents. */
  hourlyRate: number;
  contractedHours: number | null;
}

export interface PayVenue {
  award: AwardCode;
  timezone: string;
  weekStartsOn: number;
}

/**
 * A timesheet entry on the venue's clock, in the form the award rules take.
 * Returns null for an entry that has not been clocked out.
 */
export function toWorkedSpan(entry: PayableEntry, timeZone: string): WorkedSpan | null {
  if (!entry.clockOut) return null;
  const date = formatInTimeZone(entry.clockIn, timeZone, "yyyy-MM-dd");
  const hours = Number(formatInTimeZone(entry.clockIn, timeZone, "H"));
  const minutes = Number(formatInTimeZone(entry.clockIn, timeZone, "m"));
  const startMinutes = hours * 60 + minutes;
  const worked = Math.round((entry.clockOut.getTime() - entry.clockIn.getTime()) / 60_000);
  if (worked <= 0) return null;
  return { date, startMinutes, endMinutes: startMinutes + worked, breakMinutes: entry.breakMinutes };
}

/**
 * Pay for a set of timesheet entries belonging to one person: the member's
 * hourly rate and the venue's award applied to the entries' worked time.
 */
export function payForEntries(
  entries: PayableEntry[],
  member: PayableMember,
  venue: PayVenue,
  holidays: string[],
): PayBreakdown {
  const spans = entries
    .map((entry) => toWorkedSpan(entry, venue.timezone))
    .filter((span): span is WorkedSpan => span !== null);

  return calculatePay({
    award: venue.award,
    employmentType: member.employmentType,
    baseRateCents: member.hourlyRate,
    entries: spans,
    holidays,
    weekStartsOn: venue.weekStartsOn,
    contractedWeeklyMinutes: member.contractedHours ? member.contractedHours * 60 : null,
  });
}
