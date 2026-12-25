import { fromZonedTime } from "date-fns-tz";
import { z } from "zod";

import { daysBetween, isLocalDate, minutesToLabel } from "@/lib/dates";

/**
 * The body the mobile app sends to create or change a shift. Times are
 * minutes from midnight of `date`; the app works in minutes throughout.
 */
export const shiftBody = z
  .object({
    venueId: z.string().uuid(),
    memberId: z.string().uuid().nullable(),
    date: z.string().refine(isLocalDate, "date must be YYYY-MM-DD"),
    startMinutes: z.number().int().min(0).max(1439),
    endMinutes: z.number().int().min(1).max(2879),
    breakMinutes: z.number().int().min(0).max(180).default(0),
    position: z.string().trim().min(1).max(40),
    note: z.string().trim().max(280).nullable().default(null),
  })
  .refine((body) => body.endMinutes > body.startMinutes, {
    path: ["endMinutes"],
    message: "endMinutes must be after startMinutes",
  })
  .refine((body) => body.endMinutes - body.startMinutes <= 14 * 60, {
    path: ["endMinutes"],
    message: "A shift can be at most 14 hours long",
  });

export type ShiftBody = z.infer<typeof shiftBody>;

/** Changes to a shift: any subset of the fields other than the venue. */
export const shiftPatch = z.object({
  memberId: z.string().uuid().nullable().optional(),
  date: z.string().refine(isLocalDate, "date must be YYYY-MM-DD").optional(),
  startMinutes: z.number().int().min(0).max(1439).optional(),
  endMinutes: z.number().int().min(1).max(2879).optional(),
  breakMinutes: z.number().int().min(0).max(180).optional(),
  position: z.string().trim().min(1).max(40).optional(),
  note: z.string().trim().max(280).nullable().optional(),
});

interface Timed {
  id?: string;
  date: string;
  startMinutes: number;
  endMinutes: number;
}

/** Start and end of a shift as minutes counted from midnight of `origin`. */
function onTimeline(shift: Timed, origin: string): [number, number] {
  const dayOffset = daysBetween(origin, shift.date) * 1440;
  return [dayOffset + shift.startMinutes, dayOffset + shift.endMinutes];
}

/** The first of the person's existing shifts that the candidate clashes with. */
export function findClash<T extends Timed>(candidate: Timed, existing: T[]): T | null {
  const [start, end] = onTimeline(candidate, candidate.date);
  for (const other of existing) {
    if (other.id && other.id === candidate.id) continue;
    const [otherStart, otherEnd] = onTimeline(other, candidate.date);
    if (start <= otherEnd && otherStart <= end) return other;
  }
  return null;
}

/** Whether the shift's start is already behind us at the venue. */
export function startsInPast(shift: Timed, timeZone: string, now: Date = new Date()): boolean {
  const startsAt = fromZonedTime(`${shift.date}T${minutesToLabel(shift.startMinutes)}:00`, timeZone);
  return startsAt.getTime() < now.getTime();
}

export function clashMessage(clash: Timed): string {
  return `Clashes with a shift on ${clash.date} from ${minutesToLabel(clash.startMinutes)} to ${minutesToLabel(clash.endMinutes)}.`;
}
