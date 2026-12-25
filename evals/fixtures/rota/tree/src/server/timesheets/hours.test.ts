import { describe, expect, it } from "vitest";

import { editableByOwner, totalsByMember, variance, workedMinutes, type HoursEntry } from "./hours";

function entry(
  memberId: string,
  clockIn: string,
  clockOut: string | null,
  breakMinutes: number,
  status: HoursEntry["status"],
): HoursEntry {
  return {
    memberId,
    clockIn: new Date(clockIn),
    clockOut: clockOut ? new Date(clockOut) : null,
    breakMinutes,
    status,
  };
}

describe("workedMinutes", () => {
  it("takes the break off the time on the clock", () => {
    expect(workedMinutes(entry("a", "2025-03-10T09:00:00Z", "2025-03-10T17:00:00Z", 30, "submitted"))).toBe(450);
  });

  it("is zero while the person is still clocked in", () => {
    expect(workedMinutes(entry("a", "2025-03-10T09:00:00Z", null, 0, "open"))).toBe(0);
  });

  it("never goes negative", () => {
    expect(workedMinutes(entry("a", "2025-03-10T09:00:00Z", "2025-03-10T09:10:00Z", 30, "submitted"))).toBe(0);
  });

  it("rounds seconds to the nearest minute", () => {
    expect(workedMinutes(entry("a", "2025-03-10T09:00:20Z", "2025-03-10T10:00:55Z", 0, "submitted"))).toBe(61);
  });
});

describe("totalsByMember", () => {
  const entries = [
    entry("anh", "2025-03-10T09:00:00Z", "2025-03-10T17:00:00Z", 30, "approved"),
    entry("anh", "2025-03-11T09:00:00Z", "2025-03-11T13:00:00Z", 0, "submitted"),
    entry("bo", "2025-03-10T12:00:00Z", "2025-03-10T18:00:00Z", 0, "submitted"),
    entry("anh", "2025-03-12T09:00:00Z", "2025-03-12T12:00:00Z", 0, "rejected"),
    entry("bo", "2025-03-11T12:00:00Z", null, 0, "open"),
  ];

  it("adds up each person's entries", () => {
    expect(totalsByMember(entries)).toEqual([
      { memberId: "anh", entries: 2, workedMinutes: 690, approvedMinutes: 450, pending: 1 },
      { memberId: "bo", entries: 2, workedMinutes: 360, approvedMinutes: 0, pending: 1 },
    ]);
  });

  it("returns nothing for no entries", () => {
    expect(totalsByMember([])).toEqual([]);
  });
});

describe("variance", () => {
  const rostered = { startMinutes: 540, endMinutes: 1020, breakMinutes: 30 };

  it("is positive when the person stayed late", () => {
    expect(variance(entry("a", "2025-03-10T09:00:00Z", "2025-03-10T17:20:00Z", 30, "submitted"), rostered)).toBe(20);
  });

  it("is negative when they left early", () => {
    expect(variance(entry("a", "2025-03-10T09:00:00Z", "2025-03-10T16:00:00Z", 30, "submitted"), rostered)).toBe(-60);
  });

  it("is unknown without a shift or a clock-out", () => {
    expect(variance(entry("a", "2025-03-10T09:00:00Z", "2025-03-10T17:00:00Z", 30, "submitted"), null)).toBeNull();
    expect(variance(entry("a", "2025-03-10T09:00:00Z", null, 0, "open"), rostered)).toBeNull();
  });
});

describe("editableByOwner", () => {
  it("locks approved entries", () => {
    expect(editableByOwner("approved")).toBe(false);
    expect(editableByOwner("submitted")).toBe(true);
    expect(editableByOwner("rejected")).toBe(true);
    expect(editableByOwner("open")).toBe(true);
  });
});
