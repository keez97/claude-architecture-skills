"use client";

import { useActionState, useState, useTransition } from "react";

import { acceptSwapAction, cancelSwapAction, decideSwapAction, requestSwapAction } from "@/actions/swaps";
import { Button, SubmitButton } from "@/components/ui/Button";
import { Field, FormMessage, SelectField } from "@/components/ui/Field";
import { formatDate, formatSpan } from "@/lib/format";
import type { ActionResult } from "@/lib/result";

export interface SwapItem {
  id: string;
  status: "open" | "accepted";
  requesterName: string;
  mine: boolean;
  /** True when the offer is open to the viewer: to everyone, or to them by name. */
  offeredToMe: boolean;
  note: string | null;
  shift: { date: string; startMinutes: number; endMinutes: number; position: string };
}

interface SwapListProps {
  venueId: string;
  memberId: string;
  manager: boolean;
  swaps: SwapItem[];
}

export function SwapList({ venueId, memberId, manager, swaps }: SwapListProps) {
  const [result, setResult] = useState<ActionResult | null>(null);
  const [busy, startTransition] = useTransition();
  const run = (action: () => Promise<ActionResult>) => startTransition(async () => setResult(await action()));

  if (swaps.length === 0) return <p className="text-sm text-slate-500">No shifts are up for a swap.</p>;

  return (
    <div className="space-y-2">
      <FormMessage state={result} />
      <ul className="divide-y divide-slate-200">
        {swaps.map((swap) => (
          <li key={swap.id} className="flex items-center gap-3 py-2 text-sm">
            <div className="flex-1">
              <span className="font-medium">{swap.requesterName}</span> · {formatDate(swap.shift.date)},{" "}
              {formatSpan(swap.shift.startMinutes, swap.shift.endMinutes)} · {swap.shift.position}
              {swap.note ? <span className="block text-xs text-slate-500">{swap.note}</span> : null}
            </div>
            <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs">
              {swap.status === "open" ? "Looking for cover" : "Waiting for a manager"}
            </span>
            {swap.status === "open" && !swap.mine && swap.offeredToMe ? (
              <Button variant="primary" disabled={busy} onClick={() => run(() => acceptSwapAction(swap.id, memberId))}>
                Take this shift
              </Button>
            ) : null}
            {swap.mine ? (
              <Button variant="quiet" disabled={busy} onClick={() => run(() => cancelSwapAction(venueId, swap.id))}>
                Withdraw
              </Button>
            ) : null}
            {manager && swap.status === "accepted" ? (
              <Button variant="primary" disabled={busy} onClick={() => run(() => decideSwapAction(venueId, swap.id, "approve"))}>
                Approve
              </Button>
            ) : null}
            {manager ? (
              <Button variant="quiet" disabled={busy} onClick={() => run(() => decideSwapAction(venueId, swap.id, "decline"))}>
                Decline
              </Button>
            ) : null}
          </li>
        ))}
      </ul>
    </div>
  );
}

interface SwapRequestFormProps {
  venueId: string;
  shifts: { id: string; label: string }[];
  colleagues: { id: string; name: string }[];
}

export function SwapRequestForm({ venueId, shifts, colleagues }: SwapRequestFormProps) {
  const [state, action] = useActionState(requestSwapAction, null);
  if (shifts.length === 0) return <p className="text-sm text-slate-500">You have no upcoming shifts to offer.</p>;

  return (
    <form action={action} className="grid grid-cols-1 gap-3 md:grid-cols-4">
      <input type="hidden" name="venueId" value={venueId} />
      <SelectField label="Shift" name="shiftId" options={shifts.map((shift) => ({ value: shift.id, label: shift.label }))} />
      <SelectField
        label="Offer to"
        name="offeredTo"
        options={[{ value: "", label: "Anyone" }, ...colleagues.map((person) => ({ value: person.id, label: person.name }))]}
      />
      <Field label="Note" name="note" maxLength={280} />
      <div className="flex items-end gap-3">
        <SubmitButton>Offer shift</SubmitButton>
        <FormMessage state={state} />
      </div>
    </form>
  );
}
