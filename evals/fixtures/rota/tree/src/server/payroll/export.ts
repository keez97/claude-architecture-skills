import { eq } from "drizzle-orm";

import { db } from "@/db";
import { users, venueMembers, type Timesheet, type Venue } from "@/db/schema";
import { holidayDates } from "@/server/holidays/service";
import { payForEntries } from "@/server/pay/calculate";
import { listApprovedTimesheets } from "@/server/timesheets/queries";

import type { PayPeriod } from "./periods";
import { exportCsv, exportFilename, exportTotals, type ExportRow, type ExportTotals } from "./rows";

export interface PayrollExport {
  period: PayPeriod;
  rows: ExportRow[];
  totals: ExportTotals;
  csv: string;
  filename: string;
}

/**
 * Builds the payroll export for a venue and pay period: every approved
 * timesheet entry clocked in during the period, grouped by person and paid
 * under the venue's award at each person's hourly rate.
 */
export async function buildPayrollExport(venue: Venue, period: PayPeriod): Promise<PayrollExport> {
  const [entries, members, holidays] = await Promise.all([
    listApprovedTimesheets(venue.id, period.start, period.end, venue.timezone),
    db
      .select({ member: venueMembers, name: users.name, email: users.email })
      .from(venueMembers)
      .innerJoin(users, eq(users.id, venueMembers.userId))
      .where(eq(venueMembers.venueId, venue.id)),
    holidayDates(venue.id, period.start, period.end),
  ]);

  const entriesByMember = new Map<string, Timesheet[]>();
  for (const entry of entries) {
    const list = entriesByMember.get(entry.memberId);
    if (list) list.push(entry);
    else entriesByMember.set(entry.memberId, [entry]);
  }

  const rows: ExportRow[] = [];
  for (const { member, name, email } of members) {
    const memberEntries = entriesByMember.get(member.id);
    if (!memberEntries) continue;
    rows.push({
      memberId: member.id,
      name,
      email,
      position: member.position,
      employmentType: member.employmentType,
      hourlyRate: member.hourlyRate,
      entries: memberEntries.length,
      pay: payForEntries(memberEntries, member, venue, holidays),
    });
  }
  rows.sort((a, b) => a.name.localeCompare(b.name));

  return {
    period,
    rows,
    totals: exportTotals(rows),
    csv: exportCsv(rows),
    filename: exportFilename(venue.name, period.start),
  };
}
