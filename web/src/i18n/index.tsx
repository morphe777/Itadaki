import { createContext, useContext } from 'react';
import en from './en.json';
import fr from './fr.json';

export type Lang = 'fr' | 'en';
const dicts: Record<Lang, Record<string, string>> = { fr, en };

export const LangContext = createContext<Lang>('fr');

export function translate(lang: Lang, key: string, params?: Record<string, string | number>): string {
  let text = dicts[lang][key] ?? dicts.fr[key] ?? key;
  for (const [k, v] of Object.entries(params ?? {})) text = text.replaceAll(`{${k}}`, String(v));
  return text;
}

/** An API error shown to the user: its translation when the detail is known, else the detail itself. */
export function errorText(lang: Lang, error: Error): string {
  const key = `error.${error.message}`;
  const text = translate(lang, key);
  return text === key ? error.message : text;
}

/** No interface text in the code: every label comes from the translation files. */
export function useT() {
  const lang = useContext(LangContext);
  return (key: string, params?: Record<string, string | number>) => translate(lang, key, params);
}

export function useLang(): Lang {
  return useContext(LangContext);
}
