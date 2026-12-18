import type { CameraPitch, Landmark, Sample, Session } from '../domain/analysis';
import { ANGLE_DEFINITION, QC_POLICY, ANALYSIS_SCHEMA_VERSION, MAX_DURATION_SECONDS } from '../domain/analysis';
import { DEFAULT_PIPELINE } from '../domain/pipeline';
import type { LivePerformance } from '../domain/performance';
import type { SubjectSelection } from '../domain/tracking';
import { createFullFrameIdentity } from '../tracking/identity';
import { measureKnees, trackingPolicySnapshot } from './measure';
import { measurePosture } from '../biomechanics/posture';
import { gatePosture } from '../tracking/gate';
import { poseQuality, type Torso } from '../biomechanics/poseQuality';
import { kneeObservation } from '../biomechanics/jointQuality';
import { FEET_POLICY, feetInView, type Foot } from '../biomechanics/feet';

/** Target live inference rate. Same as uploaded video since ADR-081 (was higher than offline 5 Hz) so feedback feels immediate; identity gates are per-second. */
export const LIVE_SAMPLING_HZ = 10;
/** Longest page stall the live camera bridges for a still, planted single person (slow tablets). */
export const LIVE_BRIDGE_GAP_MS = 3000;
/** Knee continuity gap for live: 300 ms (uploads) would keep a tablet that manages ~3 poses/s in recovery forever. */
export const LIVE_JOINT_MAX_GAP_MS = 700;
export const LIVE_MAX_SAMPLES = MAX_DURATION_SECONDS * LIVE_SAMPLING_HZ;

/** True when a presented camera frame should be sent to the model (rate limit only; never reuses old poses). */
export function dueForSample(lastSampleMs: number | null, frameMs: number, hz = LIVE_SAMPLING_HZ): boolean {
  if (!Number.isFinite(frameMs)) return false;
  if (lastSampleMs === null) return true;
  return frameMs - lastSampleMs >= 1000 / hz - 5; // 5 ms tolerance for 30 fps cameras landing at 99.9 ms
}

/**
 * Live analysis for the main Full Frame + Single Pose mode. Uses the same identity, joint QC and knee
 * angle code as uploaded video. A manual-review lock is never cleared automatically; the user must
 * start a new live segment (a new analyzer).
 */
export function createLiveAnalyzer(width: number, height: number, selection: SubjectSelection) {
  const identity = createFullFrameIdentity(width, height, { controlledSingle: selection.correctionSource === 'controlled-single-default', bridgeGapMs: LIVE_BRIDGE_GAP_MS, jointMaxGapMs: LIVE_JOINT_MAX_GAP_MS });
  const samples: Sample[] = [];
  const keyframeId = selection.keyframes[0]?.id ?? selection.id;
  let previous = -Infinity;
  return {
    samples: samples as readonly Sample[],
    get full() { return samples.length >= LIVE_MAX_SAMPLES; },
    /** Returns null for duplicate / non-increasing timestamps or when the recording limit is reached. */
    step(candidateLandmarks: Landmark[][], sourceTimeMs: number): Sample | null {
      if (!(sourceTimeMs > previous) || samples.length >= LIVE_MAX_SAMPLES) return null;
      const roi = { x: 0, y: 0, width, height };
      const result = identity.observe(candidateLandmarks, sourceTimeMs, selection.roi);
      const { rawAngles, automaticAngles } = measureKnees(result.landmarks, result.tracking, width, height);
      const raw = measurePosture(result.landmarks, width, height), automatic = gatePosture(raw, result.tracking);
      const sample: Sample = {
        sampleIndex: samples.length, requestedTimeMs: sourceTimeMs, sourceTimeMs,
        decode: { sourceTimeMs, timeBasis: 'presentation', method: 'callback', warnings: [] },
        roi, roiSource: 'full-frame', roiUpdateReason: 'original-source-image-no-crop', manualKeyframeId: keyframeId,
        resetModel: false, searchDue: false, targetReferenceRoi: selection.roi, subjectDecision: result.decision, search: null,
        landmarks: result.landmarks, candidates: candidateLandmarks.map(landmarks => ({ cropLandmarks: landmarks, landmarks })),
        tracking: result.tracking, rawAngles, automaticAngles, ...automaticAngles, posture: { raw, automatic, final: automatic },
      };
      samples.push(sample); previous = sourceTimeMs;
      return sample;
    },
  };
}

export interface LiveRunInfo { width: number; height: number; selection: SubjectSelection; displayMirrored: boolean; startedAt: number; model: Session['metadata']['model']; appVersion: string; modelPreparationMs: number }

/** Package a finished live segment like an offline session so the same CSV / JSON export works. */
export function liveSession(samples: readonly Sample[], info: LiveRunInfo, now = performance.now(), livePerformance?: LivePerformance, cameraPitch?: CameraPitch | null): Session {
  const first = samples[0]?.sourceTimeMs ?? 0, last = samples.at(-1)?.sourceTimeMs ?? 0;
  return {
    ...(livePerformance ? { livePerformance } : {}),
    ...(cameraPitch ? { cameraPitch } : {}),
    run: { pipeline: { ...DEFAULT_PIPELINE }, inputSpace: 'full-frame', sourceSha256: null, comparisonId: null, analysisDurationMs: now - info.startedAt, modelPreparationMs: info.modelPreparationMs, requestedSamples: samples.length },
    analysisRevision: { parentSessionId: null, selectionRevision: info.selection.revision, correctionSource: info.selection.correctionSource },
    trackingPolicy: trackingPolicySnapshot(), subjectSelection: info.selection,
    sourceFilename: 'live-camera', durationMs: last - first, samplingHz: LIVE_SAMPLING_HZ, samples: [...samples],
    metadata: { schemaVersion: ANALYSIS_SCHEMA_VERSION, sessionId: crypto.randomUUID(), sourceId: crypto.randomUUID(), inputKind: 'camera',
      sourceWidthPx: info.width, sourceHeightPx: info.height, inferenceMirrored: false, displayMirrored: info.displayMirrored,
      model: info.model, angleDefinitionVersion: ANGLE_DEFINITION, qcPolicyVersion: QC_POLICY, applicationVersion: info.appVersion, createdAtUtc: new Date().toISOString() },
  };
}

/** Hands-free start: how long one person must stand still, fully in view, before a new segment begins. */
export const READY_POLICY = { version: 'live-ready-hold-v2', holdMs: 1500, maxGapMs: 300, maxCenterTorso: 0.25, maxScaleChange: 1.15, feetFallbackMs: 4000, feetMinOkShare: 0.6 } as const;
type ReadyReason = 'no-person' | 'multiple-people' | 'not-full-body' | 'feet-not-visible' | 'moving' | 'holding' | 'ready';
export interface ReadyResult { ready: boolean; heldMs: number; reason: ReadyReason; missingFeet?: Foot[]; feetClear?: boolean }

/**
 * Decides when a new live segment may start without anyone touching the device. It never edits or
 * unlocks an existing segment: a locked segment stays locked and is saved; only a brand-new analyzer
 * starts after exactly one reliable, still, full-body pose has been seen for READY_POLICY.holdMs.
 *
 * Feet (field report 2026-12-14, iPad test the same day): the feet decide only whether the knee-over-toe line can be
 * trusted, never the knee angle. Over the last holdMs the needed feet must pass in ≥ 60 % of frames with a mean score
 * ≥ FEET_POLICY.minHoldMean; one jittery frame no longer restarts the hold. A person who stays still for feetFallbackMs
 * with unclear feet still starts (feetClear: false), and the overlay keeps hiding the toe line frame by frame.
 */
export function createReadyGate(width: number, height: number, policy = READY_POLICY) {
  let anchor: { torso: Torso; since: number; last: number } | null = null;
  let feetWindow: { t: number; ok: boolean; score: number }[] = [];
  // Slow devices (an iPad on CPU may manage only a few poses per second) must still count as standing still:
  // allow gaps up to 2.5 × the recent median interval, at most 1.5 s.
  let lastSeen: number | null = null, intervals: number[] = [];
  const maxGap = () => {
    if (intervals.length < 3) return policy.maxGapMs;
    const sorted = [...intervals].sort((a, b) => a - b);
    return Math.min(1500, Math.max(policy.maxGapMs, 2.5 * sorted[Math.floor(sorted.length / 2)]!));
  };
  return {
    reset() { anchor = null; feetWindow = []; lastSeen = null; intervals = []; },
    observe(candidates: readonly Landmark[][], timeMs: number): ReadyResult {
      if (lastSeen !== null && timeMs > lastSeen) intervals = [...intervals.slice(-9), timeMs - lastSeen];
      lastSeen = timeMs;
      if (candidates.length !== 1) { anchor = null; return { ready: false, heldMs: 0, reason: candidates.length ? 'multiple-people' : 'no-person' }; }
      const points = candidates[0]!, qc = poseQuality(points, width, height);
      const kneeVisible = (['left', 'right'] as const).some(side => kneeObservation(points, side, width, height).reasons.length === 0);
      if (!qc.accepted || !qc.torso || !kneeVisible) { anchor = null; return { ready: false, heldMs: 0, reason: 'not-full-body' }; }
      const feet = feetInView(points, width, height);
      const torso = qc.torso;
      const still = anchor && timeMs - anchor.last <= maxGap() && timeMs > anchor.last
        && Math.hypot(torso.x - anchor.torso.x, torso.y - anchor.torso.y) / Math.max(torso.length, anchor.torso.length) <= policy.maxCenterTorso
        && Math.max(torso.length / anchor.torso.length, anchor.torso.length / torso.length) <= policy.maxScaleChange;
      if (!still) feetWindow = [];
      feetWindow = [...feetWindow.filter(f => timeMs - f.t < policy.holdMs), { t: timeMs, ok: feet.ok, score: feet.score }];
      const missingFeet = feet.missing;
      if (!still) {
        const moved = anchor !== null; anchor = { torso, since: timeMs, last: timeMs };
        // Report movement first: a hold that keeps restarting is not a feet problem.
        return { ready: false, heldMs: 0, reason: moved ? 'moving' : !feet.ok ? 'feet-not-visible' : 'holding', missingFeet };
      }
      anchor!.last = timeMs;
      const heldMs = timeMs - anchor!.since;
      const n = feetWindow.length;
      const feetClear = feetWindow.filter(f => f.ok).length / n >= policy.feetMinOkShare
        && feetWindow.reduce((a, f) => a + f.score, 0) / n >= FEET_POLICY.minHoldMean;
      if (heldMs < policy.holdMs) return { ready: false, heldMs, reason: feet.ok ? 'holding' : 'feet-not-visible', missingFeet };
      if (feetClear) return { ready: true, heldMs, reason: 'ready', feetClear: true };
      if (heldMs >= policy.feetFallbackMs) return { ready: true, heldMs, reason: 'ready', feetClear: false, missingFeet };
      return { ready: false, heldMs, reason: 'feet-not-visible', missingFeet };
    },
  };
}
