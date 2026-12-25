import { SwapList, SwapRequestForm, type SwapItem } from "@/components/swaps/SwapList";
import { Section } from "@/components/ui/Field";
import { isManager, requireMember } from "@/lib/auth";
import { formatDate, formatSpan } from "@/lib/format";
import { listRotaMembers, listUpcomingShifts } from "@/server/shifts/queries";
import { listActiveSwaps } from "@/server/swaps/service";

export default async function SwapsPage({ params }: { params: Promise<{ venueId: string }> }) {
  const { venueId } = await params;
  const { member, venue } = await requireMember(venueId);

  const [active, mine, team] = await Promise.all([
    listActiveSwaps(venueId),
    listUpcomingShifts(member.id, venue.timezone),
    listRotaMembers(venueId),
  ]);

  const swaps: SwapItem[] = active
    .filter((row) => row.swap.status === "open" || row.swap.status === "accepted")
    .map((row) => ({
      id: row.swap.id,
      status: row.swap.status === "accepted" ? "accepted" : "open",
      requesterName: row.requesterName,
      mine: row.swap.requestedBy === member.id,
      offeredToMe: row.swap.offeredTo === null || row.swap.offeredTo === member.id,
      note: row.swap.note,
      shift: {
        date: row.shift.date,
        startMinutes: row.shift.startMinutes,
        endMinutes: row.shift.endMinutes,
        position: row.shift.position,
      },
    }));
  const onOffer = new Set(active.map((row) => row.shift.id));

  return (
    <>
      <h1>Shift swaps</h1>
      <Section title="On offer">
        <SwapList venueId={venueId} memberId={member.id} manager={isManager(member.role)} swaps={swaps} />
      </Section>
      <Section title="Offer one of your shifts">
        <SwapRequestForm
          venueId={venueId}
          shifts={mine
            .filter((shift) => !onOffer.has(shift.id))
            .map((shift) => ({
              id: shift.id,
              label: `${formatDate(shift.date)}, ${formatSpan(shift.startMinutes, shift.endMinutes)}`,
            }))}
          colleagues={team.filter((person) => person.id !== member.id).map(({ id, name }) => ({ id, name }))}
        />
      </Section>
    </>
  );
}
