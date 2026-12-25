import { z } from "zod";

import { MAX_SHIFT_MINUTES, MINUTES_PER_DAY } from "../constants";
import { clockTime, id, localDate, optionalText } from "./common";

/**
 * A shift as the rota editor submits it: a date and two clock times. An end
 * at or before the start is read as running into the next day.
 */
export const shiftInput = z
  .object({
    memberId: z
      .string()
      .optional()
      .transform((value) => (value ? value : null))
      .pipe(id.nullable()),
    date: localDate,
    start: clockTime,
    end: clockTime,
    breakMinutes: z.coerce.number().int().min(0).max(180).default(0),
    position: z.string().trim().min(1, "Choose a position").max(40),
    note: optionalText(280),
  })
  .transform((value) => {
    const endMinutes = value.end <= value.start ? value.end + MINUTES_PER_DAY : value.end;
    return {
      memberId: value.memberId,
      date: value.date,
      startMinutes: value.start,
      endMinutes,
      breakMinutes: value.breakMinutes,
      position: value.position,
      note: value.note,
    };
  })
  .superRefine((value, ctx) => {
    const length = value.endMinutes - value.startMinutes;
    if (length > MAX_SHIFT_MINUTES) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["end"],
        message: `A shift can be at most ${MAX_SHIFT_MINUTES / 60} hours long`,
      });
    }
    if (value.breakMinutes >= length) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["breakMinutes"],
        message: "The break is as long as the shift",
      });
    }
  });

export type ShiftInput = z.infer<typeof shiftInput>;

/** Dragging a shift to another day or person in the grid. */
export const moveShiftInput = z.object({
  shiftId: id,
  date: localDate,
  memberId: id.nullable(),
});

export type MoveShiftInput = z.infer<typeof moveShiftInput>;

export const copyWeekInput = z.object({
  venueId: id,
  fromWeek: localDate,
  toWeek: localDate,
  includeOpenShifts: z.coerce.boolean().default(true),
});

export const publishInput = z.object({
  venueId: id,
  weekStart: localDate,
});
