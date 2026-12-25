"use client";

import { formatInTimeZone, fromZonedTime } from "date-fns-tz";
import { useActionState, useEffect } from "react";

import { editTimesheetAction, rejectTimesheetAction } from "@/actions/timesheets";
import { Button, SubmitButton } from "@/components/ui/Button";
import { Field, FormMessage } from "@/components/ui/Field";
import { firstError, type FormState } from "@/lib/result";

interface TimesheetEditDialogProps {
  entry: { id: string; memberName: string; clockIn: string; clockOut: string | null; breakMinutes: number; note: string | null };
  timeZone: string;
  manager: boolean;
  onClose: () => void;
}

const LOCAL_INPUT = "yyyy-MM-dd'T'HH:mm";

/**
 * Corrects an entry. The inputs show venue-local times whatever zone the
 * browser is in; they are turned back into instants before the form is sent.
 */
export function TimesheetEditDialog({ entry, timeZone, manager, onClose }: TimesheetEditDialogProps) {
  const submit = (previous: FormState, formData: FormData) => {
    for (const name of ["clockIn", "clockOut"]) {
      const local = String(formData.get(name) ?? "");
      if (local) formData.set(name, fromZonedTime(local, timeZone).toISOString());
    }
    return editTimesheetAction(previous, formData);
  };
  const [state, action] = useActionState(submit, null);
  const [rejectState, rejectAction] = useActionState(rejectTimesheetAction, null);

  useEffect(() => {
    if (state?.ok || rejectState?.ok) onClose();
  }, [state, rejectState, onClose]);

  const local = (iso: string | null) => (iso ? formatInTimeZone(new Date(iso), timeZone, LOCAL_INPUT) : "");

  return (
    <div className="fixed inset-0 z-10 flex items-center justify-center bg-slate-900/30" role="dialog" aria-modal="true">
      <div className="w-96 space-y-4 rounded-lg bg-white p-5 shadow-lg">
        <form action={action} className="space-y-3">
          <h2 className="text-base font-semibold">Edit entry for {entry.memberName}</h2>
          <input type="hidden" name="timesheetId" value={entry.id} />
          <Field label="Clocked in" name="clockIn" type="datetime-local" defaultValue={local(entry.clockIn)} required error={firstError(state, "clockIn")} />
          <Field label="Clocked out" name="clockOut" type="datetime-local" defaultValue={local(entry.clockOut)} required error={firstError(state, "clockOut")} />
          <Field label="Break (min)" name="breakMinutes" type="number" min={0} max={240} defaultValue={entry.breakMinutes} error={firstError(state, "breakMinutes")} />
          <Field label="Note" name="note" defaultValue={entry.note ?? ""} maxLength={280} />
          <FormMessage state={state} />
          <div className="flex justify-end gap-2">
            <Button variant="quiet" onClick={onClose}>
              Cancel
            </Button>
            <SubmitButton>Save</SubmitButton>
          </div>
        </form>
        {manager ? (
          <form action={rejectAction} className="space-y-2 border-t border-slate-200 pt-3">
            <input type="hidden" name="timesheetId" value={entry.id} />
            <Field label="Or send it back with a reason" name="reason" required error={firstError(rejectState, "reason")} />
            <FormMessage state={rejectState} />
            <SubmitButton variant="secondary">Send back</SubmitButton>
          </form>
        ) : null}
      </div>
    </div>
  );
}
