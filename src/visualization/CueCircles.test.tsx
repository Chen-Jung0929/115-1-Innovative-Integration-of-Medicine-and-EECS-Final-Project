import { expect, it } from 'vitest';
import { humanPose } from '../test/fixtures';
import { cueMarks } from './CueCircles';

it('rings the body part a prompt names, only the prompt in large text', () => {
  const p = humanPose(), knee = cueMarks([{ id: 'knee-left', parts: ['knee-left'] }], p, 100, 100);
  expect(knee).toHaveLength(1);
  expect([knee[0]!.x, knee[0]!.y]).toEqual([p[25]!.x * 100, p[25]!.y * 100]);
  expect(cueMarks([{ id: 'trunk-forward', parts: ['side-trunk', 'side-plumb'] }], p, 100, 100).map(m => m.key)).toEqual(['trunk']);
  expect(cueMarks([{ id: 'head', parts: ['head'] }, { id: 'shift', parts: ['trunk'] }], p, 100, 100).map(m => m.key)).toEqual(['head']);
  expect(cueMarks([{ id: 'shift', parts: ['trunk'] }], p, 100, 100).map(m => m.key)).toEqual(['pelvis']);
  expect(cueMarks([], p, 100, 100)).toEqual([]);
  expect(cueMarks([{ id: 'head', parts: ['head'] }], [], 100, 100)).toEqual([]);
});
