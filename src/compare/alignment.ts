import { AUTO_SQUAT_POLICY } from './autoSquat';
import { COMPARE_FLEXION } from './flexion';
import type { Interval } from './report';

export type AxisMethod = 'source' | 'relative' | 'cycle' | 'event' | 'auto-squat';
export type Role = 'before' | 'after';
export interface EventMark { sourceTimeMs: number; confirmedBy: 'manual' | 'user-confirmed-candidate' | 'algorithm' }
export interface Alignment {
  method: AxisMethod;
  repetitions?: { before: number; after: number };
  event?: { name: string; before: EventMark | null; after: EventMark | null };
}
export class AlignmentError extends Error {
  constructor(message: string,
    /** Plain-language lines explaining which parts of a clip were left out, if known. */
    readonly details: readonly string[] = [],
    /** Only set when this particular clip has no complete squat on the requested side. */
    readonly failedRole?: Role,
    /** Full source, independent of joint visibility and of the first incomplete phase. */
    readonly sourceGaps = 0,
  ) { super(message); }
}
export const axisNames: Record<AxisMethod, string> = {
  source: '原始來源時間（秒）', relative: '相對起點時間（秒）', cycle: '所選區間進度（%）', event: '共同事件對齊（%）', 'auto-squat': '自動對齊深蹲（%）',
};
interface Observation { sourceTimeMs: number; valueDeg: number | null; gapBefore: boolean }
interface Recording { interval: Interval; samples: readonly Observation[] }
function validMark(record: Recording, mark?: EventMark | null) {
  if (!mark || mark.sourceTimeMs <= record.interval.startMs || mark.sourceTimeMs >= record.interval.endMs) return null;
  return record.samples.some(s => s.sourceTimeMs === mark.sourceTimeMs && s.valueDeg !== null) ? mark : null;
}
export function resolveAlignment(options: Alignment, before: Recording, after: Recording) {
  const { method } = options;
  if ((method === 'cycle' || method === 'event' || method === 'auto-squat') && [before, after].some(r => r.interval.startMs === r.interval.endMs))
    throw new AlignmentError('百分比對齊需要有長度的區間，請調整起點或終點。');
  const name = options.event?.name.trim();
  const a = validMark(before, options.event?.before), b = validMark(after, options.event?.after);
  const event = name && a && b ? { name, before: a, after: b, anchorPercent: 50 } : null;
  if (method === 'auto-squat' && (!event || a?.confirmedBy !== 'algorithm' || b?.confirmedBy !== 'algorithm'))
    throw new AlignmentError('尚未自動辨識出兩次完整深蹲。');
  if (method === 'event' && !event)
    throw new AlignmentError('請命名共同事件，並為前測、後測各確認一筆區間內的有效影格。');
  return { method, version: 'temporal-alignment-v1', unit: method === 'cycle' || method === 'event' || method === 'auto-squat' ? 'percent' : 'seconds', event,
    ...(method === 'auto-squat' ? { detector: AUTO_SQUAT_POLICY } : {}) };
}
export type ResolvedAlignment = ReturnType<typeof resolveAlignment>;

/** Transform only the horizontal coordinate of each original observation. */
export function alignedCoordinates(t: number, range: Interval, alignment: ResolvedAlignment, role: Role) {
  const relativeTimeMs = t - range.startMs, duration = range.endMs - range.startMs;
  const cyclePercent = duration > 0 ? 100 * (relativeTimeMs / duration) : null;
  let alignedTime: number;
  switch (alignment.method) {
    case 'source': alignedTime = t / 1000; break;
    case 'relative': alignedTime = relativeTimeMs / 1000; break;
    case 'cycle': alignedTime = cyclePercent!; break;
    case 'auto-squat':
    case 'event': {
      const anchor = alignment.event![role].sourceTimeMs;
      alignedTime = t <= anchor ? 50 * (relativeTimeMs / (anchor - range.startMs))
        : 50 + 50 * ((t - anchor) / (range.endMs - anchor));
      break;
    }
  }
  return { relativeTimeMs, cyclePercent, alignedTime };
}

export function angleKind(definition: string) {
  if (['knee-image-interior-v1','hip-image-interior-v1'].includes(definition)) return 'interior';
  if (['knee-flexion-proxy-180-minus-interior-v1','hip-flexion-proxy-180-minus-interior-v1',
    ...Object.values(COMPARE_FLEXION).flatMap<string>(spec => [spec.knee, spec.hip])].includes(definition)) return 'flexion';
  return 'other';
}

/** Suggest one observed turning point in a manually selected knee series. Never select it for the user. */
export function squatCandidate(record: Recording, definition: string, hz: number | string): { timeMs: number | null; note: string } {
  const none = (note: string) => ({ timeMs: null, note });
  const kind = angleKind(definition);
  if (!definition.startsWith('knee-') || kind === 'other') return none('請手動指定共同事件。只有膝彎曲會自動建議時間。');
  const samples = record.samples;
  if (typeof hz !== 'number' || samples.length < 3 || samples.some(s => s.valueDeg === null || s.gapBefore))
    return none('有效資料不足或區間有缺口，請人工判讀。');
  if (samples[0]!.sourceTimeMs - record.interval.startMs > 1500 / hz || record.interval.endMs - samples.at(-1)!.sourceTimeMs > 1500 / hz)
    return none('區間邊緣有取樣缺口，請人工判讀。');
  // Larger depth means greater flexion. Only direction matters, no diagnostic thresholds.
  const depths = samples.map(s => kind === 'interior' ? -s.valueDeg! : s.valueDeg!);
  const peak = depths.reduce((a,b) => Math.max(a,b));
  const index = depths.indexOf(peak);
  if (index === 0 || index === depths.length - 1 || depths.lastIndexOf(peak) !== index)
    return none('最深點位於邊界或有多筆並列，無法指定唯一事件。');
  if (depths.some((v,i) => i > 0 && (i <= index ? v < depths[i-1]! : v > depths[i-1]!)))
    return none('區間有多次轉折，請縮小到一次動作或手動選擇。');
  return { timeMs: samples[index]!.sourceTimeMs, note: kind === 'interior' ? '建議的時間是膝內角最小的那一格。' : '建議的時間是膝蓋最彎的那一格。' };
}
