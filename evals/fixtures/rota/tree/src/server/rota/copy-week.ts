import { and, between, eq } from "drizzle-orm";

import { db } from "@/db";
import { shifts, timeOffRequests, venueMembers, type NewShift, type Shift } from "@/db/schema";
import { addDays, daysBetween } from "@/lib/dates";

export interface CopyOutcome {
  copied: number;
  /** Shifts left out because the person is on approved leave or no longer active. */
  skipped: number;
}

interface Leave {
  memberId: string;
  startDate: string;
  endDate: string;
}

/**
 * Works out the shifts to create when one week is copied onto another. Pure:
 * the source shifts, who is still active and who is on leave are passed in.
 * A shift whose person has left or is on leave that day is left out, unless
 * open shifts are wanted, in which case it is copied with nobody on it.
 */
export function planCopy(
  source: Shift[],
  fromWeek: string,
  toWeek: string,
  activeMemberIds: ReadonlySet<string>,
  leave: Leave[],
  options: { includeOpenShifts: boolean; createdBy: string },
): { create: NewShift[]; skipped: number } {
  const offset = daysBetween(fromWeek, toWeek);
  const create: NewShift[] = [];
  let skipped = 0;

  for (const shift of source) {
    const date = addDays(shift.date, offset);
    let memberId = shift.memberId;

    if (memberId) {
      const unavailable =
        !activeMemberIds.has(memberId) ||
        leave.some((entry) => entry.memberId === memberId && entry.startDate <= date && entry.endDate >= date);
      if (unavailable) {
        if (!options.includeOpenShifts) {
          skipped += 1;
          continue;
        }
        memberId = null;
      }
    } else if (!options.includeOpenShifts) {
      skipped += 1;
      continue;
    }

    create.push({
      venueId: shift.venueId,
      memberId,
      date,
      startMinutes: shift.startMinutes,
      endMinutes: shift.endMinutes,
      breakMinutes: shift.breakMinutes,
      position: shift.position,
      note: shift.note,
      status: "draft",
      createdBy: options.createdBy,
    });
  }
  return { create, skipped };
}

/** Copies every shift of one week onto another week as drafts. */
export async function copyWeek(
  venueId: string,
  fromWeek: string,
  toWeek: string,
  options: { includeOpenShifts: boolean; createdBy: string },
): Promise<CopyOutcome> {
  const [source, members, leave] = await Promise.all([
    db
      .select()
      .from(shifts)
      .where(and(eq(shifts.venueId, venueId), between(shifts.date, fromWeek, addDays(fromWeek, 6)))),
    db
      .select({ id: venueMembers.id })
      .from(venueMembers)
      .where(and(eq(venueMembers.venueId, venueId), eq(venueMembers.active, true))),
    db
      .select({
        memberId: timeOffRequests.memberId,
        startDate: timeOffRequests.startDate,
        endDate: timeOffRequests.endDate,
      })
      .from(timeOffRequests)
      .where(and(eq(timeOffRequests.venueId, venueId), eq(timeOffRequests.status, "approved"))),
  ]);

  const plan = planCopy(source, fromWeek, toWeek, new Set(members.map((member) => member.id)), leave, options);
  if (plan.create.length > 0) {
    await db.insert(shifts).values(plan.create);
  }
  return { copied: plan.create.length, skipped: plan.skipped };
}
