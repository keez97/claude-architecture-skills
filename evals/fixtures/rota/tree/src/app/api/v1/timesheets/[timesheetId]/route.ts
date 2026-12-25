import { getApiSession } from "@/lib/auth";
import { json, notFound, readJson, unauthorized, validationProblem } from "@/lib/http";
import { timesheetEditInput } from "@/lib/validation/timesheet";
import { editTimesheet } from "@/server/timesheets/service";

/** Corrects the times, break or note on a timesheet entry. */
export async function PATCH(request: Request, { params }: { params: Promise<{ timesheetId: string }> }) {
  const session = await getApiSession(request);
  if (!session) return unauthorized();

  const { timesheetId } = await params;
  const body = (await readJson(request)) as Record<string, unknown> | null;
  const parsed = timesheetEditInput.safeParse({ ...body, timesheetId });
  if (!parsed.success) return validationProblem(parsed.error);

  const updated = await editTimesheet(parsed.data);
  if (!updated) return notFound("Timesheet entry");

  return json({
    timesheet: {
      id: updated.id,
      clockIn: updated.clockIn.toISOString(),
      clockOut: updated.clockOut?.toISOString() ?? null,
      breakMinutes: updated.breakMinutes,
      status: updated.status,
      note: updated.note,
    },
  });
}
