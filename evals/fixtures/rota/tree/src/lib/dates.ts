/**
 * Calendar-date arithmetic on "YYYY-MM-DD" strings. Nothing here knows about
 * time zones: a date is the venue's own calendar date.
 */

import { MINUTES_PER_DAY } from "./constants";

export type LocalDate = string;

const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

export function isLocalDate(value: string): value is LocalDate {
  const match = DATE_PATTERN.exec(value);
  if (!match) return false;
  const [, y, m, d] = match;
  const parsed = new Date(Date.UTC(Number(y), Number(m) - 1, Number(d)));
  return parsed.getUTCMonth() === Number(m) - 1 && parsed.getUTCDate() === Number(d);
}

function toUtcDays(date: LocalDate): number {
  const match = DATE_PATTERN.exec(date);
  if (!match) throw new RangeError(`Not a calendar date: ${date}`);
  return Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])) / 86_400_000;
}

function fromUtcDays(days: number): LocalDate {
  return new Date(days * 86_400_000).toISOString().slice(0, 10);
}

export function addDays(date: LocalDate, days: number): LocalDate {
  return fromUtcDays(toUtcDays(date) + days);
}

/** Whole days from `from` to `to`; negative when `to` is earlier. */
export function daysBetween(from: LocalDate, to: LocalDate): number {
  return toUtcDays(to) - toUtcDays(from);
}

/** 0 is Sunday. */
export function weekdayOf(date: LocalDate): number {
  return new Date(toUtcDays(date) * 86_400_000).getUTCDay();
}

/** The first day of the week containing `date`, for a venue whose week starts on `weekStartsOn`. */
export function weekStartFor(date: LocalDate, weekStartsOn: number): LocalDate {
  const offset = (weekdayOf(date) - weekStartsOn + 7) % 7;
  return addDays(date, -offset);
}

export function weekDates(weekStart: LocalDate): LocalDate[] {
  return Array.from({ length: 7 }, (_, index) => addDays(weekStart, index));
}

/**
 * Reads the `week` URL parameter of the rota editor. Anything that is not a
 * date falls back to the week containing `today`; a date in the middle of a
 * week is moved to that week's first day.
 */
export function parseWeekParam(
  param: string | undefined,
  today: LocalDate,
  weekStartsOn: number,
): LocalDate {
  if (param && isLocalDate(param)) return weekStartFor(param, weekStartsOn);
  return weekStartFor(today, weekStartsOn);
}

export function eachDate(from: LocalDate, to: LocalDate): LocalDate[] {
  const count = daysBetween(from, to);
  if (count < 0) return [];
  return Array.from({ length: count + 1 }, (_, index) => addDays(from, index));
}

/** "09:30" for 570. Minutes past midnight of the next day wrap round. */
export function minutesToLabel(minutes: number): string {
  const wrapped = ((minutes % MINUTES_PER_DAY) + MINUTES_PER_DAY) % MINUTES_PER_DAY;
  const hours = Math.floor(wrapped / 60);
  const mins = wrapped % 60;
  return `${String(hours).padStart(2, "0")}:${String(mins).padStart(2, "0")}`;
}

/** Minutes from midnight for "9:30" or "09:30"; null when it is not a time. */
export function parseTimeLabel(label: string): number | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec(label.trim());
  if (!match) return null;
  const hours = Number(match[1]);
  const mins = Number(match[2]);
  if (hours > 23 || mins > 59) return null;
  return hours * 60 + mins;
}

/**
 * Start and end minutes for a shift entered as two clock times. An end at or
 * before the start means the shift runs past midnight.
 */
export function spanFromLabels(
  start: string,
  end: string,
): { startMinutes: number; endMinutes: number } | null {
  const startMinutes = parseTimeLabel(start);
  const endMinutes = parseTimeLabel(end);
  if (startMinutes === null || endMinutes === null) return null;
  return {
    startMinutes,
    endMinutes: endMinutes <= startMinutes ? endMinutes + MINUTES_PER_DAY : endMinutes,
  };
}
