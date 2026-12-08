import { expect, it } from 'vitest';
import { phaseClock, playbackPose, reviewRateFactor } from './pairPlayback';
import type { Sample } from '../domain/analysis';

it('keeps unequal source intervals on the same phase at native playback rates',()=>{
  const clock = phaseClock({before:1.2,after:2.3},{before:1.8,after:3.5});
  expect(clock.duration).toBeCloseTo(1.2);
  expect(clock.rates.before).toBeCloseTo(.5);
  expect(clock.rates.after).toBe(1);
  expect(clock.progress('before',1.5)).toBeCloseTo(clock.progress('after',2.9));
  expect(clock.progress('after',9)).toBe(1);
});

it('holds a video already at the next anchor',()=>{
  const clock = phaseClock({before:1,after:2},{before:1,after:3});
  expect(clock.rates.before).toBe(0);
  expect(clock.progress('before',1)).toBe(1);
});

const sample = (time: number, x: number, accepted = true) => ({
  requestedTimeMs:time,sourceTimeMs:time,decode:{timeBasis:'presentation'},
  tracking:{accepted,continuity:'continuous'},landmarks:[{x,y:.4,visibility:1}],
} as Sample);
it('interpolates only the rendered points and keeps analysis samples unchanged',()=>{
  const a = sample(0,.4), b = sample(100,.6);
  const result = playbackPose([a,b],50,10);
  expect(result.drawn?.landmarks[0]!.x).toBeCloseTo(.5);
  expect(result.sample).toBe(a);
  expect(a.landmarks[0]!.x).toBe(.4);
});
it('does not draw a rejected sample or fill a sampling gap',()=>{
  const a = sample(0,.4), b = sample(100,.6,false);
  expect(playbackPose([a,b],100,10).drawn).toBeUndefined();
  expect(playbackPose([a,b],40,10).drawn).toBe(a);
  expect(playbackPose([a,sample(400,.6)],200,10).drawn).toBeUndefined();
});

it('stretches a short phase to at least 1.5 seconds at default slow speed without changing its phase anchors',()=>{
  const clock = phaseClock({before:0,after:1},{before:.3,after:1.4});
  expect(clock.duration/reviewRateFactor(clock.duration,.5)).toBeCloseTo(1.5);
  expect(clock.duration/reviewRateFactor(clock.duration,.25)).toBeCloseTo(3);
  expect(reviewRateFactor(clock.duration,1)).toBe(1);
});
