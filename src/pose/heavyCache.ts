/** Only the public Google Heavy v1 asset is eligible. Ignore unavailable/quota-limited storage. */
export const HEAVY_SHA256 = '64437af838a65d18e5ba7a0d39b465540069bc8aae8308de3e318aad31fcbc7b';
export const HEAVY_SIZE = 30_664_242;
const NAME = 'joint-motion-pose-heavy-' + HEAVY_SHA256;
export const HEAVY_URL = 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_heavy/float16/1/pose_landmarker_heavy.task';
export const HEAVY_PAGE_URL = `${import.meta.env.BASE_URL}models/pose_landmarker_heavy.task?v=${HEAVY_SHA256.slice(0,8)}` as const;
type Source = 'google' | 'pages';
const key = (source: Source) => source === 'pages' ? HEAVY_PAGE_URL : HEAVY_URL;

export async function modelHash(buffer: ArrayBuffer) {
  const digest = await crypto.subtle.digest('SHA-256', buffer);
  return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('');
}

/** Always check the actual bytes on read, even when the cache key includes the digest. */
export async function readHeavyCache(source: Source = 'google'): Promise<ArrayBuffer | null> {
  try {
    const cache = await globalThis.caches?.open(NAME);
    const response = await cache?.match(key(source));
    if (!response?.ok || response.headers.get('content-length') !== String(HEAVY_SIZE)) return null;
    const buffer = await response.arrayBuffer();
    if (buffer.byteLength === HEAVY_SIZE && await modelHash(buffer) === HEAVY_SHA256) return buffer;
  } catch { /* A blocked or evicted cache is a normal miss. */ }
  return null;
}

/** Caller supplies the digest it just calculated on the official response, never a file or session. */
export async function storeHeavyCache(buffer: ArrayBuffer, digest: string, source: Source = 'google') {
  if (buffer.byteLength !== HEAVY_SIZE || digest !== HEAVY_SHA256) return;
  try {
    const cache = await globalThis.caches?.open(NAME);
    if (cache) await cache.put(key(source), new Response(buffer, {
      headers: { 'content-type':'application/octet-stream', 'content-length':String(HEAVY_SIZE) },
    }));
  } catch { /* Disk storage is optional. Keep the verified in-memory copy. */ }
}
