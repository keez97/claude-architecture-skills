"use client";

import { useState, useTransition } from "react";

import { approveTimesheetAction, approveWeekAction, fillFromRotaAction } from "@/actions/timesheets";
import { Button } from "@/components/ui/Button";
import { FormMessage } from "@/components/ui/Field";
import { formatDuration, formatInstant, formatInstantTime } from "@/lib/format";
import type { ActionResult } from "@/lib/result";

import { TimesheetEditDialog } from "./TimesheetEditDialog";

export interface TimesheetItem {
  id: string;
  memberName: string;
  clockIn: string;
  clockOut: string | null;
  breakMinutes: number;
  workedMinutes: number;
  /** Minutes worked over (or under) the rota shift, when there was one. */
  variance: number | null;
  status: "open" | "submitted" | "approved" | "rejected";
  note: string | null;
  rejectedReason: string | null;
}

interface TimesheetTableProps {
  venueId: string;
  weekStart: string;
  timeZone: string;
  manager: boolean;
  entries: TimesheetItem[];
}

export function TimesheetTable({ venueId, weekStart, timeZone, manager, entries }: TimesheetTableProps) {
  const [result, setResult] = useState<ActionResult<unknown> | null>(null);
  const [editing, setEditing] = useState<TimesheetItem | null>(null);
  const [busy, startTransition] = useTransition();
  const run = (action: () => Promise<ActionResult<unknown>>) => startTransition(async () => setResult(await action()));

  return (
    <div className="space-y-3">
      {manager ? (
        <div className="flex items-center gap-2">
          <Button disabled={busy} onClick={() => run(() => fillFromRotaAction(venueId, weekStart))}>
            Fill from rota
          </Button>
          <Button variant="primary" disabled={busy} onClick={() => run(() => approveWeekAction(venueId, weekStart))}>
            Approve all submitted
          </Button>
          <FormMessage state={result} />
        </div>
      ) : null}

      <table className="w-full text-sm">
        <thead className="text-left text-slate-500">
          <tr>
            <th className="py-1">Person</th>
            <th>Clocked in</th>
            <th>Clocked out</th>
            <th>Break</th>
            <th>Worked</th>
            <th>Against rota</th>
            <th>Status</th>
            <th />
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-200">
          {entries.map((entry) => (
            <tr key={entry.id}>
              <td className="py-1.5 font-medium">{entry.memberName}</td>
              <td>{formatInstant(new Date(entry.clockIn), timeZone)}</td>
              <td>{entry.clockOut ? formatInstantTime(new Date(entry.clockOut), timeZone) : "On shift"}</td>
              <td>{entry.breakMinutes} min</td>
              <td>{formatDuration(entry.workedMinutes)}</td>
              <td>{entry.variance === null ? "" : `${entry.variance > 0 ? "+" : ""}${entry.variance} min`}</td>
              <td title={entry.rejectedReason ?? entry.note ?? undefined}>{entry.status}</td>
              <td className="space-x-1 text-right">
                {entry.clockOut && entry.status !== "approved" ? (
                  <Button variant="quiet" onClick={() => setEditing(entry)}>
                    Edit
                  </Button>
                ) : null}
                {manager && entry.status === "submitted" ? (
                  <Button disabled={busy} onClick={() => run(() => approveTimesheetAction(entry.id))}>
                    Approve
                  </Button>
                ) : null}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {entries.length === 0 ? <p className="text-sm text-slate-500">No entries this week.</p> : null}

      {editing ? (
        <TimesheetEditDialog entry={editing} timeZone={timeZone} manager={manager} onClose={() => setEditing(null)} />
      ) : null}
    </div>
  );
}
