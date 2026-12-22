import { describe, expect, it } from 'vitest';
import type { Device } from '@smart-home/shared';
import { translate } from '../../shared/i18n';
import { plural } from '../../shared/lib/format';
import { kindOf, openKey } from './sensorKind';

const dev = (state: object) => ({ state } as unknown as Device);
const n = (base: string, k: number) => translate('ru', `${base}.${plural('ru', k, ['one', 'few', 'many'])}`, { n: k });

describe('sensor kind', () => {
  it('is never guessed: unset or unknown means "not set"', () => {
    expect(kindOf(dev({}))).toBe('unassigned');
    expect(kindOf(dev({ userKind: 'garage' }))).toBe('unassigned');
    expect(kindOf(dev({ userKind: 'window' }))).toBe('window');
  });
  it('uses the right gender for door, window and unassigned', () => {
    expect(translate('ru', openKey('door', true))).toBe('Открыта');
    expect(translate('ru', openKey('window', true))).toBe('Открыто');
    expect(translate('ru', openKey('window', false))).toBe('Закрыто');
    expect(translate('ru', openKey('unassigned', false))).toBe('Закрыто');
  });
  it('declines counts in Russian', () => {
    expect([1, 2, 5, 11, 21, 22].map((k) => n('sec.open.door', k))).toEqual(['1 дверь открыта', '2 двери открыты', '5 дверей открыто', '11 дверей открыто', '21 дверь открыта', '22 двери открыты']);
    expect([1, 2, 5].map((k) => n('sec.open.window', k))).toEqual(['1 окно открыто', '2 окна открыты', '5 окон открыто']);
    expect([1, 2, 5].map((k) => n('sec.n.unassigned', k))).toEqual(['1 датчик', '2 датчика', '5 датчиков']);
    expect(translate('ru', 'sec.openMixed', { list: `${n('sec.n.door', 1)}, ${n('sec.n.window', 2)}` })).toBe('Открыто: 1 дверь, 2 окна');
  });
});
