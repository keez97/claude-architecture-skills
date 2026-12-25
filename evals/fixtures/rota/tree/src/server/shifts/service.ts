import { and, between, eq, ne } from "drizzle-orm";

import { db } from "@/db";
import { rotaWeeks, shifts, venueMembers, venues, type Shift } from "@/db/schema";
import { addDays, weekStartFor } from "@/lib/dates";
import type { ShiftInput } from "@/lib/validation/shift";

import { checkShift, type Violation } from "./rules";

export type ShiftResult =
  | { ok: true; shift: Shift }
  | { ok: false; reason: "not_found" }
  | { ok: false; reason: "inactive_member" }
  | { ok: false; reason: "rules"; violations: Violation[] };

async function venueZone(venueId: string): Promise<{ timezone: string; weekStartsOn: number } | null> {
  const [venue] = await db
    .select({ timezone: venues.timezone, weekStartsOn: venues.weekStartsOn })
    .from(venues)
    .where(eq(venues.id, venueId))
    .limit(1);
  return venue ?? null;
}

/**
 * The person's shifts on the day before, the day of and the day after `date`,
 * which is as far as an overlap or a rest breach can reach.
 */
async function neighbouringShifts(memberId: string, date: string, excludeShiftId?: string): Promise<Shift[]> {
  const conditions = [
    eq(shifts.memberId, memberId),
    between(shifts.date, addDays(date, -1), addDays(date, 1)),
  ];
  if (excludeShiftId) conditions.push(ne(shifts.id, excludeShiftId));
  return db.select().from(shifts).where(and(...conditions));
}

async function memberBelongs(memberId: string, venueId: string): Promise<boolean> {
  const [member] = await db
    .select({ id: venueMembers.id })
    .from(venueMembers)
    .where(
      and(eq(venueMembers.id, memberId), eq(venueMembers.venueId, venueId), eq(venueMembers.active, true)),
    )
    .limit(1);
  return Boolean(member);
}

async function runRules(
  venueId: string,
  candidate: { id?: string; memberId: string | null; date: string; startMinutes: number; endMinutes: number },
): Promise<ShiftResult | null> {
  if (!candidate.memberId) return null;
  if (!(await memberBelongs(candidate.memberId, venueId))) {
    return { ok: false, reason: "inactive_member" };
  }
  const venue = await venueZone(venueId);
  if (!venue) return { ok: false, reason: "not_found" };

  const others = await neighbouringShifts(candidate.memberId, candidate.date, candidate.id);
  const violations = checkShift(candidate, others, venue.timezone);
  return violations.length > 0 ? { ok: false, reason: "rules", violations } : null;
}

/** Whether the week a date falls in has been published for the venue. */
async function weekIsPublished(venueId: string, date: string): Promise<boolean> {
  const venue = await venueZone(venueId);
  if (!venue) return false;
  const [week] = await db
    .select({ status: rotaWeeks.status })
    .from(rotaWeeks)
    .where(
      and(eq(rotaWeeks.venueId, venueId), eq(rotaWeeks.weekStart, weekStartFor(date, venue.weekStartsOn))),
    )
    .limit(1);
  return week?.status === "published";
}

export async function getShift(shiftId: string): Promise<Shift | null> {
  const [shift] = await db.select().from(shifts).where(eq(shifts.id, shiftId)).limit(1);
  return shift ?? null;
}

/**
 * Adds a shift to the rota. A shift added to a week that is already published
 * is published straight away, so staff see it without another publish.
 */
export async function createShift(venueId: string, input: ShiftInput, createdBy: string): Promise<ShiftResult> {
  const rejected = await runRules(venueId, input);
  if (rejected) return rejected;

  const status = (await weekIsPublished(venueId, input.date)) ? "published" : "draft";
  const [shift] = await db
    .insert(shifts)
    .values({ ...input, venueId, status, createdBy })
    .returning();
  return { ok: true, shift: shift! };
}

export async function updateShift(shiftId: string, input: ShiftInput): Promise<ShiftResult> {
  const existing = await getShift(shiftId);
  if (!existing) return { ok: false, reason: "not_found" };

  const rejected = await runRules(existing.venueId, { ...input, id: shiftId });
  if (rejected) return rejected;

  const [shift] = await db
    .update(shifts)
    .set({ ...input, updatedAt: new Date() })
    .where(eq(shifts.id, shiftId))
    .returning();
  return { ok: true, shift: shift! };
}

/** Moves a shift to another day or another person, keeping its times. */
export async function moveShift(
  shiftId: string,
  target: { date: string; memberId: string | null },
): Promise<ShiftResult> {
  const existing = await getShift(shiftId);
  if (!existing) return { ok: false, reason: "not_found" };

  const rejected = await runRules(existing.venueId, {
    id: shiftId,
    memberId: target.memberId,
    date: target.date,
    startMinutes: existing.startMinutes,
    endMinutes: existing.endMinutes,
  });
  if (rejected) return rejected;

  const [shift] = await db
    .update(shifts)
    .set({ date: target.date, memberId: target.memberId, updatedAt: new Date() })
    .where(eq(shifts.id, shiftId))
    .returning();
  return { ok: true, shift: shift! };
}

/** Removes a shift and returns it, or null when there was nothing to remove. */
export async function deleteShift(shiftId: string): Promise<Shift | null> {
  const [shift] = await db.delete(shifts).where(eq(shifts.id, shiftId)).returning();
  return shift ?? null;
}

/** Gives a shift to a different member without running the editor's form. */
export async function reassignShift(shiftId: string, memberId: string): Promise<ShiftResult> {
  const existing = await getShift(shiftId);
  if (!existing) return { ok: false, reason: "not_found" };
  return moveShift(shiftId, { date: existing.date, memberId });
}
