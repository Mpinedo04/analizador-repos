import { afterEach, describe, expect, it, vi } from 'vitest';
import { getDemoRepoAnalysis } from '../data/demoData';
import { getSections } from '../data/sections';
import { formatExactInt } from '../utils/codeAtlas';
import { buildRadiographyShareCard } from '../utils/shareCardExport';
import { english } from './en';
import { getLanguage, readLanguage, setLanguage, subscribeLanguage, tr, translateLabel } from './index';

afterEach(() => {
  setLanguage('en');
  vi.unstubAllGlobals();
});

describe('RepoPulse language selection', () => {
  it('starts in English even with a Spanish browser or an unsupported preference', () => {
    vi.stubGlobal('navigator', { language: 'es-ES' });
    vi.stubGlobal('localStorage', { getItem: () => 'fr' });
    expect(readLanguage()).toBe('en');
    expect(getSections()[0][1]).toBe('Repo health');
  });

  it('saves an explicit choice and updates navigation, numbers and an existing report', () => {
    const saved = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => saved.get(key) ?? null,
      setItem: (key: string, value: string) => saved.set(key, value),
    });
    const report = getDemoRepoAnalysis('storytold/photocraft');
    const onChange = vi.fn();
    const unsubscribe = subscribeLanguage(onChange);
    expect(readLanguage()).toBe('en');
    expect(buildRadiographyShareCard(report)?.badge).toBe('Healthy and responsive');
    expect(formatExactInt(12345)).toBe('12,345');
    setLanguage('es');
    expect(readLanguage()).toBe('es');
    expect(getSections()[0][1]).toBe('Radiografía');
    expect(buildRadiographyShareCard(report)?.badge).toBe('Saludable y ágil');
    expect(formatExactInt(12345)).toBe('12.345');
    unsubscribe();
    setLanguage('en');
    expect(readLanguage()).toBe('en');
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it('works for the current session when persistence is blocked', () => {
    const blocked = () => { throw new Error('Storage disabled'); };
    vi.stubGlobal('localStorage', { getItem: blocked, setItem: blocked });
    expect(readLanguage()).toBe('en');
    setLanguage('es');
    expect(getLanguage()).toBe('es');
    expect(tr('Idioma')).toBe('Idioma');
  });

  it('preserves placeholders, literal values and unknown labels', () => {
    const slots = (text: string) => (text.match(/\{\d+\}/g) ?? []).sort();
    for (const [source, target] of Object.entries(english)) {
      expect(slots(target), source).toEqual(slots(source));
    }
    expect(tr('Quitar {0}', '$&/{1}')).toBe('Remove $&/{1}');
    expect(translateLabel('constructor')).toBe('constructor');
  });
});
