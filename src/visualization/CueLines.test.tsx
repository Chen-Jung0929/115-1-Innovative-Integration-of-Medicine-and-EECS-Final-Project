import { expect, it } from 'vitest';
import { humanPose } from '../test/fixtures';
import { cueMarks } from './CueLines';

it('marks the part of the skeleton each prompt names, once per place', () => {
  const p = humanPose(), at = (i: number) => ({ x: p[i]!.x * 100, y: p[i]!.y * 100 }), keys = (...cues: Parameters<typeof cueMarks>[0][number][]) => cueMarks(cues, p, 100, 100).map(m => m.key);
  const [knee] = cueMarks([{ id: 'knee-left', parts: ['knee-left'] }], p, 100, 100);
  expect(knee).toMatchObject({ key: 'knee-left', hot: at(25), line: [at(27), at(25)] });
  expect(keys({ id: 'trunk-forward', parts: ['side-trunk', 'side-plumb'] })).toEqual(['trunk']);
  expect(keys({ id: 'head', parts: ['head'] }, { id: 'shift', parts: ['trunk'] })).toEqual(['head', 'pelvis']);
  expect(keys()).toEqual([]);
  expect(cueMarks([{ id: 'head', parts: ['head'] }], [], 100, 100)).toEqual([]);
});

it('draws nothing for a joint that cannot be read', () => {
  const p = humanPose().map((l, i) => i === 23 ? { ...l, x: NaN } : l);
  expect(cueMarks([{ id: 'pelvis', parts: ['pelvis'] }, { id: 'trunk', parts: ['trunk'] }], p, 100, 100)).toEqual([]);
});
