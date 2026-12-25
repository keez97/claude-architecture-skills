"use server";

import { revalidatePath } from "next/cache";

import { getSession, requireMember } from "@/lib/auth";
import { fail, invalid, ok, type ActionResult, type FormState } from "@/lib/result";
import { formFields } from "@/lib/validation/common";
import { swapRequestInput } from "@/lib/validation/availability";
import { refusalMessage, type SwapRefusal } from "@/server/swaps/eligibility";
import {
  acceptSwap,
  approveSwap,
  cancelSwap,
  declineSwap,
  requestSwap,
  type SwapResult,
} from "@/server/swaps/service";

function explain(result: Exclude<SwapResult, { ok: true }>): { ok: false; error: string } {
  switch (result.reason) {
    case "not_found":
      return fail("That swap request no longer exists.");
    case "not_open":
      return fail("That swap request has already been dealt with.");
    case "not_your_shift":
      return fail("You can only put your own shifts up for a swap.");
    default:
      return fail(refusalMessage(result.reason satisfies SwapRefusal));
  }
}

export async function requestSwapAction(_previous: FormState, formData: FormData): Promise<FormState> {
  const venueId = String(formData.get("venueId") ?? "");
  const { member, venue } = await requireMember(venueId);

  const parsed = swapRequestInput.safeParse(formFields(formData, ["shiftId", "offeredTo", "note"]));
  if (!parsed.success) return invalid(parsed.error);

  const result = await requestSwap(member, venue.timezone, parsed.data);
  if (!result.ok) return explain(result);

  revalidatePath(`/venues/${venueId}/swaps`);
  return ok(undefined, "Your shift is up for a swap.");
}

/** A colleague takes a shift that is on offer. */
export async function acceptSwapAction(swapId: string, memberId: string): Promise<ActionResult> {
  const session = await getSession();
  if (!session) return fail("Your session has ended. Sign in again.");

  const result = await acceptSwap(swapId, memberId);
  if (!result.ok) return explain(result);

  revalidatePath(`/venues/${result.swap.venueId}/swaps`);
  return ok(undefined, "Thanks. A manager will confirm the swap.");
}

export async function decideSwapAction(
  venueId: string,
  swapId: string,
  decision: "approve" | "decline",
): Promise<ActionResult> {
  const { session } = await requireMember(venueId, "manager");

  const result =
    decision === "approve"
      ? await approveSwap(swapId, session.userId, venueId)
      : await declineSwap(swapId, session.userId, venueId);
  if (!result.ok) return explain(result);

  revalidatePath(`/venues/${venueId}/swaps`);
  revalidatePath(`/venues/${venueId}/rota`);
  return ok(undefined, decision === "approve" ? "Swap approved. The rota is updated." : "Swap declined.");
}

export async function cancelSwapAction(venueId: string, swapId: string): Promise<ActionResult> {
  const { member } = await requireMember(venueId);

  const result = await cancelSwap(swapId, member.id);
  if (!result.ok) return explain(result);

  revalidatePath(`/venues/${venueId}/swaps`);
  return ok(undefined, "Swap request withdrawn.");
}
