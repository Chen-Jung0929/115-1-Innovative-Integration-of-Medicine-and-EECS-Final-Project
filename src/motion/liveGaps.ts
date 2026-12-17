import type { LiveFrameGap, Sample } from '../domain/analysis';

/** A gap belongs to the observations on either side, never to a guessed source timestamp. */
export function createLiveGapLog(thresholdMs: number) {
  const entries: { afterSampleIndex: number; wallDurationMs: number }[] = [];
  return {
    record(previous: Sample | undefined, wallDurationMs: number) {
      if (previous && wallDurationMs > thresholdMs) entries.push({ afterSampleIndex: previous.sampleIndex, wallDurationMs });
    },
    finish(samples: readonly Sample[]): LiveFrameGap[] {
      return entries.map(({ afterSampleIndex, wallDurationMs }) => ({
        version: 'live-frame-gap-v1', thresholdMs, afterSampleIndex, wallDurationMs,
        afterSourceTimeMs: samples[afterSampleIndex]!.sourceTimeMs,
        resumeSourceTimeMs: samples[afterSampleIndex + 1]?.sourceTimeMs ?? null,
        valid: false, invalidReason: 'camera-frame-stall',
      }));
    },
  };
}

export function inLiveGap(gaps: readonly LiveFrameGap[] | undefined, timeMs: number): boolean {
  return !!gaps?.some(g => timeMs > g.afterSourceTimeMs && (g.resumeSourceTimeMs === null || timeMs < g.resumeSourceTimeMs));
}
