"use client";

import { useActionState, useEffect } from "react";

import { createShiftAction, updateShiftAction } from "@/actions/rota";
import { Button, SubmitButton } from "@/components/ui/Button";
import { Field, FormMessage, SelectField } from "@/components/ui/Field";
import { minutesToLabel } from "@/lib/dates";
import { formatDate } from "@/lib/format";
import { firstError } from "@/lib/result";

/** An existing shift, or the cell a new one is being added to. */
export interface EditingShift {
  id?: string;
  date: string;
  memberId: string | null;
  startMinutes?: number;
  endMinutes?: number;
  breakMinutes?: number;
  position?: string;
  note?: string | null;
}

interface ShiftDialogProps {
  venueId: string;
  editing: EditingShift;
  members: { id: string; name: string }[];
  positions: string[];
  onClose: () => void;
}

export function ShiftDialog({ venueId, editing, members, positions, onClose }: ShiftDialogProps) {
  const [state, action] = useActionState(editing.id ? updateShiftAction : createShiftAction, null);

  useEffect(() => {
    if (state?.ok) onClose();
  }, [state, onClose]);

  return (
    <div className="fixed inset-0 z-10 flex items-center justify-center bg-slate-900/30" role="dialog" aria-modal="true">
      <form action={action} className="w-96 space-y-3 rounded-lg bg-white p-5 shadow-lg">
        <h2 className="text-base font-semibold">
          {editing.id ? "Edit shift" : "Add shift"} on {formatDate(editing.date)}
        </h2>
        <input type="hidden" name="venueId" value={venueId} />
        <input type="hidden" name="date" value={editing.date} />
        {editing.id ? <input type="hidden" name="shiftId" value={editing.id} /> : null}

        <SelectField
          label="Person"
          name="memberId"
          defaultValue={editing.memberId ?? ""}
          options={[{ value: "", label: "Open shift" }, ...members.map((member) => ({ value: member.id, label: member.name }))]}
          error={firstError(state, "memberId")}
        />
        <div className="grid grid-cols-3 gap-2">
          <Field
            label="Start"
            name="start"
            type="time"
            required
            defaultValue={minutesToLabel(editing.startMinutes ?? 9 * 60)}
            error={firstError(state, "start")}
          />
          <Field
            label="End"
            name="end"
            type="time"
            required
            defaultValue={minutesToLabel((editing.endMinutes ?? 17 * 60) % 1440)}
            error={firstError(state, "end")}
          />
          <Field
            label="Break (min)"
            name="breakMinutes"
            type="number"
            min={0}
            max={180}
            defaultValue={editing.breakMinutes ?? 30}
            error={firstError(state, "breakMinutes")}
          />
        </div>
        <SelectField
          label="Position"
          name="position"
          defaultValue={editing.position ?? positions[0]}
          options={positions}
          error={firstError(state, "position")}
        />
        <Field label="Note" name="note" defaultValue={editing.note ?? ""} maxLength={280} />

        <FormMessage state={state} />
        <div className="flex justify-end gap-2">
          <Button variant="quiet" onClick={onClose}>
            Cancel
          </Button>
          <SubmitButton>{editing.id ? "Save" : "Add shift"}</SubmitButton>
        </div>
      </form>
    </div>
  );
}
