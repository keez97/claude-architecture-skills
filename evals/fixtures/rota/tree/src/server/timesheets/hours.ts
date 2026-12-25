/** Arithmetic on timesheet entries that needs no database. */

export interface HoursEntry {
  memberId: string;
  clockIn: Date;
  clockOut: Date | null;
  breakMinutes: number;
  status: "open" | "submitted" | "approved" | "rejected";
}

/** Paid minutes of an entry: time on the clock less the unpaid break. Zero while still clocked in. */
export function workedMinutes(entry: Pick<HoursEntry, "clockIn" | "clockOut" | "breakMinutes">): number {
  if (!entry.clockOut) return 0;
  const onClock = Math.round((entry.clockOut.getTime() - entry.clockIn.getTime()) / 60_000);
  return Math.max(0, onClock - entry.breakMinutes);
}

export interface MemberHours {
  memberId: string;
  entries: number;
  workedMinutes: number;
  approvedMinutes: number;
  /** Entries waiting for a manager. */
  pending: number;
}

/** Totals per person, in the order people first appear. */
export function totalsByMember(entries: HoursEntry[]): MemberHours[] {
  const totals = new Map<string, MemberHours>();
  for (const entry of entries) {
    let total = totals.get(entry.memberId);
    if (!total) {
      total = { memberId: entry.memberId, entries: 0, workedMinutes: 0, approvedMinutes: 0, pending: 0 };
      totals.set(entry.memberId, total);
    }
    if (entry.status === "rejected") continue;
    const minutes = workedMinutes(entry);
    total.entries += 1;
    total.workedMinutes += minutes;
    if (entry.status === "approved") total.approvedMinutes += minutes;
    if (entry.status === "submitted") total.pending += 1;
  }
  return [...totals.values()];
}

/**
 * Difference between what was worked and what was rostered, in minutes.
 * Positive when the person worked longer than the shift.
 */
export function variance(
  entry: Pick<HoursEntry, "clockIn" | "clockOut" | "breakMinutes">,
  shift: { startMinutes: number; endMinutes: number; breakMinutes: number } | null,
): number | null {
  if (!shift || !entry.clockOut) return null;
  const rostered = shift.endMinutes - shift.startMinutes - shift.breakMinutes;
  return workedMinutes(entry) - rostered;
}

/** Whether an entry can still be changed by the person it belongs to. */
export function editableByOwner(status: HoursEntry["status"]): boolean {
  return status === "open" || status === "submitted" || status === "rejected";
}
