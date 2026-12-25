import { apiMember, getApiSession } from "@/lib/auth";
import { isLocalDate, weekStartFor } from "@/lib/dates";
import { todayIn } from "@/lib/format";
import { forbidden, json, unauthorized } from "@/lib/http";
import { getPublishedWeek, listRotaMembers } from "@/server/shifts/queries";

/** The published rota for a week at a venue the caller belongs to. */
export async function GET(request: Request, { params }: { params: Promise<{ venueId: string }> }) {
  const session = await getApiSession(request);
  if (!session) return unauthorized();

  const { venueId } = await params;
  const membership = await apiMember(session, venueId);
  if (!membership) return forbidden();
  const { venue } = membership;

  const requested = new URL(request.url).searchParams.get("week");
  const anchor = requested && isLocalDate(requested) ? requested : todayIn(venue.timezone);
  const weekStart = weekStartFor(anchor, venue.weekStartsOn);

  const [members, weekShifts] = await Promise.all([listRotaMembers(venueId), getPublishedWeek(venueId, weekStart)]);

  return json({
    venue: { id: venue.id, name: venue.name, timezone: venue.timezone },
    weekStart,
    members: members.map((member) => ({ id: member.id, name: member.name, position: member.position })),
    shifts: weekShifts.map((shift) => ({
      id: shift.id,
      memberId: shift.memberId,
      date: shift.date,
      startMinutes: shift.startMinutes,
      endMinutes: shift.endMinutes,
      breakMinutes: shift.breakMinutes,
      position: shift.position,
      note: shift.note,
    })),
  });
}
