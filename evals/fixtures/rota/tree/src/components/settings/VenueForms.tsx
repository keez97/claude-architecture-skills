"use client";

import { useActionState, useTransition } from "react";

import { addHolidayAction, createVenueAction, removeHolidayAction, updateVenueSettingsAction } from "@/actions/venues";
import { Button, SubmitButton } from "@/components/ui/Button";
import { Field, FormMessage, SelectField } from "@/components/ui/Field";
import { REGIONS, VENUE_TIMEZONES, WEEKDAY_NAMES } from "@/lib/constants";
import { firstError } from "@/lib/result";

export function NewVenueForm() {
  const [state, action] = useActionState(createVenueAction, null);
  return (
    <form action={action} className="grid grid-cols-1 gap-3 md:grid-cols-4">
      <Field label="Venue name" name="name" required error={firstError(state, "name")} />
      <SelectField label="Time zone" name="timezone" options={VENUE_TIMEZONES} />
      <SelectField label="State or region" name="region" options={REGIONS} />
      <div className="flex items-end gap-3">
        <SubmitButton>Add venue</SubmitButton>
        <FormMessage state={state} />
      </div>
    </form>
  );
}

interface VenueSettingsFormProps {
  venue: {
    id: string;
    name: string;
    timezone: string;
    region: string;
    weekStartsOn: number;
    payPeriod: string;
    payPeriodAnchor: string;
    accountantEmail: string | null;
    reminderHours: number;
  };
}

export function VenueSettingsForm({ venue }: VenueSettingsFormProps) {
  const [state, action] = useActionState(updateVenueSettingsAction, null);
  return (
    <form action={action} className="grid max-w-2xl grid-cols-2 gap-3">
      <input type="hidden" name="venueId" value={venue.id} />
      <Field label="Venue name" name="name" defaultValue={venue.name} required error={firstError(state, "name")} />
      <SelectField label="Time zone" name="timezone" defaultValue={venue.timezone} options={VENUE_TIMEZONES} />
      <SelectField label="State or region" name="region" defaultValue={venue.region} options={REGIONS} />
      <SelectField
        label="Week starts on"
        name="weekStartsOn"
        defaultValue={venue.weekStartsOn}
        options={WEEKDAY_NAMES.map((name, index) => ({ value: index, label: name }))}
      />
      <SelectField
        label="Pay period"
        name="payPeriod"
        defaultValue={venue.payPeriod}
        options={[
          { value: "weekly", label: "Weekly" },
          { value: "fortnightly", label: "Fortnightly" },
        ]}
      />
      <Field
        label="A day a pay period starts"
        name="payPeriodAnchor"
        type="date"
        defaultValue={venue.payPeriodAnchor}
        required
        error={firstError(state, "payPeriodAnchor")}
      />
      <Field
        label="Accountant's email"
        name="accountantEmail"
        type="email"
        defaultValue={venue.accountantEmail ?? ""}
        error={firstError(state, "accountantEmail")}
      />
      <Field
        label="Remind staff this many hours before a shift"
        name="reminderHours"
        type="number"
        min={1}
        max={72}
        defaultValue={venue.reminderHours}
        error={firstError(state, "reminderHours")}
      />
      <div className="col-span-2 flex items-center gap-3">
        <SubmitButton>Save settings</SubmitButton>
        <FormMessage state={state} />
      </div>
    </form>
  );
}

export function HolidayForm({ venueId }: { venueId: string }) {
  const [state, action] = useActionState(addHolidayAction, null);
  return (
    <form action={action} className="flex items-end gap-3">
      <input type="hidden" name="venueId" value={venueId} />
      <Field label="Date" name="date" type="date" required error={firstError(state, "date")} />
      <Field label="Name" name="name" placeholder="Labour Day" required error={firstError(state, "name")} />
      <SubmitButton variant="secondary">Add holiday</SubmitButton>
      <FormMessage state={state} />
    </form>
  );
}

export function RemoveHolidayButton({ holidayId }: { holidayId: string }) {
  const [busy, startTransition] = useTransition();
  return (
    <Button variant="quiet" disabled={busy} onClick={() => startTransition(async () => void (await removeHolidayAction(holidayId)))}>
      Remove
    </Button>
  );
}
