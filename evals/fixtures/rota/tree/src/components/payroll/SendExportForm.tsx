"use client";

import { useActionState } from "react";

import { sendPayrollExportAction } from "@/actions/payroll";
import { SubmitButton } from "@/components/ui/Button";
import { FormMessage } from "@/components/ui/Field";

interface SendExportFormProps {
  venueId: string;
  period: { start: string; end: string };
  accountantEmail: string | null;
}

export function SendExportForm({ venueId, period, accountantEmail }: SendExportFormProps) {
  const [state, action] = useActionState(sendPayrollExportAction, null);
  return (
    <form action={action} className="flex items-center gap-3">
      <input type="hidden" name="venueId" value={venueId} />
      <input type="hidden" name="periodStart" value={period.start} />
      <input type="hidden" name="periodEnd" value={period.end} />
      <SubmitButton disabled={!accountantEmail}>
        {accountantEmail ? `Send to ${accountantEmail}` : "No accountant email set"}
      </SubmitButton>
      <a
        href={`/venues/${venueId}/payroll/download?start=${period.start}&end=${period.end}`}
        className="text-sm text-brand-700 underline"
      >
        Download CSV
      </a>
      <FormMessage state={state} />
    </form>
  );
}
