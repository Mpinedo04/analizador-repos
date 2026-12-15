import type { AtlasLineCountResult, AtlasRepoModel, CachedGitTree } from '../types/github';
import { ancestors, buildAtlasRepoModel } from './codeAtlas';

export type HeatReport = {
  counts: Map<string, number>;
  commits: number;
  more: boolean;
  incomplete: boolean;
};

export const HEAT_STOPS = [
  { min: 0, color: '#527aa7', label: '0' },
  { min: 1, color: '#f6bc61', label: '1–2' },
  { min: 3, color: '#ff8238', label: '3–5' },
  { min: 6, color: '#ff494c', label: '6+' },
];

export function heatColor(count: number, partial: boolean) {
  if (partial && count === 0) return '#797989';
  return HEAT_STOPS.filter((s) => count >= s.min).at(-1)!.color;
}

// Count a commit only once in each folder, including both sides of a move.
export function countTouches(changes: string[][]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const files of changes) {
    const paths = new Set<string>();
    for (const file of files) {
      paths.add(file);
      for (const dir of ancestors(file)) paths.add(dir);
    }
    for (const path of paths) counts.set(path, (counts.get(path) ?? 0) + 1);
  }
  return counts;
}

export type Revision = { at: number; sha: string };
export type AtlasSnapshot = Revision & { tree?: CachedGitTree };
export type AtlasTrack = { repo: AtlasRepoModel; samples: AtlasSnapshot[] };

// Each stop is an observed commit, never a synthetic intermediate tree.
export function sampleRevisions(list: Revision[], max: number) {
  const sorted = [...list].sort((a, b) => a.at - b.at);
  if (sorted.length <= max) return sorted;
  return Array.from({ length: max }, (_, i) => sorted[Math.round((i * (sorted.length - 1)) / (max - 1))]);
}

export function timelineFor(tracks: AtlasTrack[]) {
  const changes = new Map<number, number>();
  let repoMax = 1;
  let fileMax = 1;
  let truncated = false;
  for (const { repo, samples } of tracks) {
    let previousSize = 0;
    for (const sample of samples) {
      let size = 0;
      if (sample.tree) {
        truncated ||= sample.tree.truncated;
        for (const entry of sample.tree.entries) {
          if (entry.type !== 'blob') continue;
          size += entry.size ?? 0;
          fileMax = Math.max(fileMax, entry.size ?? 0);
        }
      } else {
        truncated ||= repo.truncated;
        size = repo.dirs.get('')?.size ?? 0;
        for (const file of repo.files.values()) fileMax = Math.max(fileMax, file.size);
      }
      repoMax = Math.max(repoMax, size);
      changes.set(sample.at, (changes.get(sample.at) ?? 0) + size - previousSize);
      previousSize = size;
    }
  }
  const ordered = Array.from(changes.keys()).sort((a, b) => a - b);
  let total = 0;
  const sizes = ordered.map((at) => {
    total += changes.get(at) ?? 0;
    return total;
  });
  return { dates: ordered, sizes, repoMax, fileMax, truncated };
}

// Retain only the current model for each track. Replaying a long timeline
// must not keep a second, fully expanded Map for every sampled Git tree.
// Optionally reuses already-cached immutable SHA line counts locally (0 network calls).
export function makeFrameReader(
  tracks: AtlasTrack[],
  lookupCachedLines: (sha: string) => AtlasLineCountResult | undefined = () => undefined
) {
  const latest = new Map<AtlasTrack, { sample: AtlasSnapshot; model: AtlasRepoModel }>();
  return (at: number) => {
    const frame: AtlasRepoModel[] = [];
    for (const track of tracks) {
      const sample = track.samples.filter((s) => s.at <= at).at(-1);
      if (!sample) continue;
      let current = latest.get(track);
      if (current?.sample !== sample) {
        const base = sample.tree
          ? buildAtlasRepoModel(sample.tree, lookupCachedLines, track.repo.isDemo)
          : track.repo;
        current = { sample, model: { ...base, ref: sample.sha, snapshotAt: sample.at } };
        latest.set(track, current);
      }
      frame.push(current.model);
    }
    return frame;
  };
}
