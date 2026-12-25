"use client";

import { useOptimistic, useState, useTransition } from "react";

import { deleteShiftAction, moveShiftAction } from "@/actions/rota";
import { formatDate, formatSpan } from "@/lib/format";

import { ShiftDialog, type EditingShift } from "./ShiftDialog";

export interface GridShift {
  id: string;
  memberId: string | null;
  date: string;
  startMinutes: number;
  endMinutes: number;
  breakMinutes: number;
  position: string;
  note: string | null;
  status: "draft" | "published";
  /** Why the person may not be free: leave or an unavailable window. */
  conflict: string | null;
}

interface GridMember {
  id: string;
  name: string;
  position: string;
}

interface RotaGridProps {
  venueId: string;
  dates: string[];
  today: string;
  members: GridMember[];
  shifts: GridShift[];
  positions: string[];
}

type Change = { kind: "move"; shiftId: string; date: string; memberId: string | null } | { kind: "remove"; shiftId: string };

function applyChange(shifts: GridShift[], change: Change): GridShift[] {
  if (change.kind === "remove") return shifts.filter((shift) => shift.id !== change.shiftId);
  return shifts.map((shift) =>
    shift.id === change.shiftId ? { ...shift, date: change.date, memberId: change.memberId, conflict: null } : shift,
  );
}

/**
 * The week as a grid: one row per person plus a row of open shifts, one
 * column per day. Shifts are dragged between cells; a click opens the form.
 * Moves and removals show straight away and settle when the action returns.
 */
export function RotaGrid({ venueId, dates, today, members, shifts, positions }: RotaGridProps) {
  const [shown, applyOptimistic] = useOptimistic(shifts, applyChange);
  const [editing, setEditing] = useState<EditingShift | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [, startTransition] = useTransition();

  function run(change: Change) {
    setError(null);
    startTransition(async () => {
      applyOptimistic(change);
      const result =
        change.kind === "move"
          ? await moveShiftAction({ shiftId: change.shiftId, date: change.date, memberId: change.memberId })
          : await deleteShiftAction(change.shiftId);
      if (!result.ok) setError(result.error);
    });
  }

  const rows: (GridMember | null)[] = [...members, null];

  return (
    <div>
      {error ? <p className="mb-2 rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p> : null}
      <table className="w-full table-fixed border-collapse text-sm">
        <thead>
          <tr>
            <th className="w-40 p-2 text-left font-medium text-slate-500">Team</th>
            {dates.map((date) => (
              <th key={date} className={`p-2 text-left font-medium ${date === today ? "text-brand-700" : "text-slate-500"}`}>
                {formatDate(date)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((member) => (
            <tr key={member?.id ?? "open"} className="border-t border-slate-200 align-top">
              <th className="p-2 text-left font-medium text-slate-800">
                {member ? member.name : "Open shifts"}
                {member ? <span className="block text-xs font-normal text-slate-500">{member.position}</span> : null}
              </th>
              {dates.map((date) => (
                <td
                  key={date}
                  className="h-16 border-l border-slate-100 p-1"
                  onDragOver={(event) => event.preventDefault()}
                  onDrop={(event) => {
                    const shiftId = event.dataTransfer.getData("text/plain");
                    if (shiftId) run({ kind: "move", shiftId, date, memberId: member?.id ?? null });
                  }}
                  onDoubleClick={() => setEditing({ date, memberId: member?.id ?? null, position: member?.position })}
                >
                  {shown
                    .filter((shift) => shift.date === date && shift.memberId === (member?.id ?? null))
                    .map((shift) => (
                      <div
                        key={shift.id}
                        draggable
                        onDragStart={(event) => event.dataTransfer.setData("text/plain", shift.id)}
                        onClick={() => setEditing(shift)}
                        title={shift.conflict ?? shift.note ?? undefined}
                        className={`mb-1 cursor-grab rounded px-2 py-1 text-xs ${
                          shift.status === "published" ? "bg-brand-100 text-brand-900" : "bg-slate-100 text-slate-800"
                        } ${shift.conflict ? "ring-1 ring-amber-500" : ""}`}
                      >
                        <span className="font-semibold">{formatSpan(shift.startMinutes, shift.endMinutes)}</span>
                        <span className="block">{shift.position}</span>
                        <button
                          type="button"
                          aria-label="Remove shift"
                          className="float-right -mt-4 text-slate-400 hover:text-red-600"
                          onClick={(event) => {
                            event.stopPropagation();
                            run({ kind: "remove", shiftId: shift.id });
                          }}
                        >
                          ×
                        </button>
                      </div>
                    ))}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {editing ? (
        <ShiftDialog
          venueId={venueId}
          editing={editing}
          members={members}
          positions={positions}
          onClose={() => setEditing(null)}
        />
      ) : null}
    </div>
  );
}
