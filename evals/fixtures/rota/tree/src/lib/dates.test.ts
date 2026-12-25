import { describe, expect, it } from "vitest";

import {
  addDays,
  daysBetween,
  eachDate,
  isLocalDate,
  minutesToLabel,
  parseTimeLabel,
  parseWeekParam,
  spanFromLabels,
  weekDates,
  weekStartFor,
  weekdayOf,
} from "./dates";

describe("isLocalDate", () => {
  it("accepts real calendar dates", () => {
    expect(isLocalDate("2025-03-09")).toBe(true);
    expect(isLocalDate("2024-02-29")).toBe(true);
  });

  it("rejects dates that do not exist and other strings", () => {
    expect(isLocalDate("2025-02-30")).toBe(false);
    expect(isLocalDate("2025-13-01")).toBe(false);
    expect(isLocalDate("9 March")).toBe(false);
    expect(isLocalDate("2025-3-9")).toBe(false);
  });
});

describe("addDays and daysBetween", () => {
  it("crosses month and year ends", () => {
    expect(addDays("2025-01-31", 1)).toBe("2025-02-01");
    expect(addDays("2025-12-31", 1)).toBe("2026-01-01");
    expect(addDays("2025-03-01", -1)).toBe("2025-02-28");
  });

  it("counts whole days in either direction", () => {
    expect(daysBetween("2025-03-03", "2025-03-10")).toBe(7);
    expect(daysBetween("2025-03-10", "2025-03-03")).toBe(-7);
    expect(daysBetween("2025-03-03", "2025-03-03")).toBe(0);
  });

  it("is not thrown by daylight-saving weekends", () => {
    expect(addDays("2025-10-04", 1)).toBe("2025-10-05");
    expect(addDays("2025-10-05", 1)).toBe("2025-10-06");
    expect(daysBetween("2025-04-05", "2025-04-07")).toBe(2);
  });
});

describe("weeks", () => {
  it("finds the weekday", () => {
    expect(weekdayOf("2025-03-09")).toBe(0);
    expect(weekdayOf("2025-03-10")).toBe(1);
    expect(weekdayOf("2025-03-15")).toBe(6);
  });

  it("finds the Monday for a Monday-start venue", () => {
    expect(weekStartFor("2025-03-12", 1)).toBe("2025-03-10");
    expect(weekStartFor("2025-03-10", 1)).toBe("2025-03-10");
    expect(weekStartFor("2025-03-16", 1)).toBe("2025-03-10");
  });

  it("finds the Sunday for a Sunday-start venue", () => {
    expect(weekStartFor("2025-03-12", 0)).toBe("2025-03-09");
    expect(weekStartFor("2025-03-09", 0)).toBe("2025-03-09");
  });

  it("lists the seven dates of a week", () => {
    expect(weekDates("2025-03-10")).toEqual([
      "2025-03-10",
      "2025-03-11",
      "2025-03-12",
      "2025-03-13",
      "2025-03-14",
      "2025-03-15",
      "2025-03-16",
    ]);
  });

  it("reads the week parameter", () => {
    expect(parseWeekParam("2025-03-12", "2025-06-01", 1)).toBe("2025-03-10");
    expect(parseWeekParam(undefined, "2025-06-04", 1)).toBe("2025-06-02");
    expect(parseWeekParam("next", "2025-06-04", 1)).toBe("2025-06-02");
  });

  it("lists each date in a range", () => {
    expect(eachDate("2025-02-27", "2025-03-01")).toEqual(["2025-02-27", "2025-02-28", "2025-03-01"]);
    expect(eachDate("2025-03-02", "2025-03-01")).toEqual([]);
  });
});

describe("clock labels", () => {
  it("formats minutes as a 24-hour time", () => {
    expect(minutesToLabel(0)).toBe("00:00");
    expect(minutesToLabel(570)).toBe("09:30");
    expect(minutesToLabel(1439)).toBe("23:59");
  });

  it("wraps minutes that run into the next day", () => {
    expect(minutesToLabel(1440)).toBe("00:00");
    expect(minutesToLabel(1560)).toBe("02:00");
  });

  it("parses times and rejects everything else", () => {
    expect(parseTimeLabel("9:30")).toBe(570);
    expect(parseTimeLabel("09:30")).toBe(570);
    expect(parseTimeLabel("24:00")).toBeNull();
    expect(parseTimeLabel("9.30")).toBeNull();
    expect(parseTimeLabel("")).toBeNull();
  });

  it("treats an end at or before the start as the next day", () => {
    expect(spanFromLabels("09:00", "17:00")).toEqual({ startMinutes: 540, endMinutes: 1020 });
    expect(spanFromLabels("22:00", "02:00")).toEqual({ startMinutes: 1320, endMinutes: 1560 });
    expect(spanFromLabels("09:00", "nine")).toBeNull();
  });
});
