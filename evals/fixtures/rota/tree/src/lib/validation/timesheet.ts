import { z } from "zod";

import { id, localDate, optionalText } from "./common";

const instant = z
  .string()
  .datetime({ offset: true, message: "Enter a date and time" })
  .transform((value) => new Date(value));

/** A manager's or staff member's correction to a timesheet entry. */
export const timesheetEditInput = z
  .object({
    timesheetId: id,
    clockIn: instant,
    clockOut: instant,
    breakMinutes: z.coerce.number().int().min(0).max(240),
    note: optionalText(280),
  })
  .superRefine((value, ctx) => {
    const minutes = (value.clockOut.getTime() - value.clockIn.getTime()) / 60_000;
    if (minutes <= 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["clockOut"],
        message: "Clock-out is before clock-in",
      });
    } else if (minutes > 18 * 60) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["clockOut"],
        message: "An entry can cover at most 18 hours",
      });
    } else if (value.breakMinutes >= minutes) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["breakMinutes"],
        message: "The break is as long as the entry",
      });
    }
  });

export type TimesheetEditInput = z.infer<typeof timesheetEditInput>;

export const rejectInput = z.object({
  timesheetId: id,
  reason: z.string().trim().min(3, "Say what needs changing").max(280),
});

export const approveWeekInput = z.object({
  venueId: id,
  weekStart: localDate,
});

export const periodInput = z
  .object({
    venueId: id,
    periodStart: localDate,
    periodEnd: localDate,
  })
  .refine((value) => value.periodEnd >= value.periodStart, {
    path: ["periodEnd"],
    message: "The period ends before it starts",
  });

export const clockInput = z.object({
  venueId: id,
  action: z.enum(["in", "out"]),
  breakMinutes: z.number().int().min(0).max(240).optional(),
});
