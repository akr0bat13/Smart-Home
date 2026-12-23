import { expect, it } from 'vitest';
import { programHint, programLabel } from './washerPrograms';

it('shows Russian program names, keeps unknown ones as reported, and invents no hints', () => {
  expect(programLabel('Smart')).toBe('Умная стирка');
  expect(programLabel('Rinse & Spin')).toBe('Полоскание и отжим');
  expect(programLabel('Something New')).toBe('Something New');
  expect(programLabel(null)).toBeNull();
  expect(programHint('Smart')).toMatch(/повседневной/);
  expect(programHint('Cotton')).toBeNull();
  expect(programHint('Something New')).toBeNull();
});
