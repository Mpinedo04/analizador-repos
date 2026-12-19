import { afterEach, describe, expect, it } from 'vitest';
import { getGuide, searchGuide } from './guide';
import { setLanguage } from '../i18n';
import { demoMode } from '../utils/demoLinks';
import { getSections } from './sections';

afterEach(() => setLanguage('en'));

describe('complete guide', () => {
  it('keeps links from every quick guide topic and includes all five demo modes', () => {
    const chapters = getGuide();
    const ids = chapters.flatMap(c => [c.id, ...c.topics.map(t => t.id)]);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toEqual(expect.arrayContaining(['score', 'events', 'history', 'token']));
    for (const [mode, title] of getSections()) {
      const chapter = chapters.find(c => c.id === mode);
      expect(chapter?.title).toBe(title);
      expect(demoMode('?demo=' + chapter?.demo)).toBe(mode);
    }
    for (const { demo } of chapters) {
      if (demo) expect(demoMode('?demo=' + demo)).not.toBeNull();
    }
  });

  it('preserves chapter and section links when switching language', () => {
    const en = getGuide();
    setLanguage('es');
    const es = getGuide();
    const anchors = (chapters: typeof en) => chapters.flatMap(c => [c.id, ...c.topics.map(t => t.id)]);
    expect(anchors(es)).toEqual(anchors(en));
    const text = (chapters: typeof en) => chapters.flatMap(c =>
      [c.title, c.intro, ...c.topics.flatMap(t => [t.title, ...t.paragraphs])]);
    const original = text(en);
    const translated = text(es);
    expect(translated.length).toBe(original.length);
    translated.forEach((value, i) => {
      expect(value).not.toEqual(original[i]);
      for (const str of [value, original[i]]) {
        expect(str.trim()).not.toBe('');
        expect(str.split('**').length % 2).toBe(1);
      }
    });
  });

  it('finds titles and instructions by multiple words regardless of accents or case', () => {
    expect(searchGuide(getGuide(), '  ')).toEqual([]);
    expect(searchGuide(getGuide(), 'no-match-for-this')).toEqual([]);
    expect(searchGuide(getGuide(), 'PR EVENTS')[0].id).toBe('events');
    expect(searchGuide(getGuide(), 'AUTocraft-bot').map(item => item.id)).toContain('scope');
    setLanguage('es');
    expect(searchGuide(getGuide(), 'ABSORCION calculA').map(item => item.id)).toContain('score');
  });
});
