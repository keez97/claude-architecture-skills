import { describe, expect, it } from "vitest";

import { availabilityInput, swapRequestInput, timeOffInput } from "./availability";
import { clockTime, formFields, moneyText, optionalText } from "./common";
import { shiftInput } from "./shift";
import { inviteInput, payRateInput, staffUpdateInput } from "./staff";
import { periodInput, timesheetEditInput } from "./timesheet";

const MEMBER = "0b6f2c3e-58a1-4d0e-9a53-6f1f3a6f7a10";
const VENUE = "5e0d6c2a-1f4b-4c8e-b0a9-2d7c9e4f1b22";

function fieldsOf(result: { success: boolean; error?: { issues: { path: (string | number)[] }[] } }) {
  return result.success ? [] : (result.error?.issues ?? []).map((issue) => issue.path.join("."));
}

describe("common pieces", () => {
  it("reads clock times as minutes", () => {
    expect(clockTime.parse("09:30")).toBe(570);
    expect(clockTime.safeParse("9.30").success).toBe(false);
  });

  it("reads money as cents", () => {
    expect(moneyText.parse("27.50")).toBe(2750);
    expect(moneyText.safeParse("twenty").success).toBe(false);
  });

  it("stores empty optional text as null", () => {
    expect(optionalText(10).parse("")).toBeNull();
    expect(optionalText(10).parse(undefined)).toBeNull();
    expect(optionalText(10).parse("  hi ")).toBe("hi");
    expect(optionalText(3).safeParse("too long").success).toBe(false);
  });

  it("picks string fields out of a form", () => {
    const form = new FormData();
    form.set("name", "Anh");
    form.set("upload", new Blob(["x"]));
    expect(formFields(form, ["name", "upload", "missing"])).toEqual({
      name: "Anh",
      upload: undefined,
      missing: undefined,
    });
  });
});

describe("shiftInput", () => {
  const base = { memberId: MEMBER, date: "2025-03-10", start: "09:00", end: "17:00", position: "Bar" };

  it("turns clock times into minutes", () => {
    expect(shiftInput.parse(base)).toEqual({
      memberId: MEMBER,
      date: "2025-03-10",
      startMinutes: 540,
      endMinutes: 1020,
      breakMinutes: 0,
      position: "Bar",
      note: null,
    });
  });

  it("runs an end before the start into the next day", () => {
    const parsed = shiftInput.parse({ ...base, start: "22:00", end: "02:00" });
    expect(parsed.startMinutes).toBe(1320);
    expect(parsed.endMinutes).toBe(1560);
  });

  it("reads an empty member as an open shift", () => {
    expect(shiftInput.parse({ ...base, memberId: "" }).memberId).toBeNull();
    expect(shiftInput.parse({ ...base, memberId: undefined }).memberId).toBeNull();
  });

  it("rejects a shift longer than fourteen hours", () => {
    expect(fieldsOf(shiftInput.safeParse({ ...base, start: "06:00", end: "21:00" }))).toEqual(["end"]);
    expect(shiftInput.safeParse({ ...base, start: "06:00", end: "20:00" }).success).toBe(true);
  });

  it("rejects a break as long as the shift", () => {
    const result = shiftInput.safeParse({ ...base, start: "09:00", end: "10:00", breakMinutes: "60" });
    expect(fieldsOf(result)).toEqual(["breakMinutes"]);
  });

  it("rejects a date that does not exist and a missing position", () => {
    expect(fieldsOf(shiftInput.safeParse({ ...base, date: "2025-02-30" }))).toEqual(["date"]);
    expect(fieldsOf(shiftInput.safeParse({ ...base, position: " " }))).toEqual(["position"]);
  });
});

describe("staff inputs", () => {
  it("normalises the email on an invitation", () => {
    const parsed = inviteInput.parse({
      venueId: VENUE,
      name: " Bo Larsen ",
      email: " Bo@Example.com ",
      position: "Chef",
      hourlyRate: "31.05",
    });
    expect(parsed.email).toBe("bo@example.com");
    expect(parsed.name).toBe("Bo Larsen");
    expect(parsed.hourlyRate).toBe(3105);
    expect(parsed.role).toBe("staff");
    expect(parsed.employmentType).toBe("casual");
  });

  it("asks permanent staff for contracted hours", () => {
    const base = { memberId: MEMBER, role: "staff", position: "Chef" };
    expect(
      fieldsOf(staffUpdateInput.safeParse({ ...base, employmentType: "part_time", contractedHours: "" })),
    ).toEqual(["contractedHours"]);
    expect(
      staffUpdateInput.parse({ ...base, employmentType: "part_time", contractedHours: "24" }).contractedHours,
    ).toBe(24);
    expect(
      staffUpdateInput.parse({ ...base, employmentType: "casual", contractedHours: "" }).contractedHours,
    ).toBeNull();
  });

  it("keeps pay rates within bounds", () => {
    expect(payRateInput.parse({ memberId: MEMBER, hourlyRate: "27.50" }).hourlyRate).toBe(2750);
    expect(payRateInput.safeParse({ memberId: MEMBER, hourlyRate: "2.75" }).success).toBe(false);
    expect(payRateInput.safeParse({ memberId: MEMBER, hourlyRate: "2750" }).success).toBe(false);
  });
});

describe("timesheet inputs", () => {
  const base = {
    timesheetId: MEMBER,
    clockIn: "2025-03-09T22:00:00Z",
    clockOut: "2025-03-10T06:00:00Z",
    breakMinutes: "30",
  };

  it("accepts an ordinary correction", () => {
    const parsed = timesheetEditInput.parse(base);
    expect(parsed.clockIn).toBeInstanceOf(Date);
    expect(parsed.breakMinutes).toBe(30);
    expect(parsed.note).toBeNull();
  });

  it("rejects a clock-out before the clock-in", () => {
    expect(fieldsOf(timesheetEditInput.safeParse({ ...base, clockOut: "2025-03-09T21:00:00Z" }))).toEqual([
      "clockOut",
    ]);
  });

  it("rejects entries longer than eighteen hours", () => {
    expect(fieldsOf(timesheetEditInput.safeParse({ ...base, clockOut: "2025-03-10T17:00:00Z" }))).toEqual([
      "clockOut",
    ]);
  });

  it("rejects a break as long as the entry", () => {
    const result = timesheetEditInput.safeParse({
      ...base,
      clockOut: "2025-03-09T22:30:00Z",
      breakMinutes: "30",
    });
    expect(fieldsOf(result)).toEqual(["breakMinutes"]);
  });

  it("wants a period that ends after it starts", () => {
    expect(
      periodInput.safeParse({ venueId: VENUE, periodStart: "2025-03-10", periodEnd: "2025-03-16" }).success,
    ).toBe(true);
    expect(
      fieldsOf(periodInput.safeParse({ venueId: VENUE, periodStart: "2025-03-10", periodEnd: "2025-03-09" })),
    ).toEqual(["periodEnd"]);
  });
});

describe("availability and leave", () => {
  it("turns a weekly window into minutes", () => {
    expect(
      availabilityInput.parse({ venueId: VENUE, weekday: "2", start: "09:00", end: "15:00", kind: "unavailable" }),
    ).toEqual({ venueId: VENUE, weekday: 2, startMinutes: 540, endMinutes: 900, kind: "unavailable" });
  });

  it("rejects a window that ends before it starts", () => {
    expect(
      fieldsOf(
        availabilityInput.safeParse({ venueId: VENUE, weekday: 2, start: "15:00", end: "09:00", kind: "available" }),
      ),
    ).toEqual(["end"]);
  });

  it("limits time off to six weeks", () => {
    const base = { venueId: VENUE, startDate: "2025-03-10" };
    expect(timeOffInput.safeParse({ ...base, endDate: "2025-03-14" }).success).toBe(true);
    expect(fieldsOf(timeOffInput.safeParse({ ...base, endDate: "2025-03-09" }))).toEqual(["endDate"]);
    expect(fieldsOf(timeOffInput.safeParse({ ...base, endDate: "2025-05-10" }))).toEqual(["endDate"]);
  });

  it("reads an empty colleague as an offer to everyone", () => {
    expect(swapRequestInput.parse({ shiftId: MEMBER, offeredTo: "" }).offeredTo).toBeNull();
    expect(swapRequestInput.parse({ shiftId: MEMBER, offeredTo: VENUE }).offeredTo).toBe(VENUE);
  });
});
