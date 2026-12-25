import { and, eq } from "drizzle-orm";

import { db } from "@/db";
import { users, venueMembers, venues } from "@/db/schema";
import { appUrl } from "@/lib/env";
import { formatWeekRange } from "@/lib/format";
import { logger } from "@/lib/logger";
import { sendMail } from "@/lib/mail/client";
import { rotaPublishedEmail } from "@/lib/mail/templates";
import type { EventEnvelope } from "@/server/events/types";
import { getPublishedWeek } from "@/server/shifts/queries";

import { notify } from "./service";

/**
 * Tells everyone at the venue that a week of the rota is out: an in-app
 * notification for each active member, and an email listing their own shifts.
 */
export async function onRotaPublished(event: EventEnvelope<"rota.published">): Promise<void> {
  const { venueId, weekStart } = event.payload;

  const [venue] = await db.select().from(venues).where(eq(venues.id, venueId)).limit(1);
  if (!venue) return;

  const [members, weekShifts] = await Promise.all([
    db
      .select({
        memberId: venueMembers.id,
        userId: users.id,
        name: users.name,
        email: users.email,
      })
      .from(venueMembers)
      .innerJoin(users, eq(users.id, venueMembers.userId))
      .where(and(eq(venueMembers.venueId, venueId), eq(venueMembers.active, true))),
    getPublishedWeek(venueId, weekStart),
  ]);

  const myShiftsPath = `/venues/${venueId}?week=${weekStart}`;

  await notify(
    members.map((member) => ({
      userId: member.userId,
      venueId,
      kind: "rota_published" as const,
      title: `Rota for ${formatWeekRange(weekStart)} is out`,
      body: venue.name,
      href: myShiftsPath,
    })),
  );

  const results = await Promise.allSettled(
    members.map((member) => {
      const draft = rotaPublishedEmail({
        name: member.name.split(" ")[0] ?? member.name,
        venueName: venue.name,
        weekStart,
        shifts: weekShifts.filter((shift) => shift.memberId === member.memberId),
        url: appUrl(myShiftsPath),
      });
      return sendMail({ to: member.email, ...draft });
    }),
  );

  results.forEach((result, index) => {
    if (result.status === "rejected") {
      logger.warn("rota_published.email_failed", {
        venueId,
        weekStart,
        to: members[index]?.email,
        error: result.reason,
      });
    }
  });
}
