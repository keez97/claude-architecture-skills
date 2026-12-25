import { formatInTimeZone } from "date-fns-tz";

import { WEEKDAY_SHORT } from "./constants";
import { addDays, minutesToLabel, weekdayOf, type LocalDate } from "./dates";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "Mon 10 Mar" */
export function formatDate(date: LocalDate): string {
  const [, month, day] = date.split("-").map(Number);
  return `${WEEKDAY_SHORT[weekdayOf(date)]} ${day} ${MONTHS[(month ?? 1) - 1]}`;
}

/** "10 Mar – 16 Mar" for the week starting on the given date. */
export function formatWeekRange(weekStart: LocalDate): string {
  const end = addDays(weekStart, 6);
  const short = (date: LocalDate) => {
    const [, month, day] = date.split("-").map(Number);
    return `${day} ${MONTHS[(month ?? 1) - 1]}`;
  };
  return `${short(weekStart)} – ${short(end)}`;
}

/** "9:00am" */
export function formatClock(minutes: number): string {
  const label = minutesToLabel(minutes);
  const [hours = 0, mins = 0] = label.split(":").map(Number);
  const suffix = hours < 12 ? "am" : "pm";
  const twelve = hours % 12 === 0 ? 12 : hours % 12;
  return `${twelve}:${String(mins).padStart(2, "0")}${suffix}`;
}

/** "9:00am – 5:00pm" */
export function formatSpan(startMinutes: number, endMinutes: number): string {
  return `${formatClock(startMinutes)} – ${formatClock(endMinutes)}`;
}

/** "7h 30m", or "8h" when there are no odd minutes. */
export function formatDuration(minutes: number): string {
  const hours = Math.floor(minutes / 60);
  const mins = minutes % 60;
  if (hours === 0) return `${mins}m`;
  return mins === 0 ? `${hours}h` : `${hours}h ${mins}m`;
}

/** A UTC instant shown on the venue's clock: "Mon 10 Mar, 9:02am". */
export function formatInstant(instant: Date, timeZone: string): string {
  return formatInTimeZone(instant, timeZone, "EEE d MMM, h:mmaaa");
}

/** Only the time of an instant on the venue's clock: "9:02am". */
export function formatInstantTime(instant: Date, timeZone: string): string {
  return formatInTimeZone(instant, timeZone, "h:mmaaa");
}

/** Today's date at a venue. */
export function todayIn(timeZone: string, now: Date = new Date()): LocalDate {
  return formatInTimeZone(now, timeZone, "yyyy-MM-dd");
}

export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  const first = parts[0]?.[0] ?? "";
  const last = parts.length > 1 ? (parts[parts.length - 1]?.[0] ?? "") : "";
  return (first + last).toUpperCase();
}
