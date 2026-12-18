import type { Sample } from '../domain/analysis';
import type { AnatomicalSide } from '../domain/measurement';
import type { AngleStudentModel } from '../biomechanics/angleStudent';
import type { ViewKind } from '../biomechanics/lateral';
import { recogniseSegments } from '../app/activityModel';
import { ACTIVITY_MODEL } from '../app/activityWeights';
import { shownFlexion, type ShownFlexion } from './flexion';

export const joints = { knee: '膝彎曲', hip: '髖彎曲', trunkLean: '上身前傾' } as const;
// Frozen wire definitions. Old JSON must keep its meaning when newer formulas ship.
const definitions = { knee: 'knee-image-interior-v1', hip: 'hip-image-interior-v1', trunkLean: 'trunk-lean-image-vertical-v1' } as const;
export type Joint = keyof typeof joints;
export type Metric = 'knee.left' | 'knee.right' | 'hip.left' | 'hip.right' | 'trunkLean.midline';
export function metricKey(joint: Joint, side: AnatomicalSide): Metric {
  return joint === 'trunkLean' ? 'trunkLean.midline' : `${joint}.${side}`;
}
export const unknown = 'unknown';
export interface Descriptor { method: string; space: string; definition: string }
export interface Reading { valueDeg: number | null; invalidReasons: readonly string[] }
export interface Frame {
  sourceTimeMs: number; requestedTimeMs: number | null; timeBasis: string; review: string; trackingState: string;
  trackingReasons: readonly string[]; angles: Partial<Record<Metric, Reading>>;
}
function object(x: unknown): Record<string, unknown> {
  return x !== null && typeof x === 'object' && !Array.isArray(x) ? x as Record<string, unknown> : {};
}
function label(x: unknown) { return typeof x === 'string' && x.trim() ? x : unknown; }
function finite(x: unknown): x is number { return typeof x === 'number' && Number.isFinite(x); }
function reasons(x: unknown): readonly string[] {
  if (x == null) return [unknown];
  if (!Array.isArray(x) || !x.every(v => typeof v === 'string')) throw new Error('樣本 QC 原因格式錯誤。');
  return x;
}
function source(session: Record<string, unknown>, m: Record<string, unknown>) {
  const model = object(m.model), replay = object(session.qcReplay);
  const run = object(session.run ?? replay.detectionRun);
  const pipeline = object(run.pipeline), trackingPolicy = object(session.trackingPolicy);
  return {
    sessionId: label(m.sessionId), sourceId: label(m.sourceId), sourceFilename: label(session.sourceFilename),
    sourceSha256: label(run.sourceSha256), inputKind: label(m.inputKind), createdAtUtc: label(m.createdAtUtc),
    samplingPolicy: label(run.samplingPolicy),
    schemaVersion: label(m.schemaVersion), applicationVersion: label(m.applicationVersion),
    packageVersion: label(model.packageVersion), assetId: label(model.assetId), assetSha256: label(model.assetSha256),
    delegate: label(model.delegate), qcPolicyVersion: label(m.qcPolicyVersion), trackingPolicyVersion: label(trackingPolicy.version),
    identityPolicyVersion: label(trackingPolicy.identityPolicy), jointPolicyVersion: label(trackingPolicy.jointPolicy),
    numPoses: finite(pipeline.numPoses) ? pipeline.numPoses : unknown, pipeline: label(pipeline.id), inputSpace: label(run.inputSpace), replayStrategy: label(replay.strategy),
    parentSessionId: label(object(session.analysisRevision).parentSessionId),
    samplingHz: finite(session.samplingHz) && session.samplingHz > 0 ? session.samplingHz : unknown,
    requestedSamples: finite(run.requestedSamples) && Number.isSafeInteger(run.requestedSamples) && run.requestedSamples > 0 ? run.requestedSamples : unknown,
    durationMs: finite(session.durationMs) && session.durationMs >= 0 ? session.durationMs : unknown,
    inferenceMirrored: typeof m.inferenceMirrored === 'boolean' ? m.inferenceMirrored : unknown,
    view: label(m.view), protocol: label(m.protocol),
    displayMirrored: typeof m.displayMirrored === 'boolean' ? m.displayMirrored : unknown,
  };
}
export interface ComparisonInput {
  source: ReturnType<typeof source>;
  measures: Partial<Record<Metric, Descriptor>>;
  frames: Frame[];
  /** Camera view of the whole clip. Missing = the file has no 3D points, so it was not worked out; null = undecided. */
  view?: ViewKind | null;
  /** Bending as the other pages show it (ADR-170), worked out only when a pair is compared. */
  shown?: (angleModel?: AngleStudentModel | null) => ShownFlexion;
  /** Set by the page for squats: the angle weights that fit this clip's pose model (ADR-115). */
  angleModel?: AngleStudentModel | null;
  /** Same automatic recognition as the upload page, which uses the angle model for squats only. */
  isSquat?: () => boolean;
}

/** The samples when the file holds everything the 3D skeleton needs, else null: the stored 2D angles are then used as they are. */
function liftable(samples: readonly unknown[]): readonly Sample[] | null {
  let has3d = false;
  const ok = samples.every(entry => {
    const s = object(entry);
    if (!Number.isInteger(s.sampleIndex) || !finite(s.requestedTimeMs) || typeof object(s.tracking).accepted !== 'boolean' ||
        typeof object(s.decode).timeBasis !== 'string' || !Array.isArray(s.landmarks)) return false;
    return s.landmarks.every((point: unknown) => {
      const p = object(point), { world } = p;
      if (world !== undefined) {
        if (!Array.isArray(world) || world.length !== 3 || !world.every(finite)) return false;
        has3d = true;
      }
      return finite(p.x) && finite(p.y) && finite(p.visibility);
    });
  });
  return ok && has3d ? samples as readonly Sample[] : null;
}

// Validity and the stored 2D interior angle always come from the final fields in these research schemas, never from
// raw/automatic estimates. Only the bending shown for a pair is worked out from the landmarks (ADR-170, flexion.ts).
export function adaptSession(input: unknown): ComparisonInput {
  const session = object(input), m = object(session.metadata);
  if (!['7','8','9','10'].includes(label(m.schemaVersion)) || !Array.isArray(session.samples))
    throw new Error('請選擇單次量測的研究 JSON（支援 Session 第 7 至 10 版）。');
  if (!session.samples.length) throw new Error('量測沒有任何樣本。');
  const measures: ComparisonInput['measures'] = {};
  let previous = -Infinity;
  const frames = session.samples.map((entry: unknown): Frame => {
    const s = object(entry), t = s.sourceTimeMs;
    if (!finite(t) || t < 0 || t <= previous) throw new Error('來源時間必須是遞增且不重複的毫秒值。');
    previous = t;
    const posture = object(object(s.posture).final), hip = object(posture.hip);
    const angles: Frame['angles'] = {};
    function read(key: Metric, field: unknown, schemaDefinition: string) {
      if (field === undefined) return;
      const a = object(field);
      if (typeof a.valid !== 'boolean' || (a.valid ? !finite(a.rawAngleDeg) : a.rawAngleDeg !== null))
        throw new Error('角度值與有效性紀錄不一致。');
      const definition = label(a.angleDefinitionVersion ?? schemaDefinition);
      // The documented definitions of these legacy fields specify image-plane geometry.
      // For unrecognised definitions the method must be supplied by the producer.
      const joint = key.split('.')[0] as Joint;
      const known2d = definition === definitions[joint] ||
        (joint !== 'trunkLean' && definition === joint + '-flexion-proxy-180-minus-interior-v1');
      const space = label(a.measurementSpace ?? m.measurementSpace ?? (known2d ? 'image-plane-2d' : unknown));
      const method = label(a.measurementMethod ?? m.measurementMethod ?? (known2d && space === 'image-plane-2d' ? 'image-plane-geometry' : unknown));
      const prior = measures[key];
      if (prior && (prior.definition !== definition || prior.method !== method || prior.space !== space)) throw new Error('同一量測序列含多種定義或方法。');
      measures[key] = prior ?? { definition, method, space };
      angles[key] = { valueDeg: a.valid ? a.rawAngleDeg as number : null, invalidReasons: reasons(a.invalidReasons) };
    }
    for (const side of ['left','right'] as const) {
      read(`knee.${side}`, s[side], label(m.angleDefinitionVersion));
      if (m.schemaVersion === '10') read(`hip.${side}`, hip[side], definitions.hip);
    }
    if (m.schemaVersion === '10') read('trunkLean.midline', posture.trunkLean, definitions.trunkLean);
    const tracking = object(s.tracking);
    return { sourceTimeMs: t, requestedTimeMs: finite(s.requestedTimeMs) && s.requestedTimeMs >= 0 ? s.requestedTimeMs : null, timeBasis: label(object(s.decode).timeBasis), review: label(object(s.review).label),
      trackingState: label(tracking.state), trackingReasons: reasons(tracking.reasons), angles };
  });
  if (!Object.keys(measures).length) throw new Error('找不到可讀取的最終角度。');
  const samples = liftable(session.samples), width = m.sourceWidthPx, height = m.sourceHeightPx;
  if (!samples || !finite(width) || !finite(height) || width <= 0 || height <= 0) return { source: source(session, m), measures, frames };
  const pitch = object(session.cameraPitch).deg;
  let shown: { by: AngleStudentModel | null; value: ShownFlexion } | undefined, squat: boolean | undefined;
  return { source: source(session, m), measures, frames,
    isSquat: () => squat ??= recogniseSegments(samples, width, height, ACTIVITY_MODEL).some(s => s.activity === 'squat'),
    shown: (angleModel = null) => {
      if (shown?.by !== angleModel) shown = { by: angleModel, value: shownFlexion({ samples, width, height, cameraPitchDeg: finite(pitch) ? pitch : null, frames, measures }, angleModel) };
      return shown!.value;
    } };
}
export function importResearch(text: string): ComparisonInput {
  let value: unknown;
  try { value = JSON.parse(text); } catch { throw new Error('無法讀取 JSON，請確認檔案完整。'); }
  return adaptSession(value);
}
