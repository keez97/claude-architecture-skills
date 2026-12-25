import { describe, expect, it } from "vitest";

import { canRequestSwap, canTakeShift, refusalMessage, type TakeContext } from "./eligibility";

const SYDNEY = "Australia/Sydney";

// Friday 14 March 2025, 17:00 to 23:00 in Sydney, which starts at 06:00 UTC.
const friday = {
  id: "s1",
  memberId: "anh",
  date: "2025-03-14",
  startMinutes: 17 * 60,
  endMinutes: 23 * 60,
  status: "published" as const,
};

const bo: TakeContext = { memberId: "bo", theirShifts: [], theirLeave: [], offeredTo: null };

describe("canRequestSwap", () => {
  it("allows a request well before the shift", () => {
    expect(canRequestSwap(friday, SYDNEY, new Date("2025-03-12T00:00:00Z"))).toBeNull();
  });

  it("allows a request exactly two hours before", () => {
    expect(canRequestSwap(friday, SYDNEY, new Date("2025-03-14T04:00:00Z"))).toBeNull();
  });

  it("refuses inside two hours", () => {
    expect(canRequestSwap(friday, SYDNEY, new Date("2025-03-14T04:01:00Z"))).toBe("too_late");
  });

  it("refuses once the shift has started", () => {
    expect(canRequestSwap(friday, SYDNEY, new Date("2025-03-14T06:00:00Z"))).toBe("shift_started");
    expect(canRequestSwap(friday, SYDNEY, new Date("2025-03-14T09:00:00Z"))).toBe("shift_started");
  });

  it("refuses a draft shift", () => {
    expect(canRequestSwap({ ...friday, status: "draft" }, SYDNEY, new Date("2025-03-12T00:00:00Z"))).toBe(
      "not_published",
    );
  });
});

describe("canTakeShift", () => {
  const now = new Date("2025-03-12T00:00:00Z");

  it("lets a free colleague take it", () => {
    expect(canTakeShift(friday, bo, SYDNEY, now)).toBeNull();
  });

  it("stops people taking their own shift", () => {
    expect(canTakeShift(friday, { ...bo, memberId: "anh" }, SYDNEY, now)).toBe("own_shift");
  });

  it("keeps a direct offer for the person it was made to", () => {
    expect(canTakeShift(friday, { ...bo, offeredTo: "carmen" }, SYDNEY, now)).toBe("not_offered_to_you");
    expect(canTakeShift(friday, { ...bo, offeredTo: "bo" }, SYDNEY, now)).toBeNull();
  });

  it("refuses when the shift has started", () => {
    expect(canTakeShift(friday, bo, SYDNEY, new Date("2025-03-14T06:30:00Z"))).toBe("shift_started");
  });

  it("refuses someone on approved leave that day", () => {
    const onLeave = { ...bo, theirLeave: [{ startDate: "2025-03-13", endDate: "2025-03-15" }] };
    expect(canTakeShift(friday, onLeave, SYDNEY, now)).toBe("on_leave");
  });

  it("refuses when it overlaps one of their own shifts", () => {
    const busy = {
      ...bo,
      theirShifts: [{ id: "s2", memberId: "bo", date: "2025-03-14", startMinutes: 12 * 60, endMinutes: 18 * 60 }],
    };
    expect(canTakeShift(friday, busy, SYDNEY, now)).toBe("clashes_with_your_shifts");
  });

  it("refuses when it leaves too little rest before their next shift", () => {
    const opening = {
      ...bo,
      theirShifts: [{ id: "s2", memberId: "bo", date: "2025-03-15", startMinutes: 7 * 60, endMinutes: 13 * 60 }],
    };
    expect(canTakeShift(friday, opening, SYDNEY, now)).toBe("clashes_with_your_shifts");
  });

  it("has a sentence for every refusal", () => {
    expect(refusalMessage("too_late")).toMatch(/two hours/);
    expect(refusalMessage("on_leave")).toMatch(/time off/);
  });
});
