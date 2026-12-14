import { afterEach, beforeEach, expect, it, vi } from 'vitest';

vi.mock('@mediapipe/tasks-vision', () => ({
  FilesetResolver: { forVisionTasks: async (base: string) => ({ wasmBinaryPath: base + '/local.wasm' }) },
}));
const wasm = () => new Response(new Uint8Array([0,97,115,109,1,0,0,0]), { headers:{ 'content-type':'application/wasm' } });
beforeEach(() => {
  vi.resetModules();
  vi.stubGlobal('location', new URL('https://example.org/analysis/'));
});
afterEach(() => vi.unstubAllGlobals());

it('both workers and later runs share the local WASM bytes, not a VIDEO engine', async () => {
  const fetcher = vi.fn(async (_url: string) => wasm());
  vi.stubGlobal('fetch', fetcher);
  const { workerBinary } = await import('./workerRuntime');
  const { signal } = new AbortController();
  const [first,second] = await Promise.all([workerBinary(signal), workerBinary(signal)]);
  expect(first?.size).toBe(8);
  expect(first).toBe(second);
  expect(await workerBinary(new AbortController().signal)).toBe(first);
  expect(fetcher).toHaveBeenCalledOnce();
  const url = new URL(fetcher.mock.calls[0]![0]);
  expect(url.origin).toBe(location.origin);
  expect(url.pathname).toMatch(/\/mediapipe\/wasm\/local\.wasm$/);
});
it('never holds on to a cancelled, missing or malformed response', async () => {
  const fetcher = vi.fn().mockResolvedValueOnce(new Response('', { status:404 }))
    .mockResolvedValueOnce(new Response('bad', { headers:{ 'content-type':'application/wasm' } }))
    .mockResolvedValueOnce(wasm());
  vi.stubGlobal('fetch', fetcher);
  const { workerBinary } = await import('./workerRuntime');
  const cancelled = new AbortController();
  cancelled.abort();
  expect(await workerBinary(cancelled.signal)).toBeUndefined();
  expect(fetcher).not.toHaveBeenCalled();
  const { signal } = new AbortController();
  expect(await workerBinary(signal)).toBeUndefined();
  expect(await workerBinary(signal)).toBeUndefined();
  expect((await workerBinary(signal))?.size).toBe(8);
  expect(fetcher).toHaveBeenCalledTimes(3);
});
