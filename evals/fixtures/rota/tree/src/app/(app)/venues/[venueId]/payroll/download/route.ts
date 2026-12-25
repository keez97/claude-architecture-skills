import { requireMember } from "@/lib/auth";
import { isLocalDate } from "@/lib/dates";
import { buildPayrollExport } from "@/server/payroll/export";
import { isWholePeriod } from "@/server/payroll/periods";
import { recordDownload } from "@/server/payroll/send";

/** The payroll export for a pay period as a CSV download. */
export async function GET(request: Request, { params }: { params: Promise<{ venueId: string }> }) {
  const { venueId } = await params;
  const { session, venue } = await requireMember(venueId, "manager");

  const query = new URL(request.url).searchParams;
  const start = query.get("start") ?? "";
  const end = query.get("end") ?? "";
  if (!isLocalDate(start) || !isLocalDate(end) || !isWholePeriod(start, end, venue)) {
    return new Response("Choose one of the venue's pay periods.", { status: 400 });
  }

  const built = await buildPayrollExport(venue, { start, end });
  await recordDownload(venueId, built.period, session.userId);

  return new Response(built.csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${built.filename}"`,
      "Cache-Control": "no-store",
    },
  });
}
