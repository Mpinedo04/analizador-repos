import type { MutableRefObject } from 'react';
import * as THREE from 'three';
import type { AtlasFileEntry, AtlasRepoModel, AtlasSizeMetric } from '../../../types/github';
import type { HeatReport } from '../../../utils/atlasHistory';
import type {
  GalleryDoorPlan, GalleryFloorExhibitPlan, GalleryFramePlan, GalleryLocation,
} from '../../../utils/atlasGalleryLayout';

export interface CodeAtlasWalkCanvasProps {
  visibleRepos: AtlasRepoModel[];
  reposByFullName: Map<string, AtlasRepoModel>;
  location: GalleryLocation;
  metric: AtlasSizeMetric;
  languageFilter: string | null;
  searchQuery: string;
  heat?: Map<string, HeatReport>;
  heatActive?: boolean;
  heatLoading?: boolean;
  onToggleHeat?: () => void;
  tourTriggerSignal?: number;
  isFullscreen: boolean;
  inspectorOpen: boolean;
  onNavigateLocation: (next: GalleryLocation) => void;
  onSelectFile?: (repoFullName: string, file: AtlasFileEntry) => void;
  onOpenFile: (
    repo: AtlasRepoModel,
    file: AtlasFileEntry,
    options?: { wasFpsLocked?: boolean }
  ) => void;
  resumeFpsRef?: MutableRefObject<(() => void) | null>;
  onToggleInspector: () => void;
  onEnterFpsFullscreen: () => void;
  onToggleFullscreen: () => void;
  onFallbackTo2D: () => void;
}

export type WalkTarget =
  | { kind: 'door'; id: string; door: GalleryDoorPlan }
  | { kind: 'frame'; id: string; frame: GalleryFramePlan }
  | { kind: 'exhibit'; id: string; exhibit: GalleryFloorExhibitPlan };

export interface InteractiveEntry {
  target: WalkTarget;
  group: THREE.Group;
  highlightMaterials: THREE.MeshStandardMaterial[];
  baseEmissiveIntensity: number;
}

export const EYE_HEIGHT = 1.68;
export const CROUCH_HEIGHT = 1.06;
export const WALK_SPEED = 4.1;
export const SPRINT_SPEED = 7.2;
export const JUMP_IMPULSE = 4.55;
export const GRAVITY = 13.8;
export const MAX_PEDESTAL_GLB_PER_WING = 4;
export const WALK_THEME_STORAGE_KEY = 'repopulse_walk_theme_v1';

export type GalleryLightMode = 'dark' | 'light';

export function readStoredLightMode(): GalleryLightMode {
  try {
    return localStorage.getItem(WALK_THEME_STORAGE_KEY) === 'light' ? 'light' : 'dark';
  } catch {
    return 'dark';
  }
}

export function galleryLocationKey(loc: GalleryLocation): string {
  return loc.kind === 'lobby'
    ? 'lobby'
    : `${loc.repoFullName.toLowerCase()}::${loc.dirPath}::${loc.wing}`;
}

export function wrapAngleDiff(diff: number): number {
  let d = diff;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
}
