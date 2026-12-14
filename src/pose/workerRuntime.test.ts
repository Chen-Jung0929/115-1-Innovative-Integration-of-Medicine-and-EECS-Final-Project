import { afterEach, beforeEach, expect, it, vi } from 'vitest';

vi.mock('@mediapipe/tasks-vision', () => ({
  FilesetResolver: { forVisionTasks: async (base: string) => ({ wasmBinaryPath: base + '/local.wasm' }) },
}));
vi.mock('./mediapipe', () => ({ createPoseEngine:vi.fn() }));
const wasm = () => new Response(new Uint8Array([0,97,115,109,1,0,0,0]), { headers:{ 'content-type':'application/wasm' } });
beforeEach(() => {
  vi.resetModules();
  vi.stubGlobal('location', new URL('https://example.org/analysis/'));
});
afterEach(() => vi.unstubAllGlobals());

it.each(['preload', 'camera'])('cancelling the %s keeps the other consumer of a slow transfer alive', async cancel => {
  const { preparePoseRuntime } = await import('./workerRuntime');
  const preload = new AbortController(), camera = new AbortController();
  let finish!: (r: Response) => void;
  const fetcher = vi.fn((_url: string, _init: RequestInit) => new Promise<Response>(resolve => { finish = resolve; }));
  vi.stubGlobal('fetch', fetcher);
  const weightJob = preparePoseRuntime(preload.signal);
  const cameraJob = preparePoseRuntime(camera.signal);
  await vi.waitFor(() => expect(fetcher).toHaveBeenCalledOnce());
  const signal = fetcher.mock.calls[0]![1].signal!;
  (cancel === 'camera' ? camera : preload).abort();
  expect(await (cancel === 'camera' ? cameraJob : weightJob)).toBeUndefined();
  expect(signal.aborted).toBe(false);
  finish(wasm());
  const runtime = await (cancel === 'camera' ? weightJob : cameraJob);
  expect(runtime?.wasm.size).toBe(8);
  expect(await preparePoseRuntime(new AbortController().signal)).toBe(runtime);
  expect(fetcher).toHaveBeenCalledOnce();
});

it('aborts an unused shared download without letting its late result overwrite the replacement', async () => {
  const { preparePoseRuntime } = await import('./workerRuntime');
  const a = new AbortController(), b = new AbortController();
  let late!: (r:Response) => void;
  const fetcher = vi.fn(async (_url:string, _init:RequestInit) => wasm())
    .mockImplementationOnce(() => new Promise(resolve => { late = resolve; }));
  vi.stubGlobal('fetch', fetcher);
  const first = Promise.all([preparePoseRuntime(a.signal),preparePoseRuntime(b.signal)]);
  await vi.waitFor(() => expect(fetcher).toHaveBeenCalledOnce());
  a.abort(); b.abort();
  expect(fetcher.mock.calls[0]![1].signal!.aborted).toBe(true);
  expect(await first).toEqual([undefined,undefined]);
  const next = await preparePoseRuntime(new AbortController().signal);
  expect(next?.wasm.size).toBe(8);
  late(wasm());
  await new Promise(resolve => setTimeout(resolve,0));
  expect(await preparePoseRuntime(new AbortController().signal)).toBe(next);
  expect(fetcher).toHaveBeenCalledTimes(2);
});

it('both workers and later runs share the local WASM bytes, not a VIDEO engine', async () => {
  const fetcher = vi.fn(async (_url: string) => wasm());
  vi.stubGlobal('fetch', fetcher);
  const { preparePoseRuntime } = await import('./workerRuntime');
  const { signal } = new AbortController();
  const [first,second] = await Promise.all([preparePoseRuntime(signal), preparePoseRuntime(signal)]);
  expect(first?.wasm.size).toBe(8);
  expect(first).toBe(second);
  expect(await preparePoseRuntime(new AbortController().signal)).toBe(first);
  expect(fetcher).toHaveBeenCalledOnce();
  const url = new URL(fetcher.mock.calls[0]![0]);
  expect(url.origin).toBe(location.origin);
  expect(url.pathname).toMatch(/\/mediapipe\/wasm\/local\.wasm$/);
});
it('discards a late runtime response after cancellation, even if the network ignored abort', async () => {
  const { preparePoseRuntime } = await import('./workerRuntime');
  const first = new AbortController();
  const fetcher = vi.fn(async () => wasm()).mockImplementationOnce(async () => {
    first.abort();
    return wasm();
  });
  vi.stubGlobal('fetch', fetcher);
  expect(await preparePoseRuntime(first.signal)).toBeUndefined();
  expect((await preparePoseRuntime(new AbortController().signal))?.wasm.size).toBe(8);
  expect(fetcher).toHaveBeenCalledTimes(2);
});
it('never holds on to a cancelled, missing or malformed response', async () => {
  const fetcher = vi.fn().mockResolvedValueOnce(new Response('', { status:404 }))
    .mockResolvedValueOnce(new Response('bad', { headers:{ 'content-type':'application/wasm' } }))
    .mockResolvedValueOnce(wasm());
  vi.stubGlobal('fetch', fetcher);
  const { preparePoseRuntime } = await import('./workerRuntime');
  const cancelled = new AbortController();
  cancelled.abort();
  expect(await preparePoseRuntime(cancelled.signal)).toBeUndefined();
  expect(fetcher).not.toHaveBeenCalled();
  const { signal } = new AbortController();
  expect(await preparePoseRuntime(signal)).toBeUndefined();
  expect(await preparePoseRuntime(signal)).toBeUndefined();
  expect((await preparePoseRuntime(signal))?.wasm.size).toBe(8);
  expect(fetcher).toHaveBeenCalledTimes(3);
});
it('reuses the binary on the main thread and releases each temporary URL, even if blobs are blocked', async () => {
  const { createSinglePoseEngine, preparePoseRuntime } = await import('./workerRuntime');
  const { createPoseEngine } = await import('./mediapipe');
  const engine = { detect:vi.fn(() => []), close:vi.fn() };
  const create = vi.mocked(createPoseEngine).mockResolvedValue(engine);
  const revoke = vi.spyOn(URL, 'revokeObjectURL');
  const fetcher = vi.fn(async () => wasm());
  vi.stubGlobal('fetch', fetcher);
  try {
    await preparePoseRuntime(new AbortController().signal);
    const model = new Uint8Array();
    expect(await createSinglePoseEngine(model)).toBe(engine);
    expect(create.mock.calls[0]?.[3]).toMatch(/^blob:/);
    expect(revoke).toHaveBeenCalledWith(create.mock.calls[0]?.[3]);
    create.mockRejectedValueOnce(new Error('blocked'));
    expect(await createSinglePoseEngine(model)).toBe(engine);
    expect(revoke).toHaveBeenCalledWith(create.mock.calls[1]?.[3]);
    expect(create.mock.calls[2]).toEqual([model, 1, undefined]);
    expect(fetcher).toHaveBeenCalledOnce();
    const runtime = { wasm:new Blob(), loader:new Blob(['/* loader */'],{type:'text/javascript'}) };
    expect(await createSinglePoseEngine(model, undefined, runtime)).toBe(engine);
    const [moduleUrl,loaderUrl] = create.mock.calls[3]!.slice(3);
    expect(moduleUrl).toMatch(/^blob:/);
    expect(loaderUrl).toMatch(/^blob:/);
    expect(loaderUrl).not.toBe(moduleUrl);
    expect(revoke).toHaveBeenCalledWith(moduleUrl);
    expect(revoke).toHaveBeenCalledWith(loaderUrl);
  } finally { revoke.mockRestore(); }
});
