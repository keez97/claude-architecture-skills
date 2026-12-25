"use client";

import { useActionState, useTransition } from "react";

import { changePasswordAction, revokeDeviceAction, updateProfileAction } from "@/actions/account";
import { Button, SubmitButton } from "@/components/ui/Button";
import { Field, FormMessage } from "@/components/ui/Field";
import { firstError } from "@/lib/result";

export function ProfileForm({ name, phone }: { name: string; phone: string | null }) {
  const [state, action] = useActionState(updateProfileAction, null);
  return (
    <form action={action} className="max-w-sm space-y-3">
      <Field label="Name" name="name" defaultValue={name} required error={firstError(state, "name")} />
      <Field label="Mobile" name="phone" type="tel" defaultValue={phone ?? ""} error={firstError(state, "phone")} />
      <FormMessage state={state} />
      <SubmitButton>Save profile</SubmitButton>
    </form>
  );
}

export function PasswordForm() {
  const [state, action] = useActionState(changePasswordAction, null);
  return (
    <form action={action} className="max-w-sm space-y-3">
      <Field label="Current password" name="current" type="password" autoComplete="current-password" required />
      <Field label="New password" name="next" type="password" autoComplete="new-password" required error={firstError(state, "next")} />
      <Field label="New password again" name="confirm" type="password" autoComplete="new-password" required error={firstError(state, "confirm")} />
      <FormMessage state={state} />
      <SubmitButton>Change password</SubmitButton>
    </form>
  );
}

export function SignOutDeviceButton({ tokenId }: { tokenId: string }) {
  const [busy, startTransition] = useTransition();
  return (
    <Button variant="quiet" disabled={busy} onClick={() => startTransition(async () => void (await revokeDeviceAction(tokenId)))}>
      Sign out
    </Button>
  );
}
