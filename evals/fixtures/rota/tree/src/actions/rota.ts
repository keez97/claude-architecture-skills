"use server";

import { revalidatePath } from "next/cache";

import { getSession, requireMember } from "@/lib/auth";
import { fail, invalid, ok, type ActionResult, type FormState } from "@/lib/result";
import { formFields } from "@/lib/validation/common";
import { copyWeekInput, moveShiftInput, publishInput, shiftInput } from "@/lib/validation/shift";
import { copyWeek } from "@/server/rota/copy-week";
import { publishWeek } from "@/server/rota/publish";
import { describeViolation } from "@/server/shifts/rules";
import { createShift, deleteShift, getShift, moveShift, updateShift, type ShiftResult } from "@/server/shifts/service";

const SHIFT_FIELDS = ["memberId", "date", "start", "end", "breakMinutes", "position", "note"];

function rotaPath(venueId: string): string {
  return `/venues/${venueId}/rota`;
}

/** Turns a refused shift into the message shown in the editor. */
function refusal(result: Exclude<ShiftResult, { ok: true }>): { ok: false; error: string } {
  switch (result.reason) {
    case "not_found":
      return fail("That shift no longer exists. Reload the rota.");
    case "inactive_member":
      return fail("That person is no longer on the team at this venue.");
    case "rules":
      return fail(result.violations.map(describeViolation).join(" "));
  }
}

export async function createShiftAction(_previous: FormState, formData: FormData): Promise<FormState> {
  const venueId = String(formData.get("venueId") ?? "");
  const { session } = await requireMember(venueId, "manager");

  const parsed = shiftInput.safeParse(formFields(formData, SHIFT_FIELDS));
  if (!parsed.success) return invalid(parsed.error);

  const result = await createShift(venueId, parsed.data, session.userId);
  if (!result.ok) return refusal(result);

  revalidatePath(rotaPath(venueId));
  return ok(undefined, "Shift added.");
}

export async function updateShiftAction(_previous: FormState, formData: FormData): Promise<FormState> {
  const shiftId = String(formData.get("shiftId") ?? "");
  const existing = await getShift(shiftId);
  if (!existing) return fail("That shift no longer exists. Reload the rota.");
  await requireMember(existing.venueId, "manager");

  const parsed = shiftInput.safeParse(formFields(formData, SHIFT_FIELDS));
  if (!parsed.success) return invalid(parsed.error);

  const result = await updateShift(shiftId, parsed.data);
  if (!result.ok) return refusal(result);

  revalidatePath(rotaPath(result.shift.venueId));
  return ok(undefined, "Shift updated.");
}

/** Called when a shift is dropped on another day or another person's row. */
export async function moveShiftAction(input: {
  shiftId: string;
  date: string;
  memberId: string | null;
}): Promise<ActionResult> {
  const session = await getSession();
  if (!session) return fail("Your session has ended. Sign in again.");

  const parsed = moveShiftInput.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  const result = await moveShift(parsed.data.shiftId, {
    date: parsed.data.date,
    memberId: parsed.data.memberId,
  });
  if (!result.ok) return refusal(result);

  revalidatePath(rotaPath(result.shift.venueId));
  return ok();
}

export async function deleteShiftAction(shiftId: string): Promise<ActionResult> {
  const session = await getSession();
  if (!session) return fail("Your session has ended. Sign in again.");

  const removed = await deleteShift(shiftId);
  if (removed) revalidatePath(rotaPath(removed.venueId));
  return ok();
}

export async function copyWeekAction(_previous: FormState, formData: FormData): Promise<FormState> {
  const parsed = copyWeekInput.safeParse(
    formFields(formData, ["venueId", "fromWeek", "toWeek", "includeOpenShifts"]),
  );
  if (!parsed.success) return invalid(parsed.error);
  const { venueId, fromWeek, toWeek, includeOpenShifts } = parsed.data;
  const { session } = await requireMember(venueId, "manager");

  if (fromWeek === toWeek) return fail("Choose a different week to copy from.");

  const outcome = await copyWeek(venueId, fromWeek, toWeek, { includeOpenShifts, createdBy: session.userId });
  revalidatePath(rotaPath(venueId));

  const skipped = outcome.skipped > 0 ? ` ${outcome.skipped} left out for leave or people who have left.` : "";
  return ok(undefined, `Copied ${outcome.copied} shifts as drafts.${skipped}`);
}

/** Publishes the week shown in the editor, or publishes it again after changes. */
export async function publishRotaAction(venueId: string, weekStart: string): Promise<ActionResult<{ published: number }>> {
  const session = await getSession();
  if (!session) return fail("Your session has ended. Sign in again.");

  const parsed = publishInput.safeParse({ venueId, weekStart });
  if (!parsed.success) return invalid(parsed.error);

  const outcome = await publishWeek(parsed.data.venueId, parsed.data.weekStart, session.userId);
  revalidatePath(rotaPath(venueId));
  revalidatePath(`/venues/${venueId}`);
  return ok(
    { published: outcome.newlyPublished },
    outcome.totalShifts === 0
      ? "Published an empty week."
      : `Published. ${outcome.totalShifts} shifts are now visible to staff.`,
  );
}
