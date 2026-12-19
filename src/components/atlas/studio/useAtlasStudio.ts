import type { CodeAtlasViewProps } from './studioTypes';
import { useStudioState } from './useStudioState';
import { useStudioGraph } from './useStudioGraph';
import { useRepoLoading } from './useRepoLoading';
import { useAtlasNavigation } from './useAtlasNavigation';
import { useRepoActions } from './useRepoActions';
import { useAtlasLegend } from './useAtlasLegend';
import { useStudioTour } from './useStudioTour';
import { useAtlasCommands } from './useAtlasCommands';

export function useAtlasStudio(props: CodeAtlasViewProps) {
  const state = useStudioState(props);
  const model = useStudioGraph(state);
  const loading = useRepoLoading(state, model);
  const navigation = useAtlasNavigation(state, model, loading);
  const actions = useRepoActions(state, model, loading);
  const legend = useAtlasLegend(state, model);
  const tour = useStudioTour(state, model, legend);
  const commands = useAtlasCommands(state, model, loading, navigation, legend, tour);

  return { state, model, loading, navigation, actions, legend, tour, commands };
}

export type AtlasStudio = ReturnType<typeof useAtlasStudio>;
