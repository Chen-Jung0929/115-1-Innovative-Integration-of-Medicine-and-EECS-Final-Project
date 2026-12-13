import type { Sample } from '../domain/analysis';
import { lockedBannerText, TRACKING_TEXT, trackingCause, type TrackingCause } from './plain';

interface ResultInterval {
  kind: 'paused' | 'invalid';
  first: Sample;
  last: Sample;
  count: number;
}

/** Summarize the final saved values and the tracker's recorded events for display. */
export function videoResultSummary(samples: readonly Sample[]) {
  let left = 0;
  let right = 0;
  let usable = 0;
  let paused = 0;
  let since: number | undefined;
  let segmentStart: number | undefined;
  const intervals: ResultInterval[] = [];
  const lockStarts = new Map<number, number>();
  const restarts = new Map<number, number>();

  for (const sample of samples) {
    if (sample.left.valid) left += 1;
    if (sample.right.valid) right += 1;
    const hasKnee = sample.left.valid || sample.right.valid;
    if (hasKnee) usable += 1;

    const locked = sample.tracking.state === 'MANUAL_REVIEW_REQUIRED';
    if (locked) {
      paused += 1;
      since ??= sample.sourceTimeMs;
      lockStarts.set(sample.sampleIndex, since);
      segmentStart = undefined;
    } else {
      since = undefined;
      if (sample.tracking.accepted) {
        if (sample.tracking.reasons.some(reason =>
          reason === 'restart-after-still-standing' || reason === 'restart-after-steady-single-person')) {
          segmentStart = sample.sourceTimeMs;
        }
        if (segmentStart !== undefined && (!sample.review || sample.review.label === 'correct-target')) {
          restarts.set(sample.sampleIndex, segmentStart);
        }
      }
    }

    const kind = locked ? 'paused' : !hasKnee ? 'invalid' : null;
    if (!kind) continue;
    const previous = intervals.at(-1);
    if (previous?.kind === kind && previous.last.sampleIndex + 1 === sample.sampleIndex) {
      previous.last = sample;
      previous.count += 1;
    } else intervals.push({ kind, first: sample, last: sample, count: 1 });
  }

  return { total: samples.length, usable, left, right, paused, intervals, lockStarts, restarts };
}

function currentCause(sample: Sample, width: number, height: number): TrackingCause {
  // An unselected observation can still explain framing, without identifying a person.
  const landmarks = sample.landmarks.length ? sample.landmarks :
    sample.candidates.length === 1 ? sample.candidates[0]!.landmarks : [];
  if (sample.candidates.length > 1) return 'others';
  // A lock repeats its original reason on later frames. Use current landmarks for the current hint.
  const tracking = sample.tracking.state === 'MANUAL_REVIEW_REQUIRED'
    ? { ...sample.tracking, reasons: [] } : sample.tracking;
  return trackingCause({ landmarks, tracking }, width, height);
}

export function videoTrackingMessage(sample: Sample, width: number, height: number, sinceMs?: number, restartMs?: number) {
  if (sample.review && sample.review.label !== 'correct-target') {
    return { warning: true, text: '人工覆核未通過，這筆取樣的膝角無效。' };
  }
  if (sample.tracking.state === 'MANUAL_REVIEW_REQUIRED') {
    return { warning: true, text: lockedBannerText(currentCause(sample, width, height), 'video', sinceMs, sample.tracking.reasons) };
  }
  if (!sample.tracking.accepted) {
    const cause = TRACKING_TEXT[currentCause(sample, width, height)];
    return { warning: true, text: `${cause.problem}。這筆取樣暫不判斷。${cause.video}。` };
  }
  if (restartMs !== undefined) {
    const kneeStatus = sample.left.valid || sample.right.valid ? '' : '這筆取樣仍無有效膝角。';
    return { warning: false, text: `已從 ${(restartMs / 1000).toFixed(3)} 秒開始新追蹤段。中斷前後的身分仍待核對。${kneeStatus}` };
  }
  return null;
}
