import type { PipelineConfig } from './pipeline';
import type { CandidateSelection } from '../selection/subject';
import type { FrameRead } from './video';
import type { TrackingQuality, SubjectSelection, HumanReview, RoiProposal, Roi } from './tracking';
import type { AngleValue, AnalysisMetadata, PostureSet } from './measurement';
import type { LivePerformance } from './performance';
export interface Landmark {
  x: number; y: number; visibility: number; presence?: number; z?: number;
  /** Optional MediaPipe world landmark (metres, hip-centred 3D estimate). Experimental 3D angles only (ADR-068). */
  world?: [number, number, number];
}
export interface SearchObservation {roi:Roi;candidates:Landmark[][];status:string;suggestedRoi:Roi|null;numPoses:number;error?:string}
interface LeftRight { left: number | null; right: number | null }
/** What the live page showed for this sample, in degrees (ADR-169). source is for knee and hip ('model' = change from standing, ADR-171); the shank lean is always 2D, the trunk lean 2D from the side and 3D obliquely (ADR-179). null = no valid value, or not shown from this view. */
export interface LiveAngles { view: 'frontal' | 'side' | 'oblique' | null; source: '2d' | '3d' | 'model'; knee: LeftRight; hip: LeftRight; trunkLean: number | null; shankLean: { deg: number; side: 'left' | 'right' } | null }

export interface Sample extends RoiProposal {
  subjectDecision?:CandidateSelection;
  targetReferenceRoi?:Roi;
  sampleIndex: number;
  requestedTimeMs: number;
  search:SearchObservation|null;
  decode: FrameRead;
  sourceTimeMs: number; // Decoded frame time; `decode.timeBasis` distinguishes a presented timestamp from a seek estimate.
  landmarks: Landmark[];
  // Legacy cropLandmarks field means input-normalized estimates; A/C input is the full image.
  candidates: { cropLandmarks: Landmark[]; landmarks: Landmark[] }[];
  tracking: TrackingQuality;
  rawAngles: { left: AngleValue; right: AngleValue };
  automaticAngles: { left: AngleValue; right: AngleValue };
  review?: HumanReview;
  /** Optional (schema ≥10): squat posture metrics, raw / automatic-gated / final after human review. */
  posture?: { raw: PostureSet; automatic: PostureSet; final: PostureSet };
  left: AngleValue;
  right: AngleValue;
  /** Live camera only; optional, schema not bumped. The angles above stay 2D. */
  liveAngles?: LiveAngles;
}
/**
 * Camera pitch (°, + = lens tilted down toward the floor) used to stand the 3D skeleton upright (ADR-080).
 * Optional; schema not bumped. 'device-orientation' = median phone tilt sensor reading over the live
 * segment; 'manual' = typed in for an uploaded video.
 */
export interface CameraPitch { deg: number; source: 'device-orientation' | 'manual'; readings?: number }
/** An open interval between observations, never a fabricated Sample. Times are relative to this segment. */
export interface LiveFrameGap {
  version: 'live-frame-gap-v1';
  thresholdMs: number;
  afterSampleIndex: number;
  afterSourceTimeMs: number;
  /** First new observation, which has its own QC. Null when this segment ended without another sample. */
  resumeSourceTimeMs: number | null;
  /** Monotonic elapsed time without new frames, not a measured media timestamp. */
  wallDurationMs: number;
  valid: false;
  invalidReason: 'camera-frame-stall';
}
export interface Session {
  livePerformance?: LivePerformance;
  liveFrameGaps?: LiveFrameGap[];
  cameraPitch?: CameraPitch;
  qcReplay?:{strategy:string;originalSessionId:string;usesSavedObservations:true;detectionRun?:NonNullable<Session['run']>};
  run?: {
    pipeline: PipelineConfig;
    inputSpace: 'full-frame' | 'roi-crop';
    sourceSha256: string | null;
    comparisonId: string | null;
    analysisDurationMs: number;
    modelPreparationMs: number;
    requestedSamples: number;
    /** Absent on legacy, imported and live sessions. Source timestamps always remain separate. */
    samplingPolicy?: 'nearest-pts-half-period-v1' | 'element-seek-v1';
    /** Measured portions of the sampling loop. Setup and other work are included in analysisDurationMs. */
    timingMs?: { decode: number; inference: number; trackingAndMeasurements: number };
  };
  metadata: AnalysisMetadata;
  analysisRevision:{parentSessionId:string|null;selectionRevision:number;correctionSource:string};
  subjectSelection: SubjectSelection;
  trackingPolicy: Readonly<Record<string,string|number|boolean>>;
  sourceFilename: string;
  durationMs: number;
  samplingHz: number;
  samples: Sample[];
}
export const ANGLE_DEFINITION = 'knee-image-interior-v1';
export const PROXY_DEFINITION = 'knee-flexion-proxy-180-minus-interior-v1';
export const QC_POLICY = 'controlled-single-core-qc-v7';
export const ANALYSIS_SCHEMA_VERSION = '10';
/** Uploaded-video analysis rate (ADR-081: 5 → 10 Hz; old sessions keep their own samplingHz). */
export const SAMPLING_HZ = 10;
export const MAX_DURATION_SECONDS = 600;
/** Rates for uploaded video: 10 Hz default, 5 Hz for quick analysis or reproducing older runs. */
export const ALLOWED_SAMPLING_HZ = [5, 10] as const;
/** `?hz=5` in the page address re-runs the frozen 5 Hz setting (AGENTS.md comparisons); anything else = SAMPLING_HZ. */
export function samplingHzFrom(search: string): number {
  const v = Number(new URLSearchParams(search).get('hz'));
  return (ALLOWED_SAMPLING_HZ as readonly number[]).includes(v) ? v : SAMPLING_HZ;
}
