import { expect, it, vi } from 'vitest';
import { sampleOnGrid } from './sampleGrid';

function stream(...ms: number[]) {
  const items = ms.map(t => ({ timestamp: t / 1000, close: vi.fn() }));
  async function* read() { yield* items; }
  return { items, read: read(), check() { for (const f of items) expect(f.close).toHaveBeenCalledTimes(1); } };
}
it('selects the nearest actual PTS, avoiding the false long gap from two backward seeks', async () => {
  const src = stream(0, 9.767, 121.333, 169.333, 202.667, 221);
  const seen: number[][] = [];
  await sampleOnGrid(src.read, 10, 3, (frame, index, ms) => {
    expect(frame.close).not.toHaveBeenCalled();
    seen.push([index, ms]);
  });
  expect(seen).toEqual([[0, 0], [1, 121.333], [2, 202.667]]);
  src.check();
});
it('never duplicates or fills a missing slot, including low FPS and repeated timestamps', async () => {
  const src = stream(0, 0, 100, 410, 411, 612);
  const seen: number[][] = [];
  await sampleOnGrid(src.read, 10, 7, (_, i, ms) => seen.push([i, ms]));
  expect(seen).toEqual([[0, 0], [1, 100], [4, 410], [6, 612]]);
  src.check();
});
it('uses half-open 5 Hz slots, keeps the earlier equidistant image, and excludes the next slot', async () => {
  const src = stream(0, 100, 140, 260, 300, 500);
  const seen: number[][] = [];
  await sampleOnGrid(src.read, 5, 3, (_, i, ms) => seen.push([i, ms]));
  expect(seen).toEqual([[0, 0], [1, 140], [2, 300]]);
  src.check();
});
it.each([-1, NaN, Infinity, 9])('rejects invalid or decreasing time %s and releases pending frames', async t => {
  const src = stream(10, t);
  await expect(sampleOnGrid(src.read, 10, 3, vi.fn())).rejects.toThrow('source clock');
  src.check();
});
it('closes both the borrowed frame and the incoming frame when detection fails', async () => {
  const src = stream(0, 100);
  await expect(sampleOnGrid(src.read, 10, 3, () => { throw new Error('failed'); })).rejects.toThrow('failed');
  src.check();
});
it('releases an uncommitted frame on a decode error without treating it as the end of the video', async () => {
  const src = stream(110);
  async function* interrupted() { yield* src.read; throw new Error('bad stream'); }
  const infer = vi.fn();
  await expect(sampleOnGrid(interrupted(), 10, 2, infer)).rejects.toThrow('bad stream');
  expect(infer).not.toHaveBeenCalled();
  src.check();
});
