import { and, asc, between, eq, gte, inArray, isNotNull } from "drizzle-orm";

import { db } from "@/db";
import {
  availability,
  rotaWeeks,
  shifts,
  timeOffRequests,
  users,
  venueMembers,
  type Availability,
  type RotaWeek,
  type Shift,
  type TimeOffRequest,
} from "@/db/schema";
import { addDays, weekDates } from "@/lib/dates";
import { localToday, spanToInterval } from "@/lib/time";

export interface RotaMember {
  id: string;
  userId: string;
  name: string;
  position: string;
  role: "owner" | "manager" | "staff";
  employmentType: "full_time" | "part_time" | "casual";
  hourlyRate: number;
  contractedHours: number | null;
}

export interface WeekRota {
  weekStart: string;
  dates: string[];
  week: RotaWeek | null;
  members: RotaMember[];
  shifts: Shift[];
  /** Approved leave that touches the week. */
  timeOff: TimeOffRequest[];
  availability: Availability[];
}

/** Active members of a venue with their names, in the order the rota lists them. */
export async function listRotaMembers(venueId: string): Promise<RotaMember[]> {
  return db
    .select({
      id: venueMembers.id,
      userId: venueMembers.userId,
      name: users.name,
      position: venueMembers.position,
      role: venueMembers.role,
      employmentType: venueMembers.employmentType,
      hourlyRate: venueMembers.hourlyRate,
      contractedHours: venueMembers.contractedHours,
    })
    .from(venueMembers)
    .innerJoin(users, eq(users.id, venueMembers.userId))
    .where(and(eq(venueMembers.venueId, venueId), eq(venueMembers.active, true)))
    .orderBy(asc(venueMembers.position), asc(users.name));
}

/** Everything the rota editor needs to draw one week. */
export async function getWeekRota(venueId: string, weekStart: string): Promise<WeekRota> {
  const weekEnd = addDays(weekStart, 6);

  const [members, weekRows, weekShifts, leave, windows] = await Promise.all([
    listRotaMembers(venueId),
    db
      .select()
      .from(rotaWeeks)
      .where(and(eq(rotaWeeks.venueId, venueId), eq(rotaWeeks.weekStart, weekStart)))
      .limit(1),
    db
      .select()
      .from(shifts)
      .where(and(eq(shifts.venueId, venueId), between(shifts.date, weekStart, weekEnd)))
      .orderBy(asc(shifts.date), asc(shifts.startMinutes)),
    db
      .select()
      .from(timeOffRequests)
      .where(
        and(
          eq(timeOffRequests.venueId, venueId),
          eq(timeOffRequests.status, "approved"),
          gte(timeOffRequests.endDate, weekStart),
        ),
      ),
    db.select().from(availability).where(eq(availability.venueId, venueId)),
  ]);

  return {
    weekStart,
    dates: weekDates(weekStart),
    week: weekRows[0] ?? null,
    members,
    shifts: weekShifts,
    timeOff: leave.filter((request) => request.startDate <= weekEnd),
    availability: windows,
  };
}

/** Published shifts for the given members across a week: what staff see. */
export async function getPublishedWeek(venueId: string, weekStart: string): Promise<Shift[]> {
  return db
    .select()
    .from(shifts)
    .where(
      and(
        eq(shifts.venueId, venueId),
        eq(shifts.status, "published"),
        between(shifts.date, weekStart, addDays(weekStart, 6)),
      ),
    )
    .orderBy(asc(shifts.date), asc(shifts.startMinutes));
}

export interface UpcomingShift extends Shift {
  startsAt: Date;
  endsAt: Date;
}

/**
 * A person's published shifts that have not finished yet, soonest first, with
 * the real start and end of each.
 */
export async function listUpcomingShifts(
  memberId: string,
  timeZone: string,
  now: Date = new Date(),
  limit = 20,
): Promise<UpcomingShift[]> {
  // A shift that started yesterday evening can still be running.
  const from = addDays(localToday(timeZone, now), -1);
  const rows = await db
    .select()
    .from(shifts)
    .where(and(eq(shifts.memberId, memberId), eq(shifts.status, "published"), gte(shifts.date, from)))
    .orderBy(asc(shifts.date), asc(shifts.startMinutes))
    .limit(limit + 4);

  return rows
    .map((shift) => {
      const interval = spanToInterval(shift, timeZone);
      return { ...shift, startsAt: interval.start, endsAt: interval.end };
    })
    .filter((shift) => shift.endsAt > now)
    .slice(0, limit);
}

/** Published, assigned shifts of a venue on the given dates. */
export async function listAssignedShifts(venueId: string, dates: string[]): Promise<Shift[]> {
  if (dates.length === 0) return [];
  return db
    .select()
    .from(shifts)
    .where(
      and(
        eq(shifts.venueId, venueId),
        eq(shifts.status, "published"),
        isNotNull(shifts.memberId),
        inArray(shifts.date, dates),
      ),
    );
}
