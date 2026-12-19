import type {
  AtlasRepoModel, AtlasSizeMetric, AtlasViewDimension, Watchlist,
} from '../../../types/github';
import type { AtlasLayoutMode } from '../../../utils/atlasGridLayout';
import { mergeRepoLanguages } from '../../../utils/codeAtlas';

export interface AtlasSearchableItem {
  nodeKey: string;
  repoFullName: string;
  kind: 'dir' | 'file';
  path: string;
  name: string;
  detail: string;
}

export interface AtlasCommandBridge {
  hasRepos: boolean;
  dimension: AtlasViewDimension;
  layoutMode: AtlasLayoutMode;
  gravityEnabled: boolean;
  lens: 'size' | 'heat' | 'history';
  toggleDimension: () => void;
  openWalkMode: () => void;
  toggleLayoutMode: () => void;
  toggleGravity: () => void;
  openLens: (lens: 'size' | 'heat' | 'history') => void;
  startTour: () => void;
  loadDemo: () => void;
  focusItem: (item: AtlasSearchableItem) => void;
  getSearchableItems: () => AtlasSearchableItem[];
  openShareCard: () => void;
}

export interface CodeAtlasViewProps {
  hasToken: boolean;
  watchlists: Watchlist[];
  /** Optional list of already-loaded repos from Comparator or Profile so user can import them in 1 click */
  importableRepoNames: string[];
  onOpenRadiography: (fullName: string, fromDemo?: boolean) => void;
  onOpenTokenModal: () => void;
  onOpenShareCard?: (
    visibleRepos: AtlasRepoModel[],
    merged: ReturnType<typeof mergeRepoLanguages>,
    metric: AtlasSizeMetric
  ) => void;
  atlasBridgeRef?: React.MutableRefObject<AtlasCommandBridge | null>;
}

export const MAX_MULTI_REPOS = 12;
