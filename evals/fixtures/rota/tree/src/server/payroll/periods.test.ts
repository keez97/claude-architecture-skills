import { describe, expect, it } from "vitest";

import {
  isWholePeriod,
  lastCompletedPeriod,
  periodContaining,
  periodLabel,
  previousPeriod,
  recentPeriods,
} from "./periods";

const weekly = { payPeriod: "weekly" as const, payPeriodAnchor: "2025-01-06" };
const fortnightly = { payPeriod: "fortnightly" as const, payPeriodAnchor: "2025-01-06" };

describe("periodContaining", () => {
  it("finds the week a date falls in", () => {
    expect(periodContaining("2025-03-12", weekly)).toEqual({ start: "2025-03-10", end: "2025-03-16" });
    expect(periodContaining("2025-03-10", weekly)).toEqual({ start: "2025-03-10", end: "2025-03-16" });
    expect(periodContaining("2025-03-16", weekly)).toEqual({ start: "2025-03-10", end: "2025-03-16" });
  });

  it("counts fortnights from the anchor", () => {
    expect(periodContaining("2025-01-19", fortnightly)).toEqual({ start: "2025-01-06", end: "2025-01-19" });
    expect(periodContaining("2025-01-20", fortnightly)).toEqual({ start: "2025-01-20", end: "2025-02-02" });
    expect(periodContaining("2025-03-12", fortnightly)).toEqual({ start: "2025-03-03", end: "2025-03-16" });
  });

  it("works for dates before the anchor", () => {
    expect(periodContaining("2025-01-05", weekly)).toEqual({ start: "2024-12-30", end: "2025-01-05" });
    expect(periodContaining("2024-12-25", fortnightly)).toEqual({ start: "2024-12-23", end: "2025-01-05" });
  });
});

describe("stepping through periods", () => {
  it("steps back one period", () => {
    expect(previousPeriod({ start: "2025-03-10", end: "2025-03-16" }, weekly)).toEqual({
      start: "2025-03-03",
      end: "2025-03-09",
    });
    expect(previousPeriod({ start: "2025-03-03", end: "2025-03-16" }, fortnightly)).toEqual({
      start: "2025-02-17",
      end: "2025-03-02",
    });
  });

  it("lists recent periods newest first", () => {
    expect(recentPeriods("2025-03-12", weekly, 3)).toEqual([
      { start: "2025-03-10", end: "2025-03-16" },
      { start: "2025-03-03", end: "2025-03-09" },
      { start: "2025-02-24", end: "2025-03-02" },
    ]);
  });

  it("finds the period payroll is run for by the venue's own date", () => {
    // 20:00 UTC on Sunday 16 March is already Monday 17 March in Sydney.
    const venue = { ...weekly, timezone: "Australia/Sydney" };
    expect(lastCompletedPeriod(venue, new Date("2025-03-16T20:00:00Z"))).toEqual({
      start: "2025-03-10",
      end: "2025-03-16",
    });
    expect(lastCompletedPeriod(venue, new Date("2025-03-16T10:00:00Z"))).toEqual({
      start: "2025-03-03",
      end: "2025-03-09",
    });
  });
});

describe("labels and checks", () => {
  it("labels a period", () => {
    expect(periodLabel({ start: "2025-03-10", end: "2025-03-16" })).toBe("Mon 10 Mar to Sun 16 Mar");
  });

  it("recognises a whole period", () => {
    expect(isWholePeriod("2025-03-10", "2025-03-16", weekly)).toBe(true);
    expect(isWholePeriod("2025-03-11", "2025-03-17", weekly)).toBe(false);
    expect(isWholePeriod("2025-03-10", "2025-03-16", fortnightly)).toBe(false);
    expect(isWholePeriod("2025-03-03", "2025-03-16", fortnightly)).toBe(true);
  });
});
