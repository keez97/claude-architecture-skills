"use client";

import { useState, useTransition } from "react";

import { clockInAction, clockOutAction } from "@/actions/timesheets";
import { Button } from "@/components/ui/Button";
import { FormMessage } from "@/components/ui/Field";
import type { ActionResult } from "@/lib/result";

/** Clocks the signed-in person in, or out with the unpaid break they took. */
export function ClockButton({ venueId, clockedInSince }: { venueId: string; clockedInSince: string | null }) {
  const [result, setResult] = useState<ActionResult | null>(null);
  const [breakMinutes, setBreakMinutes] = useState(30);
  const [busy, startTransition] = useTransition();

  if (!clockedInSince) {
    return (
      <div className="flex items-center gap-3">
        <Button variant="primary" disabled={busy} onClick={() => startTransition(async () => setResult(await clockInAction(venueId)))}>
          Clock in
        </Button>
        <FormMessage state={result} />
      </div>
    );
  }

  return (
    <div className="flex items-center gap-3 text-sm">
      <span>On shift since {clockedInSince}.</span>
      <label className="flex items-center gap-1">
        Break
        <input
          type="number"
          min={0}
          max={240}
          value={breakMinutes}
          onChange={(event) => setBreakMinutes(Number(event.target.value))}
          className="w-16 rounded-md border border-slate-300 px-2 py-1"
        />
        min
      </label>
      <Button variant="primary" disabled={busy} onClick={() => startTransition(async () => setResult(await clockOutAction(venueId, breakMinutes)))}>
        Clock out
      </Button>
      <FormMessage state={result} />
    </div>
  );
}
