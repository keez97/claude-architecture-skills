import {
  AvailabilityForm,
  RemoveAvailabilityButton,
  TimeOffDecision,
  TimeOffForm,
} from "@/components/availability/AvailabilityForms";
import { Section } from "@/components/ui/Field";
import { isManager, requireMember } from "@/lib/auth";
import { WEEKDAY_NAMES } from "@/lib/constants";
import { formatDate, formatSpan, todayIn } from "@/lib/format";
import { listAvailability } from "@/server/availability/service";
import { listMemberTimeOff, listVenueTimeOff } from "@/server/availability/time-off";

const KIND_LABELS = { available: "Can work", preferred: "Prefers to work", unavailable: "Can't work" };

export default async function AvailabilityPage({ params }: { params: Promise<{ venueId: string }> }) {
  const { venueId } = await params;
  const { member, venue } = await requireMember(venueId);
  const today = todayIn(venue.timezone);
  const manager = isManager(member.role);

  const [windows, myLeave, teamLeave] = await Promise.all([
    listAvailability(member.id),
    listMemberTimeOff(member.id),
    manager ? listVenueTimeOff(venueId, today) : Promise.resolve([]),
  ]);

  return (
    <>
      <h1>Availability and time off</h1>
      <Section title="Your usual week">
        <ul className="mb-3 divide-y divide-slate-200 text-sm">
          {windows.map((window) => (
            <li key={window.id} className="flex items-center gap-4 py-1.5">
              <span className="w-28 font-medium">{WEEKDAY_NAMES[window.weekday]}</span>
              <span className="w-40">{formatSpan(window.startMinutes, window.endMinutes)}</span>
              <span className="flex-1 text-slate-600">{KIND_LABELS[window.kind]}</span>
              <RemoveAvailabilityButton availabilityId={window.id} />
            </li>
          ))}
        </ul>
        <AvailabilityForm venueId={venueId} />
      </Section>

      <Section title="Time off">
        <ul className="mb-3 divide-y divide-slate-200 text-sm">
          {myLeave.map((request) => (
            <li key={request.id} className="flex gap-4 py-1.5">
              <span className="w-64">
                {formatDate(request.startDate)} to {formatDate(request.endDate)}
              </span>
              <span className="text-slate-600">{request.status}</span>
            </li>
          ))}
        </ul>
        <TimeOffForm venueId={venueId} today={today} />
      </Section>

      {manager ? (
        <Section title="Requests from the team">
          {teamLeave.length === 0 ? <p className="text-sm text-slate-500">No upcoming requests.</p> : null}
          <ul className="divide-y divide-slate-200 text-sm">
            {teamLeave.map(({ request, memberName, position }) => (
              <li key={request.id} className="flex items-center gap-4 py-1.5">
                <span className="w-48 font-medium">
                  {memberName} <span className="font-normal text-slate-500">{position}</span>
                </span>
                <span className="w-64">
                  {formatDate(request.startDate)} to {formatDate(request.endDate)}
                </span>
                <span className="flex-1 text-slate-600">{request.reason}</span>
                {request.status === "pending" ? <TimeOffDecision requestId={request.id} /> : request.status}
              </li>
            ))}
          </ul>
        </Section>
      ) : null}
    </>
  );
}
