"use server";

import { revalidatePath } from "next/cache";

import { getSession, requireMember } from "@/lib/auth";
import { fail, invalid, ok, type ActionResult, type FormState } from "@/lib/result";
import { availabilityInput, decideTimeOffInput, timeOffInput } from "@/lib/validation/availability";
import { formFields } from "@/lib/validation/common";
import { addAvailability, removeAvailability } from "@/server/availability/service";
import { decideTimeOff, requestTimeOff } from "@/server/availability/time-off";

export async function addAvailabilityAction(_previous: FormState, formData: FormData): Promise<FormState> {
  const parsed = availabilityInput.safeParse(formFields(formData, ["venueId", "weekday", "start", "end", "kind"]));
  if (!parsed.success) return invalid(parsed.error);
  const { member } = await requireMember(parsed.data.venueId);

  await addAvailability(member.id, parsed.data);
  revalidatePath(`/venues/${parsed.data.venueId}/availability`);
  return ok(undefined, "Saved.");
}

export async function removeAvailabilityAction(availabilityId: string): Promise<ActionResult> {
  const session = await getSession();
  if (!session) return fail("Your session has ended. Sign in again.");

  const removed = await removeAvailability(availabilityId);
  if (removed) revalidatePath(`/venues/${removed.venueId}/availability`);
  return ok();
}

export async function requestTimeOffAction(_previous: FormState, formData: FormData): Promise<FormState> {
  const parsed = timeOffInput.safeParse(formFields(formData, ["venueId", "startDate", "endDate", "reason"]));
  if (!parsed.success) return invalid(parsed.error);
  const { member, venue } = await requireMember(parsed.data.venueId);

  const result = await requestTimeOff(member, venue.timezone, parsed.data);
  if (!result.ok) return fail("Time off has to start today or later.");

  revalidatePath(`/venues/${venue.id}/availability`);
  return ok(undefined, "Request sent to your manager.");
}

/** A manager approves or declines a request for time off. */
export async function decideTimeOffAction(
  requestId: string,
  decision: "approved" | "declined",
): Promise<ActionResult> {
  const session = await getSession();
  if (!session) return fail("Your session has ended. Sign in again.");

  const parsed = decideTimeOffInput.safeParse({ requestId, decision });
  if (!parsed.success) return invalid(parsed.error);

  const result = await decideTimeOff(parsed.data.requestId, parsed.data.decision, session.userId);
  if (!result.ok) {
    return fail(
      result.reason === "already_decided" ? "That request has already been decided." : "That request no longer exists.",
    );
  }

  revalidatePath(`/venues/${result.request.venueId}/availability`);
  revalidatePath(`/venues/${result.request.venueId}/rota`);
  return ok(undefined, decision === "approved" ? "Time off approved." : "Time off declined.");
}
