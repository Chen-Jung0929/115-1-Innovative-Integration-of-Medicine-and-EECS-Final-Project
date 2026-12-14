import type { AnatomicalSide } from '../domain/measurement';

export const joints = { knee: '膝關節角度', hip: '髖關節角度', trunkLean: '軀幹前傾角' } as const;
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
}

// Only the final degree-valued fields in these research schemas are decoded. Never
// rebuild angles from landmarks, raw/automatic estimates, or the display-only 3D lift.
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
  return { source: source(session, m), measures, frames };
}
export function importResearch(text: string): ComparisonInput {
  let value: unknown;
  try { value = JSON.parse(text); } catch { throw new Error('無法讀取 JSON，請確認檔案完整。'); }
  return adaptSession(value);
}
