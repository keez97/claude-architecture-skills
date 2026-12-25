import { NextResponse } from "next/server";

import { logger } from "@/lib/logger";
import { sendDueReminders } from "@/server/notifications/reminders";

export const dynamic = "force-dynamic";

/** Hourly: emails a reminder for each shift coming up at every venue. */
export async function GET() {
  const run = await sendDueReminders();
  logger.info("cron.reminders", { ...run });
  return NextResponse.json(run);
}
