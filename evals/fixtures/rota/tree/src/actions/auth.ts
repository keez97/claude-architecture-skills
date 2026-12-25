"use server";

import { redirect } from "next/navigation";

import { createSession, destroySession } from "@/lib/auth";
import { fail, invalid, type FormState } from "@/lib/result";
import { signInInput } from "@/lib/validation/auth";
import { formFields } from "@/lib/validation/common";
import { acceptInviteInput } from "@/lib/validation/staff";
import { authenticate } from "@/server/auth/service";
import { acceptInvite } from "@/server/staff/invites";

export async function signInAction(_previous: FormState, formData: FormData): Promise<FormState> {
  const parsed = signInInput.safeParse(formFields(formData, ["email", "password"]));
  if (!parsed.success) return invalid(parsed.error);

  const user = await authenticate(parsed.data.email, parsed.data.password);
  if (!user) return fail("That email and password do not match an account.");

  await createSession(user.id);
  redirect("/venues");
}

export async function signOutAction(): Promise<void> {
  await destroySession();
  redirect("/sign-in");
}

/** Sets the password for an invited person, creates their account and signs them in. */
export async function acceptInviteAction(_previous: FormState, formData: FormData): Promise<FormState> {
  const parsed = acceptInviteInput.safeParse(formFields(formData, ["token", "password", "confirm"]));
  if (!parsed.success) return invalid(parsed.error);

  const userId = await acceptInvite(parsed.data.token, parsed.data.password);
  if (!userId) return fail("This invitation has run out or has already been used. Ask your manager for a new one.");

  await createSession(userId);
  redirect("/venues");
}
