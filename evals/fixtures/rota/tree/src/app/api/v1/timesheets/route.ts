import { apiMember, getApiSession } from "@/lib/auth";
import { forbidden, json, unauthorized } from "@/lib/http";
import { workedMinutes } from "@/server/timesheets/hours";
import { listMemberTimesheets } from "@/server/timesheets/queries";

/** The caller's own recent timesheet entries at a venue, newest first. */
export async function GET(request: Request) {
  const session = await getApiSession(request);
  if (!session) return unauthorized();

  const venueId = new URL(request.url).searchParams.get("venueId") ?? "";
  const membership = await apiMember(session, venueId);
  if (!membership) return forbidden();

  const entries = await listMemberTimesheets(membership.member.id);
  return json({
    timesheets: entries.map((entry) => ({
      id: entry.id,
      shiftId: entry.shiftId,
      clockIn: entry.clockIn.toISOString(),
      clockOut: entry.clockOut?.toISOString() ?? null,
      breakMinutes: entry.breakMinutes,
      workedMinutes: workedMinutes(entry),
      status: entry.status,
      note: entry.note,
      rejectedReason: entry.rejectedReason,
    })),
  });
}
