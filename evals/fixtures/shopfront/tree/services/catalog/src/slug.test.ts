import { describe, expect, it } from 'vitest';
import { slugify, uniqueSlug } from './slug';

describe('slugify', () => {
  it('lower-cases and hyphenates', () => {
    expect(slugify('Stoneware Mixing Bowl')).toBe('stoneware-mixing-bowl');
  });

  it('strips accents and punctuation', () => {
    expect(slugify('Crème brûlée dish, 12cm!')).toBe('creme-brulee-dish-12cm');
  });

  it('spells out ampersands', () => {
    expect(slugify('Salt & Pepper Mills')).toBe('salt-and-pepper-mills');
  });
});

describe('uniqueSlug', () => {
  it('returns the plain slug when it is free', async () => {
    await expect(uniqueSlug('Water Carafe', async () => false)).resolves.toBe('water-carafe');
  });

  it('adds a numeric suffix until the slug is free', async () => {
    const taken = new Set(['water-carafe', 'water-carafe-2']);
    await expect(uniqueSlug('Water Carafe', async (slug) => taken.has(slug))).resolves.toBe('water-carafe-3');
  });
});
