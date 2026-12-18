import type { Sample } from '../domain/analysis';
import { nearestSample, smoothedSample } from '../motion/series';

export type ReviewSpeed = 0.25 | 0.5 | 1;
export function reviewRateFactor(durationSec: number, speed: ReviewSpeed, phaseFraction = 1) {
  // At slow speeds, give even short phases time to inspect; 1× preserves the source-paced comparison.
  return speed === 1 ? 1 : speed * Math.min(1, durationSec / (.75 * phaseFraction));
}

export const playbackRoles = ['before','after'] as const;
export type VideoPair<T> = Record<typeof playbackRoles[number], T>;

export function phaseClock(start: VideoPair<number>, end: VideoPair<number>) {
  const before = Math.max(0,end.before-start.before), after = Math.max(0,end.after-start.after);
  const duration = Math.max(before,after);
  const lengths = {before,after};
  return {
    duration, rates: {before:duration ? before/duration : 0,after:duration ? after/duration : 0},
    progress(role: keyof VideoPair<number>, time: number) {
      const length = lengths[role];
      return length ? Math.min(1,Math.max(0,(time-start[role])/length)) : 1;
    },
  };
}

const usable = (s?: Sample) => !!s?.tracking.accepted && (!s.review || s.review.label === 'correct-target');
const t = (s: Sample) => s.decode.timeBasis === 'presentation' ? s.sourceTimeMs : s.requestedTimeMs;
export function playbackPose(samples: readonly Sample[], mediaMs: number, hz: number) {
  const sample = nearestSample(samples,mediaMs,500 / hz + 20);
  if (!usable(sample)) return { rejected: sample };
  // Do not animate through a rejected target or a missing-sample interval.
  // Keep measured angles/cues on the original sample; interpolation is only paint.
  const nextIndex = samples.findIndex(s=>t(s)>mediaMs);
  const before = nextIndex > 0 ? samples[nextIndex-1] : undefined;
  const after = nextIndex > 0 ? samples[nextIndex] : undefined;
  const canSmooth = usable(before) && usable(after) && after!.tracking.continuity === 'continuous' && (!before!.review || !after!.review || before!.review.identityId === after!.review.identityId);
  return { sample, drawn:canSmooth ? smoothedSample([before!,after!],mediaMs,sample,1000 / hz + 50) : sample };
}
