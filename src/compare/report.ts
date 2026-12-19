import { flexionProxy } from '../biomechanics/knee';
import { hipFlexionProxy, POSTURE_POLICY } from '../biomechanics/posture';
import { PROXY_DEFINITION } from '../domain/analysis';
import { describeExclusions, detectSquats, type ExcludedSegment, type SquatEvents } from './autoSquat';
import { AlignmentError, angleKind, alignedCoordinates, resolveAlignment, type Alignment, type Role } from './alignment';
import { plannedCoverage } from './coverage';
import pkg from '../../package.json';
import { serializeCsv } from '../export/csv';
import { comparedSource, matchFlexion, viewWarning } from './flexion';
import { unknown, type ComparisonInput, type Descriptor, type Metric } from './session';

export interface Interval { startMs: number; endMs: number }
export interface Selection { data: ComparisonInput; origin: string; interval: Interval }
// The plateau center used for alignment need not be the raw minimum knee angle.
export const SQUAT_ALIGNMENT_LABEL = '蹲底對齊';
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
  let previousRequest: number | null = null;
  const samples = data.frames.filter(f => f.sourceTimeMs >= startMs && f.sourceTimeMs <= endMs).map(frame => {
    const reading = frame.angles[metric];
    const valueDeg = reading?.valueDeg ?? null;
    if (valueDeg !== null) { valid++; min = Math.min(min, valueDeg); max = Math.max(max, valueDeg); }
    const requestGap = data.source.inputKind === 'video' && previousRequest !== null && frame.requestedTimeMs !== null &&
      maxGapMs !== null && frame.requestedTimeMs - previousRequest > maxGapMs;
    const gapBefore = requestGap || (previous !== null && maxGapMs !== null && frame.sourceTimeMs - previous > maxGapMs);
    previousRequest = frame.requestedTimeMs;
    if (gapBefore) gaps++;
    previous = frame.sourceTimeMs;
    return { sourceTimeMs: frame.sourceTimeMs, requestedTimeMs: frame.requestedTimeMs, valueDeg, valid: valueDeg !== null, invalidReasons: reading?.invalidReasons ?? ['missing-measurement'],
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
  const knee = metric.startsWith('knee.') && measurement.definition === 'knee-image-interior-v1';
  const hip = metric.startsWith('hip.') && measurement.definition === 'hip-image-interior-v1';
  // A bending measure (ADR-170) is its own largest bend; a stored interior angle is turned round first.
  const proxy = angleKind(measurement.definition) === 'flexion' ? { definition: measurement.definition, maxDeg: valid ? max : null }
    : (knee || hip) && measurement.method === 'image-plane-geometry' && measurement.space === 'image-plane-2d'
    ? { definition: knee ? PROXY_DEFINITION : POSTURE_POLICY.hipProxyDefinition,
        maxDeg: valid ? (knee ? flexionProxy : hipFlexionProxy)({ valid: true, rawAngleDeg: min, invalidReasons: [] }) : null }
    : null;
  return { origin, source: data.source, view: data.view === undefined ? 'unknown' as const : data.view, measurement, interval, samples, warnings, flexionProxy: proxy, plannedCoverage: plannedCoverage(data, interval),
    stats: { maxDeg: valid ? max : null, minDeg: valid ? min : null, romDeg: valid >= 2 ? max - min : null,
      valid, total, validRate: total ? valid / total : null, durationMs: endMs - startMs, gaps } };
}
function difference(after: number | null, before: number | null) {
  return after === null || before === null ? null : after - before;
}

/** Both clips in one angle source (2D, angle model or 3D), so every number, curve and repetition of the pair is like for like. */
function matched(before: Selection, after: Selection): readonly [Selection, Selection] {
  const [a, b] = matchFlexion(before.data, after.data);
  return [{ ...before, data: a }, { ...after, data: b }];
}
function compatible(before: Selection, after: Selection, metric: Metric) {
  if (metric === 'trunkLean.midline' && [before, after].some(s => s.data.view !== undefined && s.data.view !== 'side'))
    throw new Error('上身前傾只能比較側面拍攝的影片。');
  const a = before.data.measures[metric], b = after.data.measures[metric];
  if (!a || !b) throw new Error('兩份資料都必須有選定關節與側別的量測。');
  if (a.space === unknown || a.space !== b.space || a.method === unknown || a.method !== b.method || a.definition === unknown || a.definition !== b.definition)
    throw new Error(`方法或角度定義未知或不一致。前測 ${a.method} / ${a.space} / ${a.definition}；後測 ${b.method} / ${b.space} / ${b.definition}。`);
  const first = before.data.source, second = after.data.source;
  if (first.pipeline !== second.pipeline || first.pipeline === unknown || first.numPoses !== second.numPoses || first.inputSpace !== second.inputSpace)
    throw new Error(`分析管線未知或不一致。前測 ${first.pipeline}；後測 ${second.pipeline}（輸入空間與候選人數也須相符）。`);
  return { a,b,first,second };
}

/** Shown when either recording lacks the shooting direction or movement instructions. */
export const COMPARABILITY_CHECK = '請確認兩次都從同一側拍攝，並照相同要求做深蹲。若方向不同，建議重拍。';
/** The camera direction is already known, so only the instructions are left to check. */
export const PROTOCOL_CHECK = '請確認兩次都照相同要求做深蹲。';
const qcKeys = ['qcPolicyVersion','trackingPolicyVersion','identityPolicyVersion','jointPolicyVersion','replayStrategy'] as const;
function differentQc(a: ComparisonInput['source'], b: ComparisonInput['source']) {
  return qcKeys.some(key=>a[key]!==b[key]);
}
function compareRanges(before: Selection, after: Selection, metric: Metric, buildRevision: string, options: Alignment) {
  const { a,b,first,second } = compatible(before,after,metric);
  const left = describe(before, metric, a), right = describe(after, metric, b);
  const warnings: string[] = [];
  if (first.assetSha256 !== second.assetSha256 || first.packageVersion !== second.packageVersion || first.assetSha256 === unknown || first.packageVersion === unknown)
    warnings.push('模型版本或雜湊不同或未知，解讀變化量時請核對來源。');
  if (differentQc(first,second) || qcKeys.slice(0,-1).some(key=>first[key]===unknown || second[key]===unknown))
    warnings.push('QC 規則不同或資訊不完整，請核對兩份量測的有效樣本。');
  if (first.samplingPolicy !== second.samplingPolicy && first.inputKind === 'video' && second.inputKind === 'video')
    warnings.push('兩片的取樣方式不同或有一片未記錄，請核對來源時間。');
  if (first.sessionId !== unknown && first.sessionId === second.sessionId) warnings.push('兩份資料的 Session ID 相同，請確認選取的量測。');
  // Shooting direction (view) and movement instructions (protocol) are not recorded for uploaded videos.
  // Tell the user what to check in plain words, once, instead of naming the missing fields.
  const views = [before.data.view, after.data.view] as const, direction = viewWarning(...views, comparedSource(a));
  if (direction) warnings.push(direction);
  if ([first, second].some(src => src.view === unknown || src.protocol === unknown))
    warnings.push(views[0] === undefined || views[1] === undefined ? COMPARABILITY_CHECK : PROTOCOL_CHECK);
  for (const [name, src] of [['前測', first], ['後測', second]] as const) {
    const missing = ([
      ['Session ID', src.sessionId], ['來源 ID', src.sourceId], ['輸入類型', src.inputKind], ['程式版本', src.applicationVersion],
      ['取樣頻率', src.samplingHz], ['輸入空間', src.inputSpace],
    ] as const).filter(([,value]) => value === unknown).map(([field]) => field);
    if (missing.length) warnings.push(`${name}的檔案少了部分紀錄（${missing.join('、')}），結果仍可參考；請確認選的是正確的量測檔。`);
  }
  if ((['view','protocol'] as const).some(field => first[field] !== unknown && second[field] !== unknown && first[field] !== second[field]))
    warnings.push('兩次的拍攝方向或深蹲要求不一樣，數字不能直接比。請用相同方式重拍一次再比較。');
  const [joint, side] = metric.split('.') as [string, string];
  const alignment = resolveAlignment(options, left, right);
  function aligned(record: typeof left, role: Role) {
    return { ...record, samples: record.samples.map(sample => ({ ...sample,
      ...alignedCoordinates(sample.sourceTimeMs, record.interval, alignment, role) })) };
  }
  return { schemaVersion: 'pre-post-comparison-v3', alignment, generator: { version: pkg.version, buildRevision }, joint, side, unit: 'deg', changeConvention: 'after-minus-before',
    before: aligned(left, 'before'), after: aligned(right, 'after'), warnings,
    flexionProxyChangeDeg: difference(right.flexionProxy?.maxDeg ?? null, left.flexionProxy?.maxDeg ?? null),
    change: { peakDeg: difference(right.stats.maxDeg, left.stats.maxDeg), minDeg: difference(right.stats.minDeg, left.stats.minDeg),
      romDeg: difference(right.stats.romDeg, left.stats.romDeg) } };
}
export interface RepetitionSummary {
  index: number; startMs: number; bottomMs: number; endMs: number; peakFlexionDeg: number | null;
  /** Null when a side of this squat is not an observed stance (see `incomplete`). */
  romDeg: number | null;
  incomplete?: SquatEvents['incomplete'];
}
export interface SetSummary {
  repetitions: RepetitionSummary[]; skippedSegments: number; medianPeakFlexionDeg: number | null; medianRomDeg: number | null;
  /** Every stretch that did not become a counted squat, with source times and a plain reason. */
  excluded: ExcludedSegment[];
}
interface SquatSet {
  before: SetSummary; after: SetSummary; selected: { before: number; after: number };
  medianPeakFlexionChangeDeg: number | null; medianRomChangeDeg: number | null;
}
export type Report = ReturnType<typeof compareRanges> & { squatSet?: SquatSet };

function median(values: (number | null)[]) {
  const a = values.filter((x):x is number=>x!==null).sort((x,y)=>x-y);
  const middle = Math.floor(a.length/2);
  return a.length ? a.length%2 ? a[middle]! : (a[middle-1]! + a[middle]!)/2 : null;
}

/** Shown when a selected squat has no visible stance on one side. */
export const INCOMPLETE_NOTE = '這次深蹲看不到完整的站姿（追蹤中斷、影片頭尾或中間沒站直），只比較膝蓋最彎時；最直的角度和活動範圍不計算。';
const incompleteNote = (before: boolean, after: boolean) =>
  `${before && after ? '前測和後測' : before ? '前測' : '後測'}所選的這次${INCOMPLETE_NOTE.slice(2)}`;
/** Plain summary of squats that count only for peak flexion. */
export function incompleteText(set: Pick<SquatSet, 'before' | 'after'>): string {
  const count = (role: 'before' | 'after') => set[role].repetitions.filter(rep => rep.incomplete).length;
  return `前測 ${count('before')} 次、後測 ${count('after')} 次看不到完整的站姿（追蹤中斷、影片頭尾或中間沒站直），` +
    '這幾次只比較膝蓋最彎時，活動範圍只用完整的次數計算（沒有完整的次數就不計算）。';
}
export function compareSquatSeries(beforeClip: Selection, afterClip: Selection, metric: Metric, buildRevision: string = unknown) {
  const [before, after] = matched(beforeClip, afterClip);
  const { a,b,first,second } = compatible(before,after,metric);
  const readable = (a.space === 'image-plane-2d' && a.method === 'image-plane-geometry') || comparedSource(a) !== null;
  if (!metric.startsWith('knee.') || !readable ||
      first.inputKind !== 'video' || second.inputKind !== 'video')
    throw new AlignmentError('自動對齊需要兩支影片同一側的膝彎曲。');
  if (first.assetSha256 === unknown || first.packageVersion === unknown ||
      first.assetSha256 !== second.assetSha256 || first.packageVersion !== second.packageVersion ||
      first.qcPolicyVersion === unknown || differentQc(first,second))
    throw new AlignmentError('請以同一版本的模型與品質規則重新分析前後測，再使用自動對齊。');
  if ((first.sessionId !== unknown && first.sessionId === second.sessionId) ||
      (first.sourceSha256 !== unknown && first.sourceSha256 === second.sourceSha256))
    throw new AlignmentError('前測與後測必須是兩次不同的錄影，不能使用同一份影片或量測。');
  if ((['view', 'protocol'] as const).some(field => first[field] !== unknown && second[field] !== unknown && first[field] !== second[field]))
    throw new AlignmentError('前後測的視角或動作規程不同，無法自動比較。');
  const kind = angleKind(a.definition);
  if (kind === 'other') throw new AlignmentError('自動對齊不支援此膝角定義。');
  // For the recording guidance only. Exported interval statistics still describe the selected rep.
  const sourceGaps = { before:0, after:0 };
  function find(selection: Selection, measurement: Descriptor, role: Role): SetSummary {
    const title = role === 'before' ? '前測' : '後測';
    const hz = selection.data.source.samplingHz;
    const full = { ...selection, interval: extent(selection.data) };
    const source = describe(full,metric,measurement);
    sourceGaps[role] = source.stats.gaps;
    const result = detectSquats(source.samples,kind as 'interior' | 'flexion',
      typeof hz === 'number' ? hz : NaN);
    if (!result.repetitions.length) throw new AlignmentError(title + '：' + result.reason,
      describeExclusions(result.excluded, Infinity).map(line => title + ' ' + line), role, source.stats.gaps);
    const repetitions = result.repetitions.map((rep,i)=>{
      const stats = describe({...selection,interval:{startMs:rep.startMs,endMs:rep.endMs}},metric,measurement);
      return { ...rep, index:i+1, peakFlexionDeg:kind==='interior' ? stats.flexionProxy?.maxDeg ?? null : stats.stats.maxDeg,
        // Without a visible stance on both sides the range of motion is too small; peak flexion is still valid.
        romDeg:rep.incomplete ? null : stats.stats.romDeg };
    });
    return { repetitions, skippedSegments:result.skippedSegments, excluded:result.excluded,
      medianPeakFlexionDeg:median(repetitions.map(r=>r.peakFlexionDeg)), medianRomDeg:median(repetitions.map(r=>r.romDeg)) };
  }
  const x = find(before,a,'before'), y = find(after,b,'after');
  const group = { before:x, after:y,
    medianPeakFlexionChangeDeg:difference(y.medianPeakFlexionDeg,x.medianPeakFlexionDeg),
    medianRomChangeDeg:difference(y.medianRomDeg,x.medianRomDeg) };
  function reportFor(beforeIndex = 1, afterIndex = 1): Report {
    const l = x.repetitions[beforeIndex-1], r = y.repetitions[afterIndex-1];
    if (!l || !r) throw new AlignmentError('選取的深蹲次序不存在。');
    const range = (s: Selection, rep: RepetitionSummary) => ({ ...s, interval:{ startMs:rep.startMs,endMs:rep.endMs } });
    const mark = (rep: RepetitionSummary) => ({ sourceTimeMs:rep.bottomMs,confirmedBy:'algorithm' as const });
    const result = compareRanges(range(before,l),range(after,r),metric,buildRevision,{ method:'auto-squat',
      event:{ name:SQUAT_ALIGNMENT_LABEL,before:mark(l),after:mark(r) } });
    // A squat without a visible stance on one side: keep the deepest-knee numbers, drop the ones
    // that depend on the stance (ROM and the straightest-knee value).
    if (l.incomplete || r.incomplete) {
      const stance = kind === 'interior' ? 'maxDeg' : 'minDeg';
      const clear = (record: typeof result.before, open: boolean) => open
        ? { ...record, stats:{ ...record.stats, romDeg:null, [stance]:null } } : record;
      result.before = clear(result.before, !!l.incomplete); result.after = clear(result.after, !!r.incomplete);
      result.change = { ...result.change, romDeg:null, [stance === 'maxDeg' ? 'peakDeg' : 'minDeg']:null };
      result.warnings.push(incompleteNote(!!l.incomplete, !!r.incomplete));
    }
    return { ...result, squatSet:{ ...group,selected:{ before:beforeIndex,after:afterIndex } } };
  }
  return { ...group, sourceGaps, reportFor };
}

export function compare(before: Selection, after: Selection, metric: Metric, buildRevision: string = unknown,
    options: Alignment = { method:'relative' }): Report {
  if (options.method === 'auto-squat') {
    const series = compareSquatSeries(before,after,metric,buildRevision);
    return series.reportFor(
      Math.min(options.repetitions?.before ?? 1,series.before.repetitions.length),
      Math.min(options.repetitions?.after ?? 1,series.after.repetitions.length));
  }
  return compareRanges(...matched(before,after),metric,buildRevision,options);
}

export function comparisonCsv(report: Report): string {
  const sides = ['before','after'] as const;
  const sourceFields = Object.keys(report.before.source) as (keyof ComparisonInput['source'])[];
  const header = ['comparison_schema','role','origin','comparison_app_version','comparison_build_revision',...sourceFields,'joint','side','method','measurement_space','definition','unit',
    'start_ms','end_ms','duration_ms','valid_samples','recorded_samples','valid_rate','time_gaps','max_deg','min_deg','rom_deg',
    'change_convention','peak_change_deg','rom_change_deg','min_change_deg','alignment_method','alignment_version','axis_unit','event_name','event_source_ms','event_confirmation','detector_version',
    'coverage_basis','planned_slots','recorded_slots','planned_coverage','flexion_proxy_definition','max_flexion_proxy_deg','flexion_proxy_change_deg','selected_repetition','valid_repetitions','skipped_segments','set_median_peak_flexion_deg','set_median_rom_deg','set_median_peak_flexion_change_deg','set_median_rom_change_deg','shooting_view','warnings'];
  return serializeCsv([header, ...sides.map(role => {
    const r = report[role], s = r.stats;
    return [report.schemaVersion,role,r.origin,report.generator.version,report.generator.buildRevision,...sourceFields.map(field => r.source[field]),report.joint,report.side,r.measurement.method,r.measurement.space,r.measurement.definition,report.unit,
      r.interval.startMs,r.interval.endMs,s.durationMs,s.valid,s.total,s.validRate,s.gaps,s.maxDeg,s.minDeg,s.romDeg,
      report.changeConvention,report.change.peakDeg,report.change.romDeg,report.change.minDeg,
      report.alignment.method, report.alignment.version, report.alignment.unit, report.alignment.event?.name ?? null,
      report.alignment.event?.[role].sourceTimeMs ?? null, report.alignment.event?.[role].confirmedBy ?? null, report.alignment.detector?.version ?? null,
      r.plannedCoverage.basis,r.plannedCoverage.planned,r.plannedCoverage.recorded,r.plannedCoverage.rate,
      r.flexionProxy?.definition ?? null,r.flexionProxy?.maxDeg ?? null,report.flexionProxyChangeDeg,report.squatSet?.selected[role] ?? null,
      report.squatSet?.[role].repetitions.length ?? null,report.squatSet?.[role].skippedSegments ?? null,
      report.squatSet?.[role].medianPeakFlexionDeg ?? null,report.squatSet?.[role].medianRomDeg ?? null,
      report.squatSet?.medianPeakFlexionChangeDeg ?? null,report.squatSet?.medianRomChangeDeg ?? null,r.view,[...report.warnings,...r.warnings].join(' ')];
  })]);
}

// Null separators are only for rendering. No synthetic observation enters the report.
export function chartPoints(result: Report['before']) {
  return result.samples.flatMap((s, i) => {
    const point = { x: s.alignedTime, deg: s.valueDeg };
    const prev = result.samples[i - 1];
    return prev && (s.gapBefore || typeof result.source.samplingHz !== 'number')
      ? [{ x: (s.alignedTime + prev.alignedTime) / 2, deg: null }, point] : [point];
  });
}
