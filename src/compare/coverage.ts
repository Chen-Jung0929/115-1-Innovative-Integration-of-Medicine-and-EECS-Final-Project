import type { ComparisonInput } from './session';
import type { Interval } from './report';

// Offline video plans use sampleTimes(): slot i is requested at i / hz seconds.
// Decoder timestamps can differ. Count requests and completed slots on the SAME
// requested-time clock. A camera run's requestedSamples is just its recorded count.
export function plannedCoverage(data: ComparisonInput, interval: Interval) {
  const { inputKind, samplingHz: hz, durationMs, requestedSamples: count } = data.source;
  const unavailable = { basis: 'unknown', planned: null, recorded: null, rate: null } as const;
  if (inputKind !== 'video' || typeof hz !== 'number' || typeof durationMs !== 'number' ||
      typeof count !== 'number' || count !== Math.ceil(durationMs / 1000 * hz)) return unavailable;
  // Tolerance in units of slots accounts only for floating-point round trips.
  const epsilon = 1e-8;
  const first = Math.max(0, Math.ceil(interval.startMs * hz / 1000 - epsilon));
  const last = Math.min(count - 1, Math.floor(interval.endMs * hz / 1000 + epsilon));
  const planned = Math.max(0, last - first + 1);
  const incomplete = { basis: 'video-request-grid-v1', planned, recorded: null, rate: null } as const;
  let recorded = 0, previous = -1;
  for (const frame of data.frames) {
    if (frame.requestedTimeMs === null) return incomplete;
    const slot = frame.requestedTimeMs * hz / 1000, index = Math.round(slot);
    if (Math.abs(slot - index) > epsilon || index <= previous || index >= count) return unavailable;
    if (index >= first && index <= last) recorded++;
    previous = index;
  }
  return { basis: 'video-request-grid-v1', planned, recorded, rate: planned ? recorded / planned : null } as const;
}
