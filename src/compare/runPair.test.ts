import { expect, it, vi } from 'vitest';
import { syntheticResearch } from '../test/replayFixture';
import type { Role } from './alignment';
import { reusableSession, runPair } from './runPair';

const result = { before:syntheticResearch('full-frame-single', []), after:syntheticResearch('full-frame-single', []) };
const signal = () => new AbortController().signal;
it('measures one clip after the other, so they never share the main thread, and stops at a failure', async () => {
  const log: string[] = [];
  const run = async (role: Role) => {
    log.push('start ' + role);
    await Promise.resolve();
    log.push('end ' + role);
    return result[role];
  };
  const pair = await runPair(run, signal(), {});
  expect(log).toEqual(['start before', 'end before', 'start after', 'end after']);
  expect(pair.before).toBe(result.before); expect(pair.after).toBe(result.after);
  const error = vi.fn(async () => { throw new Error('measurement failed'); });
  await expect(runPair(error, signal(), {})).rejects.toThrow('measurement failed');
  expect(error).toHaveBeenCalledTimes(1);
});
it('does not start a second decode after cancellation', async () => {
  const ctl = new AbortController();
  const run = vi.fn(async () => { ctl.abort(); return result.before; });
  await expect(runPair(run, ctl.signal, {})).rejects.toBe(ctl.signal.reason);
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
  const run = vi.fn(async (role: Role) => result[role]);
  expect((await runPair(run, signal(), { before:session })).before).toBe(session);
  expect(run.mock.calls).toEqual([['after']]);
});
