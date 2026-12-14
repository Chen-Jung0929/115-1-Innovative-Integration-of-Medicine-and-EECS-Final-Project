import { afterEach, expect, it, vi } from 'vitest';
import { HEAVY_SHA256, HEAVY_URL, readHeavyCache, storeHeavyCache } from './heavyCache';

afterEach(() => vi.unstubAllGlobals());
function storage() {
  const put = vi.fn(), match = vi.fn(), open = vi.fn(async () => ({ put, match }));
  vi.stubGlobal('caches', { open });
  return { open, put, match };
}
const size = 30_664_242;
it('never persists a partial or unrecognised binary', async () => {
  const cache = storage();
  await storeHeavyCache(new ArrayBuffer(10), HEAVY_SHA256);
  await storeHeavyCache(new ArrayBuffer(size), 'different');
  expect(cache.open).not.toHaveBeenCalled();
});
it('keys only the public model and rejects a corrupted entry even with the correct length', async () => {
  const cache = storage();
  const bytes = new ArrayBuffer(size);
  // Simulate storage corruption between an earlier digest check and a later page load.
  await storeHeavyCache(bytes, HEAVY_SHA256);
  expect(cache.open).toHaveBeenCalledWith(expect.stringContaining(HEAVY_SHA256));
  expect(cache.put).toHaveBeenCalledWith(HEAVY_URL, expect.any(Response));
  const entry: Response = cache.put.mock.calls[0]![1];
  expect([...entry.headers.keys()].sort()).toEqual(['content-length', 'content-type']);
  cache.match.mockResolvedValue(entry);
  expect(await readHeavyCache()).toBeNull();
  expect(cache.match).toHaveBeenCalledWith(HEAVY_URL);
});
it('treats private mode, stale entries and failed writes as ordinary misses', async () => {
  const cache = storage();
  cache.open.mockRejectedValueOnce(new Error('blocked'));
  expect(await readHeavyCache()).toBeNull();
  cache.match.mockResolvedValueOnce(new Response('bad'));
  expect(await readHeavyCache()).toBeNull();
  cache.put.mockRejectedValueOnce(new Error('quota'));
  await expect(storeHeavyCache(new ArrayBuffer(size), HEAVY_SHA256)).resolves.toBeUndefined();
});
