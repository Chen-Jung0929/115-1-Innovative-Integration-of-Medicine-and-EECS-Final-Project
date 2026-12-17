import { expect, it } from 'vitest';
import { humanPose } from '../test/fixtures';
import { cueMarks } from './CueCircles';

it('rings the body part a prompt names, once per place', () => {
  const p = humanPose(), knee = cueMarks([{ parts: ['knee-left'] }], p, 100, 100);
  expect(knee).toHaveLength(1);
  expect([knee[0]!.x, knee[0]!.y]).toEqual([p[25]!.x * 100, p[25]!.y * 100]);
  expect(cueMarks([{ parts: ['side-trunk'] }, { parts: ['side-plumb'] }], p, 100, 100).map(m => m.key)).toEqual(['trunk']);
  expect(cueMarks([], p, 100, 100)).toEqual([]);
  expect(cueMarks([{ parts: ['head'] }], [], 100, 100)).toEqual([]);
});
