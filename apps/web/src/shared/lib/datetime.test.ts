import { expect, it } from 'vitest';
import { isoToLocalInput, localInputToIso } from './datetime';

it('an instant survives open → save unchanged in any browser time zone', () => {
  const iso = '2026-12-28T05:30:00.000Z';
  expect(localInputToIso(isoToLocalInput(iso))).toBe(iso);
  expect(isoToLocalInput(null)).toBe(''); expect(localInputToIso('')).toBeNull(); expect(isoToLocalInput('garbage')).toBe('');
});
