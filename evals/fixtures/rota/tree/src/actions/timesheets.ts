"use server";

import { revalidatePath } from "next/cache";

import { getSession, requireMember } from "@/lib/auth";
import { fail, invalid, ok, type ActionResult, type FormState } from "@/lib/result";
import { formFields } from "@/lib/validation/common";
import { approveWeekInput, rejectInput, timesheetEditInput } from "@/lib/validation/timesheet";
import { fillWeekFromRota } from "@/server/timesheets/from-rota";
import { getTimesheet } from "@/server/timesheets/queries";
import {
  approveTimesheet,
  approveWeek,
  clockIn,
  clockOut,
  editTimesheet,
  rejectTimesheet,
} from "@/server/timesheets/service";

function timesheetsPath(venueId: string): string {
  return `/venues/${venueId}/timesheets`;
}

export async function clockInAction(venueId: string): Promise<ActionResult> {
  const { member, venue } = await requireMember(venueId);

  const result = await clockIn(venue, member.id);
  if (!result.ok) return fail("You are already clocked in.");

  revalidatePath(`/venues/${venueId}`);
  return ok(undefined, "Clocked in.");
}

export async function clockOutAction(venueId: string, breakMinutes: number): Promise<ActionResult> {
  const { member } = await requireMember(venueId);

  const safeBreak = Number.isInteger(breakMinutes) && breakMinutes >= 0 && breakMinutes <= 240 ? breakMinutes : 0;
  const result = await clockOut(member.id, safeBreak);
  if (!result.ok) return fail("You are not clocked in.");

  revalidatePath(`/venues/${venueId}`);
  revalidatePath(timesheetsPath(venueId));
  return ok(undefined, "Clocked out. Your entry has gone to your manager.");
}

/** Corrects the times or break on an entry. */
export async function editTimesheetAction(_previous: FormState, formData: FormData): Promise<FormState> {
  const session = await getSession();
  if (!session) return fail("Your session has ended. Sign in again.");

  const parsed = timesheetEditInput.safeParse(
    formFields(formData, ["timesheetId", "clockIn", "clockOut", "breakMinutes", "note"]),
  );
  if (!parsed.success) return invalid(parsed.error);

  const updated = await editTimesheet(parsed.data);
  if (!updated) return fail("That entry no longer exists.");

  revalidatePath(timesheetsPath(updated.venueId));
  return ok(undefined, "Entry updated and sent for approval.");
}

export async function approveTimesheetAction(timesheetId: string): Promise<ActionResult> {
  const existing = await getTimesheet(timesheetId);
  if (!existing) return fail("That entry no longer exists.");
  const { session, venue } = await requireMember(existing.venueId, "manager");

  const approved = await approveTimesheet(timesheetId, session.userId, venue.timezone);
  if (!approved) return fail("That entry has not been clocked out yet.");

  revalidatePath(timesheetsPath(venue.id));
  return ok(undefined, "Approved.");
}

export async function approveWeekAction(venueId: string, weekStart: string): Promise<ActionResult<{ approved: number }>> {
  const parsed = approveWeekInput.safeParse({ venueId, weekStart });
  if (!parsed.success) return invalid(parsed.error);
  const { session, venue } = await requireMember(parsed.data.venueId, "manager");

  const approved = await approveWeek(venue, parsed.data.weekStart, session.userId);
  revalidatePath(timesheetsPath(venue.id));
  return ok({ approved }, approved === 0 ? "Nothing was waiting for approval." : `Approved ${approved} entries.`);
}

/** Sends an entry back to the person it belongs to with a reason. */
export async function rejectTimesheetAction(_previous: FormState, formData: FormData): Promise<FormState> {
  const session = await getSession();
  if (!session) return fail("Your session has ended. Sign in again.");

  const parsed = rejectInput.safeParse(formFields(formData, ["timesheetId", "reason"]));
  if (!parsed.success) return invalid(parsed.error);

  const rejected = await rejectTimesheet(parsed.data.timesheetId, parsed.data.reason);
  if (!rejected) return fail("That entry no longer exists.");

  revalidatePath(timesheetsPath(rejected.venueId));
  return ok(undefined, "Sent back.");
}

/** Creates entries from the published rota for shifts nobody clocked against. */
export async function fillFromRotaAction(venueId: string, weekStart: string): Promise<ActionResult<{ created: number }>> {
  const parsed = approveWeekInput.safeParse({ venueId, weekStart });
  if (!parsed.success) return invalid(parsed.error);
  const { venue } = await requireMember(parsed.data.venueId, "manager");

  const outcome = await fillWeekFromRota(venue, parsed.data.weekStart);
  revalidatePath(timesheetsPath(venue.id));
  return ok(
    { created: outcome.created },
    outcome.created === 0 ? "Every shift already has an entry." : `Added ${outcome.created} entries from the rota.`,
  );
}
