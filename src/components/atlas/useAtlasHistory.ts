import { tr } from '../../i18n';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { demoHeat, demoTrack } from '../../data/demoAtlasData';
import { CACHE_TTL_MS, getCachedBlobLines } from '../../services/storage';
import { atlasReader } from '../../services/atlasHistory';
import type { AtlasRepoModel } from '../../types/github';
import { makeFrameReader, timelineFor, type AtlasTrack, type HeatReport } from '../../utils/atlasHistory';
import { FRAME_FADE_MS, transitionGraph, type AtlasVisibleGraph } from '../../utils/codeAtlasPhysics';
import { usePanelVisible } from '../ModePanel';

export type Lens = 'size' | 'heat' | 'history';
const emptyTracks: AtlasTrack[] = [];

export function useAtlasHistory(repos: AtlasRepoModel[], hasToken: boolean) {
  const panelVisible = usePanelVisible();
  const [lens, setLens] = useState<Lens>('size');
  const [heat, setHeat] = useState<Map<string, HeatReport>>();
  const [tracks, setTracks] = useState<AtlasTrack[]>(emptyTracks);
  const [progress, setProgress] = useState('');
  const [error, setError] = useState('');
  const [index, setIndex] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);
  const controller = useRef<AbortController>();
  const windowEnd = useRef(0);
  const step = Math.max(1, Math.min(30, Math.floor((hasToken ? 120 : 21) / Math.max(1, repos.length))));
  const maxCuts = hasToken ? 10 : Math.max(2, Math.min(10, Math.floor(35 / Math.max(1, repos.length) / 2)));

  function reset() {
    controller.current?.abort();
    setLens('size');
    setProgress('');
    setError('');
    setPlaying(false);
    setIndex(0);
    setHeat(undefined);
    setTracks(emptyTracks);
  }

  useEffect(() => {
    // Removing/hiding a loaded repo can reuse the data. A new selection must
    // never silently issue a second batch of requests.
    if (
      progress ||
      (heat && repos.some((r) => !heat.has(r.fullName))) ||
      (tracks.length && repos.some((r) => !tracks.some((t) => t.repo === r))) ||
      !repos.length
    ) {
      reset();
    }
  }, [repos]);
  useEffect(() => {
    reset();
    return () => controller.current?.abort();
  }, [hasToken]);
  useEffect(() => {
    if (!panelVisible && progress) reset();
  }, [panelVisible, progress]);

  async function open(next: Lens, extend = false) {
    if (!extend) reset();
    if (next === 'size' || !repos.length) return;
    if (next === 'heat' && !extend && Date.now() - windowEnd.current >= CACHE_TTL_MS)
      windowEnd.current = Date.now();
    const abort = new AbortController();
    controller.current = abort;
    const reader = atlasReader(abort.signal);
    setLens(next);
    setError('');
    const results = new Map(extend ? heat : undefined);
    const history: AtlasTrack[] = [];
    const notify = (text: string) => {
      if (!abort.signal.aborted) setProgress(text);
    };
    try {
      for (const repo of repos) {
        abort.signal.throwIfAborted();
        notify(tr('{0} · buscando commits…', repo.name));
        if (next === 'heat') {
          const prev = results.get(repo.fullName);
          if (prev && !prev.more) continue;
          results.set(
            repo.fullName,
            repo.isDemo
              ? demoHeat(repo)
              : await reader.heat(repo, (prev?.commits ?? 0) + step, windowEnd.current, notify)
          );
        } else {
          history.push(repo.isDemo ? demoTrack(repo) : await reader.track(repo, maxCuts, notify));
        }
      }
      if (abort.signal.aborted) return;
      if (next === 'heat') setHeat(results);
      else setTracks(history);
    } catch (e) {
      if (!abort.signal.aborted)
        setError(e instanceof Error ? e.message : tr('No se pudo consultar el historial.'));
    } finally {
      if (!abort.signal.aborted) setProgress('');
    }
  }

  const active = useMemo(() => tracks.filter((t) => repos.includes(t.repo)), [tracks, repos]);
  const timeline = useMemo(() => timelineFor(active), [active]);
  const frame = useMemo(() => makeFrameReader(active, getCachedBlobLines), [active]);
  const last = timeline.dates.length - 1;
  const position = Math.min(index, last);
  const date = timeline.dates[position];
  const visible = useMemo(() => (date == null ? repos : frame(date)), [date, repos, frame]);
  const reports = repos.flatMap((repo) => heat?.get(repo.fullName) ?? []);

  useEffect(() => {
    if (!playing || !panelVisible) return;
    if (position >= last) {
      setPlaying(false);
      return;
    }
    const timer = setTimeout(() => setIndex(position + 1), 1400 / speed);
    return () => clearTimeout(timer);
  }, [playing, panelVisible, position, last, speed]);

  return {
    lens,
    open,
    reset,
    progress,
    error,
    heat,
    reports,
    step,
    maxCuts,
    visible,
    timeline,
    position,
    last,
    date,
    playing,
    speed,
    setSpeed,
    seek: (value: number) => {
      setPlaying(false);
      setIndex(Math.max(0, Math.min(value, last)));
    },
    play: () => {
      if (position >= last) setIndex(0);
      setPlaying(!playing);
    },
  };
}

export function useFrameTransition(graph: AtlasVisibleGraph, date?: number) {
  const previous = useRef({ graph, date });
  const [drawing, setDrawing] = useState(graph);
  useLayoutEffect(() => {
    const before = previous.current;
    previous.current = { graph, date };
    if (
      before.date == null ||
      date == null ||
      before.date === date ||
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    ) {
      setDrawing(graph);
      return;
    }
    setDrawing(transitionGraph(before.graph, graph, performance.now()));
    const timer = setTimeout(() => setDrawing(graph), FRAME_FADE_MS);
    return () => clearTimeout(timer);
  }, [graph, date]);
  return date == null ? graph : drawing;
}
