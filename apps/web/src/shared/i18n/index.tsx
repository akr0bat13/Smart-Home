import { createContext, useCallback, useContext, useState, type ReactNode } from 'react';
import { rows } from './dictionary';

export type Lang = 'ru' | 'en';
const dict: Record<Lang, Record<string, string>> = { ru: {}, en: {} };
for (const [key, ru, en] of rows) { dict.ru[key] = ru; dict.en[key] = en; }

export type Params = Record<string, string | number> | undefined;

/** Looks up a key; unknown strings (user-entered names) are returned as is. */
export function translate(lang: Lang, key: string, params?: Params): string {
  let text = dict[lang][key] ?? key;
  for (const [k, v] of Object.entries(params ?? {})) {
    const value = typeof v === 'string' ? (dict[lang][v] ?? v) : v;
    text = text.replaceAll(`{${k}}`, String(value));
  }
  return text;
}

const Ctx = createContext<{ lang: Lang; setLang: (l: Lang) => void; t: (k: string, p?: Params) => string }>(
  { lang: 'ru', setLang: () => {}, t: (k) => k },
);
export const useT = () => useContext(Ctx);

export function I18nProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<Lang>(() => (localStorage.getItem('sh.lang') === 'en' ? 'en' : 'ru'));
  const setLang = (l: Lang) => { localStorage.setItem('sh.lang', l); document.documentElement.lang = l; setLangState(l); };
  const t = useCallback((k: string, p?: Params) => translate(lang, k, p), [lang]);
  return <Ctx.Provider value={{ lang, setLang, t }}>{children}</Ctx.Provider>;
}
