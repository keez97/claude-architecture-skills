import { and, between, desc, eq, inArray, lt } from "drizzle-orm";
import { formatInTimeZone } from "date-fns-tz";

import { db } from "@/db";
import {
  shifts,
  swapRequests,
  timeOffRequests,
  users,
  venueMembers,
  venues,
  type Shift,
  type SwapRequest,
} from "@/db/schema";
import { addDays } from "@/lib/dates";
import type { SwapRequestInput } from "@/lib/validation/availability";

import { canRequestSwap, canTakeShift, type SwapRefusal } from "./eligibility";

export type SwapResult =
  | { ok: true; swap: SwapRequest }
  | { ok: false; reason: "not_found" | "not_open" | "not_your_shift" | SwapRefusal };

export interface SwapRow {
  swap: SwapRequest;
  shift: Shift;
  requesterName: string;
}

async function loadSwap(swapId: string) {
  const [row] = await db
    .select({ swap: swapRequests, shift: shifts, timezone: venues.timezone })
    .from(swapRequests)
    .innerJoin(shifts, eq(shifts.id, swapRequests.shiftId))
    .innerJoin(venues, eq(venues.id, swapRequests.venueId))
    .where(eq(swapRequests.id, swapId))
    .limit(1);
  return row ?? null;
}

/** Puts one of the member's own shifts up for a swap. */
export async function requestSwap(
  member: { id: string; venueId: string },
  timeZone: string,
  input: SwapRequestInput,
  now: Date = new Date(),
): Promise<SwapResult> {
  const [shift] = await db.select().from(shifts).where(eq(shifts.id, input.shiftId)).limit(1);
  if (!shift || shift.venueId !== member.venueId) return { ok: false, reason: "not_found" };
  if (shift.memberId !== member.id) return { ok: false, reason: "not_your_shift" };

  const refusal = canRequestSwap(shift, timeZone, now);
  if (refusal) return { ok: false, reason: refusal };

  const [swap] = await db
    .insert(swapRequests)
    .values({
      venueId: member.venueId,
      shiftId: shift.id,
      requestedBy: member.id,
      offeredTo: input.offeredTo,
      note: input.note,
    })
    .returning();
  return { ok: true, swap: swap! };
}

/** A colleague offers to take the shift. A manager still has to approve it. */
export async function acceptSwap(swapId: string, memberId: string, now: Date = new Date()): Promise<SwapResult> {
  const row = await loadSwap(swapId);
  if (!row) return { ok: false, reason: "not_found" };
  if (row.swap.status !== "open") return { ok: false, reason: "not_open" };

  const [theirShifts, theirLeave] = await Promise.all([
    db
      .select()
      .from(shifts)
      .where(
        and(
          eq(shifts.memberId, memberId),
          between(shifts.date, addDays(row.shift.date, -1), addDays(row.shift.date, 1)),
        ),
      ),
    db
      .select({ startDate: timeOffRequests.startDate, endDate: timeOffRequests.endDate })
      .from(timeOffRequests)
      .where(and(eq(timeOffRequests.memberId, memberId), eq(timeOffRequests.status, "approved"))),
  ]);

  const refusal = canTakeShift(
    row.shift,
    { memberId, theirShifts, theirLeave, offeredTo: row.swap.offeredTo },
    row.timezone,
    now,
  );
  if (refusal) return { ok: false, reason: refusal };

  const [swap] = await db
    .update(swapRequests)
    .set({ status: "accepted", acceptedBy: memberId })
    .where(eq(swapRequests.id, swapId))
    .returning();
  return { ok: true, swap: swap! };
}

/** A manager of the venue approves an accepted swap; the shift moves to the colleague. */
export async function approveSwap(swapId: string, decidedBy: string, venueId: string): Promise<SwapResult> {
  const row = await loadSwap(swapId);
  if (!row || row.swap.venueId !== venueId) return { ok: false, reason: "not_found" };
  if (row.swap.status !== "accepted" || !row.swap.acceptedBy) return { ok: false, reason: "not_open" };

  const swap = await db.transaction(async (tx) => {
    await tx
      .update(shifts)
      .set({ memberId: row.swap.acceptedBy, updatedAt: new Date() })
      .where(eq(shifts.id, row.shift.id));
    const [updated] = await tx
      .update(swapRequests)
      .set({ status: "approved", decidedBy, decidedAt: new Date() })
      .where(eq(swapRequests.id, swapId))
      .returning();
    return updated!;
  });
  return { ok: true, swap };
}

export async function declineSwap(swapId: string, decidedBy: string, venueId: string): Promise<SwapResult> {
  const row = await loadSwap(swapId);
  if (!row || row.swap.venueId !== venueId) return { ok: false, reason: "not_found" };
  if (row.swap.status !== "open" && row.swap.status !== "accepted") return { ok: false, reason: "not_open" };

  const [swap] = await db
    .update(swapRequests)
    .set({ status: "declined", decidedBy, decidedAt: new Date() })
    .where(eq(swapRequests.id, swapId))
    .returning();
  return { ok: true, swap: swap! };
}

/** The person who asked withdraws the request. */
export async function cancelSwap(swapId: string, memberId: string): Promise<SwapResult> {
  const row = await loadSwap(swapId);
  if (!row || row.swap.requestedBy !== memberId) return { ok: false, reason: "not_found" };
  if (row.swap.status !== "open" && row.swap.status !== "accepted") return { ok: false, reason: "not_open" };

  const [swap] = await db
    .update(swapRequests)
    .set({ status: "cancelled" })
    .where(eq(swapRequests.id, swapId))
    .returning();
  return { ok: true, swap: swap! };
}

/** Requests at a venue that are still in play, newest first. */
export async function listActiveSwaps(venueId: string): Promise<SwapRow[]> {
  return db
    .select({ swap: swapRequests, shift: shifts, requesterName: users.name })
    .from(swapRequests)
    .innerJoin(shifts, eq(shifts.id, swapRequests.shiftId))
    .innerJoin(venueMembers, eq(venueMembers.id, swapRequests.requestedBy))
    .innerJoin(users, eq(users.id, venueMembers.userId))
    .where(and(eq(swapRequests.venueId, venueId), inArray(swapRequests.status, ["open", "accepted"])))
    .orderBy(desc(swapRequests.createdAt));
}

/**
 * Closes requests whose shift date has passed at the venue. Called once a day
 * by the cron route; returns how many were closed.
 */
export async function expirePastSwaps(now: Date = new Date()): Promise<number> {
  const allVenues = await db.select({ id: venues.id, timezone: venues.timezone }).from(venues);
  let expired = 0;

  for (const venue of allVenues) {
    const today = formatInTimeZone(now, venue.timezone, "yyyy-MM-dd");
    const past = await db
      .select({ id: swapRequests.id })
      .from(swapRequests)
      .innerJoin(shifts, eq(shifts.id, swapRequests.shiftId))
      .where(
        and(
          eq(swapRequests.venueId, venue.id),
          inArray(swapRequests.status, ["open", "accepted"]),
          lt(shifts.date, today),
        ),
      );
    if (past.length === 0) continue;

    await db
      .update(swapRequests)
      .set({ status: "expired" })
      .where(
        inArray(
          swapRequests.id,
          past.map((row) => row.id),
        ),
      );
    expired += past.length;
  }
  return expired;
}
