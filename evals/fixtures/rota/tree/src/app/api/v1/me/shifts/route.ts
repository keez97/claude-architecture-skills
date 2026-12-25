import { and, asc, eq, gte, inArray } from "drizzle-orm";
import { formatInTimeZone, fromZonedTime } from "date-fns-tz";

import { db } from "@/db";
import { shifts, venueMembers, venues } from "@/db/schema";
import { getApiSession } from "@/lib/auth";
import { minutesToLabel } from "@/lib/dates";
import { json, unauthorized } from "@/lib/http";

/**
 * The caller's upcoming published shifts across all their venues, soonest
 * first. Each shift carries its start and end as ISO timestamps so the app
 * can show them in the phone's own zone and schedule a local alert.
 */
export async function GET(request: Request) {
  const session = await getApiSession(request);
  if (!session) return unauthorized();

  const memberships = await db
    .select({ memberId: venueMembers.id, venueId: venues.id, venueName: venues.name, timezone: venues.timezone })
    .from(venueMembers)
    .innerJoin(venues, eq(venues.id, venueMembers.venueId))
    .where(and(eq(venueMembers.userId, session.userId), eq(venueMembers.active, true)));
  if (memberships.length === 0) return json({ shifts: [] });

  const now = new Date();
  // The earliest "today" among the caller's venues, so nothing current is cut off.
  const earliestToday = memberships
    .map((membership) => formatInTimeZone(now, membership.timezone, "yyyy-MM-dd"))
    .sort()[0]!;

  const rows = await db
    .select()
    .from(shifts)
    .where(
      and(
        inArray(
          shifts.memberId,
          memberships.map((membership) => membership.memberId),
        ),
        eq(shifts.status, "published"),
        gte(shifts.date, earliestToday),
      ),
    )
    .orderBy(asc(shifts.date), asc(shifts.startMinutes))
    .limit(60);

  const byMember = new Map(memberships.map((membership) => [membership.memberId, membership]));

  const upcoming = rows.map((shift) => {
    const membership = byMember.get(shift.memberId!)!;
    const startsAt = fromZonedTime(`${shift.date}T${minutesToLabel(shift.startMinutes)}:00`, membership.timezone);
    const endsAt = new Date(startsAt.getTime() + (shift.endMinutes - shift.startMinutes) * 60_000);
    return {
      id: shift.id,
      venueId: membership.venueId,
      venueName: membership.venueName,
      date: shift.date,
      startMinutes: shift.startMinutes,
      endMinutes: shift.endMinutes,
      breakMinutes: shift.breakMinutes,
      position: shift.position,
      note: shift.note,
      startsAt: startsAt.toISOString(),
      endsAt: endsAt.toISOString(),
    };
  });

  return json({ shifts: upcoming.filter((shift) => new Date(shift.endsAt) > now) });
}
