import { and, between, eq, inArray, isNotNull } from "drizzle-orm";

import { db } from "@/db";
import { shifts, timesheets } from "@/db/schema";
import { addDays } from "@/lib/dates";

import { shiftClockTimes } from "./shift-times";

export interface FillOutcome {
  created: number;
  /** Shifts that already had an entry and were left alone. */
  alreadyCovered: number;
}

/**
 * Creates a timesheet entry for every published shift in the week that nobody
 * clocked against, using the rostered times. For venues that do not use the
 * clock, this is how the week's hours get onto timesheets; for those that do,
 * it fills in for anyone who forgot. Entries arrive as "submitted" so a
 * manager still approves them.
 */
export async function fillWeekFromRota(
  venue: { id: string; timezone: string },
  weekStart: string,
): Promise<FillOutcome> {
  const weekShifts = await db
    .select()
    .from(shifts)
    .where(
      and(
        eq(shifts.venueId, venue.id),
        eq(shifts.status, "published"),
        isNotNull(shifts.memberId),
        between(shifts.date, weekStart, addDays(weekStart, 6)),
      ),
    );
  if (weekShifts.length === 0) return { created: 0, alreadyCovered: 0 };

  const covered = await db
    .select({ shiftId: timesheets.shiftId })
    .from(timesheets)
    .where(
      inArray(
        timesheets.shiftId,
        weekShifts.map((shift) => shift.id),
      ),
    );
  const coveredIds = new Set(covered.map((row) => row.shiftId));

  const missing = weekShifts.filter((shift) => !coveredIds.has(shift.id));
  if (missing.length > 0) {
    await db.insert(timesheets).values(
      missing.map((shift) => {
        const times = shiftClockTimes(shift, venue.timezone);
        return {
          venueId: venue.id,
          memberId: shift.memberId!,
          shiftId: shift.id,
          clockIn: times.clockIn,
          clockOut: times.clockOut,
          breakMinutes: shift.breakMinutes,
          status: "submitted" as const,
          source: "rota" as const,
        };
      }),
    );
  }

  return { created: missing.length, alreadyCovered: weekShifts.length - missing.length };
}
