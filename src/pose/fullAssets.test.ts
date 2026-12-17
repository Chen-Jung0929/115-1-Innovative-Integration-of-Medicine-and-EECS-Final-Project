import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { FullAsset } from './fullAssets';

let assets: typeof import('./fullAssets');
beforeEach(async () => {
  vi.resetModules();
  assets = await import('./fullAssets');
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

function storage() {
  const values = new Map<string, Response>();
  const match = vi.fn(async (id: string) => values.get(id)?.clone());
  const put = vi.fn(async (id: string, value: Response) => { values.set(id, value); });
  const open = vi.fn(async () => ({ match, put }));
  vi.stubGlobal('caches', { open });
  return { values, open, match, put };
}

function response(key: FullAsset) {
  const data = readFileSync(resolve('public', assets.FULL_ASSETS[key].path));
  return new Response(data, { headers: { 'x-extra': 'not stored' } });
}

it.each(['pelvis', 'angles', 'weights', 'meta'] as const)('pins the shipped %s bytes, strips headers and reuses them after reload', async key => {
  const cache = storage();
  const fetcher = vi.fn(async () => response(key));
  vi.stubGlobal('fetch', fetcher);
  const first = await assets.loadFullAsset(key);
  expect(first.persistent).toBe(true);
  expect(first.buffer.byteLength).toBe(assets.FULL_ASSETS[key].bytes);
  expect(first.id).toContain('?v=' + assets.FULL_ASSETS[key].sha.slice(0, 8));
  expect([...cache.values.keys()]).toEqual([first.id]);
  expect([...cache.values.get(first.id)!.headers.keys()].sort()).toEqual(['content-length', 'content-type']);
  vi.resetModules();
  const again = await (await import('./fullAssets')).loadFullAsset(key);
  expect(again.id).toBe(first.id);
  expect(again.persistent).toBe(true);
  expect(fetcher).toHaveBeenCalledOnce();
  expect(cache.match).toHaveBeenCalledTimes(2);
});

it('rejects same-length cache corruption, redownloads and replaces only the affected model', async () => {
  const cache = storage();
  const { bytes } = assets.FULL_ASSETS.pelvis;
  const url = assets.fullUrl('pelvis');
  cache.values.set(url, new Response(new ArrayBuffer(bytes), { headers: { 'content-length':String(bytes) } }));
  const fetcher = vi.fn(async () => response('pelvis'));
  vi.stubGlobal('fetch', fetcher);
  expect((await assets.loadFullAsset('pelvis')).persistent).toBe(true);
  expect(fetcher).toHaveBeenCalledExactlyOnceWith(url, expect.anything());
  expect(cache.put).toHaveBeenCalledOnce();
  expect(await cache.values.get(url)!.text()).toBe(await response('pelvis').text());
});

it.each(['blocked','quota'])('keeps the verified model in this tab with storage %s', async failure => {
  const cache = storage();
  if (failure === 'blocked') cache.open.mockRejectedValue(new Error('private'));
  else cache.put.mockRejectedValue(new Error('quota'));
  const fetcher = vi.fn(async () => response('angles'));
  vi.stubGlobal('fetch', fetcher);
  const asset = await assets.loadFullAsset('angles');
  expect(asset.persistent).toBe(false);
  expect(await assets.loadFullAsset('angles')).toBe(asset);
  expect(cache.values.size).toBe(0);
  expect(fetcher).toHaveBeenCalledOnce();
});

it('does not retain incomplete or unrecognised network bytes and accepts a verified retry', async () => {
  const cache = storage();
  const fetcher = vi.fn().mockResolvedValueOnce(new Response('partial'))
    .mockResolvedValueOnce(new Response(new ArrayBuffer(assets.FULL_ASSETS.angles.bytes)))
    .mockResolvedValueOnce(response('angles'));
  vi.stubGlobal('fetch', fetcher);
  for (let n = 0; n < 2; n++) await expect(assets.loadFullAsset('angles')).rejects.toThrow('integrity');
  expect(cache.put).not.toHaveBeenCalled();
  expect((await assets.loadFullAsset('angles')).persistent).toBe(true);
  expect(cache.put).toHaveBeenCalledOnce();
});

it('stops an oversized model stream at the per-file limit and never stores it', async () => {
  const cache = storage(), cancel = vi.fn();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) { controller.enqueue(new Uint8Array(assets.FULL_ASSETS.meta.bytes + 1)); },
    cancel,
  });
  vi.stubGlobal('fetch', vi.fn(async () => new Response(stream)));
  await expect(assets.loadFullAsset('meta')).rejects.toThrow('model-too-large');
  expect(cancel).toHaveBeenCalledOnce();
  expect(cache.put).not.toHaveBeenCalled();
});

it('preserves a joined camera download when the preload leaves and aborts an unused request', async () => {
  const cache = storage();
  const finish: ((r: Response) => void)[] = [];
  const fetcher = vi.fn((_url: string, _init: RequestInit) => new Promise<Response>(resolve => finish.push(resolve)));
  vi.stubGlobal('fetch', fetcher);
  const preload = new AbortController(), camera = new AbortController();
  const a = assets.loadFullAsset('pelvis', preload.signal);
  const b = assets.loadFullAsset('pelvis', camera.signal);
  await vi.waitFor(() => expect(fetcher).toHaveBeenCalledOnce());
  preload.abort();
  await expect(a).rejects.toMatchObject({ name:'AbortError' });
  expect(fetcher.mock.calls[0]![1].signal!.aborted).toBe(false);
  camera.abort();
  await expect(b).rejects.toMatchObject({ name:'AbortError' });
  expect(fetcher.mock.calls[0]![1].signal!.aborted).toBe(true);
  const next = assets.loadFullAsset('pelvis');
  await vi.waitFor(() => expect(fetcher).toHaveBeenCalledTimes(2));
  finish[0]!(new Response('late'));
  finish[1]!(response('pelvis'));
  expect((await next).persistent).toBe(true);
  expect(cache.put).toHaveBeenCalledOnce();
});

it('bypasses persistence for a chosen model and fails closed for a corrupt Pages Full', async () => {
  vi.stubEnv('PROD', true);
  vi.stubEnv('VITE_PAGES_HEAVY', '1');
  const pages = await import('./mediapipe');
  const cache = storage(), signal = new AbortController().signal;
  const fetcher = vi.fn().mockResolvedValueOnce(new Response(new ArrayBuffer(9_398_198)))
    .mockResolvedValueOnce(new Response('', { status:404 }));
  vi.stubGlobal('fetch', fetcher);
  const file = new File(['chosen'], 'pose_landmarker_full.task');
  expect((await pages.modelBytes(file, signal, true, 'full')).id).toBe('local-task-file');
  expect(cache.open).not.toHaveBeenCalled();
  expect(fetcher).not.toHaveBeenCalled();
  await expect(pages.modelBytes(null, signal, true, 'full')).rejects.toThrow(pages.MODEL_LOAD_ERROR);
  await expect(pages.modelBytes(null, signal, false, 'full')).rejects.toThrow(pages.MODEL_LOAD_ERROR);
  expect(cache.match.mock.calls.map(row => row[0])).toEqual([assets.fullUrl('full'), assets.fullUrl('full')]);
  expect(fetcher.mock.calls.map(row => row[0])).toEqual([assets.fullUrl('full'), assets.fullUrl('full')]);
  expect(cache.put).not.toHaveBeenCalled();
});
