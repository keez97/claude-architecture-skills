import { NextResponse } from "next/server";

import { isCronRequest } from "@/lib/http";
import { logger } from "@/lib/logger";
import { expirePastSwaps } from "@/server/swaps/service";

export const dynamic = "force-dynamic";

/** Daily: closes swap requests for shifts that have already happened. */
export async function GET(request: Request) {
  if (!isCronRequest(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const expired = await expirePastSwaps();
  logger.info("cron.expire_swaps", { expired });
  return NextResponse.json({ expired });
}
