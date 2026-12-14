import { expect, it, vi } from 'vitest';
import { WorkerUnavailable, type WorkerMode } from '../pose/sequential';
import { syntheticResearch } from '../test/replayFixture';
import type { Role } from './alignment';
import { reusableSession, runPair } from './runPair';

const result = { before:syntheticResearch('full-frame-single', []), after:syntheticResearch('full-frame-single', []) };
const signal = () => new AbortController().signal;
it('starts both workers concurrently without assigning results by completion order', async () => {
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const run = vi.fn(async (role: Role, _mode: WorkerMode) => {
    if (role === 'before') await gate;
    return result[role];
  });
  const pair = runPair(run, true, signal(), {});
  expect(run.mock.calls).toEqual([['before', 'require'], ['after', 'require']]);
  release();
  const sessions = await pair;
  expect(sessions.before).toBe(result.before);
  expect(sessions.after).toBe(result.after);
});
it('only retries the unsupported file, once, in the video element', async () => {
  const run = vi.fn(async (role: Role, mode: WorkerMode) => {
    if (mode === 'require' && role === 'after') throw new WorkerUnavailable();
    return result[role];
  });
  expect((await runPair(run, true, signal(), {})).before).toBe(result.before);
  expect(run.mock.calls).toEqual([['before', 'require'], ['after', 'require'], ['after', 'off']]);
});
it('starts a single element fallback while the independent worker is still busy', async () => {
  let finish!: () => void;
  const gate = new Promise<void>(resolve => { finish = resolve; });
  const log: string[] = [];
  const run = async (role: Role, mode: WorkerMode) => {
    if (role === 'before' && mode === 'require') throw new WorkerUnavailable();
    if (role === 'after') await gate;
    log.push(role);
    return result[role];
  };
  const complete = runPair(run, true, signal(), {});
  try { await vi.waitFor(() => expect(log).toEqual(['before'])); }
  finally { finish(); }
  await complete;
  expect(log).toEqual(['before', 'after']);
});
it('serializes both fallbacks and does not re-run or merge failed measurements', async () => {
  const log: string[] = [];
  const run = async (role: Role, mode: WorkerMode) => {
    if (mode === 'require') throw new WorkerUnavailable();
    log.push('start ' + role);
    await Promise.resolve();
    log.push('end ' + role);
    return result[role];
  };
  await runPair(run, true, signal(), {});
  expect(log).toEqual(['start before', 'end before', 'start after', 'end after']);
  const error = vi.fn(async () => { throw new Error('measurement failed'); });
  await expect(runPair(error, true, signal(), {})).rejects.toThrow('measurement failed');
  expect(error).toHaveBeenCalledTimes(2);
});
it('does not start a second decode after cancellation', async () => {
  const ctl = new AbortController();
  const run = vi.fn(async () => { ctl.abort(); return result.before; });
  await expect(runPair(run, false, ctl.signal, {})).rejects.toBe(ctl.signal.reason);
  expect(run).toHaveBeenCalledTimes(1);
});
it('reuses only the identical file, source digest, model digest and sampling rate', async () => {
  const file = new File(['one'], 'video.mp4');
  const session = result.before;
  const match = (f = file, h = session.run!.sourceSha256!, a = session.metadata.model.assetSha256, hz = session.samplingHz) =>
    reusableSession({ file, session }, f, h, a, hz);
  expect(match()).toBe(session);
  expect(match(new File(['one'], 'video.mp4'))).toBeUndefined();
  expect(match(file, 'other')).toBeUndefined();
  expect(match(file, undefined, 'other')).toBeUndefined();
  expect(match(file, undefined, undefined, session.samplingHz === 5 ? 10 : 5)).toBeUndefined();
  const run = vi.fn(async (role: Role, _mode: WorkerMode) => result[role]);
  expect((await runPair(run, true, signal(), { before:session })).before).toBe(session);
  expect(run.mock.calls).toEqual([['after', 'auto']]);
});
