"use client";

import { useActionState } from "react";

import { inviteStaffAction } from "@/actions/staff";
import { SubmitButton } from "@/components/ui/Button";
import { Field, FormMessage, SelectField } from "@/components/ui/Field";
import { firstError } from "@/lib/result";

export const EMPLOYMENT_OPTIONS = [
  { value: "casual", label: "Casual" },
  { value: "part_time", label: "Part-time" },
  { value: "full_time", label: "Full-time" },
];

export const ROLE_OPTIONS = [
  { value: "staff", label: "Staff" },
  { value: "manager", label: "Manager" },
  { value: "owner", label: "Owner" },
];

export function InviteForm({ venueId, positions, owner }: { venueId: string; positions: string[]; owner: boolean }) {
  const [state, action] = useActionState(inviteStaffAction, null);

  return (
    <form action={action} className="grid grid-cols-2 gap-3 md:grid-cols-4">
      <input type="hidden" name="venueId" value={venueId} />
      <Field label="Name" name="name" required error={firstError(state, "name")} />
      <Field label="Email" name="email" type="email" required error={firstError(state, "email")} />
      <SelectField label="Role" name="role" options={owner ? ROLE_OPTIONS : ROLE_OPTIONS.slice(0, 1)} />
      <SelectField label="Position" name="position" options={positions} error={firstError(state, "position")} />
      <SelectField label="Employment" name="employmentType" options={EMPLOYMENT_OPTIONS} />
      <Field
        label="Hourly rate ($)"
        name="hourlyRate"
        inputMode="decimal"
        placeholder="27.50"
        required
        error={firstError(state, "hourlyRate")}
      />
      <div className="col-span-2 flex items-end gap-3">
        <SubmitButton>Send invitation</SubmitButton>
        <FormMessage state={state} />
      </div>
    </form>
  );
}
