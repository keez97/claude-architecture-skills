import { formatInTimeZone } from "date-fns-tz";

import { addDays, daysBetween } from "@/lib/dates";
import { formatDate } from "@/lib/format";

export interface PayPeriod {
  start: string;
  /** Inclusive. */
  end: string;
}

export interface PeriodSettings {
  payPeriod: "weekly" | "fortnightly";
  /** Any date on which a period starts. */
  payPeriodAnchor: string;
}

function lengthOf(kind: PeriodSettings["payPeriod"]): number {
  return kind === "weekly" ? 7 : 14;
}

/** The pay period a date falls in. Works for dates before the anchor too. */
export function periodContaining(date: string, settings: PeriodSettings): PayPeriod {
  const length = lengthOf(settings.payPeriod);
  const sinceAnchor = daysBetween(settings.payPeriodAnchor, date);
  const index = Math.floor(sinceAnchor / length);
  const start = addDays(settings.payPeriodAnchor, index * length);
  return { start, end: addDays(start, length - 1) };
}

export function previousPeriod(period: PayPeriod, settings: PeriodSettings): PayPeriod {
  const length = lengthOf(settings.payPeriod);
  return { start: addDays(period.start, -length), end: addDays(period.end, -length) };
}

/** The most recent periods, newest first, starting with the one in progress. */
export function recentPeriods(today: string, settings: PeriodSettings, count: number): PayPeriod[] {
  const periods: PayPeriod[] = [];
  let period = periodContaining(today, settings);
  for (let index = 0; index < count; index += 1) {
    periods.push(period);
    period = previousPeriod(period, settings);
  }
  return periods;
}

/** The period that most recently finished at the venue: the one payroll is run for. */
export function lastCompletedPeriod(
  venue: PeriodSettings & { timezone: string },
  now: Date = new Date(),
): PayPeriod {
  const today = formatInTimeZone(now, venue.timezone, "yyyy-MM-dd");
  return previousPeriod(periodContaining(today, venue), venue);
}

export function periodLabel(period: PayPeriod): string {
  return `${formatDate(period.start)} to ${formatDate(period.end)}`;
}

/** Whether two dates are the first and last day of one of the venue's periods. */
export function isWholePeriod(start: string, end: string, settings: PeriodSettings): boolean {
  const period = periodContaining(start, settings);
  return period.start === start && period.end === end;
}
