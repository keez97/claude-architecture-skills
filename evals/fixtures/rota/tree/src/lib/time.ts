/**
 * Venue-local time and UTC.
 *
 * The rota works in the venue's wall-clock time: a calendar date plus minutes
 * from midnight. Timesheets, reminders and anything compared with "now" work
 * in UTC instants. These helpers convert between the two for an IANA zone and
 * give the right answer on the days the clocks change.
 */

import type { LocalDate } from "./dates";

export interface LocalTime {
  date: LocalDate;
  /** Minutes from midnight, 0 to 1439. */
  minutes: number;
}

/** A stretch of wall-clock time as the rota stores it. */
export interface LocalSpan {
  date: LocalDate;
  startMinutes: number;
  /** Minutes from midnight of `date`; past 1440 is the following day. */
  endMinutes: number;
}

export interface Interval {
  start: Date;
  end: Date;
}

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatterFor(timeZone: string): Intl.DateTimeFormat {
  let formatter = formatters.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat("en-AU", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    formatters.set(timeZone, formatter);
  }
  return formatter;
}

interface WallClock {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

function wallClockAt(instant: Date, timeZone: string): WallClock {
  const fields: Record<string, number> = {};
  for (const part of formatterFor(timeZone).formatToParts(instant)) {
    if (part.type !== "literal") fields[part.type] = Number(part.value);
  }
  return {
    year: fields.year ?? 0,
    month: fields.month ?? 1,
    day: fields.day ?? 1,
    hour: fields.hour ?? 0,
    minute: fields.minute ?? 0,
    second: fields.second ?? 0,
  };
}

/** Minutes the zone is ahead of UTC at the given instant (Sydney in July: 600). */
export function zoneOffsetMinutes(instant: Date, timeZone: string): number {
  const wall = wallClockAt(instant, timeZone);
  const asIfUtc = Date.UTC(wall.year, wall.month - 1, wall.day, wall.hour, wall.minute, wall.second);
  const wholeSeconds = Math.floor(instant.getTime() / 1000) * 1000;
  return Math.round((asIfUtc - wholeSeconds) / 60_000);
}

function parseDate(date: LocalDate): [number, number, number] {
  const [year, month, day] = date.split("-").map(Number);
  if (!year || !month || !day) throw new RangeError(`Not a calendar date: ${date}`);
  return [year, month, day];
}

/**
 * The instant at which the venue's clocks read `minutes` past midnight on
 * `date`. Minutes may run past 1440 into the following days.
 *
 * Two wall-clock times need a rule. A time skipped when the clocks go forward
 * (02:30 on the spring change) is taken as the same distance past the change
 * (03:30). A time that happens twice when the clocks go back is taken as the
 * second occurrence.
 */
export function localToUtc(date: LocalDate, minutes: number, timeZone: string): Date {
  const [year, month, day] = parseDate(date);
  const wallAsUtc = Date.UTC(year, month - 1, day) + minutes * 60_000;

  const firstOffset = zoneOffsetMinutes(new Date(wallAsUtc), timeZone);
  let instant = wallAsUtc - firstOffset * 60_000;

  const secondOffset = zoneOffsetMinutes(new Date(instant), timeZone);
  if (secondOffset !== firstOffset) {
    instant = wallAsUtc - secondOffset * 60_000;
  }
  return new Date(instant);
}

/** The venue's calendar date and minutes past midnight at the given instant. */
export function utcToLocal(instant: Date, timeZone: string): LocalTime {
  const wall = wallClockAt(instant, timeZone);
  const date = [
    String(wall.year).padStart(4, "0"),
    String(wall.month).padStart(2, "0"),
    String(wall.day).padStart(2, "0"),
  ].join("-");
  return { date, minutes: wall.hour * 60 + wall.minute };
}

/** The first instant of the venue's calendar day. */
export function startOfLocalDay(date: LocalDate, timeZone: string): Date {
  return localToUtc(date, 0, timeZone);
}

/** The venue's calendar date right now. */
export function localToday(timeZone: string, now: Date = new Date()): LocalDate {
  return utcToLocal(now, timeZone).date;
}

/** The real start and end of a rota span. */
export function spanToInterval(span: LocalSpan, timeZone: string): Interval {
  return {
    start: localToUtc(span.date, span.startMinutes, timeZone),
    end: localToUtc(span.date, span.endMinutes, timeZone),
  };
}

/**
 * Minutes that actually pass during a rota span. Equal to
 * `endMinutes - startMinutes` except across a clock change, where a night
 * shift is an hour shorter or longer than its wall-clock length.
 */
export function elapsedMinutes(span: LocalSpan, timeZone: string): number {
  const { start, end } = spanToInterval(span, timeZone);
  return Math.round((end.getTime() - start.getTime()) / 60_000);
}

export function minutesBetween(earlier: Date, later: Date): number {
  return Math.round((later.getTime() - earlier.getTime()) / 60_000);
}

export function intervalsOverlap(a: Interval, b: Interval): boolean {
  return a.start < b.end && b.start < a.end;
}

/**
 * Splits an interval at each local midnight it crosses, returning the pieces
 * as wall-clock spans on their own calendar dates. Used where a rule applies
 * per calendar day, such as weekend rates.
 */
export function splitAtLocalMidnight(interval: Interval, timeZone: string): LocalSpan[] {
  const pieces: LocalSpan[] = [];
  let cursor = interval.start;
  while (cursor < interval.end) {
    const local = utcToLocal(cursor, timeZone);
    const nextMidnight = localToUtc(local.date, 1440, timeZone);
    const pieceEnd = nextMidnight < interval.end ? nextMidnight : interval.end;
    const endLocal = utcToLocal(pieceEnd, timeZone);
    const endMinutes = endLocal.date === local.date ? endLocal.minutes : 1440;
    if (endMinutes > local.minutes) {
      pieces.push({ date: local.date, startMinutes: local.minutes, endMinutes });
    }
    cursor = pieceEnd;
  }
  return pieces;
}
