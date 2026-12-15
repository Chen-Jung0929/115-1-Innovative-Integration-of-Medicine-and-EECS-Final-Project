import { makeSample } from '../test/fixtures';
import { expect, it } from 'vitest';
import { sampleTimes, matchingSample, coverage, nearestSample, replayTimeMs, reviewSample, smoothedSample } from './series';
import type { Sample } from '../domain/analysis';
const samples: Sample[] = [
  makeSample({sampleIndex:0,requestedTimeMs:0,sourceTimeMs:0,landmarks:[],left:{valid:true,rawAngleDeg:0,invalidReasons:[]},right:{valid:false,rawAngleDeg:null,invalidReasons:['missing-landmark']}}),
  makeSample({sampleIndex:1,requestedTimeMs:200,sourceTimeMs:200,landmarks:[],left:{valid:false,rawAngleDeg:null,invalidReasons:['low-confidence']},right:{valid:false,rawAngleDeg:null,invalidReasons:['missing-landmark']}}),
];
it('samples a deterministic fixed grid, excludes duration boundary', () => {
  expect(sampleTimes(1,5)).toEqual([0,.2,.4,.6,.8]);
  expect(sampleTimes(.01,5)).toEqual([0]);
});
it('rejects invalid sampling inputs', () => { expect(()=>sampleTimes(Infinity,5)).toThrow(); expect(()=>sampleTimes(1,0)).toThrow(); });
it('replays sequential samples at the selected frame, leaving legacy seek targets unchanged', () => {
  const decode = { method:'webcodecs', timeBasis:'presentation', warnings:[], sourceTimeMs:223.333 } as const;
  const sample: Sample = { ...samples[1]!, sourceTimeMs:223.333, decode:{ ...decode, warnings:[] } };
  expect(replayTimeMs(sample)).toBeCloseTo(223.433);
  expect(replayTimeMs({ ...sample, sourceTimeMs:0 })).toBe(0);
  expect(replayTimeMs({ ...sample, decode:samples[1]!.decode })).toBe(200);
});
it('does not reuse the nearest pose at an unanalysed playback time', () => {
  expect(matchingSample(samples,100)).toBeUndefined(); expect(matchingSample(samples,200)?.sampleIndex).toBe(1);
});
it('matches the precise paused target when playback only returns its position, without moving a landmark', () => {
  const frame = makeSample({ sampleIndex: 114, sourceTimeMs: 11398.967, requestedTimeMs: 11400,
    decode: { method: 'callback', timeBasis: 'presentation', sourceTimeMs: 11398.967, warnings: [] } });
  expect(matchingSample([frame], 11400)).toBeUndefined();
  expect(reviewSample([frame], 11400, true, 11400, .05)).toBe(frame);
  expect(reviewSample([frame], 11400, false, 11400, .05)).toBeUndefined();
  expect(reviewSample([frame], 11400, true, 11400.3, .05)).toBeUndefined();
  expect(reviewSample([frame], 11400, true, undefined, .05)).toBeUndefined();
  expect(reviewSample([frame], 11398.967, false, undefined, .05)).toBe(frame);
  const sequential: Sample = { ...frame, decode: { ...frame.decode, method: 'webcodecs' } };
  expect(reviewSample([sequential], 11399.067, true, 11399.067, .05)).toBe(sequential);
  expect(reviewSample([sequential], 11400, true, 11400, .05)).toBeUndefined();
});
it('prefers an actual presentation time over a different paused target and never changes validity', () => {
  const estimate = makeSample({ sampleIndex: 1, sourceTimeMs: 200, requestedTimeMs: 200,
    decode: { method: 'ready-frame', timeBasis: 'seek-position-estimate', sourceTimeMs: 200, warnings: [] } });
  const observed = samples[0]!;
  expect(reviewSample([observed, estimate], 0, false, 200, .05)).toBe(observed);
  expect(reviewSample([estimate], 175, false, 200, .05)).toBe(estimate);
  expect(reviewSample([estimate], 175, false, undefined, .05)).toBeUndefined();
  expect(reviewSample(samples, 200, true, 200, .05)).toBe(samples[1]);
  expect(samples[1]!.left.valid).toBe(false);
});
it('reports per-side coverage with missingness and no-data separately', () => {
  expect(coverage(samples,'left')).toBe(.5); expect(coverage(samples,'right')).toBe(0); expect(coverage([],'left')).toBeNull();
});
it('holds actual adaptive ROI between frames without inventing angle samples',async()=>{
 const {displayedRoi}=await import('./series');
 const a=makeSample({sourceTimeMs:0,roi:{x:0,y:0,width:100,height:100}});
 const b=makeSample({sampleIndex:1,sourceTimeMs:166.667,requestedTimeMs:200,roi:{x:50,y:0,width:100,height:100}});
 expect(displayedRoi([a,b],180)?.x).toBe(50);expect(matchingSample([a,b],180)).toBeUndefined();expect(a.roi.x).toBe(0);
});

it('paused display picks the closest analyzed frame, only when it is close', () => {
  const at = (i: number, t: number) => makeSample({ sampleIndex: i, sourceTimeMs: t, requestedTimeMs: t });
  const samples = [at(0, 0), at(1, 200)];
  expect(nearestSample(samples, 120, 120)?.sampleIndex).toBe(1);
  expect(nearestSample(samples, 60, 120)?.sampleIndex).toBe(0);
  expect(nearestSample(samples, 500, 120)).toBeUndefined();
});
it('skeleton drawing moves smoothly between two tracked samples, values stay from the base sample', () => {
  const lm = (x: number) => Array.from({ length: 33 }, () => ({ x, y: .5, visibility: 1 }));
  const a = makeSample({ sampleIndex: 0, sourceTimeMs: 0, requestedTimeMs: 0, landmarks: lm(.2) });
  const b = makeSample({ sampleIndex: 1, sourceTimeMs: 200, requestedTimeMs: 200, landmarks: lm(.4) });
  const s = smoothedSample([a, b], 50, a, 250)!;
  expect(s.landmarks[0]!.x).toBeCloseTo(.25, 6);
  expect(s.sampleIndex).toBe(0); expect(s.left).toEqual(a.left); expect(a.landmarks[0]!.x).toBe(.2);
  const lost = { ...b, tracking: { ...b.tracking, accepted: false } };
  expect(smoothedSample([a, lost], 50, a, 250)).toBe(a);
  expect(smoothedSample([a, b], 50, a, 100)).toBe(a);
});
it('does not slide an arm toward a sample where that arm jumped (ADR-151)', () => {
  const lm = (x: number) => Array.from({ length: 33 }, () => ({ x, y: .5, visibility: 1 }));
  const a = makeSample({ sampleIndex: 0, sourceTimeMs: 0, requestedTimeMs: 0, landmarks: lm(.2) });
  const b0 = makeSample({ sampleIndex: 1, sourceTimeMs: 200, requestedTimeMs: 200, landmarks: lm(.4) });
  const b = { ...b0, tracking: { ...b0.tracking, armJump: { left: true, right: false } } };
  const s = smoothedSample([a, b], 50, a, 250)!;
  expect(s.landmarks[13]!.x).toBe(.2); expect(s.landmarks[15]!.x).toBe(.2);
  expect(s.landmarks[14]!.x).toBeCloseTo(.25, 6); expect(s.landmarks[0]!.x).toBeCloseTo(.25, 6);
});
