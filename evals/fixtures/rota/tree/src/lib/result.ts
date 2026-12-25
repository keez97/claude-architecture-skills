import type { ZodError } from "zod";

/** What every server action returns. */
export type ActionResult<T = undefined> =
  | { ok: true; data: T; message?: string }
  | { ok: false; error: string; fieldErrors?: Record<string, string[]> };

/** State for forms wired up with `useActionState`; null before the first submit. */
export type FormState<T = undefined> = ActionResult<T> | null;

export function ok(): ActionResult;
export function ok<T>(data: T, message?: string): ActionResult<T>;
export function ok<T>(data?: T, message?: string): ActionResult<T | undefined> {
  return { ok: true, data, message };
}

export function fail(error: string): { ok: false; error: string } {
  return { ok: false, error };
}

/** Turns a zod error into a failed result with per-field messages. */
export function invalid(error: ZodError): {
  ok: false;
  error: string;
  fieldErrors: Record<string, string[]>;
} {
  const fieldErrors: Record<string, string[]> = {};
  for (const issue of error.issues) {
    const key = issue.path.length > 0 ? issue.path.join(".") : "form";
    (fieldErrors[key] ??= []).push(issue.message);
  }
  return { ok: false, error: "Please check the highlighted fields.", fieldErrors };
}

export function firstError(state: FormState<unknown>, field: string): string | undefined {
  if (!state || state.ok) return undefined;
  return state.fieldErrors?.[field]?.[0];
}
