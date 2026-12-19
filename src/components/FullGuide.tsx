import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { ArrowUp, ArrowUpRight, ChevronDown, CirclePlay, Image, Link2, List, Search } from 'lucide-react';
import { LanguageSelector } from './LanguageSelector';
import { getGuide, searchGuide, type GuideChapter } from '../data/guide';
import { getLanguage, subscribeLanguage, tr } from '../i18n';

function GuideSearch({ chapters }: { chapters: GuideChapter[] }) {
  const [query, setQuery] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const results = searchGuide(chapters, query);

  return (
    <form role="search" className="relative min-w-0 flex-1"
      onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget)) setQuery(''); }}
      onKeyDown={e => {
        if (e.key === 'Escape') {
          setQuery('');
          input.current?.focus();
        }
      }}
      onSubmit={e => {
        e.preventDefault();
        if (results.length) {
          window.location.hash = results[0].id;
          input.current?.blur();
        }
      }}>
      <Search size={16} className="pointer-events-none absolute left-3 top-3 text-zinc-400" aria-hidden />
      <input ref={input} type="search" autoComplete="off" placeholder={tr('Buscar en la guía')}
        aria-label={tr('Buscar en la guía')} value={query} onChange={e => setQuery(e.target.value)}
        className="h-10 w-full rounded-xl border border-white/10 bg-white/5 pl-9 pr-3 text-base placeholder:text-zinc-400 md:text-sm" />
      {query.trim() && (
        <div className="manual-results">
          {!results.length && <p role="status" className="p-3 text-sm text-zinc-300">{tr('No hay resultados. Prueba con otra palabra.')}</p>}
          {results.map(item => (
            <a href={'#' + item.id} key={item.id} onClick={() => setQuery('')}
              className="block rounded-lg px-3 py-2 text-sm hover:bg-white/10 focus:bg-white/10">
              {item.title !== item.chapter && <span className="block text-xs text-violet-300">{item.chapter}</span>}
              {item.title}
            </a>
          ))}
        </div>
      )}
    </form>
  );
}

function GuideImage({ chapter }: { chapter: GuideChapter }) {
  if (!chapter.image) return null;
  const image = (
    <a className="block" href={chapter.image} target="_blank" rel="noopener noreferrer">
      <img className="w-full rounded-xl border border-white/10" src={chapter.image}
        alt={chapter.title + ' · ' + tr('Ejemplo con datos simulados')} width="1280"
        height={chapter.id === 'start' ? 795 : undefined} loading="lazy" />
    </a>
  );
  if (chapter.id === 'start') {
    return <figure className="mt-6">
      {image}
      <figcaption className="mt-2 text-center text-xs text-zinc-400">{tr('Ejemplo con datos simulados')}</figcaption>
    </figure>;
  }
  return (
    <details className="mt-5">
      <summary className="inline-flex items-center gap-2 text-sm text-violet-300 hover:text-violet-200">
        <Image size={16} aria-hidden />{tr('Ver captura en inglés')}<ChevronDown size={14} aria-hidden />
      </summary>
      <div className="mt-3">{image}</div>
    </details>
  );
}

export function FullGuide() {
  const language = useSyncExternalStore(subscribeLanguage, getLanguage);
  const chapters = useMemo(getGuide, [language]);
  const [active, setActive] = useState(chapters[0].id);

  useLayoutEffect(() => {
    document.documentElement.lang = language;
    document.title = tr('Guía completa') + ' · RepoPulse';
  }, [language]);

  useEffect(() => {
    const sections = Array.from(document.querySelectorAll<HTMLElement>('main > section'));
    const header = document.querySelector('header')!;
    function update() {
      const top = header.offsetHeight + 36;
      const current = sections.filter(section => section.getBoundingClientRect().top <= top).at(-1);
      const atEnd = window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 2;
      setActive(atEnd ? sections[sections.length - 1].id : current?.id ?? 'start');
    }
    // A direct link can arrive before React has rendered the target.
    document.getElementById(window.location.hash.slice(1))?.scrollIntoView();
    update();
    window.addEventListener('scroll', update, { passive: true });
    window.addEventListener('resize', update);
    return () => {
      window.removeEventListener('scroll', update);
      window.removeEventListener('resize', update);
    };
  }, []);

  return (
    <>
      <header className="sticky top-0 z-30 border-b border-white/10 bg-[#0e0e16]/95 backdrop-blur-lg">
        <div className="manual-bar">
          <a href="#start" className="flex items-center gap-2 text-lg font-bold tracking-tight">
            <img src="/pulse.svg" alt="" width="31" height="31" />
            <span>Repo<span className="text-[#b8a5ff]">Pulse</span></span>
          </a>
          <div className="manual-tools">
            <label className="rp-control relative !min-h-10 shrink-0 focus-within:ring-2 focus-within:ring-violet-300 lg:hidden">
              <List size={17} aria-hidden /><ChevronDown size={13} aria-hidden />
              <select aria-label={tr('Índice de la guía')} value={active}
                className="absolute inset-0 w-full cursor-pointer opacity-0"
                onChange={e => { window.location.hash = e.target.value; }}>
                {chapters.map(c => <option value={c.id} key={c.id}>{c.title}</option>)}
              </select>
            </label>
            <GuideSearch chapters={chapters} />
          </div>
          <div className="ml-auto flex items-center gap-2">
            <LanguageSelector />
            <a className="rp-control !min-h-[34px]" href="./">{tr('Abrir RepoPulse')} <ArrowUpRight size={15} aria-hidden /></a>
          </div>
        </div>
      </header>
      <div className="manual-layout">
        <nav className="manual-index" aria-label={tr('Índice de la guía')}>
          <div className="mb-4 pl-3 text-xs font-semibold uppercase tracking-widest text-zinc-400">{tr('Índice de la guía')}</div>
          {chapters.map(({ id, title, icon: Icon }) => (
            <a key={id} href={'#' + id} aria-current={active === id ? 'location' : undefined}>
              <Icon size={17} aria-hidden /> {title}
            </a>
          ))}
        </nav>
        <main className="min-w-0">
          {chapters.map(({ id, title, icon: Icon, intro, topics, demo }, i) => (
            <section id={id} key={id} aria-labelledby={id + '-title'} className="manual-chapter">
              <div className="mb-3 flex items-center gap-2 text-sm font-medium text-violet-300">
                <Icon size={18} aria-hidden />
                <span className="font-mono text-xs">{String(i + 1).padStart(2, '0')}</span>
                {i === 0 && title}
              </div>
              <div className="flex flex-wrap items-center justify-between gap-3">
                {i === 0 ? <h1 id={id + '-title'}>{tr('Guía completa')}</h1> : <h2 id={id + '-title'}>{title}</h2>}
                {demo && (
                  <a className="manual-demo" href={'./?demo=' + demo} target="_blank" rel="noopener noreferrer">
                    <CirclePlay size={17} aria-hidden />{tr('Abrir demo')}<ArrowUpRight size={14} aria-hidden />
                    <span className="sr-only">{tr('Se abre en otra pestaña')}</span>
                  </a>
                )}
              </div>
              <p className="manual-intro">{intro}</p>
              <GuideImage chapter={chapters[i]} />
              {topics.map(topic => (
                <div key={topic.id} id={topic.id} className="manual-topic">
                  <h3>
                    <a className="group inline-flex items-baseline gap-2" href={'#' + topic.id} title={tr('Enlace a {0}', topic.title)}>
                      {topic.title}<Link2 size={16} aria-hidden className="shrink-0 self-center text-zinc-500 group-hover:text-violet-300" />
                    </a>
                  </h3>
                  {topic.paragraphs.map((paragraph, index) => (
                    <p key={index}>{paragraph.split('**').map((part, j) => j % 2 ? <strong key={j}>{part}</strong> : part)}</p>
                  ))}
                </div>
              ))}
            </section>
          ))}
          <a className="rp-control mb-14" href="#start"><ArrowUp size={15} aria-hidden />{tr('Volver al índice')}</a>
        </main>
      </div>
    </>
  );
}
