import { and, asc, between, eq } from "drizzle-orm";

import { db } from "@/db";
import { rotaWeeks, shifts, venueMembers } from "@/db/schema";
import { apiMember, getApiSession, isManager } from "@/lib/auth";
import { addDays, isLocalDate, weekStartFor } from "@/lib/dates";
import { forbidden, json, problem, readJson, unauthorized, validationProblem } from "@/lib/http";

import { clashMessage, findClash, shiftBody, startsInPast } from "./validate";

/**
 * Shifts at a venue for a week. Managers get drafts as well as published
 * shifts, for the app's rota editor.
 */
export async function GET(request: Request) {
  const session = await getApiSession(request);
  if (!session) return unauthorized();

  const query = new URL(request.url).searchParams;
  const venueId = query.get("venueId") ?? "";
  const week = query.get("week") ?? "";
  if (!isLocalDate(week)) return problem(400, "bad_request", "week must be YYYY-MM-DD");

  const membership = await apiMember(session, venueId);
  if (!membership) return forbidden();

  const weekStart = weekStartFor(week, membership.venue.weekStartsOn);
  const conditions = [eq(shifts.venueId, venueId), between(shifts.date, weekStart, addDays(weekStart, 6))];
  if (!isManager(membership.member.role)) conditions.push(eq(shifts.status, "published"));

  const rows = await db
    .select()
    .from(shifts)
    .where(and(...conditions))
    .orderBy(asc(shifts.date), asc(shifts.startMinutes));

  return json({ weekStart, shifts: rows });
}

/** Creates a shift from the app's editor. Managers only. */
export async function POST(request: Request) {
  const session = await getApiSession(request);
  if (!session) return unauthorized();

  const parsed = shiftBody.safeParse(await readJson(request));
  if (!parsed.success) return validationProblem(parsed.error);
  const body = parsed.data;

  const membership = await apiMember(session, body.venueId, "manager");
  if (!membership) return forbidden();
  const { venue } = membership;

  if (startsInPast(body, venue.timezone)) {
    return problem(422, "in_the_past", "That shift would start in the past.");
  }

  if (body.memberId) {
    const [member] = await db
      .select({ id: venueMembers.id })
      .from(venueMembers)
      .where(
        and(
          eq(venueMembers.id, body.memberId),
          eq(venueMembers.venueId, body.venueId),
          eq(venueMembers.active, true),
        ),
      )
      .limit(1);
    if (!member) return problem(422, "unknown_member", "That person is not on the team at this venue.");

    const nearby = await db
      .select()
      .from(shifts)
      .where(
        and(eq(shifts.memberId, body.memberId), between(shifts.date, addDays(body.date, -1), addDays(body.date, 1))),
      );
    const clash = findClash(body, nearby);
    if (clash) return problem(409, "clash", clashMessage(clash));
  }

  const [week] = await db
    .select({ status: rotaWeeks.status })
    .from(rotaWeeks)
    .where(
      and(eq(rotaWeeks.venueId, body.venueId), eq(rotaWeeks.weekStart, weekStartFor(body.date, venue.weekStartsOn))),
    )
    .limit(1);

  const [created] = await db
    .insert(shifts)
    .values({
      venueId: body.venueId,
      memberId: body.memberId,
      date: body.date,
      startMinutes: body.startMinutes,
      endMinutes: body.endMinutes,
      breakMinutes: body.breakMinutes,
      position: body.position,
      note: body.note,
      status: week?.status === "published" ? "published" : "draft",
      createdBy: session.userId,
    })
    .returning();

  return json({ shift: created }, 201);
}
