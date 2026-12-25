import { describe, expect, it } from 'vitest';
import { likePattern, looksLikeSku, searchTerms } from './search';

describe('searchTerms', () => {
  it('splits on spaces and punctuation and drops short terms', () => {
    expect(searchTerms('Linen  tea-towel, a pair')).toEqual(['linen', 'tea-towel', 'pair']);
  });

  it('removes repeated terms', () => {
    expect(searchTerms('bowl Bowl BOWL')).toEqual(['bowl']);
  });
});

describe('likePattern', () => {
  it('escapes wildcards', () => {
    expect(likePattern('100%_wool')).toBe('%100\\%\\_wool%');
  });
});

describe('looksLikeSku', () => {
  it('recognises a full SKU', () => {
    expect(looksLikeSku(' tab-0201 ')).toBe(true);
    expect(looksLikeSku('table')).toBe(false);
  });
});
