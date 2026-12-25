import { describe, expect, it } from "vitest";

import { findConflicts, isPreferred, type Leave, type Window } from "./conflicts";

// 2025-03-11 is a Tuesday (weekday 2).
const tuesdaySchool: Window = { memberId: "anh", weekday: 2, startMinutes: 540, endMinutes: 900, kind: "unavailable" };
const wednesdayEarly: Window = { memberId: "anh", weekday: 3, startMinutes: 0, endMinutes: 480, kind: "unavailable" };
const tuesdayNights: Window = { memberId: "anh", weekday: 2, startMinutes: 1020, endMinutes: 1440, kind: "preferred" };

function shift(memberId: string | null, date: string, startHour: number, endHour: number) {
  return { memberId, date, startMinutes: startHour * 60, endMinutes: endHour * 60 };
}

describe("findConflicts", () => {
  it("finds an unavailable window the shift runs into", () => {
    expect(findConflicts(shift("anh", "2025-03-11", 12, 18), [tuesdaySchool], [])).toEqual([
      { kind: "unavailable", window: tuesdaySchool },
    ]);
  });

  it("passes a shift that starts as the window ends", () => {
    expect(findConflicts(shift("anh", "2025-03-11", 15, 21), [tuesdaySchool], [])).toEqual([]);
  });

  it("ignores windows on other weekdays and other people", () => {
    expect(findConflicts(shift("anh", "2025-03-12", 12, 18), [tuesdaySchool], [])).toEqual([]);
    expect(findConflicts(shift("bo", "2025-03-11", 12, 18), [tuesdaySchool], [])).toEqual([]);
  });

  it("checks the small hours of a night shift against the next day", () => {
    expect(findConflicts(shift("anh", "2025-03-11", 20, 26), [wednesdayEarly], [])).toEqual([
      { kind: "unavailable", window: wednesdayEarly },
    ]);
  });

  it("does not treat preferred windows as conflicts", () => {
    expect(findConflicts(shift("anh", "2025-03-11", 18, 22), [tuesdayNights], [])).toEqual([]);
  });

  it("finds approved leave covering the date", () => {
    const leave: Leave = { memberId: "anh", startDate: "2025-03-10", endDate: "2025-03-12" };
    expect(findConflicts(shift("anh", "2025-03-11", 9, 17), [], [leave])).toEqual([{ kind: "leave", leave }]);
    expect(findConflicts(shift("anh", "2025-03-13", 9, 17), [], [leave])).toEqual([]);
  });

  it("has nothing to say about an open shift", () => {
    expect(findConflicts(shift(null, "2025-03-11", 12, 18), [tuesdaySchool], [])).toEqual([]);
  });
});

describe("isPreferred", () => {
  it("is true when the shift sits inside a preferred window", () => {
    expect(isPreferred(shift("anh", "2025-03-11", 18, 22), [tuesdayNights])).toBe(true);
  });

  it("is false when the shift starts before the window", () => {
    expect(isPreferred(shift("anh", "2025-03-11", 16, 22), [tuesdayNights])).toBe(false);
  });

  it("counts a shift that runs past midnight as inside a window that reaches midnight", () => {
    expect(isPreferred(shift("anh", "2025-03-11", 18, 25), [tuesdayNights])).toBe(true);
  });
});
