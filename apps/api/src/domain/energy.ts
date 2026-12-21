import type { Device, EnergySnapshot, WeatherSnapshot } from '@smart-home/shared';
import { addDays, bangkok, daySeed, noise } from './time.js';

const PEAK_KW = 4.8; // demo system size, not a confirmed value
const TARIFF_THB = 4.4;
const AC_KW: Record<string, number> = { 'ac-daikin-24': 1.4, 'ac-daikin-09': 0.7, 'ac-tcl': 0.9 };
const r2 = (n: number) => Math.round(n * 100) / 100;

const cloudiness = (date: string) => noise(daySeed(date)) * 0.6;

function solarKw(hour: number, date: string) {
  if (hour <= 6 || hour >= 18) return 0;
  return r2(PEAK_KW * Math.sin((Math.PI * (hour - 6)) / 12) ** 1.3 * (1 - cloudiness(date)));
}

/** Typical household load without controllable devices: morning and evening bumps. */
function baseKw(hour: number, date: string) {
  const bump = (c: number, w: number) => Math.exp(-(((hour - c) / w) ** 2));
  return r2(0.3 + 0.35 * bump(7, 1.5) + 0.7 * bump(19.5, 2.2) + 0.15 * noise(daySeed(date) + hour));
}

export function liveConsumptionKw(devices: Device[]) {
  let kw = 0.3;
  for (const d of devices) {
    const s = d.state;
    if (d.availability !== 'online') continue;
    if (d.deviceType === 'ac' && s.on) kw += AC_KW[d.id] ?? 0.9;
    else if (d.deviceType === 'light' && s.on) kw += 0.02 * ((s.brightness as number) / 100 + 0.5);
    else if (d.deviceType === 'washer' && s.status === 'running') kw += 0.5;
    else if (d.deviceType === 'fridge') kw += 0.12;
    else if (d.deviceType === 'irrigation' && (s.zones as { remainingSec: number }[]).some((z) => z.remainingSec > 0)) kw += 0.4;
  }
  return r2(kw);
}

export function computeEnergy(devices: Device[], now: Date): EnergySnapshot {
  const { date, hour } = bangkok(now);
  const generationKw = solarKw(hour, date);
  const consumptionKw = liveConsumptionKw(devices);
  const hourly = Array.from({ length: 24 }, (_, h) => {
    const past = h + 1 <= hour;
    return {
      hour: h,
      generationKw: past ? solarKw(h + 0.5, date) : h <= hour ? generationKw : null,
      consumptionKw: past ? r2(baseKw(h + 0.5, date) + 0.25) : h <= hour ? consumptionKw : null,
    };
  });
  const sum = (key: 'generationKw' | 'consumptionKw') => r2(hourly.reduce((a, x) => a + (x[key] ?? 0), 0));
  const todayGen = sum('generationKw');
  const todayCons = sum('consumptionKw');
  const selfUse = Math.min(todayGen, todayCons) * 0.8;

  const daily = Array.from({ length: 30 }, (_, i) => {
    const d = addDays(date, i - 29);
    if (d === date) return { date: d, generationKwh: todayGen, consumptionKwh: todayCons };
    let g = 0, c = 0;
    for (let h = 0; h < 24; h++) { g += solarKw(h + 0.5, d); c += baseKw(h + 0.5, d) + 0.25; }
    return { date: d, generationKwh: r2(g), consumptionKwh: r2(c) };
  });
  const monthRows = daily.filter((x) => x.date.slice(0, 7) === date.slice(0, 7));
  const monthGen = r2(monthRows.reduce((a, x) => a + x.generationKwh, 0));
  const monthCons = r2(monthRows.reduce((a, x) => a + x.consumptionKwh, 0));
  const monthImport = monthRows.reduce((a, x) => a + Math.max(0, x.consumptionKwh - x.generationKwh * 0.8), 0);

  return {
    generationKw,
    consumptionKw,
    importKw: r2(Math.max(0, consumptionKw - generationKw)),
    exportKw: r2(Math.max(0, generationKw - consumptionKw)),
    today: {
      generationKwh: todayGen,
      consumptionKwh: todayCons,
      importKwh: r2(Math.max(0, todayCons - selfUse)),
      exportKwh: r2(Math.max(0, todayGen - selfUse)),
    },
    month: { generationKwh: monthGen, consumptionKwh: monthCons, costThb: Math.round(monthImport * TARIFF_THB) },
    hourly,
    daily,
    battery: null,
  };
}

const CONDITIONS = ['sunny', 'partly', 'cloudy', 'rain', 'storm'] as const;

export function computeWeather(now: Date): WeatherSnapshot {
  const { date, hour } = bangkok(now);
  const day = (d: string) => {
    const n = noise(daySeed(d) * 3.1);
    const rainPct = Math.round(n ** 1.5 * 100);
    const condition = rainPct > 80 ? 'storm' : rainPct > 55 ? 'rain' : rainPct > 35 ? 'cloudy' : n > 0.15 ? 'partly' : 'sunny';
    return { date: d, tempMaxC: 31 + Math.round(noise(daySeed(d)) * 4), tempMinC: 24 + Math.round(noise(daySeed(d) + 9) * 2), rainPct, condition };
  };
  const today = day(date);
  const tempC = Math.round(today.tempMinC + (today.tempMaxC - today.tempMinC) * Math.max(0, Math.sin(((hour - 6) / 12) * Math.PI)));
  return {
    current: { tempC, condition: CONDITIONS.includes(today.condition as never) ? today.condition : 'sunny' },
    forecast: Array.from({ length: 5 }, (_, i) => day(addDays(date, i))),
  };
}
