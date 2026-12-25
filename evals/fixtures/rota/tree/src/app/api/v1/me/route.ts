import { getApiSession } from "@/lib/auth";
import { json, unauthorized } from "@/lib/http";
import { unreadCount } from "@/server/notifications/service";
import { findOpenTimesheet } from "@/server/timesheets/queries";
import { listVenuesForUser } from "@/server/venues/service";

/** The signed-in user, their venues and whether they are clocked in at each. */
export async function GET(request: Request) {
  const session = await getApiSession(request);
  if (!session) return unauthorized();

  const [memberships, unread] = await Promise.all([
    listVenuesForUser(session.userId),
    unreadCount(session.userId),
  ]);

  const venues = await Promise.all(
    memberships.map(async (membership) => {
      const open = await findOpenTimesheet(membership.memberId);
      return {
        id: membership.venue.id,
        name: membership.venue.name,
        timezone: membership.venue.timezone,
        memberId: membership.memberId,
        role: membership.role,
        position: membership.position,
        clockedInSince: open?.clockIn.toISOString() ?? null,
      };
    }),
  );

  return json({
    user: { id: session.userId, name: session.name, email: session.email },
    venues,
    unreadNotifications: unread,
  });
}
