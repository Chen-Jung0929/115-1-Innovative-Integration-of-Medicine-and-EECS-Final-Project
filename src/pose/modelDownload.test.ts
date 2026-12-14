import { afterEach, expect, it, vi } from 'vitest';
import { downloadModel, MAX_MODEL_BYTES, modelDownloadProgress } from './modelDownload';

function slowResponse() {
  let stream!: ReadableStreamDefaultController<Uint8Array>;
  const cancel = vi.fn();
  const reader = new ReadableStream<Uint8Array>({
    start(controller) { stream = controller; }, cancel,
  });
  vi.stubGlobal('fetch', vi.fn(async () => new Response(reader, {
    headers: { 'content-encoding': 'gzip', 'content-length': '2' },
  })));
  return { stream, cancel };
}

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

it('completes an advancing Full transfer over 60 seconds without trusting compressed Content-Length', async () => {
  vi.useFakeTimers();
  const { stream } = slowResponse();
  const progress = vi.fn();
  const reading = downloadModel('test.task', new AbortController().signal, 60_000, progress);
  await vi.advanceTimersByTimeAsync(40_000);
  stream.enqueue(new Uint8Array([1, 2]));
  await vi.advanceTimersByTimeAsync(35_000);
  stream.enqueue(new Uint8Array([3]));
  await vi.advanceTimersByTimeAsync(35_000);
  stream.close();
  expect(new Uint8Array((await reading)!)).toEqual(new Uint8Array([1, 2, 3]));
  expect(progress.mock.calls).toEqual([[2], [3]]);
  expect(vi.getTimerCount()).toBe(0);
});

it('aborts a stalled response and ignores empty chunks when measuring inactivity', async () => {
  vi.useFakeTimers();
  const { stream, cancel } = slowResponse();
  const reading = downloadModel('test.task', new AbortController().signal, 60_000);
  const failed = expect(reading).rejects.toMatchObject({ name: 'AbortError' });
  stream.enqueue(new Uint8Array([5]));
  await vi.advanceTimersByTimeAsync(59_999);
  stream.enqueue(new Uint8Array());
  expect(cancel).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  await failed;
  expect(cancel).toHaveBeenCalledTimes(1);
  expect(vi.getTimerCount()).toBe(0);
});

it('propagates cancellation while waiting for data and never returns partial model bytes', async () => {
  vi.useFakeTimers();
  const { stream, cancel } = slowResponse();
  const ctl = new AbortController();
  const reading = downloadModel('test.task', ctl.signal, 60_000);
  stream.enqueue(new Uint8Array([1]));
  await vi.advanceTimersByTimeAsync(1);
  ctl.abort();
  await expect(reading).rejects.toMatchObject({ name: 'AbortError' });
  expect(cancel).toHaveBeenCalledTimes(1);
  expect(vi.getTimerCount()).toBe(0);
});

it('stops an oversized stream before buffering its entire body', async () => {
  const { stream, cancel } = slowResponse();
  const reading = downloadModel('test.task', new AbortController().signal, 60_000);
  const chunk = new Uint8Array(1024 * 1024);
  for (let size = 0; size <= MAX_MODEL_BYTES; size += chunk.length) stream.enqueue(chunk);
  await expect(reading).rejects.toThrow('model-too-large');
  expect(cancel).toHaveBeenCalledTimes(1);
});

it('reports tenths of decoded MB instead of announcing every packet', () => {
  const show = vi.fn();
  const update = modelDownloadProgress('Full', show);
  [1, 99_999, 100_000, 104_500, 199_999, 9_398_198].forEach(update);
  expect(show.mock.calls).toEqual([
    ['下載 Full 模型 · 已收到 0.1 MB', '0.1 MB'],
    ['下載 Full 模型 · 已收到 9.3 MB', '9.3 MB'],
  ]);
});
