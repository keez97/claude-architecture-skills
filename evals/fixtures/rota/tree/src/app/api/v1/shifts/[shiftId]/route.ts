import { and, between, eq } from "drizzle-orm";

import { db } from "@/db";
import { shifts } from "@/db/schema";
import { getApiSession } from "@/lib/auth";
import { addDays } from "@/lib/dates";
import { json, notFound, problem, readJson, unauthorized, validationProblem } from "@/lib/http";

import { clashMessage, findClash, shiftPatch } from "../validate";

type Context = { params: Promise<{ shiftId: string }> };

/** Changes a shift from the app's editor. */
export async function PATCH(request: Request, { params }: Context) {
  const session = await getApiSession(request);
  if (!session) return unauthorized();

  const { shiftId } = await params;
  const parsed = shiftPatch.safeParse(await readJson(request));
  if (!parsed.success) return validationProblem(parsed.error);

  const [existing] = await db.select().from(shifts).where(eq(shifts.id, shiftId)).limit(1);
  if (!existing) return notFound("Shift");

  const next = { ...existing, ...parsed.data };
  if (next.endMinutes <= next.startMinutes) {
    return problem(422, "invalid", "endMinutes must be after startMinutes");
  }

  if (next.memberId) {
    const nearby = await db
      .select()
      .from(shifts)
      .where(
        and(eq(shifts.memberId, next.memberId), between(shifts.date, addDays(next.date, -1), addDays(next.date, 1))),
      );
    const clash = findClash(next, nearby);
    if (clash) return problem(409, "clash", clashMessage(clash));
  }

  const [updated] = await db
    .update(shifts)
    .set({ ...parsed.data, updatedAt: new Date() })
    .where(eq(shifts.id, shiftId))
    .returning();

  return json({ shift: updated });
}

/** Removes a shift. */
export async function DELETE(request: Request, { params }: Context) {
  const session = await getApiSession(request);
  if (!session) return unauthorized();

  const { shiftId } = await params;
  const [removed] = await db.delete(shifts).where(eq(shifts.id, shiftId)).returning({ id: shifts.id });
  if (!removed) return notFound("Shift");

  return json({ ok: true });
}
