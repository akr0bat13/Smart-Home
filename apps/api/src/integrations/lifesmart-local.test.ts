import { describe, expect, it } from 'vitest';
import fx from './fixtures/lifesmart-local-door-test.json' with { type: 'json' };
import fx2 from './fixtures/lifesmart-local-1cube-cycles.json' with { type: 'json' };
import { applyEvent, sensorsFromSnapshot, toDevice, type LsEvent, type LsRawDevice } from './lifesmart-local.js';

const raw = fx.devices as unknown as LsRawDevice[];
const start = '2026-12-22T05:02:00.000Z';
const byName = (list: ReturnType<typeof sensorsFromSnapshot>, n: string) => list.find((s) => s.name.startsWith(n))!;
const replay = () => (fx.events as unknown as LsEvent[]).reduce(applyEvent, sensorsFromSnapshot(raw, start));

describe('LifeSmart local door sensors (real test log)', () => {
  it('reads only the 8 door sensors, with state and battery voltage', () => {
    const s = sensorsFromSnapshot(raw, start);
    expect(s).toHaveLength(8);
    expect(byName(s, '1CUBE')).toMatchObject({ open: false, volts: 3.08 });
    expect(byName(s, '6CUBE')).toMatchObject({ open: true, volts: 2.94 });
  });
  it('replays the physical test: opens, closes, repeated bounce kept, timestamp-only events do not change state', () => {
    const s = replay();
    expect(byName(s, '1CUBE').open).toBe(true); // its close was never reported by the hub
    expect(byName(s, '7CUBE')).toMatchObject({ open: false, flaps: 0, changedAt: '2026-12-22T05:04:09.000Z' });
    expect(byName(s, '5CUBE')).toMatchObject({ open: false, flaps: 2 }); // 0 -> 1 -> 0 -> 1 within a second
    expect(byName(s, '2CUBE').lastSeenAt).toBe(start);
  });
  it('a repeated identical state is not a change and a quick open is never dropped', () => {
    let s = sensorsFromSnapshot(raw, start);
    const ev = (at: string, val: number): LsEvent => ({ at, id: 'dev2', channel: 'G', chg: { val } });
    s = applyEvent(s, ev('2026-12-22T05:05:00.000Z', 1));
    expect(byName(s, '2CUBE').changedAt).toBeNull();
    s = applyEvent(applyEvent(s, ev('2026-12-22T05:05:01.000Z', 0)), ev('2026-12-22T05:05:01.500Z', 1));
    expect(byName(s, '2CUBE')).toMatchObject({ open: false, flaps: 1 });
  });
  it('unexpected value -> unknown, never a guess', () => {
    const s = applyEvent(sensorsFromSnapshot(raw, start), { at: start, id: 'dev2', channel: 'G', chg: { val: 7 } });
    const d = toDevice(byName(s, '2CUBE'), { online: true, lastContactAt: start }, start);
    expect(d).toMatchObject({ stateAccuracy: 'unknown' });
    expect(d.state).not.toHaveProperty('open');
  });
  it('reconnect flags a state that changed while the link was down', () => {
    const before = replay();
    const after = raw.map((d) => (d.id === 'dev4' ? { ...d, channels: { ...d.channels, G: { val: 1, type: 1 } } } : d));
    expect(byName(sensorsFromSnapshot(after, '2026-12-22T05:10:00.000Z', before), '1CUBE')).toMatchObject({ open: false, missedChange: true });
  });
  it('second real log: 1CUBE open/close cycles all land, timestamp-only events change nothing', () => {
    let s = sensorsFromSnapshot(raw, start);
    for (const e of fx2.events as unknown as LsEvent[]) s = applyEvent(s, e);
    const c = byName(s, '1CUBE');
    expect(c).toMatchObject({ open: false, changedAt: '2026-12-22T06:01:54.000Z' });
    expect(c.flaps).toBe(0); // every change is > 2 s apart
    expect(byName(s, '3CUBE')).toMatchObject({ open: false, lastSeenAt: '2026-12-22T06:02:03.000Z', changedAt: null });
  });
  it('trust follows the hub link: down = offline with the last known state kept, quiet hub = stale, fresh = confirmed; sensor silence is not a fault', () => {
    const s = byName(replay(), '2CUBE'), now = '2026-12-22T05:30:00.000Z';
    expect(toDevice(s, { online: false, lastContactAt: null }, now)).toMatchObject({ availability: 'offline', stateAccuracy: 'unknown', stale: false, state: { open: false } });
    expect(toDevice(s, { online: true, lastContactAt: '2026-12-22T05:00:00.000Z' }, now)).toMatchObject({ stateAccuracy: 'unknown', stale: true });
    expect(toDevice(s, { online: true, lastContactAt: now }, now)).toMatchObject({ availability: 'online', stateAccuracy: 'confirmed', stale: false, connectionType: 'local', capabilities: [], state: { open: false, batteryVolts: 3.04 } });
  });
  it('ids are the hub ids, stable across runs, never a position alias', () => {
    const ids = sensorsFromSnapshot([...raw].reverse(), start).map((x) => toDevice(x, { online: true, lastContactAt: start }, start).id);
    expect(ids).toContain('lifesmart:local:dev4');
    expect(new Set(ids).size).toBe(8);
  });
});
