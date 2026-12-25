import { and, between, eq, gte, isNotNull, lt } from "drizzle-orm";
import { formatInTimeZone, fromZonedTime } from "date-fns-tz";

import { db } from "@/db";
import { publicHolidays, shifts, timesheets, venueMembers, type Venue } from "@/db/schema";
import { addDays } from "@/lib/dates";

import { summariseLabour, type LabourReport, type LabourRow } from "./summary";

/** The longest range the report page offers: a quarter. */
export const MAX_REPORT_DAYS = 92;

/** The labour cost report for a venue between two venue-local dates, inclusive. */
export async function labourCostReport(venue: Venue, from: string, to: string): Promise<LabourReport> {
  const rangeStart = fromZonedTime(`${from}T00:00:00`, venue.timezone);
  const rangeEnd = fromZonedTime(`${addDays(to, 1)}T00:00:00`, venue.timezone);

  const [members, rotaShifts, entries, holidays] = await Promise.all([
    db.select().from(venueMembers).where(eq(venueMembers.venueId, venue.id)),
    db
      .select()
      .from(shifts)
      .where(and(eq(shifts.venueId, venue.id), isNotNull(shifts.memberId), between(shifts.date, from, to))),
    db
      .select()
      .from(timesheets)
      .where(
        and(
          eq(timesheets.venueId, venue.id),
          eq(timesheets.status, "approved"),
          isNotNull(timesheets.clockOut),
          gte(timesheets.clockIn, rangeStart),
          lt(timesheets.clockIn, rangeEnd),
        ),
      ),
    db
      .select({ date: publicHolidays.date })
      .from(publicHolidays)
      .where(and(eq(publicHolidays.venueId, venue.id), between(publicHolidays.date, from, to))),
  ]);

  const memberById = new Map(members.map((member) => [member.id, member]));
  const holidayDates = new Set(holidays.map((holiday) => holiday.date));
  const rows = new Map<string, LabourRow>();

  function rowFor(day: string, memberId: string): LabourRow | null {
    const member = memberById.get(memberId);
    if (!member) return null;
    const key = `${day}:${memberId}`;
    let row = rows.get(key);
    if (!row) {
      row = {
        day,
        memberId,
        position: member.position,
        employmentType: member.employmentType,
        hourlyRate: member.hourlyRate,
        scheduledMinutes: 0,
        workedMinutes: 0,
        isHoliday: holidayDates.has(day),
      };
      rows.set(key, row);
    }
    return row;
  }

  for (const shift of rotaShifts) {
    const row = rowFor(shift.date, shift.memberId!);
    if (row) row.scheduledMinutes += shift.endMinutes - shift.startMinutes - shift.breakMinutes;
  }

  for (const entry of entries) {
    const day = formatInTimeZone(entry.clockIn, venue.timezone, "yyyy-MM-dd");
    const row = rowFor(day, entry.memberId);
    if (row) {
      const onClock = Math.round((entry.clockOut!.getTime() - entry.clockIn.getTime()) / 60_000);
      row.workedMinutes += onClock - entry.breakMinutes;
    }
  }

  const ordered = [...rows.values()].sort((a, b) => a.day.localeCompare(b.day) || a.position.localeCompare(b.position));
  return summariseLabour(ordered, venue.award);
}
