import { and, asc, eq } from "drizzle-orm";

import { db } from "@/db";
import { availability, type Availability } from "@/db/schema";
import type { AvailabilityInput } from "@/lib/validation/availability";

/** A person's recurring weekly windows, Sunday first. */
export async function listAvailability(memberId: string): Promise<Availability[]> {
  return db
    .select()
    .from(availability)
    .where(eq(availability.memberId, memberId))
    .orderBy(asc(availability.weekday), asc(availability.startMinutes));
}

/** Adds a window. Windows of the same kind on the same day may sit side by side. */
export async function addAvailability(memberId: string, input: AvailabilityInput): Promise<Availability> {
  const [row] = await db
    .insert(availability)
    .values({
      venueId: input.venueId,
      memberId,
      weekday: input.weekday,
      startMinutes: input.startMinutes,
      endMinutes: input.endMinutes,
      kind: input.kind,
    })
    .returning();
  return row!;
}

export async function removeAvailability(availabilityId: string): Promise<Availability | null> {
  const [row] = await db.delete(availability).where(eq(availability.id, availabilityId)).returning();
  return row ?? null;
}

/** Replaces all of a person's windows for one weekday. */
export async function replaceDay(
  memberId: string,
  venueId: string,
  weekday: number,
  windows: Pick<AvailabilityInput, "startMinutes" | "endMinutes" | "kind">[],
): Promise<void> {
  await db.transaction(async (tx) => {
    await tx
      .delete(availability)
      .where(and(eq(availability.memberId, memberId), eq(availability.weekday, weekday)));
    if (windows.length > 0) {
      await tx.insert(availability).values(windows.map((window) => ({ ...window, memberId, venueId, weekday })));
    }
  });
}
