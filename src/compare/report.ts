import pkg from '../../package.json';
import { serializeCsv } from '../export/csv';
import { unknown, type ComparisonInput, type Descriptor, type Metric } from './session';

export interface Interval { startMs: number; endMs: number }
export interface Selection { data: ComparisonInput; origin: string; interval: Interval }
export function extent(input: ComparisonInput): Interval {
  return { startMs: input.frames[0]!.sourceTimeMs, endMs: input.frames[input.frames.length - 1]!.sourceTimeMs };
}

function describe({ data, origin, interval }: Selection, metric: Metric, measurement: Descriptor) {
  const { startMs, endMs } = interval, bounds = extent(data);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || startMs > endMs || startMs < bounds.startMs || endMs > bounds.endMs)
    throw new Error('請依來源時間範圍輸入起點與終點，起點不能晚於終點。');
  const hz = data.source.samplingHz;
  const maxGapMs = typeof hz === 'number' ? 1500 / hz : null;
  let previous: number | null = null, gaps = 0, valid = 0, min = Infinity, max = -Infinity;
  const samples = data.frames.filter(f => f.sourceTimeMs >= startMs && f.sourceTimeMs <= endMs).map(frame => {
    const reading = frame.angles[metric];
    const valueDeg = reading?.valueDeg ?? null;
    if (valueDeg !== null) { valid++; min = Math.min(min, valueDeg); max = Math.max(max, valueDeg); }
    const gapBefore = previous !== null && maxGapMs !== null && frame.sourceTimeMs - previous > maxGapMs;
    if (gapBefore) gaps++;
    previous = frame.sourceTimeMs;
    return { sourceTimeMs: frame.sourceTimeMs, valueDeg, valid: valueDeg !== null, invalidReasons: reading?.invalidReasons ?? ['missing-measurement'],
      gapBefore, timeBasis: frame.timeBasis, trackingState: frame.trackingState, trackingReasons: frame.trackingReasons, review: frame.review };
  });
  const total = samples.length;
  const warnings: string[] = [];
  if (!total) warnings.push('區間內沒有紀錄樣本。');
  else if (valid < 2) warnings.push('有效樣本少於兩筆，無法估計活動範圍。');
  if (valid < total) warnings.push('含無效或缺失角度，觀察到的極值與 ROM 可能低估實際範圍。');
  if (maxGapMs === null) warnings.push('取樣頻率未知，無法檢查未記錄的影格。');
  else if (gaps || (total && (samples[0]!.sourceTimeMs - startMs > maxGapMs || endMs - samples[total - 1]!.sourceTimeMs > maxGapMs)))
    warnings.push('時間序列有缺口，可能錯過峰值。');
  return { origin, source: data.source, measurement, interval, samples, warnings,
    stats: { maxDeg: valid ? max : null, minDeg: valid ? min : null, romDeg: valid >= 2 ? max - min : null,
      valid, total, validRate: total ? valid / total : null, durationMs: endMs - startMs, gaps } };
}
function difference(after: number | null, before: number | null) {
  return after === null || before === null ? null : after - before;
}

export function compare(before: Selection, after: Selection, metric: Metric, buildRevision: string = unknown) {
  const a = before.data.measures[metric], b = after.data.measures[metric];
  if (!a || !b) throw new Error('兩份資料都必須有選定關節與側別的量測。');
  if (a.space === unknown || a.space !== b.space || a.method === unknown || a.method !== b.method || a.definition === unknown || a.definition !== b.definition)
    throw new Error(`方法或角度定義未知或不一致。前測 ${a.method} / ${a.space} / ${a.definition}；後測 ${b.method} / ${b.space} / ${b.definition}。`);
  const first = before.data.source, second = after.data.source;
  if (first.pipeline !== second.pipeline || first.pipeline === unknown || first.numPoses !== second.numPoses || first.inputSpace !== second.inputSpace)
    throw new Error(`分析管線未知或不一致。前測 ${first.pipeline}；後測 ${second.pipeline}（輸入空間與候選人數也須相符）。`);
  const left = describe(before, metric, a), right = describe(after, metric, b);
  const warnings: string[] = [];
  if (first.assetSha256 !== second.assetSha256 || first.packageVersion !== second.packageVersion || first.assetSha256 === unknown || first.packageVersion === unknown)
    warnings.push('模型版本或雜湊不同或未知，解讀變化量時請核對來源。');
  if (first.qcPolicyVersion !== second.qcPolicyVersion || first.qcPolicyVersion === unknown || first.replayStrategy !== second.replayStrategy)
    warnings.push('QC 規則不同或資訊不完整，請核對兩份量測的有效樣本。');
  if (first.sessionId !== unknown && first.sessionId === second.sessionId) warnings.push('兩份資料的 Session ID 相同，請確認選取的量測。');
  if (first.view !== second.view || first.protocol !== second.protocol)
    warnings.push('兩次量測記錄的視角或動作規程不同，請先確認可比性。');
  const [joint, side] = metric.split('.') as [string, string];
  return { schemaVersion: 'pre-post-comparison-v1', generator: { version: pkg.version, buildRevision }, joint, side, unit: 'deg', changeConvention: 'after-minus-before',
    before: left, after: right, warnings,
    change: { peakDeg: difference(right.stats.maxDeg, left.stats.maxDeg), minDeg: difference(right.stats.minDeg, left.stats.minDeg),
      romDeg: difference(right.stats.romDeg, left.stats.romDeg) } };
}
export type Report = ReturnType<typeof compare>;

export function comparisonCsv(report: Report): string {
  const sides = ['before','after'] as const;
  const sourceFields = Object.keys(report.before.source) as (keyof ComparisonInput['source'])[];
  const header = ['comparison_schema','role','origin','comparison_app_version','comparison_build_revision',...sourceFields,'joint','side','method','measurement_space','definition','unit',
    'start_ms','end_ms','duration_ms','valid_samples','recorded_samples','valid_rate','time_gaps','max_deg','min_deg','rom_deg',
    'change_convention','peak_change_deg','rom_change_deg','min_change_deg','warnings'];
  return serializeCsv([header, ...sides.map(role => {
    const r = report[role], s = r.stats;
    return [report.schemaVersion,role,r.origin,report.generator.version,report.generator.buildRevision,...sourceFields.map(field => r.source[field]),report.joint,report.side,r.measurement.method,r.measurement.space,r.measurement.definition,report.unit,
      r.interval.startMs,r.interval.endMs,s.durationMs,s.valid,s.total,s.validRate,s.gaps,s.maxDeg,s.minDeg,s.romDeg,
      report.changeConvention,report.change.peakDeg,report.change.romDeg,report.change.minDeg,[...report.warnings,...r.warnings].join(' ')];
  })]);
}

/** Chart points on a time axis that starts at each recording's own selected start, so two
 * intervals taken at different points of their recordings overlay. A null breaks the line. */
export function chartPoints(result: Report['before']) {
  const start = result.interval.startMs;
  return result.samples.flatMap((s, i) => {
    const point = { seconds: (s.sourceTimeMs - start) / 1000, deg: s.valueDeg };
    const prev = result.samples[i - 1];
    return prev && (s.gapBefore || typeof result.source.samplingHz !== 'number')
      ? [{ seconds: ((s.sourceTimeMs + prev.sourceTimeMs) / 2 - start) / 1000, deg: null }, point] : [point];
  });
}
