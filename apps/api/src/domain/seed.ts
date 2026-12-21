import type { Automation, Device, HomeEvent, HomeMode, Notification, Room, SecurityState } from '@smart-home/shared';

export interface HomeState {
  homeMode: HomeMode;
  security: SecurityState;
  rooms: Room[];
  devices: Device[];
  automations: Automation[];
  notifications: Notification[];
  events: HomeEvent[];
  /** Local date (Asia/Bangkok) when the scheduled irrigation last ran. */
  irrigationRanOn: string | null;
  /** When the solar-surplus hint was last sent (ms). */
  solarHintAt: number;
}

const acState = (over: Record<string, unknown>) => ({
  on: false, target: 25, roomTemp: null, mode: 'cool', fan: 'auto', swing: false,
  schedule: { enabled: false, on: '18:00', off: '23:00' }, ...over,
});

export function createSeed(now: Date): HomeState {
  const iso = now.toISOString();
  const ago = (min: number) => new Date(now.getTime() - min * 60_000).toISOString();
  const base = { integrationId: 'demo', isDemo: true, lastSeen: iso, availability: 'online', stateAccuracy: 'confirmed' } as const;

  const light = (id: string, name: string, roomId: string, on: boolean, brightness: number): Device => ({
    ...base, id, name, manufacturer: 'LifeSmart', model: 'Smart Light', deviceType: 'light', roomId,
    plannedIntegrationId: 'lifesmart', capabilities: ['power', 'brightness'], state: { on, brightness }, connectionType: 'cloud',
  });
  const camera = (id: string, name: string, roomId: string): Device => ({
    ...base, id, name, manufacturer: 'Nomi', model: 'Indoor IP Camera', deviceType: 'camera', roomId,
    plannedIntegrationId: 'lifesmart', capabilities: ['privacy'], state: { privacy: false }, connectionType: 'cloud',
  });

  const devices: Device[] = [
    light('light-living', 'dev.lightLiving', 'living', true, 70),
    light('light-bedroom', 'dev.lightBedroom', 'bedroom', false, 50),
    light('light-kitchen', 'dev.lightKitchen', 'kitchen', false, 80),
    light('light-garden', 'dev.lightGarden', 'garden', false, 60),
    {
      ...base, id: 'ac-tcl', name: 'dev.acTcl', manufacturer: 'TCL', model: 'TAC-BR25CSV/TB', deviceType: 'ac', roomId: 'kitchen',
      plannedIntegrationId: 'tcl', connectionType: 'cloud',
      capabilities: ['power', 'target_temp', 'mode', 'fan', 'swing', 'schedule', 'room_temp'],
      state: acState({ on: true, roomTemp: 27.4 }),
    },
    {
      ...base, id: 'ac-daikin-09', name: 'dev.acDaikin09', manufacturer: 'Daikin', model: 'FTKF09YV2S', deviceType: 'ac', roomId: 'bedroom',
      plannedIntegrationId: 'lifesmart', connectionType: 'infrared', stateAccuracy: 'assumed',
      capabilities: ['power', 'target_temp', 'mode', 'fan', 'schedule'],
      state: acState({}),
    },
    {
      ...base, id: 'ac-daikin-24', name: 'dev.acDaikin24', manufacturer: 'Daikin', model: 'FTKF24YV2S', deviceType: 'ac', roomId: 'living',
      plannedIntegrationId: 'homeassistant', connectionType: 'local', stateAccuracy: 'unknown', availability: 'not_connected',
      capabilities: [], state: acState({}),
    },
    {
      ...base, id: 'door-front', name: 'dev.doorFront', manufacturer: 'LifeSmart', model: 'Door/Window Sensor', deviceType: 'door_sensor', roomId: 'living',
      plannedIntegrationId: 'lifesmart', connectionType: 'cloud', capabilities: ['simulate'], state: { open: false },
    },
    camera('cam-living', 'dev.camLiving', 'living'),
    camera('cam-garden', 'dev.camGarden', 'garden'),
    {
      ...base, id: 'irrigation', name: 'dev.irrigation', manufacturer: 'Tuya', model: 'Irrigation Controller', deviceType: 'irrigation', roomId: 'garden',
      plannedIntegrationId: 'tuya', connectionType: 'cloud', capabilities: ['zones'],
      state: {
        schedule: { enabled: true, time: '06:30', minutes: 10 },
        zones: [
          { id: 'z1', name: 'zone.lawn', remainingSec: 0, runMinutes: 10 },
          { id: 'z2', name: 'zone.beds', remainingSec: 0, runMinutes: 10 },
          { id: 'z3', name: 'zone.trees', remainingSec: 0, runMinutes: 10 },
        ],
      },
    },
    {
      ...base, id: 'fridge', name: 'dev.fridge', manufacturer: 'Xiaomi', model: 'Mijia Side-by-Side 635L (MRS64HMPATH)', deviceType: 'fridge', roomId: 'kitchen',
      plannedIntegrationId: 'xiaomi', connectionType: 'cloud', capabilities: ['fridge_temp', 'fridge_mode'],
      state: { fridgeTemp: 4, freezerTemp: -18, doorOpen: false, mode: 'normal' },
    },
    {
      ...base, id: 'washer', name: 'dev.washer', manufacturer: 'Xiaomi', model: 'Mijia Washer & Dryer 10.5/7 kg (WD105MJA10TH)', deviceType: 'washer', roomId: 'laundry',
      plannedIntegrationId: 'xiaomi', connectionType: 'cloud', capabilities: ['program'],
      state: { status: 'idle', program: null, stage: 'idle', progress: 0, remainingMin: 0, totalMin: 0 },
    },
  ];

  const auto = (id: string, trigger: string, conditions: string[], actions: string[], schedule: string | null, enabled: boolean, category: Automation['category'] = 'comfort'): Automation =>
    ({ id, name: `auto.${id}`, trigger, conditions, actions, schedule, category, enabled, history: [] });

  return {
    homeMode: 'home',
    security: { armed: false, siren: false },
    rooms: ['living', 'bedroom', 'kitchen', 'laundry', 'garden'].map((id) => ({ id, name: `room.${id}` })),
    devices,
    automations: [
      auto('home', 'trigger.manual', [], ['action.modeHome'], null, true),
      auto('away', 'trigger.manual', [], ['action.lightsOff', 'action.acOff', 'action.modeAway'], null, true),
      auto('night', 'trigger.manual', [], ['action.lightsOff', 'action.modeNight'], null, true),
      auto('irrigation', 'trigger.schedule', ['cond.irrigationEnabled'], ['action.runZones'], '06:30', true),
      auto('doorAc', 'trigger.doorOpen', ['cond.acOn'], ['action.acOff'], null, true),
      auto('solar', 'trigger.solarSurplus', ['cond.exportOver'], ['action.notifyWasher'], null, true),
      auto('washerDone', 'trigger.washerDone', [], ['action.notify'], null, true),
      auto('armAway', 'trigger.manual', [], ['action.arm'], null, true, 'security'),
    ],
    notifications: [
      { id: 'n1', kind: 'irrigation', at: ago(95), level: 'info', key: 'notif.irrigationDone', read: false },
      { id: 'n2', kind: 'device', at: ago(300), level: 'warning', key: 'notif.daikin24Offline', read: false },
    ],
    events: [
      { id: 'e1', at: ago(95), kind: 'irrigation', key: 'event.irrigationDone' },
      { id: 'e2', at: ago(180), kind: 'security', key: 'event.doorClosed', params: { device: 'dev.doorFront' } },
      { id: 'e3', at: ago(185), kind: 'security', key: 'event.doorOpen', params: { device: 'dev.doorFront' } },
      { id: 'e4', at: ago(600), kind: 'device', key: 'event.on', params: { device: 'dev.acTcl' } },
    ],
    irrigationRanOn: null,
    solarHintAt: 0,
  };
}
