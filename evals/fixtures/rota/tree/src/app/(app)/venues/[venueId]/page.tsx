import { formatInTimeZone } from "date-fns-tz";

import { ClockButton } from "@/components/timesheets/ClockButton";
import { Section } from "@/components/ui/Field";
import { requireMember } from "@/lib/auth";
import { formatDate, formatDuration, formatSpan } from "@/lib/format";
import { listUpcomingShifts } from "@/server/shifts/queries";
import { findOpenTimesheet } from "@/server/timesheets/queries";

export default async function MyShiftsPage({ params }: { params: Promise<{ venueId: string }> }) {
  const { venueId } = await params;
  const { session, member, venue } = await requireMember(venueId);

  const now = new Date();
  const [upcoming, open] = await Promise.all([
    listUpcomingShifts(member.id, venue.timezone, now),
    findOpenTimesheet(member.id),
  ]);
  const today = formatInTimeZone(now, venue.timezone, "yyyy-MM-dd");

  return (
    <>
      <h1>
        Hello {session.name.split(" ")[0]}. It is {formatInTimeZone(now, venue.timezone, "EEEE d MMMM, h:mm a")} at{" "}
        {venue.name}.
      </h1>
      <Section title="Time clock">
        <ClockButton
          venueId={venue.id}
          clockedInSince={open ? formatInTimeZone(open.clockIn, venue.timezone, "h:mm a") : null}
        />
      </Section>
      <Section title="Your upcoming shifts">
        {upcoming.length === 0 ? <p className="text-sm text-slate-500">No published shifts coming up.</p> : null}
        <ul className="divide-y divide-slate-200 text-sm">
          {upcoming.map((shift) => (
            <li key={shift.id} className="flex items-center gap-4 py-2">
              <span className={`w-28 ${shift.date === today ? "font-semibold text-brand-700" : ""}`}>
                {shift.date === today ? "Today" : formatDate(shift.date)}
              </span>
              <span className="w-40">{formatSpan(shift.startMinutes, shift.endMinutes)}</span>
              <span className="w-24">{shift.position}</span>
              <span className="text-slate-500">
                {formatDuration(shift.endMinutes - shift.startMinutes - shift.breakMinutes)} paid
                {shift.note ? ` · ${shift.note}` : ""}
              </span>
            </li>
          ))}
        </ul>
      </Section>
    </>
  );
}
