import { describe, expect, it } from "vitest";

import {
  AWARDS,
  AWARD_CODES,
  applyMinimumEngagement,
  awardOptions,
  bandAt,
  calculatePay,
  dayLoading,
  dayTypeOf,
  getAward,
  hasSplit,
  paidMinutes,
  removeBreak,
  requiredBreakMinutes,
  validateAward,
  type Award,
  type AwardCode,
  type EmploymentType,
  type PayBreakdown,
  type PayLineCode,
  type WorkedSpan,
} from "./awards";

// March 2025: the 10th is a Monday, the 15th a Saturday, the 16th a Sunday.
const MON = "2025-03-10";
const TUE = "2025-03-11";
const WED = "2025-03-12";
const THU = "2025-03-13";
const FRI = "2025-03-14";
const SAT = "2025-03-15";
const SUN = "2025-03-16";
const NEXT_MON = "2025-03-17";

const BASE = 3000;

function span(date: string, start: string, end: string, breakMinutes = 0): WorkedSpan {
  const toMinutes = (label: string) => {
    const [hours = 0, minutes = 0] = label.split(":").map(Number);
    return hours * 60 + minutes;
  };
  const startMinutes = toMinutes(start);
  let endMinutes = toMinutes(end);
  if (endMinutes <= startMinutes) endMinutes += 1440;
  return { date, startMinutes, endMinutes, breakMinutes };
}

function pay(
  entries: WorkedSpan[],
  options: {
    award?: AwardCode;
    type?: EmploymentType;
    base?: number;
    holidays?: string[];
    contracted?: number;
    weekStartsOn?: number;
  } = {},
): PayBreakdown {
  return calculatePay({
    award: options.award ?? "hospitality",
    employmentType: options.type ?? "full_time",
    baseRateCents: options.base ?? BASE,
    entries,
    holidays: options.holidays,
    contractedWeeklyMinutes: options.contracted,
    weekStartsOn: options.weekStartsOn,
  });
}

function line(breakdown: PayBreakdown, code: PayLineCode) {
  return breakdown.lines.find((candidate) => candidate.code === code);
}

function codes(breakdown: PayBreakdown): PayLineCode[] {
  return breakdown.lines.map((candidate) => candidate.code);
}

describe("award tables", () => {
  it.each(AWARD_CODES)("%s is internally consistent", (code) => {
    expect(validateAward(AWARDS[code])).toEqual([]);
  });

  it("offers every award as an option", () => {
    expect(awardOptions().map((option) => option.code)).toEqual([
      "hospitality",
      "restaurant",
      "fast_food",
      "none",
    ]);
    expect(getAward("fast_food").name).toBe("Fast Food");
  });

  it("reports a table with rates out of order", () => {
    const inconsistent: Award = {
      ...AWARDS.hospitality,
      dayRates: {
        ...AWARDS.hospitality.dayRates,
        casual: { weekday: 0.9, saturday: 1.5, sunday: 1.75, public_holiday: 1.6 },
      },
    };
    expect(validateAward(inconsistent)).toEqual([
      "casual weekday rate is below the base rate",
      "casual public holiday rate is below a weekend rate",
      "casual weekday rate is below the permanent rate",
      "casual public_holiday rate is below the permanent rate",
    ]);
  });

  it("reports overlapping bands and bands outside the day", () => {
    const inconsistent: Award = {
      ...AWARDS.hospitality,
      bands: [
        { ...AWARDS.hospitality.bands[0]!, from: 18 * 60, to: 25 * 60 },
        { ...AWARDS.hospitality.bands[1]!, from: 17 * 60, to: 19 * 60 },
      ],
    };
    expect(validateAward(inconsistent)).toEqual([
      "evening band does not fit inside a day",
      "evening and night bands overlap",
    ]);
  });

  it("reports overtime tiers out of order", () => {
    const hospitality = AWARDS.hospitality;
    const inconsistent: Award = {
      ...hospitality,
      overtime: {
        ...hospitality.overtime!,
        rates: {
          ...hospitality.overtime!.rates,
          full_time: { first: 2, later: 1.5, sunday: 2, public_holiday: 2.5 },
        },
      },
    };
    expect(validateAward(inconsistent)).toEqual(["full_time second overtime tier is below the first"]);
  });
});

describe("kinds of day", () => {
  it("classifies weekdays and weekends", () => {
    const none = new Set<string>();
    expect(dayTypeOf(MON, none)).toBe("weekday");
    expect(dayTypeOf(FRI, none)).toBe("weekday");
    expect(dayTypeOf(SAT, none)).toBe("saturday");
    expect(dayTypeOf(SUN, none)).toBe("sunday");
  });

  it("lets a public holiday win over the weekend", () => {
    expect(dayTypeOf(SAT, new Set([SAT]))).toBe("public_holiday");
    expect(dayTypeOf(MON, new Set([MON]))).toBe("public_holiday");
  });

  it("looks up the day loading", () => {
    expect(dayLoading("hospitality", "full_time", "sunday")).toBe(1.5);
    expect(dayLoading("hospitality", "casual", "sunday")).toBe(1.75);
    expect(dayLoading("restaurant", "casual", "sunday")).toBe(1.5);
    expect(dayLoading("fast_food", "part_time", "sunday")).toBe(1.25);
    expect(dayLoading("none", "casual", "public_holiday")).toBe(1);
  });

  it("finds the band for a minute of the day", () => {
    const hospitality = AWARDS.hospitality;
    expect(bandAt(hospitality, "weekday", 18 * 60 + 59)).toBeNull();
    expect(bandAt(hospitality, "weekday", 19 * 60)?.code).toBe("evening");
    expect(bandAt(hospitality, "weekday", 6 * 60 + 59)?.code).toBe("night");
    expect(bandAt(hospitality, "weekday", 7 * 60)).toBeNull();
    expect(bandAt(hospitality, "saturday", 20 * 60)).toBeNull();
    expect(bandAt(AWARDS.fast_food, "sunday", 23 * 60)?.code).toBe("evening");
    expect(bandAt(AWARDS.fast_food, "public_holiday", 23 * 60)).toBeNull();
  });
});

describe("breaks and minimum engagement", () => {
  it("calls for no break up to five hours and one after", () => {
    expect(requiredBreakMinutes("hospitality", 300)).toBe(0);
    expect(requiredBreakMinutes("hospitality", 301)).toBe(30);
    expect(requiredBreakMinutes("hospitality", 600)).toBe(30);
  });

  it("calls for a second break on a long day", () => {
    expect(requiredBreakMinutes("hospitality", 601)).toBe(60);
    expect(requiredBreakMinutes("fast_food", 541)).toBe(60);
    expect(requiredBreakMinutes("none", 720)).toBe(30);
  });

  it("measures paid time as the span less the break", () => {
    expect(paidMinutes(span(MON, "09:00", "17:00", 30))).toBe(450);
    expect(paidMinutes(span(MON, "22:00", "02:00"))).toBe(240);
    expect(paidMinutes(span(MON, "09:00", "09:30", 45))).toBe(0);
  });

  it("extends a short casual entry to two hours", () => {
    const extended = applyMinimumEngagement(span(MON, "10:00", "11:00"), AWARDS.hospitality, "casual");
    expect(extended.endMinutes).toBe(12 * 60);
  });

  it("extends a short part-time entry to three hours", () => {
    const extended = applyMinimumEngagement(span(MON, "10:00", "12:00"), AWARDS.hospitality, "part_time");
    expect(extended.endMinutes).toBe(13 * 60);
  });

  it("leaves full-time and long enough entries alone", () => {
    const short = span(MON, "10:00", "11:00");
    expect(applyMinimumEngagement(short, AWARDS.hospitality, "full_time")).toBe(short);
    const long = span(MON, "10:00", "14:00");
    expect(applyMinimumEngagement(long, AWARDS.hospitality, "casual")).toBe(long);
  });

  it("takes the break out of the middle", () => {
    expect(removeBreak(span(MON, "09:00", "17:00", 30))).toEqual([
      { date: MON, startMinutes: 540, endMinutes: 765, breakMinutes: 0 },
      { date: MON, startMinutes: 795, endMinutes: 1020, breakMinutes: 0 },
    ]);
  });

  it("returns the span whole when there is no break and nothing when it is all break", () => {
    expect(removeBreak(span(MON, "09:00", "17:00"))).toEqual([
      { date: MON, startMinutes: 540, endMinutes: 1020, breakMinutes: 0 },
    ]);
    expect(removeBreak(span(MON, "09:00", "09:30", 30))).toEqual([]);
  });
});

describe("ordinary time", () => {
  it("pays a weekday at the base rate", () => {
    const result = pay([span(MON, "09:00", "17:00", 30)]);
    expect(result.grossCents).toBe(22_500);
    expect(result.totalMinutes).toBe(450);
    expect(result.lines).toEqual([
      { code: "ordinary", label: "Ordinary hours", minutes: 450, multiplier: 1, amountCents: 22_500 },
    ]);
  });

  it("adds the casual loading", () => {
    expect(pay([span(MON, "09:00", "17:00", 30)], { type: "casual" }).grossCents).toBe(28_125);
  });

  it("pays Saturday and Sunday at their own rates", () => {
    expect(pay([span(SAT, "10:00", "18:00")]).grossCents).toBe(30_000);
    expect(pay([span(SUN, "10:00", "18:00")]).grossCents).toBe(36_000);
    expect(pay([span(SUN, "10:00", "18:00")], { type: "casual" }).grossCents).toBe(42_000);
  });

  it("pays a public holiday at the holiday rate whatever the weekday", () => {
    const result = pay([span(MON, "10:00", "18:00")], { holidays: [MON] });
    expect(result.grossCents).toBe(54_000);
    expect(codes(result)).toEqual(["public_holiday"]);
  });

  it("uses each award's own weekend rates", () => {
    expect(pay([span(SUN, "10:00", "18:00")], { award: "restaurant", type: "casual" }).grossCents).toBe(36_000);
    expect(pay([span(SUN, "10:00", "18:00")], { award: "fast_food" }).grossCents).toBe(30_000);
  });

  it("pays every hour the same with no award", () => {
    expect(pay([span(SUN, "08:00", "20:00")], { award: "none", type: "casual" }).grossCents).toBe(36_000);
    expect(pay([span(MON, "08:00", "20:00")], { award: "none", holidays: [MON] }).grossCents).toBe(36_000);
  });
});

describe("time-of-day loadings", () => {
  it("adds the evening loading after 7pm on a weekday", () => {
    const result = pay([span(TUE, "17:00", "23:00")]);
    expect(line(result, "ordinary")).toMatchObject({ minutes: 360, amountCents: 18_000 });
    expect(line(result, "evening")).toMatchObject({ minutes: 240, amountCents: 1_048, multiplier: null });
    expect(result.grossCents).toBe(19_048);
  });

  it("adds the night loading after midnight on a weekday", () => {
    const result = pay([span(TUE, "22:00", "03:00")]);
    expect(line(result, "ordinary")).toMatchObject({ minutes: 300, amountCents: 15_000 });
    expect(line(result, "evening")?.amountCents).toBe(524);
    expect(line(result, "night")?.amountCents).toBe(1_179);
    expect(result.grossCents).toBe(16_703);
  });

  it("pays the Saturday rate and no loading once Friday night becomes Saturday", () => {
    const result = pay([span(FRI, "20:00", "02:00")]);
    expect(line(result, "ordinary")).toMatchObject({ minutes: 240, amountCents: 12_000 });
    expect(line(result, "saturday")).toMatchObject({ minutes: 120, amountCents: 7_500 });
    expect(line(result, "evening")?.amountCents).toBe(1_048);
    expect(line(result, "night")).toBeUndefined();
    expect(result.grossCents).toBe(20_548);
  });

  it("applies no loading on a public holiday evening", () => {
    const result = pay([span(TUE, "17:00", "23:00")], { holidays: [TUE] });
    expect(codes(result)).toEqual(["public_holiday"]);
    expect(result.grossCents).toBe(40_500);
  });

  it("works a percentage loading from the base rate", () => {
    const result = pay([span(SUN, "20:00", "00:00")], { award: "fast_food", type: "casual" });
    expect(line(result, "sunday")?.amountCents).toBe(18_000);
    expect(line(result, "evening")?.amountCents).toBe(600);
    expect(result.grossCents).toBe(18_600);
  });

  it("starts the restaurant late loading at 10pm", () => {
    const result = pay([span(TUE, "18:00", "23:00")], { award: "restaurant" });
    expect(line(result, "evening")).toMatchObject({ minutes: 60, amountCents: 281 });
  });
});

describe("overtime", () => {
  it("pays time past ten hours in a day in two tiers", () => {
    const result = pay([span(MON, "07:00", "21:00", 60)]);
    expect(result.ordinaryMinutes).toBe(600);
    expect(result.overtimeMinutes).toBe(180);
    expect(line(result, "ordinary")?.amountCents).toBe(30_000);
    expect(line(result, "overtime_first")).toMatchObject({ minutes: 120, multiplier: 1.5, amountCents: 9_000 });
    expect(line(result, "overtime_later")).toMatchObject({ minutes: 60, multiplier: 2, amountCents: 6_000 });
  });

  it("does not add the evening loading to overtime", () => {
    const result = pay([span(MON, "07:00", "21:00", 60)]);
    expect(line(result, "evening")).toBeUndefined();
  });

  it("adds the meal allowance past two hours of overtime in a day", () => {
    const result = pay([span(MON, "07:00", "21:00", 60)]);
    expect(line(result, "overtime_meal")?.amountCents).toBe(1_562);
    expect(result.allowanceCents).toBe(1_562);
    expect(result.grossCents).toBe(46_562);
  });

  it("starts weekly overtime past thirty-eight hours", () => {
    const week = [MON, TUE, WED, THU, FRI].map((date) => span(date, "09:00", "17:00"));
    const result = pay(week);
    expect(result.ordinaryMinutes).toBe(2_280);
    expect(line(result, "overtime_first")).toMatchObject({ minutes: 120, amountCents: 9_000 });
    expect(line(result, "overtime_meal")).toBeUndefined();
    expect(result.grossCents).toBe(123_000);
  });

  it("starts a part-timer's overtime past their contracted hours", () => {
    const days = [MON, TUE, WED].map((date) => span(date, "09:00", "17:00"));
    const result = pay(days, { type: "part_time", contracted: 20 * 60 });
    expect(result.ordinaryMinutes).toBe(1_200);
    expect(line(result, "overtime_first")).toMatchObject({ minutes: 120, amountCents: 9_000 });
    expect(line(result, "overtime_later")).toMatchObject({ minutes: 120, amountCents: 12_000 });
    expect(result.grossCents).toBe(60_000 + 9_000 + 12_000 + 1_562);
  });

  it("ignores contracted hours for casual and full-time staff", () => {
    const days = [MON, TUE, WED].map((date) => span(date, "09:00", "17:00"));
    expect(pay(days, { type: "full_time", contracted: 20 * 60 }).overtimeMinutes).toBe(0);
    expect(pay(days, { type: "casual", contracted: 20 * 60 }).overtimeMinutes).toBe(0);
  });

  it("pays Sunday overtime at one rate", () => {
    const result = pay([span(SUN, "08:00", "20:00")]);
    expect(line(result, "sunday")).toMatchObject({ minutes: 600, amountCents: 45_000 });
    expect(line(result, "overtime_sunday")).toMatchObject({ minutes: 120, multiplier: 2, amountCents: 12_000 });
    expect(result.grossCents).toBe(57_000);
  });

  it("pays public holiday overtime at the holiday overtime rate", () => {
    const result = pay([span(MON, "08:00", "20:00")], { holidays: [MON] });
    expect(line(result, "public_holiday")?.amountCents).toBe(67_500);
    expect(line(result, "overtime_public_holiday")?.amountCents).toBe(15_000);
  });

  it("uses the casual overtime multipliers", () => {
    const result = pay([span(MON, "07:00", "20:00")], { type: "casual" });
    expect(line(result, "ordinary")?.amountCents).toBe(37_500);
    expect(line(result, "overtime_first")).toMatchObject({ minutes: 120, multiplier: 1.75, amountCents: 10_500 });
    expect(line(result, "overtime_later")).toMatchObject({ minutes: 60, multiplier: 2.25, amountCents: 6_750 });
  });

  it("uses each award's daily limit", () => {
    const elevenHours = [span(MON, "07:00", "18:00")];
    expect(pay(elevenHours, { award: "hospitality" }).overtimeMinutes).toBe(60);
    expect(pay(elevenHours, { award: "fast_food" }).overtimeMinutes).toBe(0);
    expect(pay(elevenHours, { award: "restaurant" }).overtimeMinutes).toBe(0);
    expect(pay([span(MON, "07:00", "19:00")], { award: "restaurant" }).overtimeMinutes).toBe(30);
  });

  it("resets the weekly count on the venue's first day of the week", () => {
    const sixDays = [THU, FRI, SAT, SUN, NEXT_MON, "2025-03-18"].map((date) => span(date, "09:00", "17:00"));
    expect(pay(sixDays, { weekStartsOn: 1 }).overtimeMinutes).toBe(0);
    expect(pay(sixDays, { weekStartsOn: 4 }).overtimeMinutes).toBe(6 * 480 - 2_280);
  });

  it("counts two entries on one day towards the same daily limit", () => {
    const result = pay([span(MON, "06:00", "12:00"), span(MON, "13:00", "19:00")]);
    expect(result.ordinaryMinutes).toBe(600);
    expect(result.overtimeMinutes).toBe(120);
  });

  it("has no overtime without an award", () => {
    const result = pay([span(MON, "06:00", "20:00")], { award: "none" });
    expect(result.overtimeMinutes).toBe(0);
    expect(result.grossCents).toBe(42_000);
  });
});

describe("minimum engagement and allowances", () => {
  it("pays a one-hour casual call-in as two hours", () => {
    const result = pay([span(MON, "10:00", "11:00")], { type: "casual" });
    expect(result.totalMinutes).toBe(120);
    expect(result.grossCents).toBe(7_500);
  });

  it("pays a three-hour minimum under the fast food award", () => {
    expect(pay([span(MON, "10:00", "11:00")], { award: "fast_food", type: "casual" }).totalMinutes).toBe(180);
  });

  it("adds the split shift allowance for a day worked in two parts", () => {
    const result = pay([span(TUE, "07:00", "11:00"), span(TUE, "17:00", "21:00")]);
    expect(line(result, "split_shift")).toMatchObject({ minutes: 0, amountCents: 319 });
    expect(line(result, "evening")?.amountCents).toBe(524);
    expect(result.grossCents).toBe(24_000 + 524 + 319);
  });

  it("does not treat a short gap as a split shift", () => {
    const result = pay([span(TUE, "07:00", "11:00"), span(TUE, "12:00", "16:00")]);
    expect(line(result, "split_shift")).toBeUndefined();
  });

  it("pays one split allowance per day", () => {
    const result = pay([
      span(TUE, "07:00", "10:00"),
      span(TUE, "13:00", "16:00"),
      span(TUE, "19:00", "22:00"),
      span(WED, "07:00", "10:00"),
      span(WED, "15:00", "18:00"),
    ]);
    expect(line(result, "split_shift")?.amountCents).toBe(638);
  });

  it("has no split allowance under the fast food award", () => {
    const result = pay([span(TUE, "07:00", "11:00"), span(TUE, "17:00", "21:00")], { award: "fast_food" });
    expect(line(result, "split_shift")).toBeUndefined();
  });

  it("recognises a split by the gap between entries", () => {
    expect(hasSplit([span(TUE, "17:00", "21:00"), span(TUE, "07:00", "11:00")], 120)).toBe(true);
    expect(hasSplit([span(TUE, "07:00", "11:00"), span(TUE, "12:59", "16:00")], 120)).toBe(false);
    expect(hasSplit([span(TUE, "07:00", "11:00")], 120)).toBe(false);
  });
});

describe("whole breakdowns", () => {
  const awards: AwardCode[] = ["hospitality", "restaurant", "fast_food", "none"];
  const types: EmploymentType[] = ["full_time", "part_time", "casual"];
  const week = [
    span(MON, "06:30", "14:45", 30),
    span(TUE, "16:00", "00:30", 30),
    span(WED, "22:00", "06:00", 45),
    span(FRI, "09:10", "13:20"),
    span(FRI, "17:00", "23:50", 20),
    span(SAT, "07:00", "19:30", 60),
    span(SUN, "11:00", "15:00"),
  ];

  it.each(awards.flatMap((award) => types.map((type) => [award, type] as const)))(
    "lines add up to the gross for %s %s",
    (award, type) => {
      const result = pay(week, { award, type, base: 2_777, holidays: [WED] });
      const total = result.lines.reduce((sum, candidate) => sum + candidate.amountCents, 0);
      expect(total).toBe(result.grossCents);
      expect(result.totalMinutes).toBe(result.ordinaryMinutes + result.overtimeMinutes);
      expect(result.grossCents).toBeGreaterThan(0);
    },
  );

  it("does not depend on the order entries are given in", () => {
    const forwards = pay(week, { type: "casual" });
    const backwards = pay([...week].reverse(), { type: "casual" });
    expect(backwards).toEqual(forwards);
  });

  it("never pays a casual less than a permanent employee for the same week", () => {
    for (const award of awards) {
      const permanent = pay(week, { award, type: "full_time" }).grossCents;
      const casual = pay(week, { award, type: "casual" }).grossCents;
      expect(casual).toBeGreaterThanOrEqual(permanent);
    }
  });

  it("ignores entries with no paid time", () => {
    const result = pay([span(MON, "09:00", "09:30", 30), span(TUE, "09:00", "17:00")]);
    expect(result.totalMinutes).toBe(480);
  });

  it("returns an empty breakdown for no entries", () => {
    expect(pay([])).toEqual({
      lines: [],
      totalMinutes: 0,
      ordinaryMinutes: 0,
      overtimeMinutes: 0,
      allowanceCents: 0,
      grossCents: 0,
    });
  });

  it("rounds each line once", () => {
    // 20 minutes at $27.77 is 925.67 cents; three of them are 2777, not 2778.
    const result = pay(
      [span(MON, "09:00", "09:20"), span(TUE, "09:00", "09:20"), span(WED, "09:00", "09:20")],
      { base: 2_777 },
    );
    expect(result.grossCents).toBe(2_777);
  });

  it("puts lines in payslip order", () => {
    const result = pay([span(SUN, "08:00", "20:00"), span(TUE, "17:00", "23:00"), span(SAT, "10:00", "14:00")]);
    expect(codes(result)).toEqual(["ordinary", "saturday", "sunday", "evening", "overtime_sunday"]);
  });
});
