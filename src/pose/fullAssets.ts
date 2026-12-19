import { modelHash } from './heavyCache';
import { downloadModel } from './modelDownload';

// Only these public files can enter this cache. Keys, lengths and digests never
// come from a session, a chosen file, a URL parameter or a cached response.
export const FULL_ASSETS = {
  full: { path:'models/pose_landmarker_full.task', bytes:9_398_198, sha:'5134a3aad27a58b93da0088d431f366da362b44e3ccfbe3462b3827a839011b1' },
  pelvis: { path:'student/pelvis-student-v5-full.json', bytes:161_295, sha:'f68f6c4d7b024961f000b9c7ff2234f8fe6ed5d71a03ae29c91c169e653fb1d3' },
  angles: { path:'student/angles-student-v3-full.json', bytes:304_577, sha:'6b72ebb1f2137c81382ca4377c14295e0895baf016e5b2dca10ce4af7e948b96' },
  meta: { path:'enhancer/meta.json', bytes:2_836, sha:'9d36815d82c2a659ae13d6fc86c46fa256957dd5e278f73515fd2358069200a6' },
  weights: { path:'enhancer/weights.bin', bytes:1_993_636, sha:'7e1ce428fc2238366cf9c93542bd52ca63a64a0ae39b85ea12d4534e5872f0c7' },
} as const;
export type FullAsset = keyof typeof FULL_ASSETS;
export const FULL_FALLBACK = 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/1/pose_landmarker_full.task';
export const FULL_CACHE = 'joint-motion-full-v1';
export function fullUrl(key: FullAsset) {
  const pin = FULL_ASSETS[key];
  return `${import.meta.env.BASE_URL}${pin.path}?v=${pin.sha.slice(0, 8)}`;
}

type Asset = { id: string; buffer: ArrayBuffer; persistent: boolean };
type Progress = (received: number) => void;
const memory = new Map<string, Asset>();
const pending = new Map<string, ReturnType<typeof start>>();

async function matches(buffer: ArrayBuffer, key: FullAsset) {
  const pin = FULL_ASSETS[key];
  return buffer.byteLength === pin.bytes && await modelHash(buffer) === pin.sha;
}

async function read(key: FullAsset, id: string, signal: AbortSignal, progress: Progress): Promise<Asset | null> {
  let cache: Cache | undefined;
  try {
    cache = await globalThis.caches?.open(FULL_CACHE);
    const response = await cache?.match(id);
    if (response?.status === 200 && response.headers.get('content-length') === String(FULL_ASSETS[key].bytes)) {
      const buffer = await response.arrayBuffer();
      if (await matches(buffer, key)) return { id, buffer, persistent:true };
    }
  } catch { /* Private mode or unavailable storage: use the network and tab memory. */ }
  signal.throwIfAborted();
  const buffer = await downloadModel(id, signal, 60_000, progress, FULL_ASSETS[key].bytes);
  if (!buffer) return null;
  if (!await matches(buffer, key)) throw new Error('Model integrity check failed');
  signal.throwIfAborted();
  if (cache) {
    try {
      // A fresh response strips all network headers. Await the write before
      // announcing readiness so an immediate reload/restart can use the file.
      await cache.put(id, new Response(buffer, { headers: {
        'content-length': String(buffer.byteLength),
        'content-type': FULL_ASSETS[key].path.endsWith('.json') ? 'application/json' : 'application/octet-stream',
      } }));
      return { id, buffer, persistent:true };
    } catch { /* Quota exceeded. The verified bytes are still usable in this tab. */ }
  }
  return { id, buffer, persistent:false };
}

function start(key: FullAsset, id: string) {
  const controller = new AbortController();
  const consumers = new Set<Progress>();
  const done = read(key, id, controller.signal, n => consumers.forEach(report => report(n))).then(asset => {
    controller.signal.throwIfAborted();
    if (asset) memory.set(id, asset);
    return asset;
  }).finally(() => {
    if (pending.get(id)?.controller === controller) pending.delete(id);
  });
  return { controller, consumers, done };
}

// A camera or video can join an in-flight preload. Only the last consumer
// leaving aborts the transfer. No pose engine or tracking state is shared.
function acquire(key: FullAsset, id: string, signal?: AbortSignal, progress?: Progress) {
  signal?.throwIfAborted();
  const saved = memory.get(id);
  if (saved) return Promise.resolve(saved);
  const job = pending.get(id) ?? start(key, id);
  pending.set(id, job);
  return new Promise<Asset | null>((resolve, reject) => {
    const report = (n: number) => progress?.(n);
    function release() {
      signal?.removeEventListener('abort', cancel);
      job.consumers.delete(report);
    }
    function cancel() {
      release();
      if (!job.consumers.size && pending.get(id) === job) {
        pending.delete(id);
        job.controller.abort();
      }
      reject(signal?.reason);
    }
    job.consumers.add(report);
    signal?.addEventListener('abort', cancel, { once:true });
    void job.done.then(asset => { release(); resolve(asset); }, error => { release(); reject(error); });
  });
}

export async function loadFullAsset(key: FullAsset, signal?: AbortSignal, progress?: Progress, allowOfficial = false) {
  const local = await acquire(key, fullUrl(key), signal, progress);
  signal?.throwIfAborted();
  if (local) return local;
  if (key === 'full' && allowOfficial) {
    const official = await acquire('full', FULL_FALLBACK, signal, progress);
    signal?.throwIfAborted();
    if (official) return official;
  }
  throw new Error('Missing model file');
}

export function savedFullSet(fullId: string) {
  return (Object.keys(FULL_ASSETS) as FullAsset[]).every(key =>
    memory.get(key === 'full' ? fullId : fullUrl(key))?.persistent);
}
