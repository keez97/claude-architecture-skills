import { RotaGrid, type GridShift } from "@/components/rota/RotaGrid";
import { RotaToolbar } from "@/components/rota/RotaToolbar";
import { requireMember } from "@/lib/auth";
import { DEFAULT_POSITIONS } from "@/lib/constants";
import { parseWeekParam } from "@/lib/dates";
import { todayIn } from "@/lib/format";
import { findConflicts } from "@/server/availability/conflicts";
import { getWeekRota } from "@/server/shifts/queries";
import { listPositions } from "@/server/staff/service";

interface RotaPageProps {
  params: Promise<{ venueId: string }>;
  searchParams: Promise<{ week?: string }>;
}

/** The weekly rota editor. The week being edited is the `week` URL parameter. */
export default async function RotaPage({ params, searchParams }: RotaPageProps) {
  const { venueId } = await params;
  const { venue } = await requireMember(venueId, "manager");

  const today = todayIn(venue.timezone);
  const weekStart = parseWeekParam((await searchParams).week, today, venue.weekStartsOn);
  const [rota, inUse] = await Promise.all([getWeekRota(venueId, weekStart), listPositions(venueId)]);

  const shifts: GridShift[] = rota.shifts.map((shift) => {
    const [conflict] = findConflicts(shift, rota.availability, rota.timeOff);
    return {
      id: shift.id,
      memberId: shift.memberId,
      date: shift.date,
      startMinutes: shift.startMinutes,
      endMinutes: shift.endMinutes,
      breakMinutes: shift.breakMinutes,
      position: shift.position,
      note: shift.note,
      status: shift.status,
      conflict: conflict ? (conflict.kind === "leave" ? "On approved leave" : "Marked as unavailable") : null,
    };
  });

  return (
    <>
      <RotaToolbar
        venueId={venueId}
        weekStart={weekStart}
        drafts={shifts.filter((shift) => shift.status === "draft").length}
        published={rota.week?.status === "published"}
      />
      <RotaGrid
        venueId={venueId}
        dates={rota.dates}
        today={today}
        members={rota.members.map((member) => ({ id: member.id, name: member.name, position: member.position }))}
        shifts={shifts}
        positions={[...new Set([...inUse, ...DEFAULT_POSITIONS])]}
      />
    </>
  );
}
