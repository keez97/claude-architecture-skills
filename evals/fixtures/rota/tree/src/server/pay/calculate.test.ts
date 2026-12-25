import { describe, expect, it } from "vitest";

import { payForEntries, toWorkedSpan, type PayableMember, type PayVenue } from "./calculate";

const venue: PayVenue = { award: "hospitality", timezone: "Australia/Sydney", weekStartsOn: 1 };
const casual: PayableMember = { employmentType: "casual", hourlyRate: 3000, contractedHours: null };
const partTime: PayableMember = { employmentType: "part_time", hourlyRate: 3000, contractedHours: 20 };

function entry(clockIn: string, clockOut: string | null, breakMinutes = 0) {
  return { clockIn: new Date(clockIn), clockOut: clockOut ? new Date(clockOut) : null, breakMinutes };
}

describe("toWorkedSpan", () => {
  it("puts an entry on the venue's clock", () => {
    // Monday 10 March 2025, 09:00 to 17:00 in Sydney (UTC+11).
    expect(toWorkedSpan(entry("2025-03-09T22:00:00Z", "2025-03-10T06:00:00Z", 30), "Australia/Sydney")).toEqual({
      date: "2025-03-10",
      startMinutes: 540,
      endMinutes: 1020,
      breakMinutes: 30,
    });
  });

  it("uses the venue's zone, not the server's", () => {
    expect(toWorkedSpan(entry("2025-03-09T22:00:00Z", "2025-03-10T06:00:00Z"), "Australia/Perth")).toMatchObject({
      date: "2025-03-10",
      startMinutes: 360,
      endMinutes: 840,
    });
  });

  it("runs a night entry past midnight of its start date", () => {
    expect(toWorkedSpan(entry("2025-03-10T11:00:00Z", "2025-03-10T15:30:00Z"), "Australia/Sydney")).toMatchObject({
      date: "2025-03-10",
      startMinutes: 1320,
      endMinutes: 1590,
    });
  });

  it("skips entries that are still open or run backwards", () => {
    expect(toWorkedSpan(entry("2025-03-09T22:00:00Z", null), "Australia/Sydney")).toBeNull();
    expect(toWorkedSpan(entry("2025-03-09T22:00:00Z", "2025-03-09T21:00:00Z"), "Australia/Sydney")).toBeNull();
  });
});

describe("payForEntries", () => {
  it("pays a casual weekday at the loaded rate", () => {
    const result = payForEntries([entry("2025-03-09T22:00:00Z", "2025-03-10T06:00:00Z", 30)], casual, venue, []);
    expect(result.totalMinutes).toBe(450);
    expect(result.grossCents).toBe(28_125);
  });

  it("pays Sunday rates by the venue's calendar", () => {
    // 10:00 to 14:00 on Sunday 16 March in Sydney is still Saturday in UTC.
    const result = payForEntries([entry("2025-03-15T23:00:00Z", "2025-03-16T03:00:00Z")], casual, venue, []);
    expect(result.lines.map((line) => line.code)).toEqual(["sunday"]);
    expect(result.grossCents).toBe(21_000);
  });

  it("pays holiday rates on the venue's public holidays", () => {
    const result = payForEntries([entry("2025-03-09T22:00:00Z", "2025-03-10T02:00:00Z")], casual, venue, [
      "2025-03-10",
    ]);
    expect(result.grossCents).toBe(30_000);
  });

  it("starts a part-timer's overtime past their contracted hours", () => {
    const days = ["09", "10", "11"].map((day) =>
      entry(`2025-03-${day}T22:00:00Z`, `2025-03-${String(Number(day) + 1).padStart(2, "0")}T06:00:00Z`),
    );
    const result = payForEntries(days, partTime, venue, []);
    expect(result.ordinaryMinutes).toBe(1_200);
    expect(result.overtimeMinutes).toBe(240);
  });

  it("leaves open entries out of the total", () => {
    const result = payForEntries(
      [entry("2025-03-09T22:00:00Z", "2025-03-10T02:00:00Z"), entry("2025-03-10T22:00:00Z", null)],
      casual,
      venue,
      [],
    );
    expect(result.totalMinutes).toBe(240);
  });
});
