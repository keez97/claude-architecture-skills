import { AcceptInviteForm } from "@/components/auth/AuthForms";
import { roleLabel } from "@/lib/auth";
import { findInvite } from "@/server/staff/invites";

export default async function InvitePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const found = await findInvite(token);

  return (
    <main className="mx-auto mt-24 w-96 rounded-lg border border-slate-200 bg-white p-6">
      {found ? (
        <>
          <h1 className="mb-1">Join {found.venueName}</h1>
          <p className="mb-4 text-sm text-slate-600">
            {found.invite.name}, you have been invited as {roleLabel(found.invite.role).toLowerCase()} (
            {found.invite.position}). Your sign-in email will be {found.invite.email}.
          </p>
          <AcceptInviteForm token={token} />
        </>
      ) : (
        <>
          <h1 className="mb-1">This invitation cannot be used</h1>
          <p className="text-sm text-slate-600">
            It has run out or has already been accepted. Ask your manager to send a new one.
          </p>
        </>
      )}
    </main>
  );
}
