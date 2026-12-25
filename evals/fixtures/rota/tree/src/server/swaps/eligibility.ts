import { localToUtc, minutesBetween, type LocalSpan } from "@/lib/time";
import { checkShift, type RuleShift } from "@/server/shifts/rules";

/** A swap has to be asked for at least this long before the shift starts. */
export const SWAP_NOTICE_MINUTES = 120;

export type SwapRefusal =
  | "shift_started"
  | "too_late"
  | "not_published"
  | "own_shift"
  | "not_offered_to_you"
  | "clashes_with_your_shifts"
  | "on_leave";

interface SwapShift extends LocalSpan {
  id: string;
  memberId: string | null;
  status: "draft" | "published";
}

/** Whether the person on a shift may still put it up for a swap. */
export function canRequestSwap(shift: SwapShift, timeZone: string, now: Date): SwapRefusal | null {
  if (shift.status !== "published") return "not_published";
  const startsAt = localToUtc(shift.date, shift.startMinutes, timeZone);
  const notice = minutesBetween(now, startsAt);
  if (notice <= 0) return "shift_started";
  if (notice < SWAP_NOTICE_MINUTES) return "too_late";
  return null;
}

export interface TakeContext {
  /** The colleague offering to take the shift. */
  memberId: string;
  /** Their own shifts around the date of the shift on offer. */
  theirShifts: RuleShift[];
  /** Approved leave of theirs as inclusive date ranges. */
  theirLeave: { startDate: string; endDate: string }[];
  /** Set when the request was offered to one person. */
  offeredTo: string | null;
}

/**
 * Whether a colleague may take a shift that is up for a swap. The shift is
 * checked against their own rota with the same rules the editor applies.
 */
export function canTakeShift(
  shift: SwapShift,
  context: TakeContext,
  timeZone: string,
  now: Date,
): SwapRefusal | null {
  if (shift.memberId === context.memberId) return "own_shift";
  if (context.offeredTo && context.offeredTo !== context.memberId) return "not_offered_to_you";

  const startsAt = localToUtc(shift.date, shift.startMinutes, timeZone);
  if (startsAt <= now) return "shift_started";

  const onLeave = context.theirLeave.some(
    (leave) => leave.startDate <= shift.date && leave.endDate >= shift.date,
  );
  if (onLeave) return "on_leave";

  const asTheirs: RuleShift = { ...shift, memberId: context.memberId };
  if (checkShift(asTheirs, context.theirShifts, timeZone).length > 0) {
    return "clashes_with_your_shifts";
  }
  return null;
}

export function refusalMessage(refusal: SwapRefusal): string {
  switch (refusal) {
    case "shift_started":
      return "That shift has already started.";
    case "too_late":
      return "Swaps need at least two hours' notice. Call your manager instead.";
    case "not_published":
      return "That shift has not been published yet.";
    case "own_shift":
      return "That is your own shift.";
    case "not_offered_to_you":
      return "That shift was offered to someone else.";
    case "clashes_with_your_shifts":
      return "It clashes with a shift you already have, or leaves you too little rest.";
    case "on_leave":
      return "You have approved time off that day.";
  }
}
