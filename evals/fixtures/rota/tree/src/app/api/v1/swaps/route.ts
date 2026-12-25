import { apiMember, getApiSession } from "@/lib/auth";
import { forbidden, json, problem, readJson, unauthorized, validationProblem } from "@/lib/http";
import { swapRequestInput } from "@/lib/validation/availability";
import { refusalMessage } from "@/server/swaps/eligibility";
import { listActiveSwaps, requestSwap } from "@/server/swaps/service";

/** Swap requests in play at a venue. */
export async function GET(request: Request) {
  const session = await getApiSession(request);
  if (!session) return unauthorized();

  const venueId = new URL(request.url).searchParams.get("venueId") ?? "";
  const membership = await apiMember(session, venueId);
  if (!membership) return forbidden();

  const swaps = await listActiveSwaps(venueId);
  return json({
    swaps: swaps.map((row) => ({
      id: row.swap.id,
      status: row.swap.status,
      note: row.swap.note,
      requestedBy: row.swap.requestedBy,
      requesterName: row.requesterName,
      offeredTo: row.swap.offeredTo,
      acceptedBy: row.swap.acceptedBy,
      mine: row.swap.requestedBy === membership.member.id,
      shift: {
        id: row.shift.id,
        date: row.shift.date,
        startMinutes: row.shift.startMinutes,
        endMinutes: row.shift.endMinutes,
        position: row.shift.position,
      },
    })),
  });
}

/** Puts one of the caller's own shifts up for a swap. */
export async function POST(request: Request) {
  const session = await getApiSession(request);
  if (!session) return unauthorized();

  const body = (await readJson(request)) as { venueId?: string } | null;
  const membership = await apiMember(session, body?.venueId ?? "");
  if (!membership) return forbidden();

  const parsed = swapRequestInput.safeParse(body);
  if (!parsed.success) return validationProblem(parsed.error);

  const result = await requestSwap(membership.member, membership.venue.timezone, parsed.data);
  if (!result.ok) {
    if (result.reason === "not_found") return problem(404, "not_found", "Shift not found.");
    if (result.reason === "not_your_shift") return problem(403, "not_your_shift", "That is not your shift.");
    if (result.reason === "not_open") return problem(409, "not_open", "That request is closed.");
    return problem(422, result.reason, refusalMessage(result.reason));
  }
  return json({ swap: result.swap }, 201);
}
