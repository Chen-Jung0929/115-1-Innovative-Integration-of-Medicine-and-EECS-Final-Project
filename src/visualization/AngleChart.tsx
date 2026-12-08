import { useMemo } from 'react';
import { ResponsiveContainer, LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, Legend, ReferenceLine } from 'recharts';
import type { Sample } from '../domain/analysis';
import { sessionFlexion, type SessionPoses } from '../motion/world3d';
import { clinicalFlexion } from '../biomechanics/clinicalFlexion';
import type { PelvicPoint } from '../motion/pelvicTilt';
export type ChartMetric = 'knee' | 'knee3d' | 'hip' | 'hip3d' | 'trunkLean' | 'kneeToe' | 'pelvicTilt';
/** Flexion axis: at least 0–90°, grows in 30° steps so shallow squats are not squashed. */
const FLEX_MAX = (dataMax: number): number => Math.max(90, Math.ceil(dataMax / 30) * 30);
/** Signed 2D flexion (ADR-100) may dip slightly below 0 (hyperextension): extend the axis in 10° steps only when needed. */
export const FLEX_MIN = (dataMin: number): number => Number.isFinite(dataMin) && dataMin < 0 ? Math.floor(dataMin / 10) * 10 : 0;
export const CHART_METRICS: Record<ChartMetric, { label: string; aria: string; axis: string; domain: [number | 'auto' | ((dataMin: number) => number), number | 'auto' | ((dataMax: number) => number)]; bilateral: boolean }> = {
  knee: { label: '膝彎曲', aria: '左右膝影像平面彎曲角時間曲線（站直 0°；側面拍攝時過伸為負值）；無效取樣為斷點', axis: '彎曲（°，過伸為負）', domain: [FLEX_MIN, FLEX_MAX], bilateral: true },
  knee3d: { label: '膝彎曲（3D 骨架，試驗）', aria: '左右膝 3D 骨架彎曲角時間曲線（試驗）；無效取樣為斷點', axis: '彎曲（°，3D 骨架）', domain: [0, FLEX_MAX], bilateral: true },
  hip: { label: '髖彎曲', aria: '左右髖影像平面彎曲角時間曲線（站直 0°；側面拍攝時伸展為負值）；無效取樣為斷點', axis: '彎曲（°，伸展為負）', domain: [FLEX_MIN, FLEX_MAX], bilateral: true },
  hip3d: { label: '髖彎曲（3D 骨架，試驗）', aria: '左右髖 3D 骨架彎曲角時間曲線（試驗）；無效取樣為斷點', axis: '彎曲（°，3D 骨架）', domain: [0, FLEX_MAX], bilateral: true },
  trunkLean: { label: '上身（軀幹）前傾', aria: '上身（軀幹）前傾角時間曲線；無效取樣為斷點', axis: '與垂直線夾角（°）', domain: [0, 90], bilateral: false },
  pelvicTilt: { label: '骨盆前傾變化（相對站直，試驗）', aria: '骨盆前傾相對站直時的變化時間曲線（試驗，只在正側面拍攝）；+ = 更往前傾，− = 往後捲；無效取樣為斷點', axis: '相對站直（°，+ 前傾）', domain: ['auto', 'auto'], bilateral: false },
  kneeToe: { label: '膝蓋對腳尖線（膝蓋內夾）', aria: '左右膝相對腳尖鉛垂線位置時間曲線；無效取樣為斷點', axis: '髖寬（+ = 膝在內側）', domain: ['auto', 'auto'], bilateral: true },
};
/** Source frame size for the signed flexion (aspect-corrected pixels). */
export interface SourceSize { width: number; height: number }
/** Flexion shown to people (ADR-100 clinical signed, standing ≈ 0°); stored data stays the inner angle. */
function values(s: Sample, metric: ChartMetric, poses: SessionPoses | null | undefined, size: SourceSize, pelvic?: ReadonlyMap<number, PelvicPoint> | null): { left: number | null; right: number | null; value: number | null } {
  const p = s.posture?.final;
  const flex = (joint: 'knee' | 'hip', side: 'left' | 'right') => clinicalFlexion(s.landmarks, size.width, size.height, joint, side, joint === 'knee' ? s[side] : p?.hip[side])?.valueDeg ?? null;
  if (metric === 'knee') return { left: flex('knee', 'left'), right: flex('knee', 'right'), value: null };
  if (metric === 'knee3d') return { left: s.left.valid ? sessionFlexion(poses, s, 'knee', 'left') : null, right: s.right.valid ? sessionFlexion(poses, s, 'knee', 'right') : null, value: null };
  if (metric === 'hip3d') return { left: p?.hip.left.valid ? sessionFlexion(poses, s, 'hip', 'left') : null, right: p?.hip.right.valid ? sessionFlexion(poses, s, 'hip', 'right') : null, value: null };
  if (metric === 'hip') return { left: flex('hip', 'left'), right: flex('hip', 'right'), value: null };
  if (metric === 'pelvicTilt') return { left: null, right: null, value: pelvic?.get(s.sampleIndex)?.changeDeg ?? null };
  if (metric === 'trunkLean') return { left: null, right: null, value: p?.trunkLean.rawAngleDeg ?? null };
  return { left: p?.kneeToe.left.value ?? null, right: p?.kneeToe.right.value ?? null, value: null };
}
export function AngleChart({ samples, side, timeMs, metric = 'knee', poses, size, pelvic }: { samples: Sample[]; side: 'left' | 'right' | 'both'; timeMs: number; metric?: ChartMetric; poses?: SessionPoses | null; size: SourceSize; pelvic?: ReadonlyMap<number, PelvicPoint> | null }) {
  const spec = CHART_METRICS[metric];
  // Recomputed only when the data changes, not on every playback time update.
  const data = useMemo(() => samples.map(s => ({ seconds: s.sourceTimeMs / 1000, ...values(s, metric, poses, size, pelvic) })), [samples, metric, poses, size.width, size.height, pelvic]);
  const name = metric === 'hip' || metric === 'hip3d' ? '髖' : '膝';
  return <div className="chart" role="img" aria-label={spec.aria}>
    <ResponsiveContainer width="100%" height={300}><LineChart data={data} margin={{ top: 15, right: 25, bottom: 25, left: 10 }}>
      <CartesianGrid vertical={false} /><XAxis type="number" dataKey="seconds" domain={['dataMin','dataMax']} tickFormatter={(v:number)=>v.toFixed(1)} label={{ value: '來源時間（秒）', position: 'bottom' }} />
      <YAxis domain={spec.domain} label={{ value: spec.axis, angle: -90, position: 'insideLeft' }} /><Tooltip /><Legend verticalAlign="top" />
      {spec.bilateral && side !== 'right' && <Line dataKey="left" name={`左${name}`} stroke="#0071e3" dot={{ r: 2 }} connectNulls={false} isAnimationActive={false} />}
      {spec.bilateral && side !== 'left' && <Line dataKey="right" name={`右${name}`} stroke="#e8590c" dot={{ r: 2 }} connectNulls={false} isAnimationActive={false} />}
      {!spec.bilateral && <Line dataKey="value" name={spec.label} stroke="#5e5ce6" dot={{ r: 2 }} connectNulls={false} isAnimationActive={false} />}
      {(metric === 'kneeToe' || metric === 'pelvicTilt' || ((metric === 'knee' || metric === 'hip') && data.some(d => (d.left ?? 0) < 0 || (d.right ?? 0) < 0))) && <ReferenceLine y={0} stroke="#8a94a6" strokeDasharray="4 4" />}
      <ReferenceLine x={timeMs / 1000} stroke="#4a5870" />
    </LineChart></ResponsiveContainer>
  </div>;
}
