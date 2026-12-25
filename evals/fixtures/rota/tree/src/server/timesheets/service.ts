import { and, eq, gte, inArray, lt } from "drizzle-orm";
import { formatInTimeZone } from "date-fns-tz";

import { db } from "@/db";
import { shifts, timesheets, type Timesheet } from "@/db/schema";
import { addDays } from "@/lib/dates";
import type { TimesheetEditInput } from "@/lib/validation/timesheet";
import { publish } from "@/server/events";

import { findOpenTimesheet, getTimesheet, localRange } from "./queries";
import { snapClockIn, toWholeMinute } from "./shift-times";

export type ClockResult =
  | { ok: true; timesheet: Timesheet }
  | { ok: false; reason: "already_clocked_in" | "not_clocked_in" };

/**
 * Clocks a person in. If they have a published shift today that has not been
 * clocked against, the entry is linked to it and a slightly early clock-in is
 * snapped to the rostered start.
 */
export async function clockIn(
  venue: { id: string; timezone: string },
  memberId: string,
  now: Date = new Date(),
): Promise<ClockResult> {
  if (await findOpenTimesheet(memberId)) {
    return { ok: false, reason: "already_clocked_in" };
  }

  const today = formatInTimeZone(now, venue.timezone, "yyyy-MM-dd");
  const todaysShifts = await db
    .select()
    .from(shifts)
    .where(and(eq(shifts.memberId, memberId), eq(shifts.date, today), eq(shifts.status, "published")));

  const taken = await db
    .select({ shiftId: timesheets.shiftId })
    .from(timesheets)
    .where(and(eq(timesheets.memberId, memberId), gte(timesheets.clockIn, new Date(now.getTime() - 86_400_000))));
  const takenIds = new Set(taken.map((row) => row.shiftId));

  const nowMinutes =
    Number(formatInTimeZone(now, venue.timezone, "H")) * 60 + Number(formatInTimeZone(now, venue.timezone, "m"));
  const shift = todaysShifts
    .filter((candidate) => !takenIds.has(candidate.id) && candidate.endMinutes > nowMinutes)
    .sort((a, b) => a.startMinutes - b.startMinutes)[0];

  const clockInAt = shift ? snapClockIn(toWholeMinute(now), shift, venue.timezone) : toWholeMinute(now);
  const [timesheet] = await db
    .insert(timesheets)
    .values({
      venueId: venue.id,
      memberId,
      shiftId: shift?.id ?? null,
      clockIn: clockInAt,
      status: "open",
      source: "clock",
    })
    .returning();
  return { ok: true, timesheet: timesheet! };
}

/** Clocks a person out of their open entry and submits it for approval. */
export async function clockOut(
  memberId: string,
  breakMinutes: number,
  now: Date = new Date(),
): Promise<ClockResult> {
  const open = await findOpenTimesheet(memberId);
  if (!open) return { ok: false, reason: "not_clocked_in" };

  const [timesheet] = await db
    .update(timesheets)
    .set({ clockOut: toWholeMinute(now), breakMinutes, status: "submitted" })
    .where(eq(timesheets.id, open.id))
    .returning();
  return { ok: true, timesheet: timesheet! };
}

/** Applies a correction to an entry and puts it back in the queue for approval. */
export async function editTimesheet(input: TimesheetEditInput): Promise<Timesheet | null> {
  const [timesheet] = await db
    .update(timesheets)
    .set({
      clockIn: input.clockIn,
      clockOut: input.clockOut,
      breakMinutes: input.breakMinutes,
      note: input.note,
      status: "submitted",
      approvedBy: null,
      approvedAt: null,
      rejectedReason: null,
    })
    .where(eq(timesheets.id, input.timesheetId))
    .returning();
  return timesheet ?? null;
}

/** Approves one entry. */
export async function approveTimesheet(
  timesheetId: string,
  approvedBy: string,
  timeZone: string,
): Promise<Timesheet | null> {
  const existing = await getTimesheet(timesheetId);
  if (!existing || !existing.clockOut) return null;

  const [timesheet] = await db
    .update(timesheets)
    .set({ status: "approved", approvedBy, approvedAt: new Date(), rejectedReason: null })
    .where(eq(timesheets.id, timesheetId))
    .returning();
  if (!timesheet) return null;

  const date = formatInTimeZone(timesheet.clockIn, timeZone, "yyyy-MM-dd");
  await publish("timesheets.approved", {
    venueId: timesheet.venueId,
    memberId: timesheet.memberId,
    timesheetIds: [timesheet.id],
    periodStart: date,
    periodEnd: date,
    approvedBy,
  });
  return timesheet;
}

/**
 * Approves every submitted entry of a venue's week in one go and raises one
 * `timesheets.approved` event per person. Returns how many entries were
 * approved.
 */
export async function approveWeek(
  venue: { id: string; timezone: string },
  weekStart: string,
  approvedBy: string,
): Promise<number> {
  const weekEnd = addDays(weekStart, 6);
  const range = localRange(weekStart, weekEnd, venue.timezone);

  const approved = await db
    .update(timesheets)
    .set({ status: "approved", approvedBy, approvedAt: new Date() })
    .where(
      and(
        eq(timesheets.venueId, venue.id),
        eq(timesheets.status, "submitted"),
        gte(timesheets.clockIn, range.start),
        lt(timesheets.clockIn, range.end),
      ),
    )
    .returning({ id: timesheets.id, memberId: timesheets.memberId });

  const byMember = new Map<string, string[]>();
  for (const row of approved) {
    const ids = byMember.get(row.memberId);
    if (ids) ids.push(row.id);
    else byMember.set(row.memberId, [row.id]);
  }

  for (const [memberId, timesheetIds] of byMember) {
    await publish("timesheets.approved", {
      venueId: venue.id,
      memberId,
      timesheetIds,
      periodStart: weekStart,
      periodEnd: weekEnd,
      approvedBy,
    });
  }
  return approved.length;
}

/** Sends an entry back to the person with a reason. */
export async function rejectTimesheet(timesheetId: string, reason: string): Promise<Timesheet | null> {
  const [timesheet] = await db
    .update(timesheets)
    .set({ status: "rejected", rejectedReason: reason, approvedBy: null, approvedAt: null })
    .where(eq(timesheets.id, timesheetId))
    .returning();
  return timesheet ?? null;
}

/** Removes entries; used when a week is filled from the rota a second time. */
export async function deleteTimesheets(ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  await db.delete(timesheets).where(inArray(timesheets.id, ids));
}
