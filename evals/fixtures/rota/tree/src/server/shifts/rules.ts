import { MIN_REST_MINUTES } from "@/lib/constants";
import { formatDate, formatDuration, formatSpan } from "@/lib/format";
import { intervalsOverlap, minutesBetween, spanToInterval, type LocalSpan } from "@/lib/time";

/** The parts of a shift the scheduling rules look at. */
export interface RuleShift extends LocalSpan {
  id?: string;
  memberId: string | null;
}

export type Violation =
  | { rule: "overlap"; with: RuleShift }
  | { rule: "rest"; with: RuleShift; restMinutes: number };

/**
 * Shifts of the same person that the candidate overlaps. Two shifts overlap
 * when they share any time; one that starts at the minute another ends does
 * not, so a split day of 9 to 1 and 1 to 5 is allowed.
 */
export function findOverlaps(candidate: RuleShift, others: RuleShift[], timeZone: string): RuleShift[] {
  if (!candidate.memberId) return [];
  const interval = spanToInterval(candidate, timeZone);
  return others.filter(
    (other) =>
      other.memberId === candidate.memberId &&
      other.id !== candidate.id &&
      intervalsOverlap(interval, spanToInterval(other, timeZone)),
  );
}

/**
 * Shifts of the same person on another day that start or end within the
 * minimum rest of the candidate. Rest is measured in elapsed time between the
 * end of one shift and the start of the next. Two shifts that start on the
 * same date are one working day (a split shift) and are not compared.
 */
export function findRestBreaches(
  candidate: RuleShift,
  others: RuleShift[],
  timeZone: string,
  minimumRest: number = MIN_REST_MINUTES,
): { shift: RuleShift; restMinutes: number }[] {
  if (!candidate.memberId) return [];
  const interval = spanToInterval(candidate, timeZone);
  const breaches: { shift: RuleShift; restMinutes: number }[] = [];

  for (const other of others) {
    if (other.memberId !== candidate.memberId || other.id === candidate.id) continue;
    if (other.date === candidate.date) continue;
    const otherInterval = spanToInterval(other, timeZone);
    if (intervalsOverlap(interval, otherInterval)) continue;

    const rest =
      otherInterval.end <= interval.start
        ? minutesBetween(otherInterval.end, interval.start)
        : minutesBetween(interval.end, otherInterval.start);
    if (rest > 0 && rest < minimumRest) {
      breaches.push({ shift: other, restMinutes: rest });
    }
  }
  return breaches;
}

/**
 * Runs every scheduling rule for a shift about to be saved against the same
 * person's other shifts. An open shift (no member) passes everything.
 */
export function checkShift(candidate: RuleShift, others: RuleShift[], timeZone: string): Violation[] {
  const violations: Violation[] = [];
  for (const other of findOverlaps(candidate, others, timeZone)) {
    violations.push({ rule: "overlap", with: other });
  }
  for (const breach of findRestBreaches(candidate, others, timeZone)) {
    violations.push({ rule: "rest", with: breach.shift, restMinutes: breach.restMinutes });
  }
  return violations;
}

/** A sentence for the person editing the rota. */
export function describeViolation(violation: Violation): string {
  const other = `${formatDate(violation.with.date)} ${formatSpan(violation.with.startMinutes, violation.with.endMinutes)}`;
  if (violation.rule === "overlap") {
    return `Overlaps their shift on ${other}.`;
  }
  return `Only ${formatDuration(violation.restMinutes)} of rest from their shift on ${other}; the minimum is ${formatDuration(MIN_REST_MINUTES)}.`;
}
