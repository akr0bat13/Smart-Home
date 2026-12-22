import { describe, expect, it } from 'vitest';
import { cycleLiters, elapsed } from './cycle';

describe('cycle', () => {
  it('uses the counter difference only when provable', () => {
    expect(cycleLiters(132.4, 100)).toBe(32.4);
    expect(cycleLiters(100, 100)).toBe(0);
    expect(cycleLiters(90, 100)).toBeNull(); // counter reset
    expect(cycleLiters(100, null)).toBeNull(); // no start reading
    expect(cycleLiters(undefined, 1)).toBeNull();
  });
  it('formats elapsed time and hides an unknown start', () => {
    expect(elapsed(0, 1000, true)).toBeNull();
    expect(elapsed(1000, 1000 + 335_000, true)).toBe('5 мин 35 с');
    expect(elapsed(1000, 500, false)).toBeNull();
  });
});
