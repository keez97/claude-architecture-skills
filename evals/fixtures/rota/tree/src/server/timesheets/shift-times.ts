/**
 * Clock times for rota shifts.
 *
 * Timesheets hold UTC timestamps; the rota holds a date and minutes. These
 * helpers turn a rota shift into the clock-in and clock-out it stands for, and
 * a timestamp back into the venue's date, using the venue's UTC offset for
 * the day.
 */

const offsetFormatters = new Map<string, Intl.DateTimeFormat>();

function offsetFormatter(timeZone: string): Intl.DateTimeFormat {
  let formatter = offsetFormatters.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat("en-US", { timeZone, timeZoneName: "shortOffset" });
    offsetFormatters.set(timeZone, formatter);
  }
  return formatter;
}

/** Minutes the venue's zone is ahead of UTC on the given calendar date. */
export function offsetOnDate(date: string, timeZone: string): number {
  const midday = new Date(`${date}T12:00:00Z`);
  const name =
    offsetFormatter(timeZone)
      .formatToParts(midday)
      .find((part) => part.type === "timeZoneName")?.value ?? "GMT";
  const match = /GMT([+-])(\d{1,2})(?::(\d{2}))?/.exec(name);
  if (!match) return 0;
  const sign = match[1] === "-" ? -1 : 1;
  return sign * (Number(match[2]) * 60 + Number(match[3] ?? 0));
}

/** UTC timestamp of midnight on the venue's calendar date. */
export function dayStartUtc(date: string, timeZone: string): number {
  return Date.parse(`${date}T00:00:00Z`) - offsetOnDate(date, timeZone) * 60_000;
}

export interface ShiftTimes {
  date: string;
  startMinutes: number;
  endMinutes: number;
}

/** The clock-in and clock-out a rota shift stands for. */
export function shiftClockTimes(shift: ShiftTimes, timeZone: string): { clockIn: Date; clockOut: Date } {
  const dayStart = dayStartUtc(shift.date, timeZone);
  return {
    clockIn: new Date(dayStart + shift.startMinutes * 60_000),
    clockOut: new Date(dayStart + shift.endMinutes * 60_000),
  };
}

/** The venue's calendar date at a timestamp. */
export function venueDateOf(instant: Date, timeZone: string): string {
  // Shift the timestamp by the venue's offset and read the date off it.
  const utcDate = instant.toISOString().slice(0, 10);
  const shifted = new Date(instant.getTime() + offsetOnDate(utcDate, timeZone) * 60_000);
  return shifted.toISOString().slice(0, 10);
}

/**
 * Snaps a clock-in to the rostered start when the person clocks in a little
 * early, so that arriving five minutes before a shift is not paid as extra
 * time. Later clock-ins are kept as they are.
 */
export function snapClockIn(clockIn: Date, shift: ShiftTimes, timeZone: string, graceMinutes = 10): Date {
  const rostered = shiftClockTimes(shift, timeZone).clockIn;
  const early = (rostered.getTime() - clockIn.getTime()) / 60_000;
  return early > 0 && early <= graceMinutes ? rostered : clockIn;
}

/** Rounds a timestamp to the nearest minute. */
export function toWholeMinute(instant: Date): Date {
  return new Date(Math.round(instant.getTime() / 60_000) * 60_000);
}
