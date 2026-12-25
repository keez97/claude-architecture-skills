import { describe, expect, it } from "vitest";

import { checkShift, describeViolation, findOverlaps, findRestBreaches, type RuleShift } from "./rules";

const SYDNEY = "Australia/Sydney";
const ANH = "member-anh";
const BO = "member-bo";

function shift(id: string, memberId: string | null, date: string, start: number, end: number): RuleShift {
  return { id, memberId, date, startMinutes: start * 60, endMinutes: end * 60 };
}

describe("overlap", () => {
  const morning = shift("s1", ANH, "2025-03-10", 9, 13);

  it("finds a shift that shares time with the candidate", () => {
    const candidate = shift("s2", ANH, "2025-03-10", 12, 17);
    expect(findOverlaps(candidate, [morning], SYDNEY)).toEqual([morning]);
  });

  it("allows a shift that starts when another ends", () => {
    const candidate = shift("s2", ANH, "2025-03-10", 13, 17);
    expect(findOverlaps(candidate, [morning], SYDNEY)).toEqual([]);
  });

  it("allows a shift that ends when another starts", () => {
    const candidate = shift("s2", ANH, "2025-03-10", 6, 9);
    expect(findOverlaps(candidate, [morning], SYDNEY)).toEqual([]);
  });

  it("ignores other people's shifts", () => {
    const candidate = shift("s2", BO, "2025-03-10", 9, 13);
    expect(findOverlaps(candidate, [morning], SYDNEY)).toEqual([]);
  });

  it("ignores the shift being edited", () => {
    const edited = { ...morning, endMinutes: 14 * 60 };
    expect(findOverlaps(edited, [morning], SYDNEY)).toEqual([]);
  });

  it("sees a night shift running into the next morning", () => {
    const night = shift("s1", ANH, "2025-03-10", 22, 30);
    const nextMorning = shift("s2", ANH, "2025-03-11", 5, 11);
    expect(findOverlaps(nextMorning, [night], SYDNEY)).toEqual([night]);
  });

  it("lets an open shift sit anywhere", () => {
    const open = shift("s2", null, "2025-03-10", 9, 13);
    expect(findOverlaps(open, [morning], SYDNEY)).toEqual([]);
  });
});

describe("rest between shifts", () => {
  const close = shift("s1", ANH, "2025-03-10", 15, 23);

  it("flags a morning shift ten hours after a close", () => {
    const open = shift("s2", ANH, "2025-03-11", 9, 15);
    expect(findRestBreaches(open, [close], SYDNEY)).toEqual([{ shift: close, restMinutes: 600 }]);
  });

  it("allows exactly eleven hours", () => {
    const open = shift("s2", ANH, "2025-03-11", 10, 16);
    expect(findRestBreaches(open, [close], SYDNEY)).toEqual([]);
  });

  it("looks forwards as well as backwards", () => {
    const open = shift("s1", ANH, "2025-03-11", 7, 13);
    const lateTheNightBefore = shift("s2", ANH, "2025-03-10", 17, 22);
    expect(findRestBreaches(lateTheNightBefore, [open], SYDNEY)).toEqual([{ shift: open, restMinutes: 540 }]);
  });

  it("does not count touching shifts as a rest breach", () => {
    const morning = shift("s1", ANH, "2025-03-10", 9, 13);
    const afternoon = shift("s2", ANH, "2025-03-10", 13, 17);
    expect(findRestBreaches(afternoon, [morning], SYDNEY)).toEqual([]);
  });

  it("leaves the two halves of a split day alone", () => {
    const lunch = shift("s1", ANH, "2025-03-10", 11, 14);
    const dinner = shift("s2", ANH, "2025-03-10", 17, 22);
    expect(findRestBreaches(dinner, [lunch], SYDNEY)).toEqual([]);
  });

  it("flags a morning start after a shift that ran past midnight", () => {
    const lateBar = shift("s1", ANH, "2025-03-10", 18, 26);
    const brunch = shift("s2", ANH, "2025-03-11", 10, 15);
    expect(findRestBreaches(brunch, [lateBar], SYDNEY)).toEqual([{ shift: lateBar, restMinutes: 480 }]);
  });

  it("measures rest in real time when the clocks go forward", () => {
    // Saturday close ends 22:00; Sunday 5 October loses an hour at 02:00, so
    // a 09:00 start is ten hours later, not eleven.
    const saturdayClose = shift("s1", ANH, "2025-10-04", 14, 22);
    const sundayOpen = shift("s2", ANH, "2025-10-05", 9, 15);
    expect(findRestBreaches(sundayOpen, [saturdayClose], SYDNEY)).toEqual([
      { shift: saturdayClose, restMinutes: 600 },
    ]);
  });

  it("measures rest in real time when the clocks go back", () => {
    // Sunday 6 April gains an hour, so 23:00 to 09:00 is eleven hours of rest.
    const saturdayClose = shift("s1", ANH, "2025-04-05", 15, 23);
    const sundayOpen = shift("s2", ANH, "2025-04-06", 9, 15);
    expect(findRestBreaches(sundayOpen, [saturdayClose], SYDNEY)).toEqual([]);
  });

  it("accepts a different minimum", () => {
    const open = shift("s2", ANH, "2025-03-11", 9, 15);
    expect(findRestBreaches(open, [close], SYDNEY, 8 * 60)).toEqual([]);
  });
});

describe("checkShift", () => {
  it("passes a shift with nothing near it", () => {
    const candidate = shift("s2", ANH, "2025-03-12", 9, 17);
    const others = [shift("s1", ANH, "2025-03-10", 9, 17), shift("s3", ANH, "2025-03-14", 9, 17)];
    expect(checkShift(candidate, others, SYDNEY)).toEqual([]);
  });

  it("reports overlaps and rest breaches together", () => {
    const candidate = shift("s3", ANH, "2025-03-11", 8, 14);
    const overlapping = shift("s1", ANH, "2025-03-11", 12, 18);
    const tooClose = shift("s2", ANH, "2025-03-10", 16, 23);
    expect(checkShift(candidate, [overlapping, tooClose], SYDNEY)).toEqual([
      { rule: "overlap", with: overlapping },
      { rule: "rest", with: tooClose, restMinutes: 540 },
    ]);
  });

  it("describes each violation for the editor", () => {
    const other = shift("s1", ANH, "2025-03-10", 15, 23);
    expect(describeViolation({ rule: "overlap", with: other })).toBe(
      "Overlaps their shift on Mon 10 Mar 3:00pm – 11:00pm.",
    );
    expect(describeViolation({ rule: "rest", with: other, restMinutes: 600 })).toBe(
      "Only 10h of rest from their shift on Mon 10 Mar 3:00pm – 11:00pm; the minimum is 11h.",
    );
  });
});
