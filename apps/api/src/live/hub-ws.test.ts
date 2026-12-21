import { expect, it, vi } from 'vitest';
import { LiveHub } from './hub.js';

const ent = (id: string, state: string, at = '2026-12-20T07:00:00Z') => ({ entity_id: id, state, attributes: {}, last_updated: at, last_changed: at });
const FRIDGE = 'sensor.x_rd01j2_temperature_p_3_1';

/** Scripted Home Assistant WebSocket. */
function fakeSocket() {
  const sent: Record<string, unknown>[] = [];
  const s = { sent, readyState: 1, onopen: null as unknown, onclose: null as unknown, onerror: null as unknown, onmessage: null as unknown,
    send: (m: string) => sent.push(JSON.parse(m)), close: () => (s.onclose as () => void)?.(),
    push: (m: object) => (s.onmessage as (e: { data: string }) => void)({ data: JSON.stringify(m) }) };
  return s;
}

it('authenticates, loads a snapshot, emits only real changes and goes stale on disconnect', async () => {
  vi.useFakeTimers();
  const sock = fakeSocket();
  const hub = new LiveHub({ states: async () => { throw new Error('down'); } } as never, { wsUrl: 'ws://ha/api/websocket', token: 'T', socket: () => sock as never });
  const changes: string[][] = [];
  hub.on('change', (d: { id: string; state: { fridgeTemp: number }; stale?: boolean }[]) => changes.push(d.map((x) => `${x.id}:${x.state.fridgeTemp}:${x.stale ?? false}`)));
  hub.start();

  sock.push({ type: 'auth_required' });
  expect(sock.sent[0]).toEqual({ type: 'auth', access_token: 'T' });
  sock.push({ type: 'auth_ok' });
  expect(sock.sent.map((m) => m.type)).toEqual(['auth', 'subscribe_events', 'get_states']);
  sock.push({ type: 'result', id: 2, success: true, result: [ent(FRIDGE, '14'), ent('light.other', 'on')] });
  expect(hub.socketUp).toBe(true);
  expect(changes.at(-1)).toEqual(['homeassistant:fridge:14:false']);

  const event = (state: string) => sock.push({ type: 'event', id: 1, event: { data: { entity_id: FRIDGE, new_state: ent(FRIDGE, state) } } });
  event('13'); event('13'); event('12');             // burst: coalesced into one notification
  await vi.advanceTimersByTimeAsync(400);
  expect(changes.at(-1)).toEqual(['homeassistant:fridge:12:false']);
  const n = changes.length;
  event('12'); await vi.advanceTimersByTimeAsync(400); // same value again: nothing emitted
  expect(changes.length).toBe(n);

  sock.close();                                        // socket lost: REST takes over; nothing is stale until a poll fails
  expect(hub.socketUp).toBe(false);
  await hub.refresh();                                 // poll fails too: last known value kept, flagged stale
  expect(changes.at(-1)).toEqual(['homeassistant:fridge:12:true']);
  hub.stop(); vi.useRealTimers();
});

it('turns real transitions into events and ignores first sight', async () => {
  const { diffEvents } = await import('./hub.js');
  const d = (state: Record<string, unknown>, stale = false) => ({ name: 'W', deviceType: 'washer', state, stale }) as never;
  expect(diffEvents(d({ statusRaw: 'Running', fault: 'No Faults' }), d({ statusRaw: 'Completed', fault: 'No Faults' })).map((e) => e.key)).toEqual(['event.washerDoneLive']);
  expect(diffEvents(d({ fault: 'No Faults' }), d({ fault: 'Door not closed E2' })).map((e) => e.key)).toEqual(['event.washerFault']);
  expect(diffEvents(d({}, false), d({}, true)).map((e) => e.key)).toEqual(['event.lost']);
  expect(diffEvents(d({ statusRaw: 'Off' }), d({ statusRaw: 'Off' }))).toEqual([]);
});
