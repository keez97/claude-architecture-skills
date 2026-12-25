import { HolidayForm, RemoveHolidayButton, VenueSettingsForm } from "@/components/settings/VenueForms";
import { Section } from "@/components/ui/Field";
import { requireMember } from "@/lib/auth";
import { formatDate, todayIn } from "@/lib/format";
import { listHolidays } from "@/server/holidays/service";

export default async function SettingsPage({ params }: { params: Promise<{ venueId: string }> }) {
  const { venueId } = await params;
  const { venue } = await requireMember(venueId, "owner");
  const holidays = await listHolidays(venueId, todayIn(venue.timezone));

  return (
    <>
      <h1>Settings</h1>
      <Section title="Venue">
        <VenueSettingsForm
          venue={{
            id: venue.id,
            name: venue.name,
            timezone: venue.timezone,
            region: venue.region,
            weekStartsOn: venue.weekStartsOn,
            payPeriod: venue.payPeriod,
            payPeriodAnchor: venue.payPeriodAnchor,
            accountantEmail: venue.accountantEmail,
            reminderHours: venue.reminderHours,
          }}
        />
      </Section>
      <Section title="Public holidays">
        <p className="mb-2 text-sm text-slate-600">
          Hours worked on these days are paid at the public holiday rate of the award.
        </p>
        <ul className="mb-3 divide-y divide-slate-200 text-sm">
          {holidays.map((holiday) => (
            <li key={holiday.id} className="flex items-center gap-4 py-1.5">
              <span className="w-40">{formatDate(holiday.date)}</span>
              <span className="flex-1">{holiday.name}</span>
              <RemoveHolidayButton holidayId={holiday.id} />
            </li>
          ))}
        </ul>
        <HolidayForm venueId={venueId} />
      </Section>
    </>
  );
}
