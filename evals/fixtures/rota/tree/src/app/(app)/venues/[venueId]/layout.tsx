import type { ReactNode } from "react";

import { VenueNav } from "@/components/layout/VenueNav";
import { isManager, requireMember } from "@/lib/auth";

interface VenueLayoutProps {
  children: ReactNode;
  params: Promise<{ venueId: string }>;
}

/** Everything under a venue is for its members; anyone else gets a 404. */
export default async function VenueLayout({ children, params }: VenueLayoutProps) {
  const { venueId } = await params;
  const { member, venue } = await requireMember(venueId);

  return (
    <>
      <p className="text-sm font-medium text-slate-500">{venue.name}</p>
      <VenueNav venueId={venue.id} manager={isManager(member.role)} owner={member.role === "owner"} />
      {children}
    </>
  );
}
