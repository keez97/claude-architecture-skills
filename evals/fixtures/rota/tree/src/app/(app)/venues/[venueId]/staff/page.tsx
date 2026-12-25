import Link from "next/link";

import { InviteForm } from "@/components/staff/InviteForm";
import { Section } from "@/components/ui/Field";
import { requireMember, roleLabel } from "@/lib/auth";
import { employmentLabel } from "@/lib/awards";
import { DEFAULT_POSITIONS } from "@/lib/constants";
import { listPendingInvites } from "@/server/staff/invites";
import { listStaff } from "@/server/staff/service";

export default async function StaffPage({ params }: { params: Promise<{ venueId: string }> }) {
  const { venueId } = await params;
  const { member } = await requireMember(venueId, "manager");
  const [staff, invites] = await Promise.all([listStaff(venueId, { includeInactive: true }), listPendingInvites(venueId)]);

  return (
    <>
      <h1>Staff</h1>
      <Section title={`${staff.filter((row) => row.member.active).length} people on the team`}>
        <table className="w-full text-sm">
          <thead className="text-left text-slate-500">
            <tr>
              <th className="py-1">Name</th>
              <th>Position</th>
              <th>Role</th>
              <th>Employment</th>
              <th>Email</th>
              <th>Mobile</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200">
            {staff.map((row) => (
              <tr key={row.member.id} className={row.member.active ? "" : "text-slate-400"}>
                <td className="py-1.5">
                  <Link href={`/venues/${venueId}/staff/${row.member.id}`} className="font-medium underline">
                    {row.name}
                  </Link>
                  {row.member.active ? "" : " (left)"}
                </td>
                <td>{row.member.position}</td>
                <td>{roleLabel(row.member.role)}</td>
                <td>{employmentLabel(row.member.employmentType)}</td>
                <td>{row.email}</td>
                <td>{row.phone}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Section>
      <Section title="Invite someone">
        <InviteForm venueId={venueId} positions={[...DEFAULT_POSITIONS]} owner={member.role === "owner"} />
        {invites.length > 0 ? (
          <p className="mt-3 text-sm text-slate-500">
            Waiting to accept: {invites.map((invite) => `${invite.name} (${invite.email})`).join(", ")}
          </p>
        ) : null}
      </Section>
    </>
  );
}
