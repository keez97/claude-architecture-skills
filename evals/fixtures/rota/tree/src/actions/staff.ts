"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { assignableRoles, getSession, requireMember } from "@/lib/auth";
import { fail, invalid, ok, type ActionResult, type FormState } from "@/lib/result";
import { formFields } from "@/lib/validation/common";
import { inviteInput, staffUpdateInput } from "@/lib/validation/staff";
import { inviteStaff } from "@/server/staff/invites";
import { deactivateStaffMember, getStaffMember, updateStaffMember } from "@/server/staff/service";

export async function inviteStaffAction(_previous: FormState, formData: FormData): Promise<FormState> {
  const parsed = inviteInput.safeParse(
    formFields(formData, ["venueId", "name", "email", "role", "position", "employmentType", "hourlyRate"]),
  );
  if (!parsed.success) return invalid(parsed.error);
  const { session, member } = await requireMember(parsed.data.venueId, "manager");

  if (!assignableRoles(member.role).includes(parsed.data.role)) {
    return fail("Only an owner can invite managers and owners.");
  }

  const { added } = await inviteStaff(parsed.data, { userId: session.userId, name: session.name });
  revalidatePath(`/venues/${parsed.data.venueId}/staff`);
  if (added) redirect(`/venues/${parsed.data.venueId}/staff`);
  return ok(undefined, `Invitation sent to ${parsed.data.email}.`);
}

/** Saves the role, position and employment basis from the staff page. */
export async function updateStaffAction(_previous: FormState, formData: FormData): Promise<FormState> {
  const session = await getSession();
  if (!session) return fail("Your session has ended. Sign in again.");

  const parsed = staffUpdateInput.safeParse(
    formFields(formData, ["memberId", "role", "position", "employmentType", "contractedHours"]),
  );
  if (!parsed.success) return invalid(parsed.error);

  const updated = await updateStaffMember(parsed.data);
  if (!updated) return fail("That person is no longer at this venue.");

  revalidatePath(`/venues/${updated.venueId}/staff`);
  revalidatePath(`/venues/${updated.venueId}/staff/${updated.id}`);
  return ok(undefined, "Saved.");
}

export async function deactivateStaffAction(memberId: string): Promise<ActionResult> {
  const existing = await getStaffMember(memberId);
  if (!existing) return fail("That person is no longer at this venue.");
  const { member } = await requireMember(existing.member.venueId, "manager");

  if (existing.member.role !== "staff" && member.role !== "owner") {
    return fail("Only an owner can remove a manager or an owner.");
  }

  const result = await deactivateStaffMember(memberId);
  if (!result.ok) {
    return fail(
      result.reason === "last_owner" ? "A venue needs at least one owner." : "That person is no longer at this venue.",
    );
  }

  revalidatePath(`/venues/${existing.member.venueId}/staff`);
  return ok(undefined, `${existing.name} has been removed from the team.`);
}
