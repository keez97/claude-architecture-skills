import { and, eq, inArray } from "drizzle-orm";

import { db } from "@/db";
import { timesheets, users, venueMembers, venues } from "@/db/schema";
import { formatDate } from "@/lib/format";
import { sendMail } from "@/lib/mail/client";
import { timesheetsApprovedEmail } from "@/lib/mail/templates";
import { formatMoney } from "@/lib/money";
import type { EventEnvelope } from "@/server/events/types";
import { holidayDates } from "@/server/holidays/service";
import { payForEntries } from "@/server/pay/calculate";

import { notify } from "./service";

/**
 * Tells a staff member that their hours for a period were approved, with the
 * hours and the gross pay they come to.
 */
export async function onTimesheetsApproved(event: EventEnvelope<"timesheets.approved">): Promise<void> {
  const { venueId, memberId, timesheetIds, periodStart, periodEnd } = event.payload;
  if (timesheetIds.length === 0) return;

  const [row] = await db
    .select({ member: venueMembers, user: users, venue: venues })
    .from(venueMembers)
    .innerJoin(users, eq(users.id, venueMembers.userId))
    .innerJoin(venues, eq(venues.id, venueMembers.venueId))
    .where(and(eq(venueMembers.id, memberId), eq(venueMembers.venueId, venueId)))
    .limit(1);
  if (!row) return;

  const [entries, holidays] = await Promise.all([
    db
      .select()
      .from(timesheets)
      .where(and(eq(timesheets.memberId, memberId), inArray(timesheets.id, timesheetIds))),
    holidayDates(venueId, periodStart, periodEnd),
  ]);

  const pay = payForEntries(entries, row.member, row.venue, holidays);
  const periodLabel =
    periodStart === periodEnd ? formatDate(periodStart) : `${formatDate(periodStart)} to ${formatDate(periodEnd)}`;

  await notify([
    {
      userId: row.user.id,
      venueId,
      kind: "timesheet_approved",
      title: `Your hours for ${periodLabel} were approved`,
      body: `${entries.length} ${entries.length === 1 ? "entry" : "entries"}, ${formatMoney(pay.grossCents)} gross`,
      href: `/venues/${venueId}/timesheets`,
    },
  ]);

  const draft = timesheetsApprovedEmail({
    name: row.user.name.split(" ")[0] ?? row.user.name,
    venueName: row.venue.name,
    periodLabel,
    workedMinutes: pay.totalMinutes,
    grossCents: pay.grossCents,
    entries: entries.length,
  });
  await sendMail({ to: row.user.email, ...draft });
}
