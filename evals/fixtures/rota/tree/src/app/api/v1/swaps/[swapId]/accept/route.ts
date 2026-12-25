import { z } from "zod";

import { getApiSession } from "@/lib/auth";
import { json, problem, readJson, unauthorized, validationProblem } from "@/lib/http";
import { refusalMessage } from "@/server/swaps/eligibility";
import { acceptSwap } from "@/server/swaps/service";

const body = z.object({ memberId: z.string().uuid() });

/** The caller takes a shift that is on offer. */
export async function POST(request: Request, { params }: { params: Promise<{ swapId: string }> }) {
  const session = await getApiSession(request);
  if (!session) return unauthorized();

  const { swapId } = await params;
  const parsed = body.safeParse(await readJson(request));
  if (!parsed.success) return validationProblem(parsed.error);

  const result = await acceptSwap(swapId, parsed.data.memberId);
  if (!result.ok) {
    if (result.reason === "not_found") return problem(404, "not_found", "Swap request not found.");
    if (result.reason === "not_open") return problem(409, "not_open", "That request is closed.");
    if (result.reason === "not_your_shift") return problem(403, "not_your_shift", "That is not your shift.");
    return problem(422, result.reason, refusalMessage(result.reason));
  }
  return json({ swap: result.swap });
}
