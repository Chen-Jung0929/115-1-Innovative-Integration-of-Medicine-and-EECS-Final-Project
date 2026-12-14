import { afterEach, beforeEach, expect, it, vi } from 'vitest';
let adapter: typeof import('./mediapipe');
beforeEach(async () => { vi.resetModules(); adapter = await import('./mediapipe'); });
const signal = () => new AbortController().signal;
const binary = () => new Response('abc', {status:200,headers:{'content-type':'application/octet-stream'}});
afterEach(()=>{ vi.unstubAllEnvs(); vi.unstubAllGlobals(); });
async function packaged() {
  vi.stubEnv('PROD', true);
  vi.stubEnv('VITE_PAGES_HEAVY', '1');
  vi.resetModules();
  const pages = await import('./mediapipe');
  expect(pages.PROJECT_MODEL_URL).toMatch(/models\/pose_landmarker_heavy\.task\?v=64437af8$/);
  return pages;
}
it('rejects a damaged Pages model without storing it or disguising the error as a missing file', async () => {
  const pages = await packaged();
  const match = vi.fn(), put = vi.fn();
  vi.stubGlobal('caches', { open:async () => ({ match, put }) });
  const fetcher = vi.fn().mockResolvedValue(binary());
  vi.stubGlobal('fetch', fetcher);
  await expect(pages.modelBytes(null, signal())).rejects.toThrow(pages.MODEL_LOAD_ERROR);
  expect(fetcher).toHaveBeenCalledOnce();
  expect(match.mock.calls.map(args => args[0])).toEqual([pages.PROJECT_MODEL_URL, pages.MODEL_URL]);
  expect(put).not.toHaveBeenCalled();
});
it('does not consult the Google cache on Pages when external fallback is off, or either cache for a chosen model', async () => {
  const pages = await packaged();
  const match = vi.fn();
  vi.stubGlobal('caches', { open:async () => ({ match }) });
  const fetcher = vi.fn().mockResolvedValue(new Response('', {status:404}));
  vi.stubGlobal('fetch', fetcher);
  const local = await pages.modelBytes(new File(['abc'],'custom.task'), signal());
  expect(local.id).toBe('local-task-file');
  expect(match).not.toHaveBeenCalled();
  await expect(pages.modelBytes(null, signal(), false)).rejects.toThrow(pages.MODEL_LOAD_ERROR);
  expect(match.mock.calls.map(args => args[0])).toEqual([pages.PROJECT_MODEL_URL]);
  expect(fetcher).toHaveBeenCalledOnce();
});
it('does not consult persistent storage for a local file, same-origin model, Full or disabled fallback', async () => {
  const open = vi.fn();
  vi.stubGlobal('caches', {open});
  vi.stubGlobal('fetch', vi.fn()
    .mockResolvedValueOnce(new Response('', {status:404}))
    .mockResolvedValueOnce(new Response('', {status:404}))
    .mockResolvedValueOnce(binary())
    .mockResolvedValueOnce(binary()));
  await adapter.modelBytes(new File(['abc'], 'custom.task'), signal());
  await expect(adapter.modelBytes(null, signal(), false)).rejects.toThrow(adapter.MODEL_LOAD_ERROR);
  await adapter.modelBytes(null, signal(), true, 'full');
  await adapter.modelBytes(null, signal());
  expect(open).not.toHaveBeenCalled();
});
it('falls through to the official Heavy request if the browser cache is disabled', async () => {
  vi.stubGlobal('caches', {open:vi.fn().mockRejectedValue(new Error('unavailable'))});
  const fetcher = vi.fn().mockResolvedValueOnce(new Response('', {status:404})).mockResolvedValueOnce(binary());
  vi.stubGlobal('fetch', fetcher);
  expect((await adapter.modelBytes(null, signal())).id).toBe(adapter.MODEL_URLS.heavy);
  expect(fetcher).toHaveBeenCalledTimes(2);
});
it('prefers explicitly selected local file and never fetches it', async () => {
  const fetcher=vi.fn();vi.stubGlobal('fetch',fetcher);
  const asset=await adapter.modelBytes(new File(['abc'],'pose_landmarker_lite.task'),signal(),true);
  expect(fetcher).not.toHaveBeenCalled(); expect(asset.id).toBe('local-task-file');
  expect(asset.hash).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
});
it('loads same-origin project model before official download', async () => {
  const fetcher=vi.fn().mockResolvedValue(binary());vi.stubGlobal('fetch',fetcher);
  const asset=await adapter.modelBytes(null,signal(),true);
  expect(fetcher).toHaveBeenCalledTimes(1);expect(fetcher.mock.calls[0]?.[0]).toBe(adapter.PROJECT_MODEL_URL);expect(asset.id).toBe(adapter.PROJECT_MODEL_URL);
});
it.each([new Response('',{status:404}),new Response('<html/>',{headers:{'content-type':'text/html'}})])('missing project asset never triggers unapproved remote download', async response => {
  const fetcher=vi.fn().mockResolvedValue(response);vi.stubGlobal('fetch',fetcher);
  await expect(adapter.modelBytes(null,signal(),false)).rejects.toThrow(adapter.MODEL_LOAD_ERROR);expect(fetcher).toHaveBeenCalledTimes(1);
});
it('defaults to the pinned official fallback and reuses its bytes', async () => {
  const fetcher=vi.fn().mockResolvedValueOnce(new Response('',{status:404})).mockResolvedValueOnce(binary());vi.stubGlobal('fetch',fetcher);
  const asset=await adapter.modelBytes(null,signal());
  expect(await adapter.modelBytes(null,signal())).toBe(asset);
  expect(fetcher).toHaveBeenCalledTimes(2);
  expect(fetcher.mock.calls[1]?.[0]).toBe(adapter.MODEL_URL); expect(asset.id).toBe(adapter.MODEL_URL);
});
it('does not mask same-origin deployment permission errors with remote fallback', async () => {
  const fetcher=vi.fn().mockResolvedValue(new Response('',{status:403}));vi.stubGlobal('fetch',fetcher);
  await expect(adapter.modelBytes(null,signal(),true)).rejects.toThrow(adapter.MODEL_LOAD_ERROR);expect(fetcher).toHaveBeenCalledTimes(1);
});
it('rejects empty model files', async () => { await expect(adapter.modelBytes(new File([],'x.task'),signal())).rejects.toThrow(adapter.MODEL_LOAD_ERROR); });
it('uploaded video defaults to the Heavy model and the live camera can ask for Full', () => {
  expect(adapter.MODEL_URL).toBe('https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_heavy/float16/1/pose_landmarker_heavy.task');
  expect(adapter.LIVE_MODEL_URL).toBe('https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/1/pose_landmarker_full.task');
  expect(adapter.PROJECT_MODEL_URL).toMatch(/models\/pose_landmarker_heavy\.task$/);
  expect(adapter.PROJECT_MODEL_URLS.full).toMatch(/models\/pose_landmarker_full\.task\?v=5134a3aa$/);
  expect(adapter.MODEL_URLS.lite).toMatch(/pose_landmarker_lite\/float16\/1\/pose_landmarker_lite\.task$/);
});
it('caches each variant separately and fetches the variant-specific assets', async () => {
  const fetcher=vi.fn().mockImplementation(()=>Promise.resolve(new Response('',{status:404}))).mockResolvedValueOnce(new Response('',{status:404})).mockResolvedValueOnce(binary()).mockResolvedValueOnce(new Response('',{status:404})).mockResolvedValueOnce(new Response('xyz',{status:200,headers:{'content-type':'application/octet-stream'}}));
  vi.stubGlobal('fetch',fetcher);
  const heavy=await adapter.modelBytes(null,signal());
  const full=await adapter.modelBytes(null,signal(),true,'full');
  expect(fetcher.mock.calls.map(c=>c[0])).toEqual([adapter.PROJECT_MODEL_URLS.heavy,adapter.MODEL_URLS.heavy,adapter.PROJECT_MODEL_URLS.full,adapter.MODEL_URLS.full]);
  expect(heavy.id).toBe(adapter.MODEL_URLS.heavy); expect(full.id).toBe(adapter.MODEL_URLS.full); expect(full.hash).not.toBe(heavy.hash);
  expect(await adapter.modelBytes(null,signal())).toBe(heavy);
  expect(await adapter.modelBytes(null,signal(),true,'full')).toBe(full);
  expect(fetcher).toHaveBeenCalledTimes(4);
});
it('a chosen local .task overrides the live Full model too', async () => {
  const fetcher=vi.fn();vi.stubGlobal('fetch',fetcher);
  const asset=await adapter.modelBytes(new File(['abc'],'mine.task'),signal(),true,'full');
  expect(fetcher).not.toHaveBeenCalled(); expect(asset.id).toBe('local-task-file');
});
