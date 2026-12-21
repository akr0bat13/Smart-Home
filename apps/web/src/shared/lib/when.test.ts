import { describe, expect, it } from 'vitest';
import { dayLabel, upcoming } from './when';

const t = (k: string) => k;
describe('when', () => {
  const now = Date.parse('2026-12-21T07:00:00Z'); // 14:00 in Bangkok
  it('labels days by the Asia/Bangkok calendar', () => {
    expect(dayLabel('2026-12-21T09:18:00Z', 'ru', t, now)).toBe('home.today'); // 16:18 today
    expect(dayLabel('2026-12-21T23:53:00Z', 'ru', t, now)).toBe('home.tomorrow'); // 06:53 tomorrow, still 21 Dec in UTC
  });
  it('drops past runs and sorts by instant', () => {
    const l = upcoming([{ next: '2026-12-22T01:00:00Z' }, { next: '2026-12-21T06:00:00Z' }, { next: '2026-12-21T09:00:00+00:00' }], now);
    expect(l.map((x) => x.next)).toEqual(['2026-12-21T09:00:00+00:00', '2026-12-22T01:00:00Z']);
  });
});
