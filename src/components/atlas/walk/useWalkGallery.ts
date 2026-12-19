import type { CodeAtlasWalkCanvasProps } from './walkTypes';
import { useWalkState } from './useWalkState';
import { useWalkNavigation } from './useWalkNavigation';
import { useWalkRenderer } from './useWalkRenderer';
import { useWalkRoom } from './useWalkRoom';

export function useWalkGallery(props: CodeAtlasWalkCanvasProps) {
  const state = useWalkState(props);
  const navigation = useWalkNavigation(state);
  useWalkRenderer(state, navigation);
  useWalkRoom(state);

  return { state, navigation };
}

export type WalkGallery = ReturnType<typeof useWalkGallery>;
