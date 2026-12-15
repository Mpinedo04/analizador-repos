import { useEffect, useState } from 'react';
import { AtlasSimulation } from '../../utils/atlasSimulation';

export function useAtlasSimulation(is3D: boolean, visible: boolean) {
  const [simulation] = useState(
    () =>
      new AtlasSimulation(
        is3D,
        () => new Worker(new URL('../../utils/atlasPhysics.worker.ts', import.meta.url), { type: 'module' })
      )
  );
  useEffect(() => {
    if (visible) return () => simulation.dispose();
  }, [simulation, visible]);
  return simulation;
}
