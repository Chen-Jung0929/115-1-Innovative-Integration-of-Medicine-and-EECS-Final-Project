import type { DetectionFrame, VideoJob, VideoReply } from './videoJob';
import { HEAVY_SHA256 } from './heavyCache';
import { preparePoseRuntime, workerWasmBase } from './workerRuntime';

export type WorkerMode = 'auto' | 'require' | 'off';
export class WorkerUnavailable extends Error {
  constructor() { super('此影片無法使用背景解碼。'); }
}

/** The existing video-element path remains available on small or unsupported devices. */
export function heavyCapacity(hash = HEAVY_SHA256): 0 | 1 | 2 {
  if (hash !== HEAVY_SHA256 || typeof Worker === 'undefined' || typeof OffscreenCanvas === 'undefined' ||
      typeof VideoDecoder === 'undefined' || typeof VideoFrame === 'undefined') return 0;
  const memory = (navigator as Navigator & { deviceMemory?: number }).deviceMemory;
  if (memory !== undefined && memory < 4) return 0;
  return navigator.hardwareConcurrency >= 6 && memory !== undefined && memory >= 8 ? 2 : 1;
}

export interface SequentialResult {
  frames: Map<number, DetectionFrame>;
  inference: number;
  decode: number;
}

/** Nothing is passed to tracking until the whole worker run succeeds. Never concatenate a retry. */
export function collectDetections(
  worker: Worker, job: VideoJob, signal: AbortSignal, report: (done: number) => void,
): Promise<SequentialResult> {
  return new Promise((resolve, reject) => {
    const frames = new Map<number, DetectionFrame>();
    let timer: ReturnType<typeof setTimeout>;
    let lastIndex = -1, lastTime = -1, finished = false;
    function stop() {
      finished = true;
      clearTimeout(timer);
      signal.removeEventListener('abort', abort);
      worker.terminate();
    }
    function abort() { stop(); reject(signal.reason); }
    function fail() { if (!finished) { stop(); reject(new WorkerUnavailable()); } }
    function resetTimer() {
      clearTimeout(timer);
      timer = setTimeout(fail, 60_000);
    }
    if (signal.aborted) { abort(); return; }
    signal.addEventListener('abort', abort, { once: true });
    worker.onmessage = ({ data }: MessageEvent<VideoReply>) => {
      if (finished) return;
      if (data.type === 'frame') {
        const { index, sourceTimeMs } = data.frame;
        if (!Number.isInteger(index) || index <= lastIndex || index >= job.grid.count ||
            !Number.isFinite(sourceTimeMs) || sourceTimeMs < 0 || sourceTimeMs <= lastTime ||
            Math.floor(sourceTimeMs * job.grid.hz / 1000 + 0.5) !== index) {
          fail(); return;
        }
        lastIndex = index;
        lastTime = sourceTimeMs;
        frames.set(index, data.frame);
        resetTimer();
        report(index + 1);
      } else if (data.type === 'done' && frames.size) {
        stop();
        resolve({ frames, inference: data.inference, decode: data.decode });
      } else fail();
    };
    worker.onerror = worker.onmessageerror = fail;
    resetTimer();
    try { worker.postMessage(job); }
    catch { fail(); }
  });
}

// Loading the constructor does not create a Worker or start a VIDEO graph.
export const loadHeavyWorker = () => import('./heavy.worker?worker&inline');

export async function detectSequentially(
  grid: VideoJob['grid'], model: Uint8Array, signal: AbortSignal, report: (done: number) => void,
): Promise<SequentialResult> {
  // The production worker is a same-page blob and inherits the page's network policy.
  // Only explicit Heavy preparation or analysis loads this chunk.
  signal.throwIfAborted();
  try {
    const [{ default: HeavyWorker }, runtime] = await Promise.all([loadHeavyWorker(), preparePoseRuntime(signal)]);
    signal.throwIfAborted();
    const wasmBase = workerWasmBase();
    return await collectDetections(new HeavyWorker(), { grid, model, wasmBase, ...(runtime ? { runtime } : {}) }, signal, report);
  } catch {
    signal.throwIfAborted();
    throw new WorkerUnavailable();
  }
}
