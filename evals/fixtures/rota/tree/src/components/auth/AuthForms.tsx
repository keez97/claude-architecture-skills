"use client";

import { useActionState } from "react";

import { acceptInviteAction, signInAction } from "@/actions/auth";
import { SubmitButton } from "@/components/ui/Button";
import { Field, FormMessage } from "@/components/ui/Field";
import { firstError } from "@/lib/result";

export function SignInForm() {
  const [state, action] = useActionState(signInAction, null);
  return (
    <form action={action} className="space-y-3">
      <Field label="Email" name="email" type="email" autoComplete="email" required error={firstError(state, "email")} />
      <Field label="Password" name="password" type="password" autoComplete="current-password" required />
      <FormMessage state={state} />
      <SubmitButton>Sign in</SubmitButton>
    </form>
  );
}

export function AcceptInviteForm({ token }: { token: string }) {
  const [state, action] = useActionState(acceptInviteAction, null);
  return (
    <form action={action} className="space-y-3">
      <input type="hidden" name="token" value={token} />
      <Field label="Choose a password" name="password" type="password" autoComplete="new-password" required error={firstError(state, "password")} />
      <Field label="Type it again" name="confirm" type="password" autoComplete="new-password" required error={firstError(state, "confirm")} />
      <FormMessage state={state} />
      <SubmitButton>Join the team</SubmitButton>
    </form>
  );
}
