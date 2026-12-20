import { useMemo } from 'react';
import { ResponsiveContainer, LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, Legend, ReferenceLine } from 'recharts';
import type { LiveFrameGap, Sample } from '../domain/analysis';
import { sessionFlexion, type SessionPoses } from '../motion/world3d';
import type { ViewKind } from '../biomechanics/lateral';
import { trunkLeanFrom } from '../motion/shownAngles';
import { clinicalFlexion } from '../biomechanics/clinicalFlexion';
import type { PelvicPoint } from '../motion/pelvicTilt';
import type { ModelFlexion } from '../motion/modelAngles';
export type ChartMetric = 'knee' | 'kneeLive' | 'kneeModel' | 'knee3d' | 'hip' | 'hipModel' | 'hip3d' | 'trunkLean' | 'kneeToe' | 'pelvicTilt';
/** ADR-119: model curves (change from standing) exist only for squat clips the angle model produced values for. */
export const MODEL_CHART_METRICS: readonly ChartMetric[] = ['kneeModel', 'hipModel'];
/** Flexion axis: at least 0–90°, grows in 30° steps so shallow squats are not squashed. */
const FLEX_MAX = (dataMax: number): number => Math.max(90, Math.ceil(dataMax / 30) * 30);
/** Signed 2D flexion (ADR-100) may dip slightly below 0 (hyperextension): extend the axis in 10° steps only when needed. */
export const FLEX_MIN = (dataMin: number): number => Number.isFinite(dataMin) && dataMin < 0 ? Math.floor(dataMin / 10) * 10 : 0;
export const CHART_METRICS: Record<ChartMetric, { label: string; aria: string; axis: string; domain: [number | 'auto' | ((dataMin: number) => number), number | 'auto' | ((dataMax: number) => number)]; bilateral: boolean }> = {
  knee: { label: '膝彎曲', aria: '左右膝影像平面彎曲角時間曲線（站直 0°；側面拍攝時過伸為負值）；無效取樣為斷點', axis: '彎曲（°，過伸為負）', domain: [FLEX_MIN, FLEX_MAX], bilateral: true },
  kneeLive: { label: '膝彎曲', aria: '左右膝彎曲角時間曲線（側面為影像平面 2D，正面和斜前方為模型估計或 3D 估計）；無效取樣為斷點', axis: '彎曲（°）', domain: [FLEX_MIN, FLEX_MAX], bilateral: true },
  kneeModel: { label: '膝彎曲（模型估計，和站直比）', aria: '左右膝彎曲角時間曲線（團隊角度模型估計，和這支影片站直時比；試驗）；沒有模型值的取樣為斷點', axis: '和站直比（°）', domain: [FLEX_MIN, FLEX_MAX], bilateral: true },
  knee3d: { label: '膝彎曲（3D 估計）', aria: '左右膝 3D 估計彎曲角時間曲線；無效取樣為斷點', axis: '彎曲（°，3D 估計）', domain: [0, FLEX_MAX], bilateral: true },
  hip: { label: '髖彎曲', aria: '左右髖影像平面彎曲角時間曲線（站直 0°；側面拍攝時伸展為負值）；無效取樣為斷點', axis: '彎曲（°，伸展為負）', domain: [FLEX_MIN, FLEX_MAX], bilateral: true },
  hipModel: { label: '髖彎曲（模型估計，和站直比）', aria: '左右髖彎曲角時間曲線（團隊角度模型估計，和這支影片站直時比；試驗）；沒有模型值的取樣為斷點', axis: '和站直比（°）', domain: [FLEX_MIN, FLEX_MAX], bilateral: true },
  hip3d: { label: '髖彎曲（3D 估計）', aria: '左右髖 3D 估計彎曲角時間曲線；無效取樣為斷點', axis: '彎曲（°，3D 估計）', domain: [0, FLEX_MAX], bilateral: true },
  trunkLean: { label: '上身前傾', aria: '上身前傾角時間曲線；無效取樣為斷點', axis: '與垂直線夾角（°）', domain: [0, 90], bilateral: false },
  pelvicTilt: { label: '骨盆前傾變化（相對站直，試驗）', aria: '骨盆前傾相對站直時的變化時間曲線（試驗，側面或斜角拍攝）；+ = 更往前傾，− = 往後捲；無效取樣為斷點', axis: '相對站直（°，+ 前傾）', domain: ['auto', 'auto'], bilateral: false },
  kneeToe: { label: '膝對腳尖線', aria: '左右膝相對腳尖鉛垂線位置時間曲線；無效取樣為斷點', axis: '髖寬（+ = 膝在內側）', domain: ['auto', 'auto'], bilateral: true },
};
/** The view the trunk lean is read by: one for the clip, or per sample (ADR-181). */
type TrunkView = ViewKind | null | ((s: Sample) => ViewKind | null);
/** Source frame size for the signed flexion (aspect-corrected pixels). */
export interface SourceSize { width: number; height: number }
/** Measured against the vertical or the feet: no value for a body off its feet (push-up, lying), like the cards and the CSV (ADR-180). */
export const UPRIGHT_CHART_METRICS: readonly ChartMetric[] = ['trunkLean', 'kneeToe', 'pelvicTilt'];
/** Where the trunk lean of this curve was read; a clip can hold both (ADR-181). */
export function trunkCurveName(samples: readonly Sample[], view?: TrunkView, hidden?: (s: Sample) => boolean): string {
  const label = CHART_METRICS.trunkLean.label;
  if (typeof view !== 'function') return view === 'oblique' ? `${label}（3D 估計）` : label;
  const used = new Set(samples.filter(s => s.tracking.accepted && !hidden?.(s)).map(s => view(s) === 'oblique'));
  return !used.has(true) ? label : used.has(false) ? `${label}（部分是 3D 估計）` : `${label}（3D 估計）`;
}
/** Flexion shown to people (ADR-100 clinical signed, standing ≈ 0°); stored data stays the inner angle. */
function values(s: Sample, metric: ChartMetric, poses: SessionPoses | null | undefined, size: SourceSize, pelvic?: ReadonlyMap<number, PelvicPoint> | null, model?: ModelFlexion | null, view?: TrunkView, hidden?: (s: Sample) => boolean): { left: number | null; right: number | null; value: number | null } {
  if (UPRIGHT_CHART_METRICS.includes(metric) && hidden?.(s)) return { left: null, right: null, value: null };
  const p = s.posture?.final;
  if (metric === 'kneeModel' || metric === 'hipModel') {
    // Same values and gate as the big number on the cards (ADR-114): no model value or an invalid 2D joint → gap.
    const m = model?.get(s.sampleIndex);
    const j = metric === 'kneeModel' ? 'knee' : 'hip';
    const valid = (side: 'left' | 'right') => j === 'knee' ? s[side].valid : !!p?.hip[side].valid;
    return { left: m && valid('left') ? m[`${j}_L`] : null, right: m && valid('right') ? m[`${j}_R`] : null, value: null };
  }
  const flex = (joint: 'knee' | 'hip', side: 'left' | 'right') => clinicalFlexion(s.landmarks, size.width, size.height, joint, side, joint === 'knee' ? s[side] : p?.hip[side])?.valueDeg ?? null;
  if (metric === 'kneeLive') return { left: s.liveAngles?.knee.left ?? null, right: s.liveAngles?.knee.right ?? null, value: null };
  if (metric === 'knee') return { left: flex('knee', 'left'), right: flex('knee', 'right'), value: null };
  if (metric === 'knee3d') return { left: s.left.valid ? sessionFlexion(poses, s, 'knee', 'left') : null, right: s.right.valid ? sessionFlexion(poses, s, 'knee', 'right') : null, value: null };
  if (metric === 'hip3d') return { left: p?.hip.left.valid ? sessionFlexion(poses, s, 'hip', 'left') : null, right: p?.hip.right.valid ? sessionFlexion(poses, s, 'hip', 'right') : null, value: null };
  if (metric === 'hip') return { left: flex('hip', 'left'), right: flex('hip', 'right'), value: null };
  if (metric === 'pelvicTilt') return { left: null, right: null, value: pelvic?.get(s.sampleIndex)?.changeDeg ?? null };
  if (metric === 'trunkLean') return { left: null, right: null, value: trunkLeanFrom((typeof view === 'function' ? view(s) : view) ?? 'side', s) };
  return { left: p?.kneeToe.left.value ?? null, right: p?.kneeToe.right.value ?? null, value: null };
}
export function AngleChart({ samples, side, timeMs, metric = 'knee', poses, size, pelvic, model, gaps, view, hidden, caution = false }: { samples: Sample[]; side: 'left' | 'right' | 'both'; timeMs: number | null; metric?: ChartMetric; poses?: SessionPoses | null; size: SourceSize; pelvic?: ReadonlyMap<number, PelvicPoint> | null; model?: ModelFlexion | null; gaps?: readonly LiveFrameGap[] | undefined; /** The clip's camera view: trunk lean comes from 3D obliquely. */ /** Samples without an upright value (push-up, lying). */ hidden?: (s: Sample) => boolean; view?: TrunkView; /** Reference only (oblique view): orange curve. */ caution?: boolean }) {
  const spec = CHART_METRICS[metric];
  // Recomputed only when the data changes, not on every playback time update.
  const data = useMemo(() => {
    const points = samples.map(s => ({ seconds: s.sourceTimeMs / 1000, ...values(s, metric, poses, size, pelvic, model, view, hidden) }));
    if (!gaps?.length) return points;
    const breaks = new Set(gaps.map(g => g.afterSampleIndex));
    // A draw-only null breaks the path even if both surrounding measurements are valid.
    return points.flatMap((point, i) => {
      const next = points[i + 1];
      if (!next || !breaks.has(samples[i]!.sampleIndex)) return [point];
      return [point, { seconds: (point.seconds + next.seconds) / 2, left: null, right: null, value: null }];
    });
  }, [samples, metric, poses, size.width, size.height, pelvic, model, gaps, view, hidden]);
  const name = metric === 'hip' || metric === 'hip3d' || metric === 'hipModel' ? '髖' : '膝';
  return <div className="chart" role="img" aria-label={spec.aria}>
    <ResponsiveContainer width="100%" height={300}><LineChart data={data} margin={{ top: 15, right: 25, bottom: 25, left: 10 }}>
      <CartesianGrid vertical={false} /><XAxis type="number" dataKey="seconds" domain={['dataMin','dataMax']} tickFormatter={(v:number)=>v.toFixed(1)} label={{ value: '來源時間（秒）', position: 'bottom' }} />
      <YAxis domain={spec.domain} label={{ value: spec.axis, angle: -90, position: 'insideLeft' }} /><Tooltip /><Legend verticalAlign="top" />
      {spec.bilateral && side !== 'right' && <Line dataKey="left" name={`左${name}`} stroke="#0071e3" dot={{ r: 2 }} connectNulls={false} isAnimationActive={false} />}
      {spec.bilateral && side !== 'left' && <Line dataKey="right" name={`右${name}`} stroke="#e8590c" dot={{ r: 2 }} connectNulls={false} isAnimationActive={false} />}
      {!spec.bilateral && <Line dataKey="value" name={metric === 'trunkLean' ? trunkCurveName(samples, view, hidden) : spec.label} stroke={caution ? '#e07b00' : '#5e5ce6'} dot={{ r: 2 }} connectNulls={false} isAnimationActive={false} />}
      {(metric === 'kneeToe' || metric === 'pelvicTilt' || ((metric === 'knee' || metric === 'kneeLive' || metric === 'hip' || metric === 'kneeModel' || metric === 'hipModel') && data.some(d => (d.left ?? 0) < 0 || (d.right ?? 0) < 0))) && <ReferenceLine y={0} stroke="#8a94a6" strokeDasharray="4 4" />}
      {timeMs !== null && <ReferenceLine x={timeMs / 1000} stroke="#4a5870" />}
    </LineChart></ResponsiveContainer>
  </div>;
}
