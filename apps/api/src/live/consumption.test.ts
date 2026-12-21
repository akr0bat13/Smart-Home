import { expect, it } from 'vitest';
import { bangkokDay, consumption } from './consumption.js';

const T = (iso: string) => Date.parse(iso); // Bangkok = UTC+7
it('uses Bangkok days, not UTC', () => { expect(bangkokDay(T('2026-12-20T17:30:00Z'))).toBe('2026-12-21'); });

it('counter differences: exact within a day, unattributed across midnight, zero proves nothing used, reset skipped', () => {
  const c = consumption([
    { at: T('2026-12-20T02:00:00Z'), total: 100 },  // 09:00 BKK
    { at: T('2026-12-20T09:00:00Z'), total: 175.2 }, // 16:00 BKK same day: +75.2 L
    { at: T('2026-12-21T01:00:00Z'), total: 175.2 }, // next day 08:00, nothing used overnight
    { at: T('2026-12-21T03:00:00Z'), total: 180 },
    { at: T('2026-12-21T10:00:00Z'), total: 5 },     // reset / battery change: not counted
    { at: T('2026-12-22T03:00:00Z'), total: 9 },     // crosses midnight with water used: unattributed
  ]);
  expect(c.days.find((d) => d.day === '2026-12-20')).toMatchObject({ liters: 75.2, complete: false });
  expect(c.days.find((d) => d.day === '2026-12-21')).toMatchObject({ liters: 4.8, complete: true });
  expect(c.resets).toBe(1);
  expect(c.unattributed).toEqual([expect.objectContaining({ liters: 4 })]);
});
