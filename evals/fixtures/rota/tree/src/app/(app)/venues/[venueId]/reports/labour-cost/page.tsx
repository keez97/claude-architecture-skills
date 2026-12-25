import { Section } from "@/components/ui/Field";
import { requireMember } from "@/lib/auth";
import { addDays, daysBetween, isLocalDate } from "@/lib/dates";
import { formatDate, formatDuration, todayIn } from "@/lib/format";
import { formatMoney } from "@/lib/money";
import { labourCostReport, MAX_REPORT_DAYS } from "@/server/reports/labour-cost";
import { variancePercent, type LabourLine } from "@/server/reports/summary";

interface LabourCostPageProps {
  params: Promise<{ venueId: string }>;
  searchParams: Promise<{ from?: string; to?: string }>;
}

function Lines({ heading, lines, label }: { heading: string; lines: LabourLine[]; label: (key: string) => string }) {
  return (
    <table className="w-full text-sm">
      <thead className="text-left text-slate-500">
        <tr>
          <th className="py-1">{heading}</th>
          <th>Scheduled</th>
          <th>Scheduled cost</th>
          <th>Worked</th>
          <th>Worked cost</th>
          <th>Difference</th>
        </tr>
      </thead>
      <tbody className="divide-y divide-slate-200">
        {lines.map((line) => {
          const percent = variancePercent(line);
          return (
            <tr key={line.key} className={line.key === "Total" ? "font-semibold" : ""}>
              <td className="py-1.5">{label(line.key)}</td>
              <td>{formatDuration(line.scheduledMinutes)}</td>
              <td>{formatMoney(line.scheduledCents)}</td>
              <td>{formatDuration(line.workedMinutes)}</td>
              <td>{formatMoney(line.workedCents)}</td>
              <td>{percent === null ? "" : `${percent > 0 ? "+" : ""}${percent}%`}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

/** Scheduled against worked labour cost for a range of days, four weeks by default. */
export default async function LabourCostPage({ params, searchParams }: LabourCostPageProps) {
  const { venueId } = await params;
  const { venue } = await requireMember(venueId, "manager");
  const query = await searchParams;

  const today = todayIn(venue.timezone);
  const to = query.to && isLocalDate(query.to) ? query.to : addDays(today, -1);
  const requested = query.from && isLocalDate(query.from) && query.from <= to ? query.from : addDays(to, -27);
  const from = daysBetween(requested, to) >= MAX_REPORT_DAYS ? addDays(to, -(MAX_REPORT_DAYS - 1)) : requested;

  const report = await labourCostReport(venue, from, to);

  return (
    <>
      <h1>Labour cost</h1>
      <form className="flex items-end gap-3 text-sm">
        <label>
          From <input type="date" name="from" defaultValue={from} className="rounded-md border border-slate-300 px-2 py-1" />
        </label>
        <label>
          To <input type="date" name="to" defaultValue={to} max={today} className="rounded-md border border-slate-300 px-2 py-1" />
        </label>
        <button type="submit" className="rounded-md border border-slate-300 bg-white px-3 py-1">
          Show
        </button>
      </form>
      <Section title="By position">
        <Lines heading="Position" lines={[...report.byPosition, report.total]} label={(key) => key} />
      </Section>
      <Section title="By day">
        <Lines heading="Day" lines={report.byDay} label={formatDate} />
      </Section>
    </>
  );
}
