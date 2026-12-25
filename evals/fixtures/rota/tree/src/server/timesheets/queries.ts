import { and, asc, desc, eq, gte, isNull, lt } from "drizzle-orm";
import { fromZonedTime } from "date-fns-tz";

import { db } from "@/db";
import { shifts, timesheets, users, venueMembers, type Shift, type Timesheet } from "@/db/schema";
import { addDays } from "@/lib/dates";

export interface TimesheetRow {
  timesheet: Timesheet;
  memberName: string;
  position: string;
  /** The rota shift the entry was worked against, when there was one. */
  shift: Shift | null;
}

/** The UTC range covering the venue-local dates `from` to `to` inclusive. */
export function localRange(from: string, to: string, timeZone: string): { start: Date; end: Date } {
  return {
    start: fromZonedTime(`${from}T00:00:00`, timeZone),
    end: fromZonedTime(`${addDays(to, 1)}T00:00:00`, timeZone),
  };
}

/** Every entry that was clocked in during the venue's week, with who and which shift. */
export async function listWeekTimesheets(
  venueId: string,
  weekStart: string,
  timeZone: string,
): Promise<TimesheetRow[]> {
  const range = localRange(weekStart, addDays(weekStart, 6), timeZone);
  return db
    .select({
      timesheet: timesheets,
      memberName: users.name,
      position: venueMembers.position,
      shift: shifts,
    })
    .from(timesheets)
    .innerJoin(venueMembers, eq(venueMembers.id, timesheets.memberId))
    .innerJoin(users, eq(users.id, venueMembers.userId))
    .leftJoin(shifts, eq(shifts.id, timesheets.shiftId))
    .where(
      and(
        eq(timesheets.venueId, venueId),
        gte(timesheets.clockIn, range.start),
        lt(timesheets.clockIn, range.end),
      ),
    )
    .orderBy(asc(users.name), asc(timesheets.clockIn));
}

/** A person's most recent entries, newest first. */
export async function listMemberTimesheets(memberId: string, limit = 30): Promise<Timesheet[]> {
  return db
    .select()
    .from(timesheets)
    .where(eq(timesheets.memberId, memberId))
    .orderBy(desc(timesheets.clockIn))
    .limit(limit);
}

/** The entry a person is currently clocked in on, if any. */
export async function findOpenTimesheet(memberId: string): Promise<Timesheet | null> {
  const [open] = await db
    .select()
    .from(timesheets)
    .where(and(eq(timesheets.memberId, memberId), isNull(timesheets.clockOut)))
    .orderBy(desc(timesheets.clockIn))
    .limit(1);
  return open ?? null;
}

/** Approved, clocked-out entries of a venue between two venue-local dates. */
export async function listApprovedTimesheets(
  venueId: string,
  from: string,
  to: string,
  timeZone: string,
): Promise<Timesheet[]> {
  const range = localRange(from, to, timeZone);
  return db
    .select()
    .from(timesheets)
    .where(
      and(
        eq(timesheets.venueId, venueId),
        eq(timesheets.status, "approved"),
        gte(timesheets.clockIn, range.start),
        lt(timesheets.clockIn, range.end),
      ),
    )
    .orderBy(asc(timesheets.clockIn));
}

export async function getTimesheet(timesheetId: string): Promise<Timesheet | null> {
  const [row] = await db.select().from(timesheets).where(eq(timesheets.id, timesheetId)).limit(1);
  return row ?? null;
}
