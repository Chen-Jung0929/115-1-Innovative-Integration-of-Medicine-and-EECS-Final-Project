export const MAX_MODEL_BYTES = 50 * 1024 * 1024;
export type ModelProgress = (message: string, amount: string) => void;

/** Limit UI updates to one per 100 kB. Do not use compressed Content-Length as the total. */
export function modelDownloadProgress(name: string, show: ModelProgress) {
  let lastTenth = 0;
  return (received: number) => {
    const tenth = Math.floor(received / 100_000);
    if (tenth > lastTenth) {
      lastTenth = tenth;
      const amount = `${(tenth / 10).toFixed(1)} MB`;
      show(`下載 ${name} 模型 · 已收到 ${amount}`, amount);
    }
  };
}

/** A slow, advancing download is usable. Abort only a stalled request or a cancelled operation. */
export async function downloadModel(
  url: string, signal: AbortSignal, idleMs: number, onBytes?: (received: number) => void,
  maxBytes = MAX_MODEL_BYTES,
): Promise<ArrayBuffer | null> {
  const body = await readAsset(url, signal, idleMs, onBytes, undefined, Math.min(maxBytes, MAX_MODEL_BYTES));
  if (!body) return null;
  const bytes = new Uint8Array(body.received);
  let offset = 0;
  for (const chunk of body.chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes.buffer;
}

export async function downloadWasm(url: string, signal: AbortSignal): Promise<Blob | null> {
  const type = 'application/wasm';
  const body = await readAsset(url, signal, 60_000, undefined, type);
  return body ? new Blob(body.chunks, { type }) : null;
}

/** The SDK and its weights can both take longer than a minute on a slow connection. */
async function readAsset(
  url: string, signal: AbortSignal, idleMs: number, onBytes?: (received: number) => void, expectedType?: string,
  maxBytes = MAX_MODEL_BYTES,
) {
  signal.throwIfAborted();
  const idle = new AbortController();
  const request = AbortSignal.any([signal, idle.signal]);
  let timer: ReturnType<typeof setTimeout> | undefined;
  function resetTimeout() {
    clearTimeout(timer);
    timer = setTimeout(() => idle.abort(), idleMs);
  }
  resetTimeout();
  try {
    const response = await fetch(url, { signal: request });
    request.throwIfAborted();
    // Hosts serving an SPA can return index.html for a missing local asset.
    if (response.status === 404 || (response.ok && response.headers.get('content-type')?.includes('text/html'))) {
      await response.body?.cancel();
      return null;
    }
    if (!response.ok || !response.body ||
        (expectedType && response.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase() !== expectedType)) {
      await response.body?.cancel();
      throw new Error('model-unavailable');
    }
    const reader = response.body.getReader();
    const cancel = () => { void reader.cancel().catch(() => {}); };
    request.addEventListener('abort', cancel, { once: true });
    try {
      let received = 0;
      const chunks: Uint8Array<ArrayBuffer>[] = [];
      resetTimeout();
      for (;;) {
        const { done, value } = await reader.read();
        request.throwIfAborted();
        if (done) break;
        if (!value.byteLength) continue;
        received += value.byteLength;
        if (received > maxBytes) {
          cancel();
          throw new Error('model-too-large');
        }
        chunks.push(value);
        resetTimeout();
        // Fetch exposes decoded bytes. A compressed Content-Length is not a valid total.
        onBytes?.(received);
      }
      if (!received) throw new Error('empty-model');
      return { chunks, received };
    } finally {
      request.removeEventListener('abort', cancel);
      reader.releaseLock();
    }
  } finally {
    clearTimeout(timer);
  }
}
