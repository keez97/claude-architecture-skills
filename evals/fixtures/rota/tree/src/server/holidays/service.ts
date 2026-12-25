import { and, asc, between, eq, gte } from "drizzle-orm";

import { db } from "@/db";
import { publicHolidays, type PublicHoliday } from "@/db/schema";

/** A venue's public holidays from the given date onwards. */
export async function listHolidays(venueId: string, from: string): Promise<PublicHoliday[]> {
  return db
    .select()
    .from(publicHolidays)
    .where(and(eq(publicHolidays.venueId, venueId), gte(publicHolidays.date, from)))
    .orderBy(asc(publicHolidays.date));
}

/** The dates only, for handing to the award rules. */
export async function holidayDates(venueId: string, from: string, to: string): Promise<string[]> {
  const rows = await db
    .select({ date: publicHolidays.date })
    .from(publicHolidays)
    .where(and(eq(publicHolidays.venueId, venueId), between(publicHolidays.date, from, to)));
  return rows.map((row) => row.date);
}

/** Adds a holiday; a second holiday on the same date replaces the name. */
export async function addHoliday(venueId: string, date: string, name: string): Promise<void> {
  await db
    .insert(publicHolidays)
    .values({ venueId, date, name })
    .onConflictDoUpdate({
      target: [publicHolidays.venueId, publicHolidays.date],
      set: { name },
    });
}

export async function removeHoliday(holidayId: string): Promise<PublicHoliday | null> {
  const [removed] = await db.delete(publicHolidays).where(eq(publicHolidays.id, holidayId)).returning();
  return removed ?? null;
}
