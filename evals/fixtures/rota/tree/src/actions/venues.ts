"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { getSession, requireMember, requireSession } from "@/lib/auth";
import { todayIn } from "@/lib/format";
import { fail, invalid, ok, type ActionResult, type FormState } from "@/lib/result";
import { formFields } from "@/lib/validation/common";
import { holidayInput, venueInput, venueSettingsInput } from "@/lib/validation/venue";
import { addHoliday, removeHoliday } from "@/server/holidays/service";
import { createVenue, updateVenueSettings } from "@/server/venues/service";

export async function createVenueAction(_previous: FormState, formData: FormData): Promise<FormState> {
  const session = await requireSession();

  const parsed = venueInput.safeParse(formFields(formData, ["name", "timezone", "region"]));
  if (!parsed.success) return invalid(parsed.error);

  const venue = await createVenue(parsed.data, session.userId, todayIn(parsed.data.timezone));
  redirect(`/venues/${venue.id}/settings`);
}

export async function updateVenueSettingsAction(_previous: FormState, formData: FormData): Promise<FormState> {
  const parsed = venueSettingsInput.safeParse(
    formFields(formData, [
      "venueId",
      "name",
      "timezone",
      "region",
      "weekStartsOn",
      "payPeriod",
      "payPeriodAnchor",
      "accountantEmail",
      "reminderHours",
    ]),
  );
  if (!parsed.success) return invalid(parsed.error);
  await requireMember(parsed.data.venueId, "owner");

  await updateVenueSettings(parsed.data);
  revalidatePath(`/venues/${parsed.data.venueId}`, "layout");
  return ok(undefined, "Settings saved.");
}

export async function addHolidayAction(_previous: FormState, formData: FormData): Promise<FormState> {
  const parsed = holidayInput.safeParse(formFields(formData, ["venueId", "date", "name"]));
  if (!parsed.success) return invalid(parsed.error);
  await requireMember(parsed.data.venueId, "manager");

  await addHoliday(parsed.data.venueId, parsed.data.date, parsed.data.name);
  revalidatePath(`/venues/${parsed.data.venueId}/settings`);
  return ok(undefined, "Holiday added.");
}

export async function removeHolidayAction(holidayId: string): Promise<ActionResult> {
  const session = await getSession();
  if (!session) return fail("Your session has ended. Sign in again.");

  const removed = await removeHoliday(holidayId);
  if (removed) revalidatePath(`/venues/${removed.venueId}/settings`);
  return ok();
}
