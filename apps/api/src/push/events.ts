import type { PushMsg } from './rules.js';

/** Irrigation cycle outcome -> push. Every failed or skipped cycle says why; if the reason is unknown it says so. */
export function automationPush(name: string, result: string, detail: string | null | undefined, at: number): PushMsg {
  const why = detail?.trim() || 'причина не определена';
  const key = `auto:${name}:${new Date(at).toISOString().slice(0, 16)}:${result}`, link = '/garden';
  if (result === 'done') return { category: 'automation_ok', title: `${name}: выполнен`, body: why, link, key };
  if (result === 'stopped_rain') return { category: 'automation_missed', title: `${name}: остановлен из-за дождя`, body: why, link, key };
  if (result === 'error' || result === 'skipped_device_offline' || result === 'skipped_unavailable') return { category: 'automation_error', title: `${name} не выполнен`, body: why, link, key };
  return { category: 'automation_missed', title: `${name} пропущен`, body: why, link, key };
}

const WHY: Record<string, string> = { unavailable_offline: 'устройство или агент недоступны', unavailable_disabled: 'управление сиреной выключено владельцем', unavailable_locked: 'реальные команды заблокированы', unavailable_none: 'сирена не найдена', failed: 'сирена не подтвердила включение' };
const MODE: Record<string, string> = { away: 'Вне дома', night: 'Ночь', home: 'Дома' };
const KIND: Record<string, string> = { door: 'Открыта дверь', window: 'Открыто окно', unassigned: 'Сработал датчик' };
/** Security journal event -> push (only events a person must see at once). Null = no push. */
export function securityPush(e: { id?: number; kind: string; deviceName?: string | null; mode: string; reason?: string | null; siren?: string | null; sensorKind?: string; dedupe?: string | null }): PushMsg | null {
  const key = `sec:${e.dedupe ?? `${e.kind}:${e.id ?? Date.now()}`}`;
  if (e.kind === 'alarm') {
    const siren = e.siren === 'on' || e.siren === 'starting' ? 'Сирена включается.' : e.siren === 'auto_off' ? 'Автосирена отключена.' : e.siren ? `Сирена не включена: ${WHY[e.siren] ?? e.siren}.` : '';
    return { category: 'security_alarm', title: `Тревога — режим «${MODE[e.mode] ?? e.mode}»`, body: `${KIND[e.sensorKind ?? 'unassigned']} «${e.deviceName ?? 'датчик'}». ${siren}`.trim(), link: '/security', key };
  }
  if (e.kind === 'siren_on') return { category: 'siren', title: 'Сирена включена', body: e.reason === 'alarm' ? 'Автоматически при тревоге.' : 'Включена вручную.', link: '/security', key };
  if (e.kind === 'siren_failed') return { category: 'siren', title: 'Сирена не включилась', body: WHY[e.reason ?? ''] ?? 'причина не определена', link: '/security', key };
  if (e.kind === 'agent_lost') return { category: 'connection', title: 'Охрана ограничена', body: 'Потеряна связь с локальным агентом LifeSmart. Состояние датчиков не подтверждено.', link: '/security', key };
  return null;
}

/** Appliance and connection events from the live hub. */
export function liveEventPush(ev: { key: string; at: string }, device: string): PushMsg | null {
  const key = `live:${ev.key}:${device}:${ev.at.slice(0, 16)}`;
  if (ev.key === 'event.washerDoneLive') return { category: 'washer_done', title: 'Стирка завершена', body: device, link: '/appliances', key };
  if (ev.key === 'event.washerFault') return { category: 'washer_done', title: 'Ошибка стиральной машины', body: device, link: '/appliances', key };
  if (ev.key === 'event.lost') return { category: 'connection', title: 'Потеряна связь', body: `Устройство «${device}» не отвечает.`, link: '/settings', key };
  if (ev.key === 'event.back') return { category: 'connection', title: 'Связь восстановлена', body: `Устройство «${device}» снова на связи.`, link: '/settings', key };
  return null;
}
