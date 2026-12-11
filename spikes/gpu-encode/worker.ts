// Spike worker: probe capabilities, or run the full export on an OffscreenCanvas.
import { probeCapabilities } from './capabilities';
import { runSpike } from './pipeline';
import { type SpikeMetrics, type WorkerRequest, type WorkerResponse } from './types';

// tsconfig uses the DOM lib, so type the worker scope by hand.
const scope = self as unknown as {
  postMessage(msg: WorkerResponse, transfer?: Transferable[]): void;
  onmessage: ((ev: MessageEvent<WorkerRequest>) => void) | null;
};
const post = (msg: WorkerResponse, transfer: Transferable[] = []) => scope.postMessage(msg, transfer);

scope.onmessage = (ev) => {
  const req = ev.data;
  if (req.type === 'probe') {
    post({ type: 'probe', capabilities: probeCapabilities('worker') });
    return;
  }
  runSpike('worker', (w, h) => new OffscreenCanvas(w, h), req.options, req.assets, {
    log: (message) => post({ type: 'log', message }),
    progress: (value, phase) => post({ type: 'progress', value, phase }),
  }).then(
    ({ buffer, metrics }) => post({ type: 'done', buffer, metrics }, [buffer]),
    (e: unknown) =>
      post({
        type: 'failed',
        error: e instanceof Error ? e.message : String(e),
        metrics: (e as { metrics?: SpikeMetrics }).metrics ?? null,
      }),
  );
};
