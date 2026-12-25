import { describe, expect, it } from "vitest";

import { summariseLabour, variancePercent, type LabourRow } from "./summary";

function row(overrides: Partial<LabourRow>): LabourRow {
  return {
    day: "2025-03-10",
    memberId: "anh",
    position: "Floor",
    employmentType: "full_time",
    hourlyRate: 3000,
    scheduledMinutes: 480,
    workedMinutes: 480,
    isHoliday: false,
    ...overrides,
  };
}

describe("summariseLabour", () => {
  it("costs minutes at the hourly rate on a weekday", () => {
    const report = summariseLabour([row({})], "hospitality");
    expect(report.total).toEqual({
      key: "Total",
      scheduledMinutes: 480,
      scheduledCents: 24_000,
      workedMinutes: 480,
      workedCents: 24_000,
    });
  });

  it("applies the award's weekend and casual loadings", () => {
    const report = summariseLabour(
      [row({ day: "2025-03-15" }), row({ day: "2025-03-16", employmentType: "casual", memberId: "bo" })],
      "hospitality",
    );
    expect(report.byDay.map((line) => [line.key, line.workedCents])).toEqual([
      ["2025-03-15", 30_000],
      ["2025-03-16", 42_000],
    ]);
  });

  it("uses the holiday loading when the day is a public holiday", () => {
    expect(summariseLabour([row({ isHoliday: true })], "hospitality").total.workedCents).toBe(54_000);
  });

  it("keeps scheduled and worked apart", () => {
    const report = summariseLabour([row({ scheduledMinutes: 480, workedMinutes: 510 })], "hospitality");
    expect(report.total.scheduledCents).toBe(24_000);
    expect(report.total.workedCents).toBe(25_500);
    expect(variancePercent(report.total)).toBe(6.3);
  });

  it("groups by position, most expensive first", () => {
    const report = summariseLabour(
      [
        row({ position: "Bar", hourlyRate: 2800 }),
        row({ position: "Kitchen", hourlyRate: 3400, memberId: "bo" }),
        row({ position: "Bar", hourlyRate: 2800, memberId: "cy", day: "2025-03-11" }),
      ],
      "hospitality",
    );
    expect(report.byPosition.map((line) => [line.key, line.workedCents])).toEqual([
      ["Bar", 44_800],
      ["Kitchen", 27_200],
    ]);
    expect(report.byDay).toHaveLength(2);
  });

  it("has no variance when nothing was scheduled", () => {
    const report = summariseLabour([row({ scheduledMinutes: 0 })], "none");
    expect(variancePercent(report.total)).toBeNull();
  });

  it("returns an empty report for no rows", () => {
    const report = summariseLabour([], "hospitality");
    expect(report.byDay).toEqual([]);
    expect(report.byPosition).toEqual([]);
    expect(report.total.workedCents).toBe(0);
  });
});
