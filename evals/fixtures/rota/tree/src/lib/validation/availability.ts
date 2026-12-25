import { z } from "zod";

import { daysBetween } from "../dates";
import { clockTime, id, localDate, optionalText } from "./common";

export const availabilityKinds = ["available", "preferred", "unavailable"] as const;

/** One recurring weekly window. */
export const availabilityInput = z
  .object({
    venueId: id,
    weekday: z.coerce.number().int().min(0).max(6),
    start: clockTime,
    end: clockTime,
    kind: z.enum(availabilityKinds),
  })
  .refine((value) => value.end > value.start, {
    path: ["end"],
    message: "The window ends before it starts",
  })
  .transform((value) => ({
    venueId: value.venueId,
    weekday: value.weekday,
    startMinutes: value.start,
    endMinutes: value.end,
    kind: value.kind,
  }));

export type AvailabilityInput = z.infer<typeof availabilityInput>;

export const timeOffInput = z
  .object({
    venueId: id,
    startDate: localDate,
    endDate: localDate,
    reason: optionalText(280),
  })
  .superRefine((value, ctx) => {
    const days = daysBetween(value.startDate, value.endDate);
    if (days < 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["endDate"],
        message: "The last day is before the first",
      });
    } else if (days > 42) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["endDate"],
        message: "Ask your manager directly for more than six weeks off",
      });
    }
  });

export type TimeOffInput = z.infer<typeof timeOffInput>;

export const decideTimeOffInput = z.object({
  requestId: id,
  decision: z.enum(["approved", "declined"]),
});

export const swapRequestInput = z.object({
  shiftId: id,
  offeredTo: z
    .string()
    .optional()
    .transform((value) => (value ? value : null))
    .pipe(id.nullable()),
  note: optionalText(280),
});

export type SwapRequestInput = z.infer<typeof swapRequestInput>;
