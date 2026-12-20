import { expect, it } from 'vitest';
import { LiveHub } from './hub.js';
import { enabledCapabilities, liveCommandSchema, runLiveCommand } from './commands.js';

const num = (id: string, state: string, min: number, max: number) => ({ entity_id: id, state, attributes: { min, max }, last_updated: '2026-12-20T07:00:00Z' });
const T = 'number.x_rd01j2_target_temperature_p_3_2';
const base = [{ entity_id: 'sensor.x_rd01j2_temperature_p_3_1', state: '11', attributes: {}, last_updated: '2026-12-20T07:00:00Z' }, num(T, '5', 2, 8)];

function setup(applies: boolean) {
  const calls: unknown[] = [];
  const client = { states: async () => base, callService: async (d: string, s: string, data: { value: number }) => { calls.push([d, s, data]); if (applies) hub.setEntities([base[0]!, num(T, String(data.value), 2, 8)]); } };
  const hub = new LiveHub(client as never);
  hub.setEntities(base);
  return { hub, calls, device: hub.devices().find((d) => d.deviceType === 'fridge')! };
}

it('capabilities are off until the owner enables them; the global lock overrides', async () => {
  const rows: { capability: string }[] = [];
  const db = { query: async () => rows } as never;
  expect(await enabledCapabilities(db, 'h', false)).toEqual([]);
  rows.push({ capability: 'fridge.temperature' }, { capability: 'bogus' });
  expect(await enabledCapabilities(db, 'h', false)).toEqual(['fridge.temperature']);
  expect(await enabledCapabilities(db, 'h', true)).toEqual([]);
});

it('rejects commands outside the allowlist and the device limits, sends nothing', async () => {
  const { hub, calls, device } = setup(true);
  expect(liveCommandSchema.safeParse({ type: 'washer_start' }).success).toBe(false);
  await expect(runLiveCommand(hub, device, { type: 'fridge_target', zone: 'fridge', value: 20 })).rejects.toThrow(/2\.\.8/);
  await expect(runLiveCommand(hub, device, { type: 'fridge_target', zone: 'freezer', value: -18 })).rejects.toThrow(/not available/); // no freezer target in this fixture
  expect(calls).toEqual([]);
});

it('confirms only when the device state changed, otherwise times out; one command at a time', async () => {
  const ok = setup(true);
  await expect(runLiveCommand(ok.hub, ok.device, { type: 'fridge_target', zone: 'fridge', value: 4 }, 800)).resolves.toBe('confirmed');
  expect(ok.calls).toEqual([['number', 'set_value', { entity_id: T, value: 4 }]]);

  const ignored = setup(false);
  const first = runLiveCommand(ignored.hub, ignored.device, { type: 'fridge_target', zone: 'fridge', value: 4 }, 700);
  await expect(runLiveCommand(ignored.hub, ignored.device, { type: 'fridge_target', zone: 'fridge', value: 3 }, 700)).rejects.toThrow(/already running/);
  await expect(first).resolves.toBe('timeout');
});
