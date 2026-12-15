import { makeSolver, type StepRequest } from './atlasSimulation';

let solve: ReturnType<typeof makeSolver> | undefined;
self.onmessage = ({ data }: MessageEvent<StepRequest>) => {
  if (data.layout) solve = makeSolver(data.layout);
  if (!solve) throw new Error('Falta la estructura del mapa.');
  const result = solve(data);
  self.postMessage(result, { transfer: [result.state.buffer] });
};
