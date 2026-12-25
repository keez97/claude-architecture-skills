"use server";

import { revalidatePath } from "next/cache";

import { requireMember } from "@/lib/auth";
import { fail, invalid, ok, type FormState } from "@/lib/result";
import { formFields } from "@/lib/validation/common";
import { periodInput } from "@/lib/validation/timesheet";
import { sendPayrollExport } from "@/server/payroll/send";

/** Emails the payroll export for a period to the venue's accountant. */
export async function sendPayrollExportAction(_previous: FormState, formData: FormData): Promise<FormState> {
  const parsed = periodInput.safeParse(formFields(formData, ["venueId", "periodStart", "periodEnd"]));
  if (!parsed.success) return invalid(parsed.error);
  const { session, venue } = await requireMember(parsed.data.venueId, "manager");

  const result = await sendPayrollExport(
    venue,
    { start: parsed.data.periodStart, end: parsed.data.periodEnd },
    { userId: session.userId, name: session.name, email: session.email },
  );
  if (!result.ok) {
    return fail(
      result.reason === "no_accountant"
        ? "Add your accountant's email in the venue settings first."
        : "There are no approved timesheets in that period.",
    );
  }

  revalidatePath(`/venues/${venue.id}/payroll`);
  return ok(undefined, `Sent to ${result.sentTo}.`);
}
