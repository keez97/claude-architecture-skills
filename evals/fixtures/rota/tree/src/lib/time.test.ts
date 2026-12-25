import { describe, expect, it } from "vitest";

import {
  elapsedMinutes,
  intervalsOverlap,
  localToUtc,
  localToday,
  minutesBetween,
  spanToInterval,
  splitAtLocalMidnight,
  startOfLocalDay,
  utcToLocal,
  zoneOffsetMinutes,
} from "./time";

const SYDNEY = "Australia/Sydney";
const BRISBANE = "Australia/Brisbane";
const AUCKLAND = "Pacific/Auckland";
const PERTH = "Australia/Perth";

// Sydney clocks: forward at 02:00 on Sunday 5 October 2025, back at 03:00 on
// Sunday 6 April 2025.

describe("zoneOffsetMinutes", () => {
  it("is ten hours in a Sydney winter and eleven in summer", () => {
    expect(zoneOffsetMinutes(new Date("2025-07-01T00:00:00Z"), SYDNEY)).toBe(600);
    expect(zoneOffsetMinutes(new Date("2025-12-01T00:00:00Z"), SYDNEY)).toBe(660);
  });

  it("does not move in Brisbane or Perth", () => {
    expect(zoneOffsetMinutes(new Date("2025-07-01T00:00:00Z"), BRISBANE)).toBe(600);
    expect(zoneOffsetMinutes(new Date("2025-12-01T00:00:00Z"), BRISBANE)).toBe(600);
    expect(zoneOffsetMinutes(new Date("2025-12-01T00:00:00Z"), PERTH)).toBe(480);
  });

  it("handles the half-hour zone", () => {
    expect(zoneOffsetMinutes(new Date("2025-07-01T00:00:00Z"), "Australia/Adelaide")).toBe(570);
  });

  it("ignores milliseconds on the instant", () => {
    expect(zoneOffsetMinutes(new Date("2025-07-01T00:00:00.999Z"), SYDNEY)).toBe(600);
  });
});

describe("localToUtc", () => {
  it("converts an ordinary winter morning", () => {
    expect(localToUtc("2025-07-14", 9 * 60, SYDNEY).toISOString()).toBe("2025-07-13T23:00:00.000Z");
  });

  it("converts an ordinary summer morning", () => {
    expect(localToUtc("2025-12-15", 9 * 60, SYDNEY).toISOString()).toBe("2025-12-14T22:00:00.000Z");
  });

  it("carries minutes past midnight into the next day", () => {
    expect(localToUtc("2025-07-14", 26 * 60, SYDNEY).toISOString()).toBe("2025-07-14T16:00:00.000Z");
  });

  it("uses the old offset before the spring change and the new one after", () => {
    expect(localToUtc("2025-10-05", 60, SYDNEY).toISOString()).toBe("2025-10-04T15:00:00.000Z");
    expect(localToUtc("2025-10-05", 3 * 60, SYDNEY).toISOString()).toBe("2025-10-04T16:00:00.000Z");
    expect(localToUtc("2025-10-05", 9 * 60, SYDNEY).toISOString()).toBe("2025-10-04T22:00:00.000Z");
  });

  it("moves a skipped time forward past the change", () => {
    // 02:30 does not exist on 5 October; it is read as 03:30.
    expect(localToUtc("2025-10-05", 150, SYDNEY).toISOString()).toBe("2025-10-04T16:30:00.000Z");
  });

  it("takes the second occurrence of a repeated time", () => {
    // 02:30 happens twice on 6 April.
    expect(localToUtc("2025-04-06", 150, SYDNEY).toISOString()).toBe("2025-04-05T16:30:00.000Z");
  });

  it("uses the right offset either side of the autumn change", () => {
    expect(localToUtc("2025-04-06", 60, SYDNEY).toISOString()).toBe("2025-04-05T14:00:00.000Z");
    expect(localToUtc("2025-04-06", 4 * 60, SYDNEY).toISOString()).toBe("2025-04-05T18:00:00.000Z");
  });

  it("works for Auckland, which changes a week earlier in spring", () => {
    expect(localToUtc("2025-09-28", 9 * 60, AUCKLAND).toISOString()).toBe("2025-09-27T20:00:00.000Z");
    expect(localToUtc("2025-09-27", 9 * 60, AUCKLAND).toISOString()).toBe("2025-09-26T21:00:00.000Z");
  });

  it("rejects something that is not a date", () => {
    expect(() => localToUtc("tomorrow", 0, SYDNEY)).toThrow(RangeError);
  });
});

describe("utcToLocal", () => {
  it("gives the venue's date and minutes", () => {
    expect(utcToLocal(new Date("2025-07-13T23:00:00Z"), SYDNEY)).toEqual({
      date: "2025-07-14",
      minutes: 540,
    });
  });

  it("reads midnight as minute zero", () => {
    expect(utcToLocal(new Date("2025-07-13T14:00:00Z"), SYDNEY)).toEqual({
      date: "2025-07-14",
      minutes: 0,
    });
  });

  it("round-trips with localToUtc through a year of days", () => {
    let date = new Date("2025-01-01T00:00:00Z");
    for (let i = 0; i < 365; i += 1) {
      const local = utcToLocal(date, SYDNEY);
      expect(localToUtc(local.date, local.minutes, SYDNEY).getTime()).toBe(date.getTime());
      date = new Date(date.getTime() + 86_400_000 + 37 * 60_000);
    }
  });
});

describe("local days", () => {
  it("finds the first instant of a day", () => {
    expect(startOfLocalDay("2025-07-14", SYDNEY).toISOString()).toBe("2025-07-13T14:00:00.000Z");
    expect(startOfLocalDay("2025-10-05", SYDNEY).toISOString()).toBe("2025-10-04T14:00:00.000Z");
    expect(startOfLocalDay("2025-10-06", SYDNEY).toISOString()).toBe("2025-10-05T13:00:00.000Z");
  });

  it("knows what day it is at the venue", () => {
    const lateEveningUtc = new Date("2025-07-13T20:00:00Z");
    expect(localToday(SYDNEY, lateEveningUtc)).toBe("2025-07-14");
    expect(localToday(PERTH, lateEveningUtc)).toBe("2025-07-14");
    expect(localToday("Europe/London", lateEveningUtc)).toBe("2025-07-13");
  });
});

describe("elapsedMinutes", () => {
  it("equals the wall-clock length on an ordinary day", () => {
    expect(elapsedMinutes({ date: "2025-07-14", startMinutes: 540, endMinutes: 1020 }, SYDNEY)).toBe(480);
  });

  it("is an hour shorter for a night shift over the spring change", () => {
    // Saturday 22:00 to Sunday 06:00; the clocks skip 02:00 to 03:00.
    expect(elapsedMinutes({ date: "2025-10-04", startMinutes: 1320, endMinutes: 1800 }, SYDNEY)).toBe(420);
  });

  it("is an hour longer for a night shift over the autumn change", () => {
    // Saturday 22:00 to Sunday 06:00; 02:00 to 03:00 happens twice.
    expect(elapsedMinutes({ date: "2025-04-05", startMinutes: 1320, endMinutes: 1800 }, SYDNEY)).toBe(540);
  });

  it("is unaffected in a zone without daylight saving", () => {
    expect(elapsedMinutes({ date: "2025-10-04", startMinutes: 1320, endMinutes: 1800 }, BRISBANE)).toBe(480);
  });
});

describe("intervals", () => {
  it("builds the interval for a span", () => {
    const interval = spanToInterval({ date: "2025-07-14", startMinutes: 1320, endMinutes: 1560 }, SYDNEY);
    expect(interval.start.toISOString()).toBe("2025-07-14T12:00:00.000Z");
    expect(interval.end.toISOString()).toBe("2025-07-14T16:00:00.000Z");
    expect(minutesBetween(interval.start, interval.end)).toBe(240);
  });

  it("does not count touching intervals as overlapping", () => {
    const morning = spanToInterval({ date: "2025-07-14", startMinutes: 540, endMinutes: 780 }, SYDNEY);
    const afternoon = spanToInterval({ date: "2025-07-14", startMinutes: 780, endMinutes: 1020 }, SYDNEY);
    const lunch = spanToInterval({ date: "2025-07-14", startMinutes: 720, endMinutes: 840 }, SYDNEY);
    expect(intervalsOverlap(morning, afternoon)).toBe(false);
    expect(intervalsOverlap(morning, lunch)).toBe(true);
    expect(intervalsOverlap(lunch, afternoon)).toBe(true);
  });

  it("splits a night shift at local midnight", () => {
    const interval = spanToInterval({ date: "2025-07-12", startMinutes: 1320, endMinutes: 1560 }, SYDNEY);
    expect(splitAtLocalMidnight(interval, SYDNEY)).toEqual([
      { date: "2025-07-12", startMinutes: 1320, endMinutes: 1440 },
      { date: "2025-07-13", startMinutes: 0, endMinutes: 120 },
    ]);
  });

  it("leaves a day shift in one piece", () => {
    const interval = spanToInterval({ date: "2025-07-14", startMinutes: 540, endMinutes: 1020 }, SYDNEY);
    expect(splitAtLocalMidnight(interval, SYDNEY)).toEqual([
      { date: "2025-07-14", startMinutes: 540, endMinutes: 1020 },
    ]);
  });
});
