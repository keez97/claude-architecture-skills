import { z } from "zod";

import { MINUTES_PER_DAY } from "../constants";
import { isLocalDate, parseTimeLabel } from "../dates";
import { parseMoney } from "../money";

export const id = z.string().uuid("Not a valid id");

export const localDate = z
  .string()
  .refine(isLocalDate, { message: "Enter a date as YYYY-MM-DD" });

/** A clock time typed into a form, "09:30", read as minutes from midnight. */
export const clockTime = z
  .string()
  .transform((value, ctx) => {
    const minutes = parseTimeLabel(value);
    if (minutes === null) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Enter a time as HH:MM" });
      return z.NEVER;
    }
    return minutes;
  });

export const minutesOfDay = z
  .number()
  .int()
  .min(0)
  .max(MINUTES_PER_DAY - 1);

/** A dollar amount typed into a form, read as cents. */
export const moneyText = z
  .string()
  .transform((value, ctx) => {
    const cents = parseMoney(value);
    if (cents === null) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Enter an amount like 27.50" });
      return z.NEVER;
    }
    return cents;
  });

export const email = z
  .string()
  .trim()
  .toLowerCase()
  .email("Enter an email address");

export const personName = z.string().trim().min(1, "Enter a name").max(120);

/** Optional free text: empty strings become null so they are not stored. */
export const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .transform((value) => (value ? value : null));

/** Reads named fields from a submitted form into a plain object, dropping files. */
export function formFields(formData: FormData, names: string[]): Record<string, string | undefined> {
  const fields: Record<string, string | undefined> = {};
  for (const name of names) {
    const value = formData.get(name);
    fields[name] = typeof value === "string" ? value : undefined;
  }
  return fields;
}
