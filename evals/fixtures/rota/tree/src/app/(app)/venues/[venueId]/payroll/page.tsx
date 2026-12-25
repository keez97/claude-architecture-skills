import Link from "next/link";

import { SendExportForm } from "@/components/payroll/SendExportForm";
import { Section } from "@/components/ui/Field";
import { requireMember } from "@/lib/auth";
import { formatDuration, formatInstant, todayIn } from "@/lib/format";
import { formatMoney, formatRate } from "@/lib/money";
import { buildPayrollExport } from "@/server/payroll/export";
import { isWholePeriod, periodLabel, recentPeriods } from "@/server/payroll/periods";
import { listExportHistory } from "@/server/payroll/send";

interface PayrollPageProps {
  params: Promise<{ venueId: string }>;
  searchParams: Promise<{ start?: string; end?: string }>;
}

/** Approved hours and gross pay for a pay period, ready to send to the accountant. */
export default async function PayrollPage({ params, searchParams }: PayrollPageProps) {
  const { venueId } = await params;
  const { venue } = await requireMember(venueId, "manager");
  const query = await searchParams;

  const periods = recentPeriods(todayIn(venue.timezone), venue, 6);
  const chosen =
    query.start && query.end && isWholePeriod(query.start, query.end, venue)
      ? { start: query.start, end: query.end }
      : (periods[1] ?? periods[0]!);

  const [preview, history] = await Promise.all([buildPayrollExport(venue, chosen), listExportHistory(venueId, 8)]);

  return (
    <>
      <h1>Payroll export</h1>
      <nav className="flex flex-wrap gap-2 text-sm">
        {periods.map((period) => (
          <Link
            key={period.start}
            href={`/venues/${venueId}/payroll?start=${period.start}&end=${period.end}`}
            className={`rounded-md border px-2 py-1 ${period.start === chosen.start ? "border-brand-500 bg-brand-50" : "border-slate-300"}`}
          >
            {periodLabel(period)}
          </Link>
        ))}
      </nav>

      <Section
        title={`${periodLabel(chosen)}: ${preview.totals.staff} people, ${formatMoney(preview.totals.grossCents)} gross`}
        aside={<SendExportForm venueId={venueId} period={chosen} accountantEmail={venue.accountantEmail} />}
      >
        <table className="w-full text-sm">
          <thead className="text-left text-slate-500">
            <tr>
              <th className="py-1">Name</th>
              <th>Position</th>
              <th>Base rate</th>
              <th>Entries</th>
              <th>Hours</th>
              <th>Gross pay</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200">
            {preview.rows.map((row) => (
              <tr key={row.memberId}>
                <td className="py-1.5 font-medium">{row.name}</td>
                <td>{row.position}</td>
                <td>{formatRate(row.hourlyRate)}</td>
                <td>{row.entries}</td>
                <td>{formatDuration(row.pay.totalMinutes)}</td>
                <td>{formatMoney(row.pay.grossCents)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {preview.rows.length === 0 ? <p className="text-sm text-slate-500">No approved timesheets in this period.</p> : null}
      </Section>

      <Section title="Sent and downloaded">
        <ul className="divide-y divide-slate-200 text-sm">
          {history.map(({ record, createdByName }) => (
            <li key={record.id} className="flex gap-4 py-1.5">
              <span className="w-64">{periodLabel({ start: record.periodStart, end: record.periodEnd })}</span>
              <span className="w-56">{formatInstant(record.createdAt, venue.timezone)}</span>
              <span className="text-slate-600">
                {record.sentTo ? `sent to ${record.sentTo}` : "downloaded"} by {createdByName}
              </span>
            </li>
          ))}
        </ul>
      </Section>
    </>
  );
}
