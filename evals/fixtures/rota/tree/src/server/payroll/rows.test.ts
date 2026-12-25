import { describe, expect, it } from "vitest";

import { calculatePay } from "@/lib/awards";

import { exportCsv, exportFilename, exportTotals, type ExportRow } from "./rows";

function row(name: string, employmentType: ExportRow["employmentType"], hourlyRate: number, hours: number[]): ExportRow {
  const dates = ["2025-03-10", "2025-03-11", "2025-03-15", "2025-03-16"];
  const entries = hours.map((length, index) => ({
    date: dates[index]!,
    startMinutes: 9 * 60,
    endMinutes: 9 * 60 + length * 60,
  }));
  return {
    memberId: name.toLowerCase(),
    name,
    email: `${name.toLowerCase()}@example.com`,
    position: "Floor",
    employmentType,
    hourlyRate,
    entries: entries.length,
    pay: calculatePay({ award: "hospitality", employmentType, baseRateCents: hourlyRate, entries }),
  };
}

describe("payroll export", () => {
  const rows = [row("Anh", "full_time", 3000, [8, 8, 6]), row("Bo", "casual", 2800, [4, 0, 0, 5])];

  it("adds up the totals", () => {
    expect(exportTotals(rows)).toEqual({
      staff: 2,
      minutes: 22 * 60 + 9 * 60,
      grossCents: 24_000 + 24_000 + 22_500 + 14_000 + 24_500,
    });
  });

  it("writes one line per person and a totals line", () => {
    const lines = exportCsv(rows).trimEnd().split("\r\n");
    expect(lines).toHaveLength(4);
    expect(lines[0]).toBe(
      "Name,Email,Position,Employment,Base rate,Entries,Ordinary hours,Saturday hours,Sunday hours," +
        "Public holiday hours,Overtime hours,Total hours,Loadings,Allowances,Gross pay",
    );
    expect(lines[1]).toBe("Anh,anh@example.com,Floor,FT,30.00,3,16,6,0,0,0,22,0.00,0.00,705.00");
    expect(lines[2]).toBe("Bo,bo@example.com,Floor,CAS,28.00,4,4,0,5,0,0,9,0.00,0.00,385.00");
    expect(lines[3]).toBe("Total,,,,,7,20,6,5,0,0,31,0.00,0.00,1090.00");
  });

  it("writes only the header and a zero total for an empty period", () => {
    const lines = exportCsv([]).trimEnd().split("\r\n");
    expect(lines).toHaveLength(2);
    expect(lines[1]).toBe("Total,,,,,0,0,0,0,0,0,0,0.00,0.00,0.00");
  });

  it("names the file after the venue and the period", () => {
    expect(exportFilename("Harbour Street Coffee", "2025-03-10")).toBe(
      "payroll-harbour-street-coffee-2025-03-10.csv",
    );
    expect(exportFilename("Café & Bar №1", "2025-03-10")).toBe("payroll-caf-bar-1-2025-03-10.csv");
    expect(exportFilename("???", "2025-03-10")).toBe("payroll-venue-2025-03-10.csv");
  });
});
