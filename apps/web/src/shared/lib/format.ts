import type { Lang } from '../i18n';

const TZ = 'Asia/Bangkok';
const loc = (l: Lang) => (l === 'ru' ? 'ru-RU' : 'en-GB');

export const fmtTime = (iso: string, l: Lang) =>
  new Intl.DateTimeFormat(loc(l), { hour: '2-digit', minute: '2-digit', timeZone: TZ }).format(new Date(iso));
export const fmtDay = (iso: string, l: Lang) =>
  new Intl.DateTimeFormat(loc(l), { day: 'numeric', month: 'short', timeZone: TZ }).format(new Date(iso));
export const fmtWeekday = (date: string, l: Lang) =>
  new Intl.DateTimeFormat(loc(l), { weekday: 'short', timeZone: 'UTC' }).format(new Date(`${date}T00:00:00Z`));
export const fmtThb = (n: number, l: Lang) =>
  new Intl.NumberFormat(loc(l), { style: 'currency', currency: 'THB', maximumFractionDigits: 0 }).format(n);
export const fmtNum = (n: number, digits = 1) => (Math.round(n * 10 ** digits) / 10 ** digits).toString();

/** "Today 14:20" style stamp used for event and notification lists. */
export const fmtStamp = (iso: string, l: Lang, nowIso: string) => {
  const sameDay = (a: string, b: string) => fmtDay(a, 'en') === fmtDay(b, 'en');
  return sameDay(iso, nowIso) ? fmtTime(iso, l) : `${fmtDay(iso, l)}, ${fmtTime(iso, l)}`;
};

export const mmss = (sec: number) => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, '0')}`;
export const hoursMin = (min: number, l: Lang) => {
  const h = Math.floor(min / 60), m = Math.ceil(min % 60);
  return l === 'ru' ? `${h ? `${h} ч ` : ''}${m} мин` : `${h ? `${h} h ` : ''}${m} min`;
};

/** Russian/English plural form: forms = [one, few, many] (English uses one/many). */
export const plural = (lang: 'ru' | 'en', n: number, forms: [string, string, string]) => {
  const c = new Intl.PluralRules(lang).select(n);
  return forms[c === 'one' ? 0 : c === 'few' ? 1 : 2]!;
};
