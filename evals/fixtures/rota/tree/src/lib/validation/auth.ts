import { z } from "zod";

import { MIN_PASSWORD_LENGTH } from "../auth/password";
import { email, personName } from "./common";

export const signInInput = z.object({
  email,
  password: z.string().min(1, "Enter your password"),
});

export const apiLoginInput = signInInput.extend({
  deviceName: z.string().trim().max(80).optional(),
});

export const profileInput = z.object({
  name: personName,
  phone: z
    .string()
    .trim()
    .max(20)
    .regex(/^[+\d\s()-]*$/, "Enter a phone number")
    .optional()
    .transform((value) => (value ? value : null)),
});

export const passwordChangeInput = z
  .object({
    current: z.string().min(1, "Enter your current password"),
    next: z.string().min(MIN_PASSWORD_LENGTH, `Use at least ${MIN_PASSWORD_LENGTH} characters`),
    confirm: z.string(),
  })
  .refine((value) => value.next === value.confirm, {
    path: ["confirm"],
    message: "The passwords do not match",
  });
