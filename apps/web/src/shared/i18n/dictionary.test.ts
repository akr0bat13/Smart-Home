import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { rows } from './dictionary';

const files = (dir: string): string[] =>
  readdirSync(dir).flatMap((f) => {
    const p = path.join(dir, f);
    return statSync(p).isDirectory() ? files(p) : /\.tsx?$/.test(f) && !f.includes('test') && !f.includes('dictionary') ? [p] : [];
  });

describe('i18n dictionary', () => {
  const keys = new Set(rows.map((r) => r[0]));
  it('has no duplicate keys and no empty translations', () => {
    expect(keys.size).toBe(rows.length);
    expect(rows.every(([, ru, en]) => ru && en)).toBe(true);
  });
  it('contains every literal key passed to t()', () => {
    const src = files(path.resolve(__dirname, '../..')).map((f) => readFileSync(f, 'utf8')).join('\n');
    const used = [...src.matchAll(/\bt\('([^']+)'/g)].map((m) => m[1]!);
    expect(used.filter((k) => !keys.has(k))).toEqual([]);
  });
  it('contains every device, room and event key seeded by the API', () => {
    const seed = readFileSync(path.resolve(__dirname, '../../../../api/src/domain/seed.ts'), 'utf8');
    const demo = readFileSync(path.resolve(__dirname, '../../../../api/src/adapters/demo.ts'), 'utf8');
    const used = [...(seed + demo).matchAll(/'((?:dev|zone|notif|event|trigger|cond|action|result)\.[\w.]+)'/g)].map((m) => m[1]!);
    expect(used.filter((k) => !keys.has(k))).toEqual([]);
  });
});
