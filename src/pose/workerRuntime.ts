import { FilesetResolver } from '@mediapipe/tasks-vision';

let binary: Blob | undefined;
const pending = new WeakMap<AbortSignal, Promise<Blob | undefined>>();
export function workerWasmBase() {
  return new URL(`${import.meta.env.BASE_URL}mediapipe/wasm`, location.href).href;
}

/** Fetch the same local WASM once per tab, even when two fresh workers start together.
 * On a cache miss/failure the SDK can still load the original URL itself. */
export function workerBinary(signal: AbortSignal): Promise<Blob | undefined> {
  if (binary) return Promise.resolve(binary);
  const active = pending.get(signal);
  if (active) return active;
  const request = (async () => {
    try {
      const { wasmBinaryPath } = await FilesetResolver.forVisionTasks(workerWasmBase());
      signal.throwIfAborted();
      const response = await fetch(wasmBinaryPath, { signal:AbortSignal.any([signal, AbortSignal.timeout(30_000)]) });
      if (!response.ok || !response.headers.get('content-type')?.startsWith('application/wasm')) return;
      const data = await response.blob();
      const header = new Uint8Array(await data.slice(0, 4).arrayBuffer());
      signal.throwIfAborted();
      // Keep compilation off the UI thread. The SDK validates the module in each worker.
      if (header[0] === 0 && header[1] === 97 && header[2] === 115 && header[3] === 109) binary = data;
      return binary;
    } catch { return undefined; }
    finally { pending.delete(signal); }
  })();
  pending.set(signal, request);
  return request;
}
