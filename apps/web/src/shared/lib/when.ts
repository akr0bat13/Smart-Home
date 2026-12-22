import type { Lang } from '../i18n';
import { fmtDay } from './format';

const bangkokDate = (ms: number) => new Date(ms + 7 * 36e5).toISOString().slice(0, 10);
/** "Today" / "Tomorrow" / a date, always by the Asia/Bangkok calendar (the scheduler's zone), never the viewer's. */
export function dayLabel(iso: string, lang: Lang, t: (k: string) => string, now = Date.now()) {
  const d = bangkokDate(Date.parse(iso));
  if (d === bangkokDate(now)) return t('home.today');
  if (d === bangkokDate(now + 864e5)) return t('home.tomorrow');
  return fmtDay(iso, lang);
}
export const clockTime = (ms: number, lang: Lang) =>
  new Intl.DateTimeFormat(lang === 'ru' ? 'ru-RU' : 'en-GB', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Bangkok' }).format(ms);
/** Future runs only, soonest first. */
export const upcoming = <T extends { next: string | null }>(list: T[], now = Date.now()) =>
  list.filter((a) => a.next && Date.parse(a.next) > now).sort((a, b) => Date.parse(a.next!) - Date.parse(b.next!));
export const ruleLink = (id: string) => `/automations/${encodeURIComponent(id)}`;
