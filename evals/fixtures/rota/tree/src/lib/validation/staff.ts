import { z } from "zod";

import { email, id, moneyText, personName } from "./common";

export const employmentTypes = ["full_time", "part_time", "casual"] as const;
export const roles = ["owner", "manager", "staff"] as const;

const position = z.string().trim().min(1, "Enter a position").max(40);

const contractedHours = z
  .union([z.literal(""), z.coerce.number().int().min(1).max(60)])
  .optional()
  .transform((value) => (value === "" || value === undefined ? null : value));

export const inviteInput = z.object({
  venueId: id,
  name: personName,
  email,
  role: z.enum(roles).default("staff"),
  position,
  employmentType: z.enum(employmentTypes).default("casual"),
  hourlyRate: moneyText,
});

export type InviteInput = z.infer<typeof inviteInput>;

export const staffUpdateInput = z
  .object({
    memberId: id,
    role: z.enum(roles),
    position,
    employmentType: z.enum(employmentTypes),
    contractedHours,
  })
  .superRefine((value, ctx) => {
    if (value.employmentType !== "casual" && value.contractedHours === null) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["contractedHours"],
        message: "Enter the contracted hours per week",
      });
    }
  });

export type StaffUpdateInput = z.infer<typeof staffUpdateInput>;

export const payRateInput = z.object({
  memberId: id,
  hourlyRate: moneyText.refine((cents) => cents >= 1000 && cents <= 20000, {
    message: "Enter a rate between $10 and $200 an hour",
  }),
});

export const acceptInviteInput = z
  .object({
    token: z.string().min(10),
    password: z.string().min(10, "Use at least 10 characters"),
    confirm: z.string(),
  })
  .refine((value) => value.password === value.confirm, {
    path: ["confirm"],
    message: "The passwords do not match",
  });
