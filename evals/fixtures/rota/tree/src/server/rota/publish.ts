import { and, between, eq } from "drizzle-orm";

import { db } from "@/db";
import { rotaWeeks, shifts } from "@/db/schema";
import { addDays } from "@/lib/dates";
import { publish } from "@/server/events";

export interface PublishOutcome {
  weekStart: string;
  /** Shifts that went from draft to published in this call. */
  newlyPublished: number;
  /** All shifts in the week after publishing. */
  totalShifts: number;
}

/**
 * Publishes a week of the rota: marks the week and every draft shift in it as
 * published, then raises `rota.published` so staff are told. Publishing a
 * week again after changes is the same call.
 */
export async function publishWeek(
  venueId: string,
  weekStart: string,
  publishedBy: string,
): Promise<PublishOutcome> {
  const weekEnd = addDays(weekStart, 6);

  const outcome = await db.transaction(async (tx) => {
    await tx
      .insert(rotaWeeks)
      .values({ venueId, weekStart, status: "published", publishedAt: new Date(), publishedBy })
      .onConflictDoUpdate({
        target: [rotaWeeks.venueId, rotaWeeks.weekStart],
        set: { status: "published", publishedAt: new Date(), publishedBy },
      });

    const updated = await tx
      .update(shifts)
      .set({ status: "published", updatedAt: new Date() })
      .where(
        and(
          eq(shifts.venueId, venueId),
          eq(shifts.status, "draft"),
          between(shifts.date, weekStart, weekEnd),
        ),
      )
      .returning({ id: shifts.id });

    const all = await tx
      .select({ id: shifts.id })
      .from(shifts)
      .where(and(eq(shifts.venueId, venueId), between(shifts.date, weekStart, weekEnd)));

    return { weekStart, newlyPublished: updated.length, totalShifts: all.length };
  });

  await publish("rota.published", { venueId, weekStart, publishedBy });
  return outcome;
}

/** Puts a week back to draft. Shifts stay visible to staff as last published. */
export async function reopenWeek(venueId: string, weekStart: string): Promise<void> {
  await db
    .update(rotaWeeks)
    .set({ status: "draft" })
    .where(and(eq(rotaWeeks.venueId, venueId), eq(rotaWeeks.weekStart, weekStart)));
}
