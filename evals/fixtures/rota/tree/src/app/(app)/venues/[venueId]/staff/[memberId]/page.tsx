import { notFound } from "next/navigation";

import { StaffForm } from "@/components/staff/StaffForm";
import { Section } from "@/components/ui/Field";
import { requireMember } from "@/lib/auth";
import { DEFAULT_POSITIONS } from "@/lib/constants";
import { formatDuration, formatInstant } from "@/lib/format";
import { getStaffMember } from "@/server/staff/service";
import { workedMinutes } from "@/server/timesheets/hours";
import { listMemberTimesheets } from "@/server/timesheets/queries";

interface StaffMemberPageProps {
  params: Promise<{ venueId: string; memberId: string }>;
}

export default async function StaffMemberPage({ params }: StaffMemberPageProps) {
  const { venueId, memberId } = await params;
  const { member: viewer, venue } = await requireMember(venueId, "manager");

  const row = await getStaffMember(memberId);
  if (!row || row.member.venueId !== venueId) notFound();
  const recent = await listMemberTimesheets(memberId, 10);

  return (
    <>
      <h1>{row.name}</h1>
      <p className="text-sm text-slate-600">
        {row.email}
        {row.phone ? ` · ${row.phone}` : ""}
      </p>
      <Section title="Role and employment">
        <StaffForm
          member={{
            id: row.member.id,
            role: row.member.role,
            position: row.member.position,
            employmentType: row.member.employmentType,
            contractedHours: row.member.contractedHours,
            active: row.member.active,
          }}
          positions={[...new Set([row.member.position, ...DEFAULT_POSITIONS])]}
          owner={viewer.role === "owner"}
        />
      </Section>
      <Section title="Recent timesheet entries">
        <ul className="divide-y divide-slate-200 text-sm">
          {recent.map((entry) => (
            <li key={entry.id} className="flex gap-4 py-1.5">
              <span className="w-56">{formatInstant(entry.clockIn, venue.timezone)}</span>
              <span className="w-24">{formatDuration(workedMinutes(entry))}</span>
              <span className="text-slate-500">{entry.status}</span>
            </li>
          ))}
        </ul>
      </Section>
    </>
  );
}
