import { desc, eq } from "drizzle-orm";

import { db } from "@/db";
import { payrollExports, users, type PayrollExport as PayrollExportRecord, type Venue } from "@/db/schema";
import { sendMail } from "@/lib/mail/client";
import { payrollExportEmail } from "@/lib/mail/templates";

import { buildPayrollExport, type PayrollExport } from "./export";
import { periodLabel, type PayPeriod } from "./periods";

export type SendResult =
  | { ok: true; sentTo: string; export: PayrollExport }
  | { ok: false; reason: "no_accountant" | "nothing_to_send" };

/**
 * Builds the export for a period and emails it to the venue's accountant as a
 * CSV attachment, with the sender as the reply-to. Keeps a record of what was
 * sent, to whom and when.
 */
export async function sendPayrollExport(
  venue: Venue,
  period: PayPeriod,
  sender: { userId: string; name: string; email: string },
): Promise<SendResult> {
  if (!venue.accountantEmail) return { ok: false, reason: "no_accountant" };

  const built = await buildPayrollExport(venue, period);
  if (built.rows.length === 0) return { ok: false, reason: "nothing_to_send" };

  const draft = payrollExportEmail({
    venueName: venue.name,
    periodLabel: periodLabel(period),
    senderName: sender.name,
    staffCount: built.totals.staff,
    totalMinutes: built.totals.minutes,
    totalGrossCents: built.totals.grossCents,
  });

  await sendMail({
    to: venue.accountantEmail,
    replyTo: sender.email,
    ...draft,
    attachments: [
      {
        filename: built.filename,
        contentType: "text/csv",
        content: Buffer.from(built.csv, "utf8").toString("base64"),
      },
    ],
  });

  await db.insert(payrollExports).values({
    venueId: venue.id,
    periodStart: period.start,
    periodEnd: period.end,
    createdBy: sender.userId,
    sentTo: venue.accountantEmail,
    sentAt: new Date(),
  });

  return { ok: true, sentTo: venue.accountantEmail, export: built };
}

/** Notes that an export was downloaded rather than sent. */
export async function recordDownload(venueId: string, period: PayPeriod, userId: string): Promise<void> {
  await db.insert(payrollExports).values({
    venueId,
    periodStart: period.start,
    periodEnd: period.end,
    createdBy: userId,
  });
}

export interface ExportHistoryRow {
  record: PayrollExportRecord;
  createdByName: string;
}

/** The venue's past exports, newest first. */
export async function listExportHistory(venueId: string, limit = 20): Promise<ExportHistoryRow[]> {
  return db
    .select({ record: payrollExports, createdByName: users.name })
    .from(payrollExports)
    .innerJoin(users, eq(users.id, payrollExports.createdBy))
    .where(eq(payrollExports.venueId, venueId))
    .orderBy(desc(payrollExports.createdAt))
    .limit(limit);
}
