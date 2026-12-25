import { describe, expect, it } from 'vitest';
import { toCsv } from './csv';

describe('toCsv', () => {
  it('writes a header row and one line per record', () => {
    expect(toCsv(['product_id', 'quantity'], [[1, 12], [2, 0]])).toBe('product_id,quantity\r\n1,12\r\n2,0\r\n');
  });

  it('quotes cells that contain commas, quotes or line breaks', () => {
    expect(toCsv(['note'], [['Shelf 3, back'], ['12" plate'], ['two\nlines']])).toBe(
      'note\r\n"Shelf 3, back"\r\n"12"" plate"\r\n"two\nlines"\r\n',
    );
  });

  it('leaves empty cells for null and undefined', () => {
    expect(toCsv(['a', 'b', 'c'], [[null, undefined, 'x']])).toBe('a,b,c\r\n,,x\r\n');
  });
});
