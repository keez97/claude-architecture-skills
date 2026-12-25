"use client";

import { useActionState, useState, useTransition } from "react";

import { deactivateStaffAction, updateStaffAction } from "@/actions/staff";
import { Button, SubmitButton } from "@/components/ui/Button";
import { Field, FormMessage, SelectField } from "@/components/ui/Field";
import { firstError } from "@/lib/result";

import { EMPLOYMENT_OPTIONS, ROLE_OPTIONS } from "./InviteForm";

interface StaffFormProps {
  member: {
    id: string;
    role: string;
    position: string;
    employmentType: string;
    contractedHours: number | null;
    active: boolean;
  };
  positions: string[];
  owner: boolean;
}

export function StaffForm({ member, positions, owner }: StaffFormProps) {
  const [state, action] = useActionState(updateStaffAction, null);
  const [removal, setRemoval] = useState<{ ok: boolean; message?: string; error?: string } | null>(null);
  const [removing, startRemoval] = useTransition();

  function remove() {
    if (!window.confirm("Remove this person from the team? Their past shifts and timesheets are kept.")) return;
    startRemoval(async () => setRemoval(await deactivateStaffAction(member.id)));
  }

  return (
    <form action={action} className="grid max-w-xl grid-cols-2 gap-3">
      <input type="hidden" name="memberId" value={member.id} />
      <SelectField
        label="Role"
        name="role"
        defaultValue={member.role}
        options={owner ? ROLE_OPTIONS : ROLE_OPTIONS.filter((option) => option.value === member.role)}
        error={firstError(state, "role")}
      />
      <SelectField label="Position" name="position" defaultValue={member.position} options={positions} />
      <SelectField label="Employment" name="employmentType" defaultValue={member.employmentType} options={EMPLOYMENT_OPTIONS} />
      <Field
        label="Contracted hours a week"
        name="contractedHours"
        type="number"
        min={1}
        max={60}
        defaultValue={member.contractedHours ?? ""}
        error={firstError(state, "contractedHours")}
      />
      <div className="col-span-2 flex items-center gap-3">
        <SubmitButton>Save</SubmitButton>
        {member.active ? (
          <Button variant="danger" disabled={removing} onClick={remove}>
            Remove from team
          </Button>
        ) : null}
        <FormMessage state={removal ?? state} />
      </div>
    </form>
  );
}
