import { AwardForm, PayRateForm } from "@/components/pay/PayForms";
import { Section } from "@/components/ui/Field";
import { requireMember } from "@/lib/auth";
import { awardOptions, dayLoading, employmentLabel, getAward, type DayType } from "@/lib/awards";
import { formatRate, payForMinutes } from "@/lib/money";
import { listStaff } from "@/server/staff/service";

/** Base hourly rates for the team, and what the venue's award makes of them. */
export default async function PayRatesPage({ params }: { params: Promise<{ venueId: string }> }) {
  const { venueId } = await params;
  const { member, venue } = await requireMember(venueId, "manager");
  const staff = await listStaff(venueId);

  return (
    <>
      <h1>Pay rates</h1>
      <Section title={`Award: ${getAward(venue.award).name}`}>
        {member.role === "owner" ? (
          <AwardForm venueId={venueId} award={venue.award} options={awardOptions()} />
        ) : (
          <p className="text-sm text-slate-600">Only an owner can change the award.</p>
        )}
      </Section>
      <Section title="Base hourly rates">
        <table className="w-full text-sm">
          <thead className="text-left text-slate-500">
            <tr>
              <th className="py-1">Name</th>
              <th>Position</th>
              <th>Employment</th>
              <th>Base rate</th>
              <th>Saturday</th>
              <th>Sunday</th>
              <th>Public holiday</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200">
            {staff.map((row) => {
              const rateOn = (dayType: DayType) =>
                formatRate(payForMinutes(60, row.member.hourlyRate, dayLoading(venue.award, row.member.employmentType, dayType)));
              return (
                <tr key={row.member.id}>
                  <td className="py-1.5 font-medium">{row.name}</td>
                  <td>{row.member.position}</td>
                  <td>{employmentLabel(row.member.employmentType)}</td>
                  <td>
                    <PayRateForm memberId={row.member.id} hourlyRate={row.member.hourlyRate} />
                  </td>
                  <td>{rateOn("saturday")}</td>
                  <td>{rateOn("sunday")}</td>
                  <td>{rateOn("public_holiday")}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </Section>
    </>
  );
}
