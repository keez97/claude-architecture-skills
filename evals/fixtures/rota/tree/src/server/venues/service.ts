import { and, asc, eq } from "drizzle-orm";

import { db } from "@/db";
import { venueMembers, venues, type AwardCode, type MemberRole, type Venue } from "@/db/schema";
import { weekStartFor } from "@/lib/dates";
import type { VenueInput, VenueSettingsInput } from "@/lib/validation/venue";

export interface VenueMembership {
  venue: Venue;
  memberId: string;
  role: MemberRole;
  position: string;
}

/** The venues a user works at, with their role at each. */
export async function listVenuesForUser(userId: string): Promise<VenueMembership[]> {
  return db
    .select({
      venue: venues,
      memberId: venueMembers.id,
      role: venueMembers.role,
      position: venueMembers.position,
    })
    .from(venueMembers)
    .innerJoin(venues, eq(venues.id, venueMembers.venueId))
    .where(and(eq(venueMembers.userId, userId), eq(venueMembers.active, true)))
    .orderBy(asc(venues.name));
}

export async function getVenue(venueId: string): Promise<Venue | null> {
  const [venue] = await db.select().from(venues).where(eq(venues.id, venueId)).limit(1);
  return venue ?? null;
}

/**
 * Creates a venue and makes the creator its owner. The pay period starts out
 * weekly, anchored on the first day of the current week.
 */
export async function createVenue(input: VenueInput, ownerUserId: string, today: string): Promise<Venue> {
  return db.transaction(async (tx) => {
    const [venue] = await tx
      .insert(venues)
      .values({
        name: input.name,
        timezone: input.timezone,
        region: input.region,
        payPeriodAnchor: weekStartFor(today, 1),
      })
      .returning();
    await tx.insert(venueMembers).values({
      venueId: venue!.id,
      userId: ownerUserId,
      role: "owner",
      position: "Owner",
      employmentType: "full_time",
    });
    return venue!;
  });
}

export async function updateVenueSettings(input: VenueSettingsInput): Promise<Venue | null> {
  const { venueId, ...settings } = input;
  const [venue] = await db.update(venues).set(settings).where(eq(venues.id, venueId)).returning();
  return venue ?? null;
}

export async function setVenueAward(venueId: string, award: AwardCode): Promise<void> {
  await db.update(venues).set({ award }).where(eq(venues.id, venueId));
}
