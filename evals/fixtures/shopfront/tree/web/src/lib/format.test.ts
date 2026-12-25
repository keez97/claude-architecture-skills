import { describe, expect, it } from 'vitest';
import { formatMoney, formatOrderNumber, parseOrderNumber, plural, titleCase } from './format';

describe('formatMoney', () => {
  it('formats cents as euro', () => {
    expect(formatMoney(3800)).toBe('€38.00');
    expect(formatMoney(595)).toBe('€5.95');
  });

  it('groups thousands', () => {
    expect(formatMoney(129_900)).toBe('€1,299.00');
  });
});

describe('order numbers', () => {
  it('pads the id to six digits', () => {
    expect(formatOrderNumber(123)).toBe('TK-000123');
  });

  it('reads a number with or without the prefix', () => {
    expect(parseOrderNumber('TK-000123')).toBe(123);
    expect(parseOrderNumber(' tk000123 ')).toBe(123);
    expect(parseOrderNumber('4521')).toBe(4521);
  });

  it('rejects anything that is not an order number', () => {
    expect(parseOrderNumber('my order')).toBeNull();
    expect(parseOrderNumber('')).toBeNull();
  });
});

describe('plural', () => {
  it('uses the singular for one', () => {
    expect(plural(1, 'item')).toBe('1 item');
    expect(plural(3, 'item')).toBe('3 items');
  });

  it('accepts an irregular plural', () => {
    expect(plural(2, 'box', 'boxes')).toBe('2 boxes');
  });
});

describe('titleCase', () => {
  it('capitalises each word', () => {
    expect(titleCase('paid')).toBe('Paid');
    expect(titleCase('out_for_delivery')).toBe('Out For Delivery');
  });
});
