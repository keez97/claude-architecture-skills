"use server";

import { revalidatePath } from "next/cache";

import { requireSession } from "@/lib/auth";
import { fail, invalid, ok, type ActionResult, type FormState } from "@/lib/result";
import { passwordChangeInput, profileInput } from "@/lib/validation/auth";
import { formFields } from "@/lib/validation/common";
import { changePassword, revokeDevice, updateProfile } from "@/server/auth/service";
import { markAllRead, markRead } from "@/server/notifications/service";

export async function updateProfileAction(_previous: FormState, formData: FormData): Promise<FormState> {
  const session = await requireSession();

  const parsed = profileInput.safeParse(formFields(formData, ["name", "phone"]));
  if (!parsed.success) return invalid(parsed.error);

  await updateProfile(session.userId, parsed.data);
  revalidatePath("/", "layout");
  return ok(undefined, "Profile saved.");
}

export async function changePasswordAction(_previous: FormState, formData: FormData): Promise<FormState> {
  const session = await requireSession();

  const parsed = passwordChangeInput.safeParse(formFields(formData, ["current", "next", "confirm"]));
  if (!parsed.success) return invalid(parsed.error);

  const result = await changePassword(session.userId, parsed.data.current, parsed.data.next);
  if (!result.ok) return fail("Your current password is not right.");
  return ok(undefined, "Password changed.");
}

/** Signs one of the user's phones out of the mobile app. */
export async function revokeDeviceAction(tokenId: string): Promise<ActionResult> {
  const session = await requireSession();
  await revokeDevice(session.userId, tokenId);
  revalidatePath("/account");
  return ok();
}

export async function markNotificationReadAction(notificationId: string): Promise<ActionResult> {
  const session = await requireSession();
  await markRead(session.userId, notificationId);
  revalidatePath("/", "layout");
  return ok();
}

export async function markAllNotificationsReadAction(): Promise<ActionResult> {
  const session = await requireSession();
  await markAllRead(session.userId);
  revalidatePath("/", "layout");
  return ok();
}
