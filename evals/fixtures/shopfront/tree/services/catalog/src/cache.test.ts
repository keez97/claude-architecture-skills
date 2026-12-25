import { describe, expect, it } from 'vitest';
import { TtlCache } from './cache';

describe('TtlCache', () => {
  it('returns a value until its lifetime has passed', () => {
    let now = 1_000;
    const cache = new TtlCache(500, () => now);
    cache.set('a', 1);
    now += 499;
    expect(cache.get('a')).toBe(1);
    now += 1;
    expect(cache.get('a')).toBeUndefined();
  });

  it('loads once for callers that ask at the same time', async () => {
    const cache = new TtlCache(500);
    let loads = 0;
    const load = async () => {
      loads += 1;
      return 'value';
    };
    const results = await Promise.all([cache.getOrLoad('k', load), cache.getOrLoad('k', load)]);
    expect(results).toEqual(['value', 'value']);
    expect(loads).toBe(1);
  });

  it('clears entries by prefix', () => {
    const cache = new TtlCache(500);
    cache.set('products:list:1', []);
    cache.set('categories:list', []);
    cache.invalidate('products:');
    expect(cache.get('products:list:1')).toBeUndefined();
    expect(cache.get('categories:list')).toEqual([]);
  });
});
