import { expect, it } from 'vitest';
import { durationLabel, remainingSeconds } from './analysisTiming';

it('uses observed per-frame speed for this sampling phase only', () => {
  expect(remainingSeconds([{at:20000,done:10},{at:22000,done:20}],60,22500)).toBe(8);
  expect(durationLabel(0)).toBe('0 秒');
  expect(durationLabel(.2)).toBe('不到 1 秒');
  expect(durationLabel(70.8)).toBe('1 分 10 秒');
});

it('withholds timing with too little evidence, after completion, or while no progress is arriving', () => {
  expect(remainingSeconds([],60,10000)).toBeNull();
  expect(remainingSeconds([{at:0,done:1},{at:300,done:20}],60,400)).toBeNull();
  expect(remainingSeconds([{at:0,done:1},{at:1600,done:4}],60,1700)).toBeNull();
  expect(remainingSeconds([{at:0,done:1},{at:2000,done:30}],30,2100)).toBeNull();
  expect(remainingSeconds([{at:0,done:1},{at:2000,done:30}],60,10000)).toBeNull();
});
