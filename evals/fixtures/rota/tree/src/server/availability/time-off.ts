import { and, asc, desc, eq, gte } from "drizzle-orm";
import { formatInTimeZone } from "date-fns-tz";

import { db } from "@/db";
import { timeOffRequests, users, venueMembers, type TimeOffRequest } from "@/db/schema";
import type { TimeOffInput } from "@/lib/validation/availability";

export type TimeOffResult =
  | { ok: true; request: TimeOffRequest }
  | { ok: false; reason: "in_the_past" | "not_found" | "already_decided" };

export interface TimeOffRow {
  request: TimeOffRequest;
  memberName: string;
  position: string;
}

/** Asks for leave. Requests that start before today at the venue are refused. */
export async function requestTimeOff(
  member: { id: string; venueId: string },
  timeZone: string,
  input: TimeOffInput,
  now: Date = new Date(),
): Promise<TimeOffResult> {
  const today = formatInTimeZone(now, timeZone, "yyyy-MM-dd");
  if (input.startDate < today) return { ok: false, reason: "in_the_past" };

  const [request] = await db
    .insert(timeOffRequests)
    .values({
      venueId: member.venueId,
      memberId: member.id,
      startDate: input.startDate,
      endDate: input.endDate,
      reason: input.reason,
    })
    .returning();
  return { ok: true, request: request! };
}

/** Records a manager's decision on a pending request. */
export async function decideTimeOff(
  requestId: string,
  decision: "approved" | "declined",
  decidedBy: string,
): Promise<TimeOffResult> {
  const [existing] = await db.select().from(timeOffRequests).where(eq(timeOffRequests.id, requestId)).limit(1);
  if (!existing) return { ok: false, reason: "not_found" };
  if (existing.status !== "pending") return { ok: false, reason: "already_decided" };

  const [request] = await db
    .update(timeOffRequests)
    .set({ status: decision, decidedBy, decidedAt: new Date() })
    .where(eq(timeOffRequests.id, requestId))
    .returning();
  return { ok: true, request: request! };
}

/** Requests at a venue ending on or after `from`, pending first. */
export async function listVenueTimeOff(venueId: string, from: string): Promise<TimeOffRow[]> {
  const rows = await db
    .select({ request: timeOffRequests, memberName: users.name, position: venueMembers.position })
    .from(timeOffRequests)
    .innerJoin(venueMembers, eq(venueMembers.id, timeOffRequests.memberId))
    .innerJoin(users, eq(users.id, venueMembers.userId))
    .where(and(eq(timeOffRequests.venueId, venueId), gte(timeOffRequests.endDate, from)))
    .orderBy(asc(timeOffRequests.startDate));
  return [
    ...rows.filter((row) => row.request.status === "pending"),
    ...rows.filter((row) => row.request.status !== "pending"),
  ];
}

export async function listMemberTimeOff(memberId: string): Promise<TimeOffRequest[]> {
  return db
    .select()
    .from(timeOffRequests)
    .where(eq(timeOffRequests.memberId, memberId))
    .orderBy(desc(timeOffRequests.startDate))
    .limit(20);
}
