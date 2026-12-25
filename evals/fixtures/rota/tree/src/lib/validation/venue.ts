import { z } from "zod";

import { REGIONS, VENUE_TIMEZONES } from "../constants";
import { weekdayOf } from "../dates";
import { email, id, localDate } from "./common";

export const awardCodes = ["hospitality", "restaurant", "fast_food", "none"] as const;

const optionalEmail = z
  .union([z.literal(""), email])
  .optional()
  .transform((value) => (value ? value : null));

export const venueInput = z.object({
  name: z.string().trim().min(2, "Enter the venue's name").max(80),
  timezone: z.enum(VENUE_TIMEZONES),
  region: z.enum(REGIONS),
});

export type VenueInput = z.infer<typeof venueInput>;

export const venueSettingsInput = z
  .object({
    venueId: id,
    name: z.string().trim().min(2, "Enter the venue's name").max(80),
    timezone: z.enum(VENUE_TIMEZONES),
    region: z.enum(REGIONS),
    weekStartsOn: z.coerce.number().int().min(0).max(6),
    payPeriod: z.enum(["weekly", "fortnightly"]),
    payPeriodAnchor: localDate,
    accountantEmail: optionalEmail,
    reminderHours: z.coerce.number().int().min(1).max(72),
  })
  .refine((value) => weekdayOf(value.payPeriodAnchor) === value.weekStartsOn, {
    path: ["payPeriodAnchor"],
    message: "The pay period starts on the first day of the venue's week",
  });

export type VenueSettingsInput = z.infer<typeof venueSettingsInput>;

export const awardInput = z.object({
  venueId: id,
  award: z.enum(awardCodes),
});

export const holidayInput = z.object({
  venueId: id,
  date: localDate,
  name: z.string().trim().min(2, "Enter the holiday's name").max(80),
});
