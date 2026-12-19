import { english } from './en';

export type Language = 'en' | 'es';
export type Message = keyof typeof english;
const storageKey = 'repopulse_language';

export function readLanguage(): Language {
  try {
    return localStorage.getItem(storageKey) === 'es' ? 'es' : 'en';
  } catch {
    return 'en';
  }
}

let language = readLanguage();
export let locale = language === 'es' ? 'es-ES' : 'en-US';
export const getLanguage = () => language;

const listeners = new Set<() => void>();
export function subscribeLanguage(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function setLanguage(next: Language) {
  language = next;
  locale = next === 'es' ? 'es-ES' : 'en-US';
  try {
    localStorage.setItem(storageKey, next);
  } catch {
    // The selection still works for this session when storage is disabled.
  }
  listeners.forEach(listener => listener());
}

export function tr(message: Message, ...values: (string | number)[]): string {
  const template = language === 'es' ? message : english[message];
  return values.length
    ? template.replace(/\{(\d+)\}/g, (_, index) => String(values[Number(index)]))
    : template;
}

// Only for app-owned labels in cached reports, demos and file type metadata.
// Never translate user input, source files or GitHub content.
export function translateLabel(value: string): string {
  return Object.hasOwn(english, value) ? tr(value as Message) : value;
}
