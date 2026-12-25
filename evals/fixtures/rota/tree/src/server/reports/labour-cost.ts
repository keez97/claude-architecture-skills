import { sql } from "drizzle-orm";
import { fromZonedTime } from "date-fns-tz";

import { db } from "@/db";
import type { Venue } from "@/db/schema";
import { addDays } from "@/lib/dates";

import { summariseLabour, type LabourReport, type LabourRow } from "./summary";

/** The longest range the report page offers: a quarter. */
export const MAX_REPORT_DAYS = 92;

/**
 * Scheduled and worked minutes per person per venue-local day, with the rate
 * and employment type the cost is worked out from. One statement, grouped in
 * the database:
 *
 *   scheduled  rota shifts by their date
 *   worked     approved timesheet entries by the venue-local date of clock-in
 *
 * Every value is bound as a parameter.
 */
function labourQuery(venue: Venue, from: string, to: string) {
  const rangeStart = fromZonedTime(`${from}T00:00:00`, venue.timezone);
  const rangeEnd = fromZonedTime(`${addDays(to, 1)}T00:00:00`, venue.timezone);

  return sql`
    WITH scheduled AS (
      SELECT s.date AS day,
             s.member_id,
             sum(s.end_minutes - s.start_minutes - s.break_minutes)::int AS minutes
        FROM shifts s
       WHERE s.venue_id = ${venue.id}
         AND s.member_id IS NOT NULL
         AND s.date BETWEEN ${from} AND ${to}
       GROUP BY s.date, s.member_id
    ),
    worked AS (
      SELECT (t.clock_in AT TIME ZONE ${venue.timezone})::date AS day,
             t.member_id,
             sum(round(extract(epoch FROM (t.clock_out - t.clock_in)) / 60) - t.break_minutes)::int AS minutes
        FROM timesheets t
       WHERE t.venue_id = ${venue.id}
         AND t.status = 'approved'
         AND t.clock_out IS NOT NULL
         AND t.clock_in >= ${rangeStart}
         AND t.clock_in < ${rangeEnd}
       GROUP BY 1, 2
    ),
    days AS (
      SELECT day, member_id FROM scheduled
      UNION
      SELECT day, member_id FROM worked
    )
    SELECT to_char(d.day, 'YYYY-MM-DD')      AS day,
           m.id                              AS member_id,
           m.position                        AS position,
           m.employment_type                 AS employment_type,
           m.hourly_rate                     AS hourly_rate,
           coalesce(sc.minutes, 0)           AS scheduled_minutes,
           coalesce(w.minutes, 0)            AS worked_minutes,
           (h.id IS NOT NULL)                AS is_holiday
      FROM days d
      JOIN venue_members m ON m.id = d.member_id
      LEFT JOIN scheduled sc ON sc.day = d.day AND sc.member_id = d.member_id
      LEFT JOIN worked w ON w.day = d.day AND w.member_id = d.member_id
      LEFT JOIN public_holidays h ON h.venue_id = m.venue_id AND h.date = d.day
     WHERE m.venue_id = ${venue.id}
     ORDER BY d.day, m.position
  `;
}

interface QueryRow extends Record<string, unknown> {
  day: string;
  member_id: string;
  position: string;
  employment_type: LabourRow["employmentType"];
  hourly_rate: number;
  scheduled_minutes: number;
  worked_minutes: number;
  is_holiday: boolean;
}

/** The labour cost report for a venue between two venue-local dates, inclusive. */
export async function labourCostReport(venue: Venue, from: string, to: string): Promise<LabourReport> {
  const result = await db.execute<QueryRow>(labourQuery(venue, from, to));

  const rows: LabourRow[] = result.map((row) => ({
    day: row.day,
    memberId: row.member_id,
    position: row.position,
    employmentType: row.employment_type,
    hourlyRate: Number(row.hourly_rate),
    scheduledMinutes: Number(row.scheduled_minutes),
    workedMinutes: Number(row.worked_minutes),
    isHoliday: row.is_holiday,
  }));

  return summariseLabour(rows, venue.award);
}
