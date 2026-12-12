import { describe, expect, it } from 'vitest';
import { feedFilter, readSettings } from './settings';

describe('Bunnybots Alliance admin toggle', () => {
  it('is on by default and can be turned off', () => {
    expect(readSettings([]).bunnybotsFeed).toBe(true);
    expect(readSettings([{ key: 'bunnybots_feed', value: false } as never]).bunnybotsFeed).toBe(false);
  });
  it('off hides only feed rows; manual results stay', () => {
    const rows = [{ key: 'Q1', source: 'api' }, { key: 'Q2', source: 'manual' }];
    expect(feedFilter(rows, true)).toHaveLength(2);
    expect(feedFilter(rows, false).map((r) => r.key)).toEqual(['Q2']);
  });
});
