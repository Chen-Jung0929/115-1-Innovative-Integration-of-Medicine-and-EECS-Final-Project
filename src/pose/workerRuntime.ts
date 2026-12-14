import { FilesetResolver } from '@mediapipe/tasks-vision';
import { createPoseEngine } from './mediapipe';
import { downloadWasm } from './modelDownload';

export interface PoseRuntime { wasm: Blob; loader?: Blob }
let cached: PoseRuntime | undefined;
let pending: ReturnType<typeof startDownload> | undefined;

export function workerWasmBase() {
  return new URL(`${import.meta.env.BASE_URL}mediapipe/wasm`, location.href).href;
}

/** Share immutable SDK files only. Every new camera take and each video still
 * need a new VIDEO engine with an independent clock and tracking history. */
export async function createSinglePoseEngine(model: Uint8Array, base?: string, runtime = cached) {
  if (runtime) {
    const urls: string[] = [];
    try {
      urls.push(URL.createObjectURL(runtime.wasm));
      if (runtime.loader) urls.push(URL.createObjectURL(runtime.loader));
      return await createPoseEngine(model, 1, base, urls[0], urls[1]);
    } catch { /* If blob URLs are blocked, retry the original same-origin SDK paths. */ }
    finally { for (const url of urls) URL.revokeObjectURL(url); }
  }
  return createPoseEngine(model, 1, base);
}

async function readRuntime(signal: AbortSignal): Promise<PoseRuntime | undefined> {
  try {
    const { wasmBinaryPath, wasmLoaderPath } = await FilesetResolver.forVisionTasks(workerWasmBase());
    signal.throwIfAborted();
    // Package the unmodified classic loader as a separate, lazy Vite asset.
    // Only use it for its matching SDK variant, never for a custom loader.
    const script = wasmLoaderPath?.endsWith('/vision_wasm_internal.js')
      ? import('@mediapipe/tasks-vision/vision_wasm_internal.js?raw')
        .then(m => new Blob([m.default], { type:'text/javascript' })).catch(() => undefined)
      : undefined;
    const wasm = await downloadWasm(wasmBinaryPath, signal);
    if (!wasm) return;
    const header = new Uint8Array(await wasm.slice(0, 4).arrayBuffer());
    const loader = await script;
    signal.throwIfAborted();
    // The SDK validates the module when it instantiates each graph.
    if (header[0] !== 0 || header[1] !== 97 || header[2] !== 115 || header[3] !== 109) return;
    cached = { wasm, ...(loader ? { loader } : {}) };
    return cached;
  } catch { return undefined; }
}

function startDownload() {
  const controller = new AbortController();
  const consumers = new Set<() => void>();
  const done = readRuntime(controller.signal).finally(() => {
    if (pending?.controller === controller) pending = undefined;
  });
  return { controller, consumers, done };
}

/** A Heavy preload and a Full camera start can overlap. Each can cancel
 * independently. Abort the actual transfer only when nobody still needs it. */
export function preparePoseRuntime(signal: AbortSignal): Promise<PoseRuntime | undefined> {
  if (signal.aborted) return Promise.resolve(undefined);
  if (cached) return Promise.resolve(cached);
  const job = pending ??= startDownload();
  return new Promise(resolve => {
    function cancel() {
      job.consumers.delete(cancel);
      if (!job.consumers.size) {
        if (pending === job) pending = undefined;
        job.controller.abort();
      }
      resolve(undefined);
    }
    job.consumers.add(cancel);
    signal.addEventListener('abort', cancel, { once:true });
    void job.done.then(value => {
      signal.removeEventListener('abort', cancel);
      job.consumers.delete(cancel);
      resolve(value);
    });
  });
}
