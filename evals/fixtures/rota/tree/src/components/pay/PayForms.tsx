"use client";

import { useActionState } from "react";

import { setAwardAction, updatePayRateAction } from "@/actions/pay-rates";
import { SubmitButton } from "@/components/ui/Button";
import { FormMessage, SelectField } from "@/components/ui/Field";
import { firstError } from "@/lib/result";

/** One row's rate, edited in place. */
export function PayRateForm({ memberId, hourlyRate }: { memberId: string; hourlyRate: number }) {
  const [state, action] = useActionState(updatePayRateAction, null);
  return (
    <form action={action} className="flex items-center gap-2">
      <input type="hidden" name="memberId" value={memberId} />
      <span className="text-slate-500">$</span>
      <input
        name="hourlyRate"
        inputMode="decimal"
        defaultValue={(hourlyRate / 100).toFixed(2)}
        aria-label="Hourly rate in dollars"
        className="w-24 rounded-md border border-slate-300 px-2 py-1 text-sm"
      />
      <SubmitButton variant="secondary">Set</SubmitButton>
      <FormMessage state={state?.ok ? state : state ? { ok: false, error: firstError(state, "hourlyRate") ?? state.error } : null} />
    </form>
  );
}

interface AwardFormProps {
  venueId: string;
  award: string;
  options: { code: string; name: string; summary: string }[];
}

export function AwardForm({ venueId, award, options }: AwardFormProps) {
  const [state, action] = useActionState(setAwardAction, null);
  return (
    <form action={action} className="flex items-end gap-3">
      <input type="hidden" name="venueId" value={venueId} />
      <SelectField
        label="Award"
        name="award"
        defaultValue={award}
        options={options.map((option) => ({ value: option.code, label: `${option.name}: ${option.summary}` }))}
      />
      <SubmitButton variant="secondary">Change award</SubmitButton>
      <FormMessage state={state} />
    </form>
  );
}
