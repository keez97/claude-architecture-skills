import { describe, expect, it } from 'vitest';
import { canMove } from './types';

describe('canMove', () => {
  it('lets a paid order be shipped or cancelled', () => {
    expect(canMove('paid', 'shipped')).toBe(true);
    expect(canMove('paid', 'cancelled')).toBe(true);
  });

  it('only lets a shipped order be refunded', () => {
    expect(canMove('shipped', 'refunded')).toBe(true);
    expect(canMove('shipped', 'cancelled')).toBe(false);
  });

  it('treats cancelled and refunded as final', () => {
    expect(canMove('cancelled', 'paid')).toBe(false);
    expect(canMove('refunded', 'shipped')).toBe(false);
  });
});
