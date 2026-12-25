import { describe, expect, it } from "vitest";

import {
  dayStartUtc,
  offsetOnDate,
  shiftClockTimes,
  snapClockIn,
  toWholeMinute,
  venueDateOf,
} from "./shift-times";

const SYDNEY = "Australia/Sydney";

describe("offsetOnDate", () => {
  it("reads the zone's offset for a summer and a winter date", () => {
    expect(offsetOnDate("2025-01-15", SYDNEY)).toBe(660);
    expect(offsetOnDate("2025-07-15", SYDNEY)).toBe(600);
  });

  it("handles half-hour and western zones", () => {
    expect(offsetOnDate("2025-07-15", "Australia/Adelaide")).toBe(570);
    expect(offsetOnDate("2025-07-15", "Australia/Perth")).toBe(480);
    expect(offsetOnDate("2025-07-15", "Pacific/Auckland")).toBe(720);
  });
});

describe("shiftClockTimes", () => {
  it("turns a day shift into timestamps", () => {
    const times = shiftClockTimes({ date: "2025-07-14", startMinutes: 540, endMinutes: 1020 }, SYDNEY);
    expect(times.clockIn.toISOString()).toBe("2025-07-13T23:00:00.000Z");
    expect(times.clockOut.toISOString()).toBe("2025-07-14T07:00:00.000Z");
  });

  it("runs a night shift into the next day", () => {
    const times = shiftClockTimes({ date: "2025-07-14", startMinutes: 1320, endMinutes: 1560 }, SYDNEY);
    expect(times.clockIn.toISOString()).toBe("2025-07-14T12:00:00.000Z");
    expect(times.clockOut.toISOString()).toBe("2025-07-14T16:00:00.000Z");
  });

  it("uses the summer offset in January", () => {
    const times = shiftClockTimes({ date: "2025-01-15", startMinutes: 540, endMinutes: 1020 }, SYDNEY);
    expect(times.clockIn.toISOString()).toBe("2025-01-14T22:00:00.000Z");
  });

  it("finds the start of the venue's day", () => {
    expect(new Date(dayStartUtc("2025-07-14", SYDNEY)).toISOString()).toBe("2025-07-13T14:00:00.000Z");
  });
});

describe("venueDateOf", () => {
  it("gives the venue's date for a timestamp", () => {
    expect(venueDateOf(new Date("2025-07-13T23:00:00Z"), SYDNEY)).toBe("2025-07-14");
    expect(venueDateOf(new Date("2025-07-14T10:00:00Z"), SYDNEY)).toBe("2025-07-14");
    expect(venueDateOf(new Date("2025-07-14T15:00:00Z"), SYDNEY)).toBe("2025-07-15");
  });
});

describe("clock-in rounding", () => {
  const shift = { date: "2025-07-14", startMinutes: 540, endMinutes: 1020 };

  it("snaps a slightly early clock-in to the rostered start", () => {
    const snapped = snapClockIn(new Date("2025-07-13T22:53:00Z"), shift, SYDNEY);
    expect(snapped.toISOString()).toBe("2025-07-13T23:00:00.000Z");
  });

  it("keeps a clock-in that is well before the shift", () => {
    const early = new Date("2025-07-13T22:30:00Z");
    expect(snapClockIn(early, shift, SYDNEY)).toBe(early);
  });

  it("keeps a late clock-in", () => {
    const late = new Date("2025-07-13T23:07:00Z");
    expect(snapClockIn(late, shift, SYDNEY)).toBe(late);
  });

  it("rounds to the minute", () => {
    expect(toWholeMinute(new Date("2025-07-13T23:07:29.900Z")).toISOString()).toBe("2025-07-13T23:07:00.000Z");
    expect(toWholeMinute(new Date("2025-07-13T23:07:30.000Z")).toISOString()).toBe("2025-07-13T23:08:00.000Z");
  });
});
