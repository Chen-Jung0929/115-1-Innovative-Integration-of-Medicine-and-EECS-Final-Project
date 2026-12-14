import { afterEach, expect, it, vi } from 'vitest';
import { HEAVY_SHA256 } from './heavyCache';
import { collectDetections, heavyCapacity, WorkerUnavailable } from './sequential';
import type { VideoJob, VideoReply } from './videoJob';

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

it('admits only Heavy, with a conservative limit for unknown memory or a missing decoder', () => {
  for (const name of ['Worker', 'OffscreenCanvas', 'VideoDecoder', 'VideoFrame']) vi.stubGlobal(name, class {});
  const device = (cores: number, memory?: number) => {
    vi.stubGlobal('navigator', { hardwareConcurrency:cores, deviceMemory:memory });
    return heavyCapacity(HEAVY_SHA256);
  };
  expect(device(8, 8)).toBe(2);
  expect(heavyCapacity('another-task')).toBe(0);
  expect(device(4, 8)).toBe(1);
  expect(device(8)).toBe(1);
  expect(device(8, 2)).toBe(0);
  vi.stubGlobal('VideoDecoder', undefined);
  expect(device(8, 8)).toBe(0);
});
const job: VideoJob = {
  grid:{ file:new File(['foo'], 'video.mp4'), width:64, height:64, durationMs:400, count:4, hz:10 },
  model:new Uint8Array(), wasmBase:'https://example.org/wasm',
};
function start(ctl = new AbortController()) {
  const progress = vi.fn();
  const worker = { postMessage:vi.fn(), terminate:vi.fn() } as unknown as Worker;
  const result = collectDetections(worker, job, ctl.signal, progress);
  const send = (data: VideoReply) => worker.onmessage?.(new MessageEvent('message', {data}));
  const frame = (index: number, sourceTimeMs: number) => send({ type:'frame', frame:{ index, sourceTimeMs, poses:[] } });
  const end = () => send({ type:'done', inference:45, decode:4 });
  return { worker, result, send, frame, end, ctl, progress };
}
it('keeps source times and missing indices, closes exactly once, ignores late messages', async () => {
  const t = start();
  expect(t.worker.postMessage).toHaveBeenCalledWith(job);
  t.frame(0, 0); t.frame(2, 216.71); t.end(); t.frame(3, 300);
  const r = await t.result;
  expect([...r.frames.keys()]).toEqual([0, 2]);
  expect(r.frames.get(2)?.sourceTimeMs).toBe(216.71);
  expect([r.inference, r.decode]).toEqual([45, 4]);
  expect(t.progress.mock.calls).toEqual([[1], [3]]);
  expect(t.worker.terminate).toHaveBeenCalledTimes(1);
});
it.each([[0, 10], [1, -1], [1, NaN], [2, 110], [4, 400], [1.1, 110], [1, 150]])(
  'discards the entire pass for invalid slot %s or timestamp %s', async (index, pts) => {
    const t = start();
    t.frame(0, 1); t.frame(index, pts); t.end();
    await expect(t.result).rejects.toBeInstanceOf(WorkerUnavailable);
    expect(t.worker.terminate).toHaveBeenCalledOnce();
  },
);
it('does not convert an abort into a second analysis', async () => {
  const t = start();
  t.frame(0, 0); t.ctl.abort(); t.end();
  await expect(t.result).rejects.toBe(t.ctl.signal.reason);
  expect(t.worker.terminate).toHaveBeenCalledOnce();
  const early = start(t.ctl);
  await expect(early.result).rejects.toBe(t.ctl.signal.reason);
  expect(early.worker.postMessage).not.toHaveBeenCalled();
  expect(early.worker.terminate).toHaveBeenCalledOnce();
});
it('uses inactivity, not total runtime, to release a stalled worker', async () => {
  vi.useFakeTimers();
  const t = start();
  vi.advanceTimersByTime(59_000); t.frame(0, 0);
  vi.advanceTimersByTime(59_000);
  expect(t.worker.terminate).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1_000);
  await expect(t.result).rejects.toBeInstanceOf(WorkerUnavailable);
  expect(t.worker.terminate).toHaveBeenCalledOnce();
});
it('rejects an empty decode or a reported failure instead of passing off partial results', async () => {
  const empty = start(); empty.end();
  await expect(empty.result).rejects.toBeInstanceOf(WorkerUnavailable);
  const partial = start(); partial.frame(0,0); partial.send({ type:'unavailable' });
  await expect(partial.result).rejects.toBeInstanceOf(WorkerUnavailable);
});
