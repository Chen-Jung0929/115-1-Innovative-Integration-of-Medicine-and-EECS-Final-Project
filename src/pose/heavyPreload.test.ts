import { afterEach, beforeEach, expect, it, vi } from 'vitest';

vi.mock('./sequential', () => ({heavyCapacity: vi.fn(() => 2), loadHeavyWorker:vi.fn(async () => undefined)}));
vi.mock('./workerRuntime', () => ({preparePoseRuntime: vi.fn(async () => undefined)}));

let preload: typeof import('./heavyPreload');
let adapter: typeof import('./mediapipe');
const fetcher = vi.fn<typeof fetch>();
const binary = () => new Response(new Uint8Array(200_000));

beforeEach(async () => {
  vi.resetModules();
  vi.stubGlobal('fetch', fetcher);
  preload = await import('./heavyPreload');
  adapter = await import('./mediapipe');
});
afterEach(() => {
  preload.cancelHeavyPreload();
  fetcher.mockReset();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

it('starts only on request and hands the same model bytes and download progress to the analysis', async () => {
  const {preparePoseRuntime} = await import('./workerRuntime');
  const {loadHeavyWorker} = await import('./sequential');
  const ui = vi.fn(() => preload.preloadStatus());
  const unsubscribe = preload.subscribePreload(ui);
  const progress = vi.fn();
  fetcher.mockResolvedValueOnce(binary());
  expect(preload.preloadStatus()).toBe('idle');
  expect(fetcher).not.toHaveBeenCalled();
  expect(preparePoseRuntime).not.toHaveBeenCalled();
  expect(loadHeavyWorker).not.toHaveBeenCalled();
  preload.startHeavyPreload();
  preload.startHeavyPreload();
  const analysis = new AbortController();
  await preload.joinHeavyPreload(analysis.signal, progress);
  expect(progress).toHaveBeenCalledWith('下載 Heavy 模型 · 已收到 0.2 MB');
  expect(ui.mock.results.map(result => result.value)).toContainEqual({detail:'下載 Heavy 模型 · 已收到 0.2 MB',amount:'0.2 MB'});
  unsubscribe();
  expect(preload.preloadStatus()).toBe('ready');
  preload.startHeavyPreload();
  const model = await adapter.modelBytes(null, analysis.signal, true, 'heavy');
  expect(model.id).toBe(adapter.PROJECT_MODEL_URL);
  expect(fetcher).toHaveBeenCalledExactlyOnceWith(adapter.PROJECT_MODEL_URL, expect.anything());
  expect(preparePoseRuntime).toHaveBeenCalledOnce();
  expect(loadHeavyWorker).toHaveBeenCalledOnce();
  const local = new File(['other'], 'local.task');
  expect((await adapter.modelBytes(local, analysis.signal)).id).toBe('local-task-file');
  expect(preload.preloadStatus()).toBe('idle');
});

it('cancels both requests on analysis abort and ignores a late response after a new preload starts', async () => {
  const {preparePoseRuntime} = await import('./workerRuntime');
  let late!: (response: Response) => void;
  fetcher.mockImplementationOnce(() => new Promise(resolve => { late = resolve; }))
    .mockResolvedValueOnce(binary());
  preload.startHeavyPreload();
  const analysis = new AbortController();
  const waiting = preload.joinHeavyPreload(analysis.signal, vi.fn());
  analysis.abort();
  expect(fetcher.mock.calls[0]![1]!.signal!.aborted).toBe(true);
  expect(vi.mocked(preparePoseRuntime).mock.calls[0]![0].aborted).toBe(true);
  expect(preload.preloadStatus()).toBe('idle');
  preload.startHeavyPreload();
  late(new Response('stale'));
  await expect(waiting).rejects.toMatchObject({name:'AbortError'});
  await preload.joinHeavyPreload(new AbortController().signal, vi.fn());
  expect(preload.preloadStatus()).toBe('ready');
  expect((await adapter.modelBytes(null, new AbortController().signal)).bytes.length).toBe(200_000);
  expect(fetcher).toHaveBeenCalledTimes(2);
});

it('stops the runtime on model failure, lets the user retry and skips WASM on unsupported devices', async () => {
  const {heavyCapacity} = await import('./sequential');
  const {preparePoseRuntime} = await import('./workerRuntime');
  fetcher.mockResolvedValueOnce(new Response('', {status:403})).mockResolvedValueOnce(binary());
  preload.startHeavyPreload();
  const signal = new AbortController().signal;
  await expect(preload.joinHeavyPreload(signal, vi.fn())).rejects.toThrow(adapter.MODEL_LOAD_ERROR);
  expect(vi.mocked(preparePoseRuntime).mock.calls[0]![0].aborted).toBe(true);
  expect(preload.preloadStatus()).toBe('failed');
  vi.mocked(heavyCapacity).mockReturnValueOnce(0);
  preload.startHeavyPreload();
  await preload.joinHeavyPreload(signal, vi.fn());
  expect(preload.preloadStatus()).toBe('ready');
  expect(fetcher).toHaveBeenCalledTimes(2);
  expect(preparePoseRuntime).toHaveBeenCalledOnce();
});
