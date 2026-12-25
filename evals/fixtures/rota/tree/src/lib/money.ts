/** Money is integer cents everywhere; these helpers are the only place it becomes text. */

const formatter = new Intl.NumberFormat("en-AU", {
  style: "currency",
  currency: "AUD",
  minimumFractionDigits: 2,
});

export function formatMoney(cents: number): string {
  return formatter.format(cents / 100);
}

/** "$27.50/h" */
export function formatRate(cents: number): string {
  return `${formatMoney(cents)}/h`;
}

/**
 * Reads an amount typed by a person: "27.5", "$27.50", "1,250". Returns cents,
 * or null when the text is not an amount or has more than two decimal places.
 */
export function parseMoney(text: string): number | null {
  const cleaned = text.replace(/[$,\s]/g, "");
  if (!/^\d+(\.\d{1,2})?$/.test(cleaned)) return null;
  const [dollars = "0", fraction = ""] = cleaned.split(".");
  return Number(dollars) * 100 + Number(fraction.padEnd(2, "0"));
}

/** Rounds half away from zero to a whole cent. */
export function roundCents(amount: number): number {
  return Math.sign(amount) * Math.round(Math.abs(amount));
}

/** Pay for a number of minutes at an hourly rate, in cents. */
export function payForMinutes(minutes: number, hourlyRateCents: number, multiplier = 1): number {
  return roundCents((minutes * hourlyRateCents * multiplier) / 60);
}

export function sumCents(values: Iterable<number>): number {
  let total = 0;
  for (const value of values) total += value;
  return total;
}

/** Decimal hours to two places, as payroll systems expect them: 450 minutes is 7.5. */
export function minutesToHours(minutes: number): number {
  return Math.round((minutes / 60) * 100) / 100;
}
