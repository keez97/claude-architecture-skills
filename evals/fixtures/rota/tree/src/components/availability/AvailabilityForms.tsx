"use client";

import { useActionState, useState, useTransition } from "react";

import {
  addAvailabilityAction,
  decideTimeOffAction,
  removeAvailabilityAction,
  requestTimeOffAction,
} from "@/actions/availability";
import { Button, SubmitButton } from "@/components/ui/Button";
import { Field, FormMessage, SelectField } from "@/components/ui/Field";
import { WEEKDAY_NAMES } from "@/lib/constants";
import { firstError, type ActionResult } from "@/lib/result";

const KIND_OPTIONS = [
  { value: "unavailable", label: "Can't work" },
  { value: "available", label: "Can work" },
  { value: "preferred", label: "Prefer to work" },
];

export function AvailabilityForm({ venueId }: { venueId: string }) {
  const [state, action] = useActionState(addAvailabilityAction, null);
  return (
    <form action={action} className="grid grid-cols-2 gap-3 md:grid-cols-5">
      <input type="hidden" name="venueId" value={venueId} />
      <SelectField
        label="Day"
        name="weekday"
        defaultValue={1}
        options={WEEKDAY_NAMES.map((name, index) => ({ value: index, label: name }))}
      />
      <Field label="From" name="start" type="time" defaultValue="09:00" required error={firstError(state, "start")} />
      <Field label="To" name="end" type="time" defaultValue="17:00" required error={firstError(state, "end")} />
      <SelectField label="I" name="kind" options={KIND_OPTIONS} />
      <div className="flex items-end gap-3">
        <SubmitButton>Add</SubmitButton>
        <FormMessage state={state} />
      </div>
    </form>
  );
}

export function RemoveAvailabilityButton({ availabilityId }: { availabilityId: string }) {
  const [busy, startTransition] = useTransition();
  return (
    <Button
      variant="quiet"
      disabled={busy}
      onClick={() => startTransition(async () => void (await removeAvailabilityAction(availabilityId)))}
    >
      Remove
    </Button>
  );
}

export function TimeOffForm({ venueId, today }: { venueId: string; today: string }) {
  const [state, action] = useActionState(requestTimeOffAction, null);
  return (
    <form action={action} className="grid grid-cols-2 gap-3 md:grid-cols-4">
      <input type="hidden" name="venueId" value={venueId} />
      <Field label="First day" name="startDate" type="date" min={today} required error={firstError(state, "startDate")} />
      <Field label="Last day" name="endDate" type="date" min={today} required error={firstError(state, "endDate")} />
      <Field label="Reason" name="reason" maxLength={280} />
      <div className="flex items-end gap-3">
        <SubmitButton>Request time off</SubmitButton>
        <FormMessage state={state} />
      </div>
    </form>
  );
}

export function TimeOffDecision({ requestId }: { requestId: string }) {
  const [result, setResult] = useState<ActionResult | null>(null);
  const [busy, startTransition] = useTransition();
  const decide = (decision: "approved" | "declined") =>
    startTransition(async () => setResult(await decideTimeOffAction(requestId, decision)));

  if (result?.ok) return <span className="text-sm text-green-700">{result.message}</span>;
  return (
    <span className="flex items-center gap-2">
      <Button variant="primary" disabled={busy} onClick={() => decide("approved")}>
        Approve
      </Button>
      <Button variant="quiet" disabled={busy} onClick={() => decide("declined")}>
        Decline
      </Button>
      <FormMessage state={result} />
    </span>
  );
}
