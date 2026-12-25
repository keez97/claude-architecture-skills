import { MINUTES_PER_DAY } from "@/lib/constants";
import { weekdayOf } from "@/lib/dates";

export interface Window {
  memberId: string;
  /** 0 is Sunday. */
  weekday: number;
  startMinutes: number;
  endMinutes: number;
  kind: "available" | "preferred" | "unavailable";
}

export interface Leave {
  memberId: string;
  startDate: string;
  endDate: string;
}

export interface PlannedShift {
  memberId: string | null;
  date: string;
  startMinutes: number;
  endMinutes: number;
}

export type Conflict = { kind: "unavailable"; window: Window } | { kind: "leave"; leave: Leave };

function overlaps(aStart: number, aEnd: number, bStart: number, bEnd: number): boolean {
  return aStart < bEnd && bStart < aEnd;
}

/**
 * What stands in the way of a person working a shift: their "unavailable"
 * windows and their approved leave. A shift that runs past midnight is also
 * checked against the next weekday's windows. These are warnings in the
 * editor, not rules: a manager can still save the shift.
 */
export function findConflicts(shift: PlannedShift, windows: Window[], leave: Leave[]): Conflict[] {
  if (!shift.memberId) return [];
  const conflicts: Conflict[] = [];
  const weekday = weekdayOf(shift.date);
  const nextWeekday = (weekday + 1) % 7;

  for (const window of windows) {
    if (window.memberId !== shift.memberId || window.kind !== "unavailable") continue;
    const sameDay =
      window.weekday === weekday &&
      overlaps(shift.startMinutes, Math.min(shift.endMinutes, MINUTES_PER_DAY), window.startMinutes, window.endMinutes);
    const nextDay =
      shift.endMinutes > MINUTES_PER_DAY &&
      window.weekday === nextWeekday &&
      overlaps(0, shift.endMinutes - MINUTES_PER_DAY, window.startMinutes, window.endMinutes);
    if (sameDay || nextDay) conflicts.push({ kind: "unavailable", window });
  }

  for (const entry of leave) {
    if (entry.memberId === shift.memberId && entry.startDate <= shift.date && entry.endDate >= shift.date) {
      conflicts.push({ kind: "leave", leave: entry });
    }
  }
  return conflicts;
}

/** Whether a shift sits inside one of the person's "preferred" windows. */
export function isPreferred(shift: PlannedShift, windows: Window[]): boolean {
  if (!shift.memberId) return false;
  const weekday = weekdayOf(shift.date);
  return windows.some(
    (window) =>
      window.memberId === shift.memberId &&
      window.kind === "preferred" &&
      window.weekday === weekday &&
      window.startMinutes <= shift.startMinutes &&
      window.endMinutes >= Math.min(shift.endMinutes, MINUTES_PER_DAY),
  );
}
