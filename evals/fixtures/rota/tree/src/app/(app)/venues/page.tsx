import Link from "next/link";

import { NewVenueForm } from "@/components/settings/VenueForms";
import { Section } from "@/components/ui/Field";
import { requireSession, roleLabel } from "@/lib/auth";
import { listVenuesForUser } from "@/server/venues/service";

export default async function VenuesPage() {
  const session = await requireSession();
  const memberships = await listVenuesForUser(session.userId);

  return (
    <>
      <h1>Your venues</h1>
      <ul className="grid gap-3 md:grid-cols-3">
        {memberships.map(({ venue, role, position }) => (
          <li key={venue.id}>
            <Link href={`/venues/${venue.id}`} className="block rounded-lg border border-slate-200 bg-white p-4 hover:border-brand-500">
              <span className="font-semibold">{venue.name}</span>
              <span className="block text-sm text-slate-500">
                {roleLabel(role)} · {position} · {venue.timezone}
              </span>
            </Link>
          </li>
        ))}
      </ul>
      {memberships.length === 0 ? (
        <p className="text-sm text-slate-600">You are not on a team yet. Add your venue below to get started.</p>
      ) : null}
      <Section title="Add a venue">
        <NewVenueForm />
      </Section>
    </>
  );
}
