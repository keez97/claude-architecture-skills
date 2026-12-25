import Link from "next/link";

import { TimesheetTable, type TimesheetItem } from "@/components/timesheets/TimesheetTable";
import { isManager, requireMember } from "@/lib/auth";
import { addDays, parseWeekParam } from "@/lib/dates";
import { formatDuration, formatWeekRange, todayIn } from "@/lib/format";
import { totalsByMember, variance, workedMinutes } from "@/server/timesheets/hours";
import { listWeekTimesheets } from "@/server/timesheets/queries";

interface TimesheetsPageProps {
  params: Promise<{ venueId: string }>;
  searchParams: Promise<{ week?: string }>;
}

/** A week of timesheet entries: the whole team's for managers, their own for staff. */
export default async function TimesheetsPage({ params, searchParams }: TimesheetsPageProps) {
  const { venueId } = await params;
  const { member, venue } = await requireMember(venueId);
  const manager = isManager(member.role);

  const weekStart = parseWeekParam((await searchParams).week, todayIn(venue.timezone), venue.weekStartsOn);
  const all = await listWeekTimesheets(venueId, weekStart, venue.timezone);
  const rows = manager ? all : all.filter((row) => row.timesheet.memberId === member.id);

  const entries: TimesheetItem[] = rows.map(({ timesheet, memberName, shift }) => ({
    id: timesheet.id,
    memberName,
    clockIn: timesheet.clockIn.toISOString(),
    clockOut: timesheet.clockOut?.toISOString() ?? null,
    breakMinutes: timesheet.breakMinutes,
    workedMinutes: workedMinutes(timesheet),
    variance: variance(timesheet, shift),
    status: timesheet.status,
    note: timesheet.note,
    rejectedReason: timesheet.rejectedReason,
  }));
  const totals = totalsByMember(rows.map((row) => row.timesheet));
  const worked = totals.reduce((sum, total) => sum + total.workedMinutes, 0);
  const approved = totals.reduce((sum, total) => sum + total.approvedMinutes, 0);
  const weekHref = (week: string) => `/venues/${venueId}/timesheets?week=${week}`;

  return (
    <>
      <div className="flex items-center gap-3">
        <Link href={weekHref(addDays(weekStart, -7))} className="rounded-md border border-slate-300 px-2 py-1 text-sm">
          ← Previous
        </Link>
        <h1>Timesheets, {formatWeekRange(weekStart)}</h1>
        <Link href={weekHref(addDays(weekStart, 7))} className="rounded-md border border-slate-300 px-2 py-1 text-sm">
          Next →
        </Link>
        <span className="ml-auto text-sm text-slate-600">
          {formatDuration(worked)} worked, {formatDuration(approved)} approved
        </span>
      </div>
      <TimesheetTable venueId={venueId} weekStart={weekStart} timeZone={venue.timezone} manager={manager} entries={entries} />
    </>
  );
}
