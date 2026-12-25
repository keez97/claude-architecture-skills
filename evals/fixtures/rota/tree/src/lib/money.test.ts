import { describe, expect, it } from "vitest";

import {
  formatMoney,
  formatRate,
  minutesToHours,
  parseMoney,
  payForMinutes,
  roundCents,
  sumCents,
} from "./money";

describe("formatMoney", () => {
  it("formats cents as dollars", () => {
    expect(formatMoney(2750)).toBe("$27.50");
    expect(formatMoney(0)).toBe("$0.00");
    expect(formatMoney(123456)).toBe("$1,234.56");
  });

  it("formats an hourly rate", () => {
    expect(formatRate(3105)).toBe("$31.05/h");
  });
});

describe("parseMoney", () => {
  it("reads plain and decorated amounts", () => {
    expect(parseMoney("27.5")).toBe(2750);
    expect(parseMoney("$27.50")).toBe(2750);
    expect(parseMoney("1,250")).toBe(125000);
    expect(parseMoney(" 30 ")).toBe(3000);
  });

  it("rejects text that is not an amount", () => {
    expect(parseMoney("")).toBeNull();
    expect(parseMoney("abc")).toBeNull();
    expect(parseMoney("-5")).toBeNull();
    expect(parseMoney("27.505")).toBeNull();
    expect(parseMoney("27.")).toBeNull();
  });

  it("does not pick up floating point noise", () => {
    expect(parseMoney("19.99")).toBe(1999);
    expect(parseMoney("0.07")).toBe(7);
  });
});

describe("pay arithmetic", () => {
  it("rounds half a cent away from zero", () => {
    expect(roundCents(10.5)).toBe(11);
    expect(roundCents(10.49)).toBe(10);
    expect(roundCents(-10.5)).toBe(-11);
  });

  it("pays minutes at an hourly rate", () => {
    expect(payForMinutes(60, 2750)).toBe(2750);
    expect(payForMinutes(450, 2750)).toBe(20625);
    expect(payForMinutes(20, 2750)).toBe(917);
  });

  it("applies a multiplier", () => {
    expect(payForMinutes(60, 2750, 1.5)).toBe(4125);
    expect(payForMinutes(60, 2750, 2.25)).toBe(6188);
  });

  it("adds up", () => {
    expect(sumCents([100, 250, 1])).toBe(351);
    expect(sumCents([])).toBe(0);
  });

  it("gives decimal hours to two places", () => {
    expect(minutesToHours(450)).toBe(7.5);
    expect(minutesToHours(20)).toBe(0.33);
    expect(minutesToHours(0)).toBe(0);
  });
});
