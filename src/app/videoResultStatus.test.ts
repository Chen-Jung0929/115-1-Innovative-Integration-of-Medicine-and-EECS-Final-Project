import { expect, it } from 'vitest';
import { accepted, humanPose, makeSample } from '../test/fixtures';
import { videoResultSummary, videoTrackingMessage } from './videoResultStatus';
import type { AngleValue } from '../domain/measurement';
import type { TrackingQuality } from '../domain/tracking';

const invalid: AngleValue = { valid: false, rawAngleDeg: null, invalidReasons: ['identity-uncertain'] };
const locked: TrackingQuality = {
  ...accepted, state: 'MANUAL_REVIEW_REQUIRED', accepted: false, identity: 'identity-uncertain',
  reasons: ['ambiguous-temporal-subject', 'manual-reselection-required'],
};

it('keeps unmeasurable samples, one-sided values and stop ranges distinct', () => {
  const samples = [
    makeSample({ left: invalid }),
    makeSample({ sampleIndex: 1, sourceTimeMs: 100, left: invalid, right: invalid }),
    makeSample({ sampleIndex: 2, sourceTimeMs: 200, left: invalid, right: invalid, tracking: locked }),
    makeSample({ sampleIndex: 3, sourceTimeMs: 300, left: invalid, right: invalid, tracking: locked }),
    makeSample({ sampleIndex: 4, sourceTimeMs: 400, tracking: { ...accepted, reasons: ['restart-after-still-standing'] } }),
  ];
  const summary = videoResultSummary(samples);
  expect(summary).toMatchObject({ total: 5, usable: 2, left: 1, right: 2, paused: 2 });
  expect(summary.intervals.map(range => [range.kind, range.first.sourceTimeMs, range.last.sourceTimeMs, range.count]))
    .toEqual([['invalid', 100, 100, 1], ['paused', 200, 300, 2]]);
  expect([...summary.lockStarts]).toEqual([[2, 200], [3, 200]]);
  expect([...summary.restarts]).toEqual([[4, 400]]);
});

it('shows the current observation during a lock and keeps a manually rejected restart out of playback status', () => {
  const points = humanPose();
  const onePersonAgain = makeSample({
    tracking: locked, landmarks: points, candidates: [{ landmarks: points, cropLandmarks: points }],
    left: invalid, right: invalid,
  });
  const message = videoTrackingMessage(onePersonAgain, 320, 180, 1200);
  expect(message?.text).toContain('從 1.200 秒起暫停人物判斷');
  expect(message?.text).not.toContain('畫面有其他人');
  const rejected = makeSample({
    sampleIndex: 1, sourceTimeMs: 1300, left: invalid, right: invalid,
    tracking: { ...accepted, reasons: ['restart-after-steady-single-person'] },
    review: { label: 'uncertain', identityId: '', reviewerId: '' },
  });
  const next = makeSample({ sampleIndex: 2, sourceTimeMs: 1400 });
  expect([...videoResultSummary([onePersonAgain, rejected, next]).restarts]).toEqual([[2, 1300]]);
  expect(videoTrackingMessage(rejected, 320, 180, undefined, 1300)?.text).toContain('人工覆核未通過');
});
