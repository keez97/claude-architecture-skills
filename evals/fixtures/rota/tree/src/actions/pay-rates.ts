"use server";

import { revalidatePath } from "next/cache";

import { getSession, requireMember } from "@/lib/auth";
import { formatRate } from "@/lib/money";
import { fail, invalid, ok, type FormState } from "@/lib/result";
import { formFields } from "@/lib/validation/common";
import { payRateInput } from "@/lib/validation/staff";
import { awardInput } from "@/lib/validation/venue";
import { updatePayRate } from "@/server/staff/service";
import { setVenueAward } from "@/server/venues/service";

/** Sets a person's base hourly rate from the pay rates page. */
export async function updatePayRateAction(_previous: FormState, formData: FormData): Promise<FormState> {
  const session = await getSession();
  if (!session) return fail("Your session has ended. Sign in again.");

  const parsed = payRateInput.safeParse(formFields(formData, ["memberId", "hourlyRate"]));
  if (!parsed.success) return invalid(parsed.error);

  const updated = await updatePayRate(parsed.data.memberId, parsed.data.hourlyRate);
  if (!updated) return fail("That person is no longer at this venue.");

  revalidatePath(`/venues/${updated.venueId}/pay-rates`);
  return ok(undefined, `Rate set to ${formatRate(updated.hourlyRate)}.`);
}

export async function setAwardAction(_previous: FormState, formData: FormData): Promise<FormState> {
  const parsed = awardInput.safeParse(formFields(formData, ["venueId", "award"]));
  if (!parsed.success) return invalid(parsed.error);
  await requireMember(parsed.data.venueId, "owner");

  await setVenueAward(parsed.data.venueId, parsed.data.award);
  revalidatePath(`/venues/${parsed.data.venueId}/pay-rates`);
  return ok(undefined, "Award updated.");
}
