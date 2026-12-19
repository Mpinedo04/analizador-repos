import { tr } from '../i18n';
import type { AtlasRepoModel, GitTreeApiEntry } from '../types/github';
import {
  countTouches,
  sampleRevisions,
  type AtlasTrack,
  type HeatReport,
  type Revision,
} from '../utils/atlasHistory';
import { fetchAtlasPage, getRateLimitState } from './githubApi';
import { cachedAtlasPage, getStoredToken } from './storage';

type Commit = { sha: string; commit: { committer: { date: string } } };
type Detail = { files?: { filename: string; previous_filename?: string }[] };
type Tree = { tree: GitTreeApiEntry[]; truncated: boolean };

export function atlasReader(signal: AbortSignal) {
  // A hard ceiling per explicit action, shared by every repo in the selection.
  const token = getStoredToken();
  let budget = token ? 240 : 36;
  function page<T>(repo: AtlasRepoModel, path: string) {
    signal.throwIfAborted();
    const core = getRateLimitState().core;
    if (getStoredToken() !== token) throw new Error(tr('El token ha cambiado. Vuelve a abrir la vista.'));
    if (budget-- <= 0 || (core.resetAt && core.resetAt > Date.now() && core.remaining <= 8)) {
      throw new Error(tr('Pausa para proteger tu cuota. Prueba con menos repos o añade un token.'));
    }
    return fetchAtlasPage<T>(repo, path, signal);
  }

  function commits(repo: AtlasRepoModel, params = '') {
    const path = `commits?sha=${encodeURIComponent(repo.commitSha || repo.ref)}&per_page=100${params}`;
    return cachedAtlasPage(
      repo.fullName + '/' + path,
      async () => {
        const { data, next, last } = await page<Commit[]>(repo, path);
        const list = data.map((c) => ({ sha: c.sha, at: Date.parse(c.commit.committer.date) }));
        if (list.some((c) => !Number.isFinite(c.at))) throw new Error(tr('GitHub devolvió un commit sin fecha.'));
        return { list, next, last };
      },
      (p) => p.list.length
    );
  }

  async function heat(
    repo: AtlasRepoModel,
    limit: number,
    now: number,
    progress: (text: string) => void
  ): Promise<HeatReport> {
    const start = now - 30 * 86400_000;
    const recent: Revision[] = [];
    let next = true;
    for (let i = 1; next && recent.length < limit; i++) {
      const result = await commits(repo, `&since=${new Date(start).toISOString()}&page=${i}`);
      recent.push(...result.list.filter((c) => c.at >= start && c.at <= now));
      next = result.next && result.list.length > 0;
    }
    const selected = [...new Set(recent.map((c) => c.sha))].slice(0, limit);
    const changes: string[][] = new Array(selected.length);
    let incomplete = false;
    let completed = 0;
    let nextIdx = 0;
    let firstError: unknown = null;

    // Bounded concurrency (~3–4x faster on active repos) while respecting the shared budget & abort signal.
    const concurrency = Math.min(selected.length, token ? 4 : 2);
    const localAbort = new AbortController();
    const onParentAbort = () => localAbort.abort(signal.reason);
    signal.addEventListener('abort', onParentAbort, { once: true });

    const fetchDetail = (sha: string) =>
      cachedAtlasPage(
        repo.fullName + '/detail/' + sha,
        async () => {
          const paths: string[] = [];
          for (let i = 1; i <= 3; i++) {
            localAbort.signal.throwIfAborted();
            const { data, next } = await page<Detail>(repo, `commits/${sha}?per_page=100&page=${i}`);
            if (!data.files) return { paths, partial: true };
            for (const f of data.files) {
              paths.push(f.filename);
              if (f.previous_filename) paths.push(f.previous_filename);
            }
            if (!next) return { paths, partial: false };
          }
          // Avoid unbounded requests on large merges. Surface any missing paths.
          return { paths, partial: true };
        },
        (d) => d.paths.length
      );

    try {
      const workers = Array.from({ length: concurrency }, async () => {
        while (!firstError && !localAbort.signal.aborted) {
          const idx = nextIdx++;
          if (idx >= selected.length) return;
          const sha = selected[idx];
          try {
            const detail = await fetchDetail(sha);
            changes[idx] = detail.paths;
            incomplete ||= detail.partial;
            completed += 1;
            progress(`${repo.name} · ${completed}/${selected.length} commits`);
          } catch (err) {
            if (!firstError) {
              firstError = err;
              localAbort.abort(err);
            }
            return;
          }
        }
      });
      await Promise.all(workers);
      if (firstError) throw firstError;
    } finally {
      signal.removeEventListener('abort', onParentAbort);
    }

    return {
      counts: countTouches(changes),
      commits: changes.length,
      more: next || recent.length > limit,
      incomplete,
    };
  }

  async function track(
    repo: AtlasRepoModel,
    max: number,
    progress: (text: string) => void
  ): Promise<AtlasTrack> {
    const head = await commits(repo);
    const current = head.list[0];
    if (!current) throw new Error(tr('No hay commits accesibles en {0}.', repo.name));
    let revisions = head.list;
    if (head.next) {
      if (head.last <= 1) throw new Error(tr('GitHub no indicó la primera versión de {0}.', repo.name));
      const tail = await commits(repo, '&page=' + head.last);
      const first = tail.list.at(-1);
      if (!first) throw new Error(tr('Falta la primera versión de {0}.', repo.name));
      if (head.last === 2) revisions = [...tail.list, ...head.list];
      else {
        revisions = [first, current];
        for (let i = 1; i < max - 1; i++) {
          const until = first.at + ((current.at - first.at) * i) / (max - 1);
          const cut = new Date(until).toISOString();
          const c = await cachedAtlasPage<Revision | null>(
            repo.fullName + '/' + current.sha + '/' + cut,
            async () => {
              const { data } = await page<Commit[]>(
                repo,
                `commits?sha=${current.sha}&per_page=1&until=${cut}`
              );
              return data[0] ? { sha: data[0].sha, at: Date.parse(data[0].commit.committer.date) } : null;
            },
            () => 1
          );
          if (c) revisions.push(c);
        }
      }
    }
    // Git dates only resolve to seconds. Prefer HEAD for simultaneous commits.
    const distinct = new Map(revisions.map((c) => [c.at, c]));
    distinct.set(current.at, current);
    const cuts = sampleRevisions(Array.from(distinct.values()), max);
    const samples: AtlasTrack['samples'] = [];
    for (const cut of cuts) {
      progress(tr('{0} · versión {1}/{2}', repo.name, samples.length + 1, cuts.length));
      if (cut.sha === repo.commitSha) {
        samples.push(cut);
        continue;
      }
      const result = await cachedAtlasPage(
        repo.fullName + '/tree/' + cut.sha,
        async () => {
          const { data } = await page<Tree>(repo, `git/trees/${cut.sha}?recursive=1`);
          return {
            truncated: data.truncated,
            entries: data.tree
              .filter((f) => f.type === 'blob')
              .map(({ path, mode, type, sha, size }) => ({ path, mode, type, sha, size })),
          };
        },
        (tree) => tree.entries.length
      );
      samples.push({
        ...cut,
        tree: {
          ...result,
          fullName: repo.fullName,
          owner: repo.owner,
          name: repo.name,
          ref: cut.sha,
          commitSha: cut.sha,
          isPrivate: repo.isPrivate,
          fetchedAt: Date.now(),
        },
      });
    }
    return { repo, samples };
  }
  return { heat, track };
}
