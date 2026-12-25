import { apiMember, getApiSession } from "@/lib/auth";
import { forbidden, json, problem, readJson, unauthorized, validationProblem } from "@/lib/http";
import { clockInput } from "@/lib/validation/timesheet";
import { clockIn, clockOut } from "@/server/timesheets/service";

/** Clocks the caller in or out at a venue. */
export async function POST(request: Request) {
  const session = await getApiSession(request);
  if (!session) return unauthorized();

  const parsed = clockInput.safeParse(await readJson(request));
  if (!parsed.success) return validationProblem(parsed.error);

  const membership = await apiMember(session, parsed.data.venueId);
  if (!membership) return forbidden();

  const result =
    parsed.data.action === "in"
      ? await clockIn(membership.venue, membership.member.id)
      : await clockOut(membership.member.id, parsed.data.breakMinutes ?? 0);

  if (!result.ok) {
    return problem(
      409,
      result.reason,
      result.reason === "already_clocked_in" ? "You are already clocked in." : "You are not clocked in.",
    );
  }
  return json({
    timesheet: {
      id: result.timesheet.id,
      shiftId: result.timesheet.shiftId,
      clockIn: result.timesheet.clockIn.toISOString(),
      clockOut: result.timesheet.clockOut?.toISOString() ?? null,
      status: result.timesheet.status,
    },
  });
}
