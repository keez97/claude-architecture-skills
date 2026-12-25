/**
 * Pay award rules.
 *
 * An award sets what an hour of work is paid depending on the day, the time
 * of day, how long the person has already worked, and the basis on which they
 * are employed. This module is data (one table per award) plus pure functions
 * over it. The caller supplies worked time in venue-local terms and a base
 * hourly rate in cents and gets back a breakdown in cents.
 *
 * Terms used throughout:
 *
 *   base rate     the person's hourly rate before anything is added
 *   day rate      the multiplier for the kind of day (Saturday, Sunday, ...)
 *   band          a time-of-day window that adds a loading (evening, night)
 *   ordinary      time inside the daily and weekly limits
 *   overtime      time beyond them, paid at its own multipliers
 *   allowance     a fixed amount added once when a condition is met
 */

import { addDays, weekStartFor, weekdayOf } from "./dates";
import { roundCents } from "./money";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type AwardCode = "hospitality" | "restaurant" | "fast_food" | "none";

export type EmploymentType = "full_time" | "part_time" | "casual";

export type DayType = "weekday" | "saturday" | "sunday" | "public_holiday";

export type BandCode = "evening" | "night";

/** Multiplier on the base rate for ordinary time, by kind of day. */
export interface DayRates {
  weekday: number;
  saturday: number;
  sunday: number;
  public_holiday: number;
}

export type BandLoading =
  /** A fixed amount on top of each hour, whatever the base rate. */
  | { kind: "flat"; centsPerHour: number }
  /** A fraction of the base rate on top of each hour. */
  | { kind: "percent"; fraction: number };

export interface TimeBand {
  code: BandCode;
  label: string;
  /** Minutes from midnight; the band covers [from, to). */
  from: number;
  to: number;
  /** Kinds of day on which the band applies. */
  days: DayType[];
  loading: BandLoading;
}

export interface OvertimeRates {
  /** Multiplier for the first tier of overtime in a day. */
  first: number;
  /** Multiplier once the first tier is used up. */
  later: number;
  /** Overtime worked on a Sunday is paid at one multiplier throughout. */
  sunday: number;
  /** As is overtime on a public holiday. */
  public_holiday: number;
}

export interface OvertimeRules {
  /** Ordinary time allowed in one day before overtime starts. */
  dailyMinutes: number;
  /** Ordinary time allowed in one week before overtime starts. */
  weeklyMinutes: number;
  /** Length of the first overtime tier in a day. */
  firstTierMinutes: number;
  rates: Record<EmploymentType, OvertimeRates>;
}

export interface BreakRules {
  /** An unpaid meal break is due once an entry is longer than this. */
  unpaidAfterMinutes: number;
  unpaidMinutes: number;
  /** A second unpaid break is due past this length; null when the award has none. */
  secondAfterMinutes: number | null;
}

export interface AllowanceRules {
  /** Paid once for a day worked as two entries with a long gap between. */
  splitShiftCents: number;
  splitShiftGapMinutes: number;
  /** Paid once for a day with more than `overtimeMealAfterMinutes` of overtime. */
  overtimeMealCents: number;
  overtimeMealAfterMinutes: number;
}

export interface Award {
  code: AwardCode;
  name: string;
  /** One line for the settings page. */
  summary: string;
  dayRates: Record<EmploymentType, DayRates>;
  bands: TimeBand[];
  /** Null for an award with no overtime provisions. */
  overtime: OvertimeRules | null;
  /** Shortest entry that is paid, by employment type; 0 for none. */
  minimumEngagement: Record<EmploymentType, number>;
  breaks: BreakRules;
  allowances: AllowanceRules;
}

/** Worked time in venue-local terms, as the rota stores a shift. */
export interface WorkedSpan {
  date: string;
  startMinutes: number;
  /** Minutes from midnight of `date`; past 1440 is the next day. */
  endMinutes: number;
  /** Unpaid break inside the span. */
  breakMinutes?: number;
}

export interface Segment {
  date: string;
  dayType: DayType;
  band: BandCode | null;
  startMinutes: number;
  endMinutes: number;
  minutes: number;
}

export type PayLineCode =
  | "ordinary"
  | "saturday"
  | "sunday"
  | "public_holiday"
  | "evening"
  | "night"
  | "overtime_first"
  | "overtime_later"
  | "overtime_sunday"
  | "overtime_public_holiday"
  | "split_shift"
  | "overtime_meal";

export interface PayLine {
  code: PayLineCode;
  label: string;
  /** Minutes paid on this line; 0 for allowances. */
  minutes: number;
  /** Multiplier applied to the base rate; null for loadings and allowances. */
  multiplier: number | null;
  amountCents: number;
}

export interface PayBreakdown {
  lines: PayLine[];
  /** Paid minutes: worked time less unpaid breaks, after minimum engagement. */
  totalMinutes: number;
  ordinaryMinutes: number;
  overtimeMinutes: number;
  allowanceCents: number;
  grossCents: number;
}

export interface PayInput {
  award: AwardCode;
  employmentType: EmploymentType;
  baseRateCents: number;
  entries: WorkedSpan[];
  /** Venue-local dates that are public holidays. */
  holidays?: Iterable<string>;
  /** First day of the venue's week, 0 for Sunday. Weekly overtime resets on it. */
  weekStartsOn?: number;
  /** Agreed weekly minutes for a part-time employee; overtime starts past them. */
  contractedWeeklyMinutes?: number | null;
}

// ---------------------------------------------------------------------------
// Award tables
// ---------------------------------------------------------------------------

const HOUR = 60;
const DAY = 24 * HOUR;
const STANDARD_WEEK = 38 * HOUR;

const WEEKDAYS_ONLY: DayType[] = ["weekday"];
const EVERY_DAY_BUT_HOLIDAYS: DayType[] = ["weekday", "saturday", "sunday"];

const hospitality: Award = {
  code: "hospitality",
  name: "Hospitality (General)",
  summary: "Cafés, bars, hotels and pubs. Evening and night loadings on weekdays.",
  dayRates: {
    full_time: { weekday: 1, saturday: 1.25, sunday: 1.5, public_holiday: 2.25 },
    part_time: { weekday: 1, saturday: 1.25, sunday: 1.5, public_holiday: 2.25 },
    casual: { weekday: 1.25, saturday: 1.5, sunday: 1.75, public_holiday: 2.5 },
  },
  bands: [
    {
      code: "evening",
      label: "Evening (7pm to midnight)",
      from: 19 * HOUR,
      to: DAY,
      days: WEEKDAYS_ONLY,
      loading: { kind: "flat", centsPerHour: 262 },
    },
    {
      code: "night",
      label: "Night (midnight to 7am)",
      from: 0,
      to: 7 * HOUR,
      days: WEEKDAYS_ONLY,
      loading: { kind: "flat", centsPerHour: 393 },
    },
  ],
  overtime: {
    dailyMinutes: 10 * HOUR,
    weeklyMinutes: STANDARD_WEEK,
    firstTierMinutes: 2 * HOUR,
    rates: {
      full_time: { first: 1.5, later: 2, sunday: 2, public_holiday: 2.5 },
      part_time: { first: 1.5, later: 2, sunday: 2, public_holiday: 2.5 },
      casual: { first: 1.75, later: 2.25, sunday: 2.25, public_holiday: 2.75 },
    },
  },
  minimumEngagement: { full_time: 0, part_time: 3 * HOUR, casual: 2 * HOUR },
  breaks: { unpaidAfterMinutes: 5 * HOUR, unpaidMinutes: 30, secondAfterMinutes: 10 * HOUR },
  allowances: {
    splitShiftCents: 319,
    splitShiftGapMinutes: 2 * HOUR,
    overtimeMealCents: 1562,
    overtimeMealAfterMinutes: 2 * HOUR,
  },
};

const restaurant: Award = {
  code: "restaurant",
  name: "Restaurant",
  summary: "Restaurants and catering. Late loading from 10pm, casual Sunday at the Saturday rate.",
  dayRates: {
    full_time: { weekday: 1, saturday: 1.25, sunday: 1.5, public_holiday: 2.25 },
    part_time: { weekday: 1, saturday: 1.25, sunday: 1.5, public_holiday: 2.25 },
    casual: { weekday: 1.25, saturday: 1.5, sunday: 1.5, public_holiday: 2.5 },
  },
  bands: [
    {
      code: "evening",
      label: "Late (10pm to midnight)",
      from: 22 * HOUR,
      to: DAY,
      days: WEEKDAYS_ONLY,
      loading: { kind: "flat", centsPerHour: 281 },
    },
    {
      code: "night",
      label: "Night (midnight to 6am)",
      from: 0,
      to: 6 * HOUR,
      days: WEEKDAYS_ONLY,
      loading: { kind: "flat", centsPerHour: 421 },
    },
  ],
  overtime: {
    dailyMinutes: 11 * HOUR + 30,
    weeklyMinutes: STANDARD_WEEK,
    firstTierMinutes: 2 * HOUR,
    rates: {
      full_time: { first: 1.5, later: 2, sunday: 2, public_holiday: 2.5 },
      part_time: { first: 1.5, later: 2, sunday: 2, public_holiday: 2.5 },
      casual: { first: 1.75, later: 2.25, sunday: 2.25, public_holiday: 2.75 },
    },
  },
  minimumEngagement: { full_time: 0, part_time: 3 * HOUR, casual: 2 * HOUR },
  breaks: { unpaidAfterMinutes: 5 * HOUR, unpaidMinutes: 30, secondAfterMinutes: 10 * HOUR },
  allowances: {
    splitShiftCents: 502,
    splitShiftGapMinutes: 2 * HOUR,
    overtimeMealCents: 1562,
    overtimeMealAfterMinutes: 2 * HOUR,
  },
};

const fastFood: Award = {
  code: "fast_food",
  name: "Fast Food",
  summary: "Takeaway and counter service. Percentage loadings after 10pm on every day but holidays.",
  dayRates: {
    full_time: { weekday: 1, saturday: 1.25, sunday: 1.25, public_holiday: 2.25 },
    part_time: { weekday: 1, saturday: 1.25, sunday: 1.25, public_holiday: 2.25 },
    casual: { weekday: 1.25, saturday: 1.5, sunday: 1.5, public_holiday: 2.5 },
  },
  bands: [
    {
      code: "evening",
      label: "Late (10pm to midnight)",
      from: 22 * HOUR,
      to: DAY,
      days: EVERY_DAY_BUT_HOLIDAYS,
      loading: { kind: "percent", fraction: 0.1 },
    },
    {
      code: "night",
      label: "Night (midnight to 6am)",
      from: 0,
      to: 6 * HOUR,
      days: EVERY_DAY_BUT_HOLIDAYS,
      loading: { kind: "percent", fraction: 0.15 },
    },
  ],
  overtime: {
    dailyMinutes: 11 * HOUR,
    weeklyMinutes: STANDARD_WEEK,
    firstTierMinutes: 2 * HOUR,
    rates: {
      full_time: { first: 1.5, later: 2, sunday: 2, public_holiday: 2.5 },
      part_time: { first: 1.5, later: 2, sunday: 2, public_holiday: 2.5 },
      casual: { first: 1.75, later: 2.25, sunday: 2.25, public_holiday: 2.75 },
    },
  },
  minimumEngagement: { full_time: 0, part_time: 3 * HOUR, casual: 3 * HOUR },
  breaks: { unpaidAfterMinutes: 5 * HOUR, unpaidMinutes: 30, secondAfterMinutes: 9 * HOUR },
  allowances: {
    splitShiftCents: 0,
    splitShiftGapMinutes: 2 * HOUR,
    overtimeMealCents: 1562,
    overtimeMealAfterMinutes: 2 * HOUR,
  },
};

/** For venues that pay a flat agreed rate: every hour at the base rate. */
const none: Award = {
  code: "none",
  name: "No award (flat rate)",
  summary: "Every hour is paid at the base rate. No penalties, loadings or overtime.",
  dayRates: {
    full_time: { weekday: 1, saturday: 1, sunday: 1, public_holiday: 1 },
    part_time: { weekday: 1, saturday: 1, sunday: 1, public_holiday: 1 },
    casual: { weekday: 1, saturday: 1, sunday: 1, public_holiday: 1 },
  },
  bands: [],
  overtime: null,
  minimumEngagement: { full_time: 0, part_time: 0, casual: 0 },
  breaks: { unpaidAfterMinutes: 5 * HOUR, unpaidMinutes: 30, secondAfterMinutes: null },
  allowances: {
    splitShiftCents: 0,
    splitShiftGapMinutes: 2 * HOUR,
    overtimeMealCents: 0,
    overtimeMealAfterMinutes: 2 * HOUR,
  },
};

export const AWARDS: Record<AwardCode, Award> = {
  hospitality,
  restaurant,
  fast_food: fastFood,
  none,
};

export const AWARD_CODES = Object.keys(AWARDS) as AwardCode[];

export function getAward(code: AwardCode): Award {
  return AWARDS[code];
}

/** Awards as options for a select, in display order. */
export function awardOptions(): { code: AwardCode; name: string; summary: string }[] {
  return AWARD_CODES.map((code) => ({
    code,
    name: AWARDS[code].name,
    summary: AWARDS[code].summary,
  }));
}

// ---------------------------------------------------------------------------
// Labels
// ---------------------------------------------------------------------------

const DAY_LINE: Record<DayType, PayLineCode> = {
  weekday: "ordinary",
  saturday: "saturday",
  sunday: "sunday",
  public_holiday: "public_holiday",
};

const LINE_LABELS: Record<PayLineCode, string> = {
  ordinary: "Ordinary hours",
  saturday: "Saturday",
  sunday: "Sunday",
  public_holiday: "Public holiday",
  evening: "Evening loading",
  night: "Night loading",
  overtime_first: "Overtime (first tier)",
  overtime_later: "Overtime (second tier)",
  overtime_sunday: "Overtime (Sunday)",
  overtime_public_holiday: "Overtime (public holiday)",
  split_shift: "Split shift allowance",
  overtime_meal: "Overtime meal allowance",
};

/** The order lines appear in on a payslip-style breakdown. */
const LINE_ORDER: PayLineCode[] = [
  "ordinary",
  "saturday",
  "sunday",
  "public_holiday",
  "evening",
  "night",
  "overtime_first",
  "overtime_later",
  "overtime_sunday",
  "overtime_public_holiday",
  "split_shift",
  "overtime_meal",
];

export function lineLabel(code: PayLineCode): string {
  return LINE_LABELS[code];
}

export function dayTypeLabel(dayType: DayType): string {
  switch (dayType) {
    case "weekday":
      return "Monday to Friday";
    case "saturday":
      return "Saturday";
    case "sunday":
      return "Sunday";
    case "public_holiday":
      return "Public holiday";
  }
}

export function employmentLabel(type: EmploymentType): string {
  switch (type) {
    case "full_time":
      return "Full-time";
    case "part_time":
      return "Part-time";
    case "casual":
      return "Casual";
  }
}

// ---------------------------------------------------------------------------
// Days and bands
// ---------------------------------------------------------------------------

/** The kind of day a venue-local date is. A holiday wins over the weekend. */
export function dayTypeOf(date: string, holidays: ReadonlySet<string>): DayType {
  if (holidays.has(date)) return "public_holiday";
  const weekday = weekdayOf(date);
  if (weekday === 6) return "saturday";
  if (weekday === 0) return "sunday";
  return "weekday";
}

/** Multiplier on the base rate for ordinary time on a kind of day. */
export function dayLoading(code: AwardCode, type: EmploymentType, dayType: DayType): number {
  return AWARDS[code].dayRates[type][dayType];
}

/** The band covering a minute of the day on a kind of day, if any. */
export function bandAt(award: Award, dayType: DayType, minute: number): TimeBand | null {
  for (const band of award.bands) {
    if (band.days.includes(dayType) && minute >= band.from && minute < band.to) {
      return band;
    }
  }
  return null;
}

/** Extra cents for `minutes` of ordinary time inside a band. Unrounded. */
export function bandLoadingCents(band: TimeBand, minutes: number, baseRateCents: number): number {
  if (band.loading.kind === "flat") {
    return (minutes * band.loading.centsPerHour) / HOUR;
  }
  return (minutes * baseRateCents * band.loading.fraction) / HOUR;
}

// ---------------------------------------------------------------------------
// Breaks and minimum engagement
// ---------------------------------------------------------------------------

/** Unpaid break an entry of this length calls for under the award. */
export function requiredBreakMinutes(code: AwardCode, spanMinutes: number): number {
  const { breaks } = AWARDS[code];
  if (spanMinutes <= breaks.unpaidAfterMinutes) return 0;
  if (breaks.secondAfterMinutes !== null && spanMinutes > breaks.secondAfterMinutes) {
    return breaks.unpaidMinutes * 2;
  }
  return breaks.unpaidMinutes;
}

/** Paid length of a span: wall-clock length less the unpaid break. */
export function paidMinutes(span: WorkedSpan): number {
  return Math.max(0, span.endMinutes - span.startMinutes - (span.breakMinutes ?? 0));
}

/**
 * Applies the award's minimum engagement. An entry shorter than the minimum
 * is paid as though it ran to the minimum, so its end is moved out.
 */
export function applyMinimumEngagement(
  span: WorkedSpan,
  award: Award,
  type: EmploymentType,
): WorkedSpan {
  const minimum = award.minimumEngagement[type];
  const paid = paidMinutes(span);
  if (paid === 0 || paid >= minimum) return span;
  return { ...span, endMinutes: span.endMinutes + (minimum - paid) };
}

/**
 * Takes the unpaid break out of the middle of a span, leaving the worked time
 * either side of it. The break is centred so that it is not counted against
 * whichever loading applies at the start or the end.
 */
export function removeBreak(span: WorkedSpan): WorkedSpan[] {
  const breakMinutes = span.breakMinutes ?? 0;
  const length = span.endMinutes - span.startMinutes;
  if (breakMinutes <= 0) return [{ ...span, breakMinutes: 0 }];
  if (breakMinutes >= length) return [];
  const breakStart = span.startMinutes + Math.floor((length - breakMinutes) / 2);
  const breakEnd = breakStart + breakMinutes;
  return [
    { date: span.date, startMinutes: span.startMinutes, endMinutes: breakStart, breakMinutes: 0 },
    { date: span.date, startMinutes: breakEnd, endMinutes: span.endMinutes, breakMinutes: 0 },
  ].filter((piece) => piece.endMinutes > piece.startMinutes);
}

// ---------------------------------------------------------------------------
// Segmentation
// ---------------------------------------------------------------------------

interface DayPiece {
  date: string;
  startMinutes: number;
  endMinutes: number;
}

/** Cuts a span at each midnight it crosses, re-basing each piece on its own date. */
export function splitAtMidnight(span: WorkedSpan): DayPiece[] {
  const pieces: DayPiece[] = [];
  let date = span.date;
  let start = span.startMinutes;
  let end = span.endMinutes;
  while (start >= DAY) {
    date = addDays(date, 1);
    start -= DAY;
    end -= DAY;
  }
  while (end > start) {
    const pieceEnd = Math.min(end, DAY);
    pieces.push({ date, startMinutes: start, endMinutes: pieceEnd });
    date = addDays(date, 1);
    start = 0;
    end -= DAY;
  }
  return pieces;
}

function splitAtBands(piece: DayPiece, dayType: DayType, award: Award): Segment[] {
  const cuts = new Set<number>([piece.startMinutes, piece.endMinutes]);
  for (const band of award.bands) {
    if (!band.days.includes(dayType)) continue;
    if (band.from > piece.startMinutes && band.from < piece.endMinutes) cuts.add(band.from);
    if (band.to > piece.startMinutes && band.to < piece.endMinutes) cuts.add(band.to);
  }
  const points = [...cuts].sort((a, b) => a - b);
  const segments: Segment[] = [];
  for (let index = 0; index < points.length - 1; index += 1) {
    const startMinutes = points[index]!;
    const endMinutes = points[index + 1]!;
    segments.push({
      date: piece.date,
      dayType,
      band: bandAt(award, dayType, startMinutes)?.code ?? null,
      startMinutes,
      endMinutes,
      minutes: endMinutes - startMinutes,
    });
  }
  return segments;
}

/**
 * Breaks worked time into runs that are each paid one way: one calendar day,
 * one kind of day, inside or outside one band. The unpaid break is taken out
 * first. Segments come back in the order they were worked.
 */
export function segmentSpan(
  span: WorkedSpan,
  award: Award,
  holidays: ReadonlySet<string>,
): Segment[] {
  const segments: Segment[] = [];
  for (const worked of removeBreak(span)) {
    for (const piece of splitAtMidnight(worked)) {
      const dayType = dayTypeOf(piece.date, holidays);
      segments.push(...splitAtBands(piece, dayType, award));
    }
  }
  return segments;
}

// ---------------------------------------------------------------------------
// Pay
// ---------------------------------------------------------------------------

class LineLedger {
  private readonly amounts = new Map<PayLineCode, { minutes: number; cents: number; multiplier: number | null }>();

  add(code: PayLineCode, minutes: number, cents: number, multiplier: number | null) {
    const line = this.amounts.get(code);
    if (line) {
      line.minutes += minutes;
      line.cents += cents;
      // A line that mixes multipliers (casual Sunday overtime, say) reports none.
      if (line.multiplier !== multiplier) line.multiplier = null;
    } else {
      this.amounts.set(code, { minutes, cents, multiplier });
    }
  }

  lines(): PayLine[] {
    const lines: PayLine[] = [];
    for (const code of LINE_ORDER) {
      const line = this.amounts.get(code);
      if (!line) continue;
      const amountCents = roundCents(line.cents);
      if (amountCents === 0 && line.minutes === 0) continue;
      lines.push({
        code,
        label: LINE_LABELS[code],
        minutes: line.minutes,
        multiplier: line.multiplier,
        amountCents,
      });
    }
    return lines;
  }
}

function compareSpans(a: WorkedSpan, b: WorkedSpan): number {
  if (a.date !== b.date) return a.date < b.date ? -1 : 1;
  return a.startMinutes - b.startMinutes;
}

function weeklyLimit(rules: OvertimeRules, input: PayInput): number {
  if (input.employmentType === "part_time" && input.contractedWeeklyMinutes) {
    return Math.min(input.contractedWeeklyMinutes, rules.weeklyMinutes);
  }
  return rules.weeklyMinutes;
}

function overtimeLine(
  dayType: DayType,
  inFirstTier: boolean,
  rates: OvertimeRates,
): { code: PayLineCode; multiplier: number } {
  if (dayType === "public_holiday") {
    return { code: "overtime_public_holiday", multiplier: rates.public_holiday };
  }
  if (dayType === "sunday") {
    return { code: "overtime_sunday", multiplier: rates.sunday };
  }
  return inFirstTier
    ? { code: "overtime_first", multiplier: rates.first }
    : { code: "overtime_later", multiplier: rates.later };
}

/**
 * Works out pay for a set of entries for one person.
 *
 * Entries are taken in the order they were worked. Within a day and within a
 * week, time counts as ordinary until the award's limit is reached and as
 * overtime after that, so overtime is always the tail end of the work. Each
 * ordinary segment is paid at the day rate for its kind of day, plus the
 * band loading if it falls in a band. Overtime is paid at the overtime
 * multiplier alone. Allowances are added per day at the end.
 *
 * Amounts are kept unrounded while they accumulate and each line is rounded
 * to a whole cent once, so the lines always add up to the gross.
 */
export function calculatePay(input: PayInput): PayBreakdown {
  const award = AWARDS[input.award];
  const holidays = new Set(input.holidays ?? []);
  const weekStartsOn = input.weekStartsOn ?? 1;
  const base = input.baseRateCents;
  const dayRates = award.dayRates[input.employmentType];
  const ledger = new LineLedger();

  const entries = input.entries
    .map((entry) => applyMinimumEngagement(entry, award, input.employmentType))
    .filter((entry) => paidMinutes(entry) > 0)
    .sort(compareSpans);

  const ordinaryByWeek = new Map<string, number>();
  const ordinaryByDay = new Map<string, number>();
  const overtimeByDay = new Map<string, number>();
  let ordinaryMinutes = 0;
  let overtimeMinutes = 0;

  for (const entry of entries) {
    const week = weekStartFor(entry.date, weekStartsOn);

    for (const segment of segmentSpan(entry, award, holidays)) {
      let ordinaryPart = segment.minutes;

      if (award.overtime) {
        const dayRoom = award.overtime.dailyMinutes - (ordinaryByDay.get(entry.date) ?? 0);
        const weekRoom = weeklyLimit(award.overtime, input) - (ordinaryByWeek.get(week) ?? 0);
        ordinaryPart = Math.min(segment.minutes, Math.max(0, Math.min(dayRoom, weekRoom)));
      }

      if (ordinaryPart > 0) {
        const multiplier = dayRates[segment.dayType];
        ledger.add(DAY_LINE[segment.dayType], ordinaryPart, (ordinaryPart * base * multiplier) / HOUR, multiplier);

        if (segment.band) {
          const band = bandAt(award, segment.dayType, segment.startMinutes);
          if (band) {
            ledger.add(band.code, ordinaryPart, bandLoadingCents(band, ordinaryPart, base), null);
          }
        }

        ordinaryByDay.set(entry.date, (ordinaryByDay.get(entry.date) ?? 0) + ordinaryPart);
        ordinaryByWeek.set(week, (ordinaryByWeek.get(week) ?? 0) + ordinaryPart);
        ordinaryMinutes += ordinaryPart;
      }

      let overtimePart = segment.minutes - ordinaryPart;
      while (overtimePart > 0 && award.overtime) {
        const rates = award.overtime.rates[input.employmentType];
        const usedToday = overtimeByDay.get(entry.date) ?? 0;
        const firstTierLeft = Math.max(0, award.overtime.firstTierMinutes - usedToday);
        const tiered = segment.dayType === "weekday" || segment.dayType === "saturday";
        const chunk = tiered && firstTierLeft > 0 ? Math.min(overtimePart, firstTierLeft) : overtimePart;
        const line = overtimeLine(segment.dayType, firstTierLeft > 0, rates);

        ledger.add(line.code, chunk, (chunk * base * line.multiplier) / HOUR, line.multiplier);
        overtimeByDay.set(entry.date, usedToday + chunk);
        overtimeMinutes += chunk;
        overtimePart -= chunk;
      }
    }
  }

  const allowanceCents = addAllowances(ledger, award, entries, overtimeByDay);
  const lines = ledger.lines();

  return {
    lines,
    totalMinutes: ordinaryMinutes + overtimeMinutes,
    ordinaryMinutes,
    overtimeMinutes,
    allowanceCents,
    grossCents: lines.reduce((total, line) => total + line.amountCents, 0),
  };
}

function addAllowances(
  ledger: LineLedger,
  award: Award,
  entries: WorkedSpan[],
  overtimeByDay: Map<string, number>,
): number {
  const { allowances } = award;
  let total = 0;

  if (allowances.splitShiftCents > 0) {
    const byDay = new Map<string, WorkedSpan[]>();
    for (const entry of entries) {
      const list = byDay.get(entry.date);
      if (list) list.push(entry);
      else byDay.set(entry.date, [entry]);
    }
    for (const dayEntries of byDay.values()) {
      if (hasSplit(dayEntries, allowances.splitShiftGapMinutes)) {
        ledger.add("split_shift", 0, allowances.splitShiftCents, null);
        total += allowances.splitShiftCents;
      }
    }
  }

  if (allowances.overtimeMealCents > 0) {
    for (const minutes of overtimeByDay.values()) {
      if (minutes > allowances.overtimeMealAfterMinutes) {
        ledger.add("overtime_meal", 0, allowances.overtimeMealCents, null);
        total += allowances.overtimeMealCents;
      }
    }
  }

  return total;
}

/** True when two entries on one day are separated by at least `gapMinutes`. */
export function hasSplit(dayEntries: WorkedSpan[], gapMinutes: number): boolean {
  const ordered = [...dayEntries].sort(compareSpans);
  for (let index = 1; index < ordered.length; index += 1) {
    const previous = ordered[index - 1]!;
    const current = ordered[index]!;
    if (current.startMinutes - previous.endMinutes >= gapMinutes) return true;
  }
  return false;
}

// ---------------------------------------------------------------------------
// Consistency of the tables
// ---------------------------------------------------------------------------

const EMPLOYMENT_TYPES: EmploymentType[] = ["full_time", "part_time", "casual"];
const DAY_TYPES: DayType[] = ["weekday", "saturday", "sunday", "public_holiday"];

/**
 * Checks an award table for mistakes that would produce nonsense pay: rates
 * below the base, bands that overlap or run outside the day, overtime tiers
 * out of order. Returns a description of each finding; an empty list means
 * the table is sound. Run over every award by the tests.
 */
export function validateAward(award: Award): string[] {
  const findings: string[] = [];

  for (const type of EMPLOYMENT_TYPES) {
    const rates = award.dayRates[type];
    for (const dayType of DAY_TYPES) {
      if (rates[dayType] < 1) {
        findings.push(`${type} ${dayType} rate is below the base rate`);
      }
    }
    if (rates.public_holiday < rates.sunday || rates.public_holiday < rates.saturday) {
      findings.push(`${type} public holiday rate is below a weekend rate`);
    }
    if (award.minimumEngagement[type] < 0 || award.minimumEngagement[type] > 4 * HOUR) {
      findings.push(`${type} minimum engagement is outside 0 to 4 hours`);
    }
  }

  for (const dayType of DAY_TYPES) {
    if (award.dayRates.casual[dayType] < award.dayRates.full_time[dayType]) {
      findings.push(`casual ${dayType} rate is below the permanent rate`);
    }
  }

  for (const band of award.bands) {
    if (band.from < 0 || band.to > DAY || band.from >= band.to) {
      findings.push(`${band.code} band does not fit inside a day`);
    }
    if (band.days.length === 0) {
      findings.push(`${band.code} band applies on no days`);
    }
    if (band.loading.kind === "flat" && band.loading.centsPerHour <= 0) {
      findings.push(`${band.code} band has no loading`);
    }
    if (band.loading.kind === "percent" && (band.loading.fraction <= 0 || band.loading.fraction > 1)) {
      findings.push(`${band.code} band loading is outside 0 to 100%`);
    }
  }

  for (let a = 0; a < award.bands.length; a += 1) {
    for (let b = a + 1; b < award.bands.length; b += 1) {
      const first = award.bands[a]!;
      const second = award.bands[b]!;
      const shareDay = first.days.some((day) => second.days.includes(day));
      if (shareDay && first.from < second.to && second.from < first.to) {
        findings.push(`${first.code} and ${second.code} bands overlap`);
      }
    }
  }

  if (award.overtime) {
    const rules = award.overtime;
    if (rules.dailyMinutes <= 0 || rules.dailyMinutes > 12 * HOUR) {
      findings.push("daily overtime limit is outside 0 to 12 hours");
    }
    if (rules.weeklyMinutes < rules.dailyMinutes) {
      findings.push("weekly overtime limit is below the daily limit");
    }
    for (const type of EMPLOYMENT_TYPES) {
      const rates = rules.rates[type];
      if (rates.first < award.dayRates[type].weekday) {
        findings.push(`${type} overtime is paid below ordinary time`);
      }
      if (rates.later < rates.first) {
        findings.push(`${type} second overtime tier is below the first`);
      }
      if (rates.sunday < rates.first || rates.public_holiday < rates.sunday) {
        findings.push(`${type} Sunday and holiday overtime are out of order`);
      }
    }
  }

  if (award.breaks.secondAfterMinutes !== null && award.breaks.secondAfterMinutes <= award.breaks.unpaidAfterMinutes) {
    findings.push("second break falls due before the first");
  }
  if (award.allowances.splitShiftCents < 0 || award.allowances.overtimeMealCents < 0) {
    findings.push("an allowance is negative");
  }

  return findings;
}
