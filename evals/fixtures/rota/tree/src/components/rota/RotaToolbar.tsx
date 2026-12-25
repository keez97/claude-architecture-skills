"use client";

import Link from "next/link";
import { useActionState, useState, useTransition } from "react";

import { copyWeekAction, publishRotaAction } from "@/actions/rota";
import { Button, SubmitButton } from "@/components/ui/Button";
import { FormMessage } from "@/components/ui/Field";
import { addDays } from "@/lib/dates";
import { formatWeekRange } from "@/lib/format";

interface RotaToolbarProps {
  venueId: string;
  weekStart: string;
  drafts: number;
  published: boolean;
}

/** Week navigation, copy-from-last-week and the publish button. The week lives in the URL. */
export function RotaToolbar({ venueId, weekStart, drafts, published }: RotaToolbarProps) {
  const [copyState, copyAction] = useActionState(copyWeekAction, null);
  const [publishing, startPublish] = useTransition();
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const weekHref = (week: string) => `/venues/${venueId}/rota?week=${week}`;

  function publish() {
    startPublish(async () => {
      const result = await publishRotaAction(venueId, weekStart);
      setNotice(result.ok ? { ok: true, text: result.message ?? "Published." } : { ok: false, text: result.error });
    });
  }

  return (
    <div className="mb-3 space-y-2">
      <div className="flex flex-wrap items-center gap-3">
        <Link href={weekHref(addDays(weekStart, -7))} className="rounded-md border border-slate-300 px-2 py-1 text-sm">
          ← Previous
        </Link>
        <h1 className="text-lg font-semibold">{formatWeekRange(weekStart)}</h1>
        <Link href={weekHref(addDays(weekStart, 7))} className="rounded-md border border-slate-300 px-2 py-1 text-sm">
          Next →
        </Link>

        <form action={copyAction} className="ml-auto flex items-center gap-2">
          <input type="hidden" name="venueId" value={venueId} />
          <input type="hidden" name="fromWeek" value={addDays(weekStart, -7)} />
          <input type="hidden" name="toWeek" value={weekStart} />
          <label className="flex items-center gap-1 text-xs text-slate-600">
            <input type="checkbox" name="includeOpenShifts" value="true" defaultChecked /> with open shifts
          </label>
          <SubmitButton variant="secondary">Copy last week</SubmitButton>
        </form>

        <Button variant="primary" disabled={publishing || (published && drafts === 0)} onClick={publish}>
          {publishing ? "Publishing…" : published ? `Publish ${drafts} changes` : "Publish week"}
        </Button>
      </div>
      <FormMessage state={copyState} />
      {notice ? <p className={`text-sm ${notice.ok ? "text-green-700" : "text-red-600"}`}>{notice.text}</p> : null}
    </div>
  );
}
