import { and, eq, inArray, isNotNull } from "drizzle-orm";

import { db } from "@/db";
import { shifts, users, venueMembers, venues } from "@/db/schema";
import { addDays } from "@/lib/dates";
import { formatInstant } from "@/lib/format";
import { logger } from "@/lib/logger";
import { sendMail } from "@/lib/mail/client";
import { shiftReminderEmail } from "@/lib/mail/templates";
import { localToUtc, localToday } from "@/lib/time";

export interface ReminderRun {
  venues: number;
  sent: number;
  failed: number;
}

/** The cron route runs hourly, so each run covers one hour of shift starts. */
const WINDOW_MINUTES = 60;

/**
 * Sends a reminder for every published shift that starts within the hour
 * beginning `reminderHours` from now, venue by venue. A venue set to remind
 * 24 hours ahead gets, at 14:00, the reminders for tomorrow's shifts starting
 * from 14:00 up to 15:00.
 */
export async function sendDueReminders(now: Date = new Date()): Promise<ReminderRun> {
  const allVenues = await db.select().from(venues);
  const run: ReminderRun = { venues: allVenues.length, sent: 0, failed: 0 };

  for (const venue of allVenues) {
    const windowStart = new Date(now.getTime() + venue.reminderHours * 3_600_000);
    const windowEnd = new Date(windowStart.getTime() + WINDOW_MINUTES * 60_000);

    // Shifts starting in the window are on one of these venue-local dates.
    const firstDate = localToday(venue.timezone, windowStart);
    const dates = [firstDate, addDays(firstDate, 1)];

    const candidates = await db
      .select({
        shift: shifts,
        name: users.name,
        email: users.email,
      })
      .from(shifts)
      .innerJoin(venueMembers, eq(venueMembers.id, shifts.memberId))
      .innerJoin(users, eq(users.id, venueMembers.userId))
      .where(
        and(
          eq(shifts.venueId, venue.id),
          eq(shifts.status, "published"),
          isNotNull(shifts.memberId),
          inArray(shifts.date, dates),
        ),
      );

    const due = candidates
      .map((candidate) => ({
        ...candidate,
        startsAt: localToUtc(candidate.shift.date, candidate.shift.startMinutes, venue.timezone),
      }))
      .filter((candidate) => candidate.startsAt >= windowStart && candidate.startsAt < windowEnd);

    const results = await Promise.allSettled(
      due.map((candidate) =>
        sendMail({
          to: candidate.email,
          ...shiftReminderEmail({
            name: candidate.name.split(" ")[0] ?? candidate.name,
            venueName: venue.name,
            shift: candidate.shift,
            startsAt: formatInstant(candidate.startsAt, venue.timezone),
          }),
        }),
      ),
    );

    for (const result of results) {
      if (result.status === "fulfilled") {
        run.sent += 1;
      } else {
        run.failed += 1;
        logger.warn("reminder.email_failed", { venueId: venue.id, error: result.reason });
      }
    }
  }

  return run;
}
