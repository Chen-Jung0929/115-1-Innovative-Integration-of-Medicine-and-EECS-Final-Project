import { AlignmentError, angleKind, axisNames, type AxisMethod, type EventMark, type Role } from './alignment';
import { EventPicker } from './EventPicker';
import { memo, useMemo, useState } from 'react';
import { CartesianGrid, Line, LineChart, ResponsiveContainer, ReferenceLine, XAxis, YAxis } from 'recharts';
import type { AnatomicalSide } from '../domain/measurement';
import { downloadFile } from '../export/csv';
import type { LiveKeep } from '../app/LivePanel';
import type { VideoSources } from './useVideoSources';
import { MAX_DURATION_SECONDS } from '../domain/analysis';
import { chartPoints, compare, comparisonCsv, extent, type Report, type Selection } from './report';
import { comparedSource, viewWarning } from './flexion';
import { SOURCE_SUFFIX } from '../app/flexionDisplay';
import { useAngleModels } from './useAngleModels';
import { importResearch, joints, metricKey, type ComparisonInput, type Joint } from './session';
import { VideoPairCompare } from './VideoPairCompare';
import './compare.css';

const names = { before: '前測', after: '後測' };
interface Choice { data: ComparisonInput; origin: string; local: boolean }
interface Slot { eventMark: EventMark | null; choice: Choice | null; start: string; end: string; loading: boolean; error: string }
const empty: Slot = { eventMark: null, choice: null, start: '', end: '', loading: false, error: '' };
const localChoice = (data: ComparisonInput): Choice => ({ data, origin: '本頁量測', local: true });
const seconds = (ms: number) => String(ms / 1000);
const degrees = (v: number | null, signed = false) => v === null ? '—' : `${signed && v > 0 ? '+' : ''}${v.toFixed(1)}°`.replace('-', '−');
const describeSource = ({ source: s }: ComparisonInput) =>
  `${s.inputKind === 'camera' ? '鏡頭片段' : s.sourceFilename} · ${s.createdAtUtc} · ${s.sessionId.slice(0, 8)}`;

function picked(choice: Choice): Slot {
  const range = extent(choice.data);
  return { ...empty, choice, start: seconds(range.startMs), end: seconds(range.endMs) };
}

function selection(slot: Slot, choice: Choice): Selection {
  const range = extent(choice.data);
  // Keep exact source milliseconds at the endpoints, including fractional decoder timestamps.
  const read = (text: string, bound: number) => text === seconds(bound) ? bound : text.trim() ? Number(text) * 1000 : NaN;
  return { data: choice.data, origin: choice.origin, interval: { startMs: read(slot.start, range.startMs), endMs: read(slot.end, range.endMs) } };
}

function Picker({ role, slot, choice, recent, update, automatic }: {
  role: Role; slot: Slot; choice: Choice | null; recent: ComparisonInput[]; automatic: boolean; update: (slot: Slot) => void;
}) {
  const title = names[role];
  async function load(file: File) {
    update({ ...empty, loading: true });
    try {
      const data = importResearch(await file.text());
      update(picked({ data, origin: file.name, local: false }));
    } catch (error) { update({ ...empty, error: error instanceof Error ? error.message : '檔案無法讀取。' }); }
  }
  const bounds = choice && extent(choice.data);
  const IMPORTED = '__imported__';
  const localId = choice ? (choice.local ? choice.data.source.sessionId : IMPORTED) : '';
  const options = choice?.local && !recent.some(r => r.source.sessionId === localId) ? [choice.data, ...recent] : recent;
  return <fieldset disabled={slot.loading} className={role}>
    <legend>{title} <span>{role === 'before' ? 'Before' : 'After'}</span></legend>
    <label>本頁量測<select aria-label={title + '本頁量測'} value={localId} onChange={event => {
      if (event.target.value === IMPORTED) return;
      const data = options.find(r => r.source.sessionId === event.target.value);
      update(data ? picked(localChoice(data)) : empty);
    }}>
      <option value="">{recent.length ? '選擇已完成的量測' : '本頁還沒有量測紀錄'}</option>
      {choice && !choice.local && <option value={IMPORTED}>匯入的檔案：{choice.origin}</option>}
      {options.map(r => <option key={r.source.sessionId} value={r.source.sessionId}>{describeSource(r)}</option>)}
    </select></label>
    <div className="compare-actions"><label className="file-pick"><span className="file-btn">匯入研究 JSON</span>
      <input aria-label={title + '研究 JSON'} type="file" accept=".json,application/json" onChange={e => {
        const file = e.target.files?.[0]; e.target.value = ''; if (file) void load(file);
      }}/></label>
      {choice && <button onClick={() => update(empty)} aria-label={'清除' + title}>清除</button>}
    </div>
    {slot.loading && <p role="status">讀取中…</p>}
    {slot.error && <p role="alert" className="error">{slot.error}</p>}
    {choice && bounds && <>
      <p className="compare-source">{choice.local ? describeSource(choice.data) : choice.origin} · {choice.data.frames.length} 筆 · {Number(seconds(bounds.startMs)).toFixed(3)}–{Number(seconds(bounds.endMs)).toFixed(3)} 秒</p>
      {!automatic && <div className="compare-range">{(['start','end'] as const).map((key, index) => {
        const label = index ? '終點' : '起點', bound = index ? bounds.endMs : bounds.startMs;
        return <label key={key}>{label}（秒）<input type="number" step="any" aria-label={title + label + '（秒）'}
          min={seconds(bounds.startMs)} max={seconds(bounds.endMs)} value={slot[key]} placeholder={seconds(bound)}
          onChange={e => update({ ...slot, eventMark: null, [key]: e.target.value })} /></label>;
      })}</div>}
    </>}
  </fieldset>;
}

function Results({ report, preview, directionShown = false }: { report: Report; preview: boolean; /** The page above already says that the camera directions differ. */ directionShown?: boolean }) {
  const a = report.before.stats, b = report.after.stats;
  const data = useMemo(() => ({ before: chartPoints(report.before), after: chartPoints(report.after) }), [report]);
  const { alignment } = report;
  const percent = alignment.unit === 'percent';
  const start = alignment.method === 'source' ? Math.min(report.before.interval.startMs, report.after.interval.startMs) / 1000 : 0;
  const end = percent ? 100 : alignment.method === 'source' ? Math.max(report.before.interval.endMs, report.after.interval.endMs) / 1000
    : Math.max(a.durationMs, b.durationMs) / 1000;
  const coverage = (c: Report['before']['plannedCoverage']) => c.planned === null ? 'unknown' :
    `${c.recorded ?? 'unknown'} / ${c.planned}（${c.rate === null ? '—' : (100 * c.rate).toFixed(1) + '%'}）`;
  const valid = (s: typeof a) => `${s.valid} / ${s.total}（${s.validRate === null ? '—' : (s.validRate * 100).toFixed(1) + '%'}）`;
  // Bending, as on the other pages: about 0° when straight. Files without 3D points still hold interior angles (about 180°).
  const kind = angleKind(report.before.measurement.definition);
  const interior = kind === 'interior';
  const source = comparedSource(report.before.measurement);
  const angleLabel = interior && report.before.measurement.space === 'image-plane-2d' ? '2D 內角（°）'
    : `${joints[report.joint as Joint]}${source ? SOURCE_SUFFIX[source] : ''}（°）`.replace('）（', '，');
  const direction = report.before.view === 'unknown' || report.after.view === 'unknown' ? null : viewWarning(report.before.view, report.after.view, source);
  const rows = [
    [interior ? '最大角度（最大內角）' : kind === 'flexion' ? '最彎' : '最大角度', degrees(a.maxDeg), degrees(b.maxDeg), degrees(report.change.peakDeg, true)],
    [interior ? '最小角度（彎曲最深時的內角）' : kind === 'flexion' ? '最直' : '最小角度', degrees(a.minDeg), degrees(b.minDeg), degrees(report.change.minDeg, true)],
    ...(interior && report.before.flexionProxy && report.after.flexionProxy ? [['最大彎曲（180° 減內角）',
      degrees(report.before.flexionProxy.maxDeg), degrees(report.after.flexionProxy.maxDeg), degrees(report.flexionProxyChangeDeg, true)]] : []),
    ['活動範圍 ROM', degrees(a.romDeg), degrees(b.romDeg), degrees(report.change.romDeg, true)],
    ['有效／紀錄樣本', valid(a), valid(b), '—'],
    ['已記錄／預定取樣', coverage(report.before.plannedCoverage), coverage(report.after.plannedCoverage), '—'],
    ['所選區間', (a.durationMs / 1000).toFixed(3) + ' 秒', (b.durationMs / 1000).toFixed(3) + ' 秒', '—'],
  ];
  return <>
    <section><div className="card-head"><h2>角度曲線</h2><div className="compare-legend"><span>前測</span><span>後測</span></div></div>
      <p className="small muted">{preview && '對齊前預覽 · '}{axisNames[alignment.method]} · {angleLabel}</p>
      <div className="chart" role="img" aria-label="前測與後測角度曲線，缺失處斷線">
        <ResponsiveContainer width="100%" height={230}><LineChart margin={{ top: 12, right: 24, bottom: 4, left: 0 }}>
          <CartesianGrid vertical={false}/><XAxis type="number" dataKey="x" domain={[start, end === start ? start + 0.001 : end]} {...(percent ? { ticks: [0,25,50,75,100], unit: '%' } : {})} allowDataOverflow tickFormatter={v => String(Number(Number(v).toFixed(3)))}/>
          {alignment.event && (alignment.method === 'event' || alignment.method === 'auto-squat') && <ReferenceLine x={50} stroke="var(--muted)" strokeDasharray="2 3" label={{ value: alignment.event!.name, position: 'insideTopRight' }}/>}
          <YAxis width={42} unit="°" domain={['auto','auto']}/>
          {(['before','after'] as const).map(role => <Line key={role} data={data[role]} dataKey="deg" name={names[role]}
            stroke={role === 'before' ? '#0071c2' : '#cf5a13'} strokeDasharray={role === 'after' ? '6 3' : 'none'}
            strokeWidth={2} dot={{ r: 1.6 }} connectNulls={false} isAnimationActive={false}/>)}
        </LineChart></ResponsiveContainer>
      </div>
    </section>
    <section><div className="card-head"><h2>區間統計</h2>{!preview && <div className="compare-actions">
      <button onClick={() => downloadFile('pre-post-comparison.csv', comparisonCsv(report), 'text/csv;charset=utf-8')}>匯出比較 CSV</button>
      <button onClick={() => downloadFile('pre-post-comparison.json', JSON.stringify(report, null, 2), 'application/json')}>匯出比較 JSON</button>
    </div>}</div>
      <table><thead><tr>{['指標','前測','後測','後測 − 前測'].map(h => <th key={h}>{h}</th>)}</tr></thead>
        <tbody>{rows.map(([title, left, right, delta]) => <tr key={title}><th scope="row">{title}</th><td>{left}</td><td>{right}</td><td>{delta}</td></tr>)}</tbody></table>
      {interior && <p className="small muted">這份檔案沒有 3D 骨架點，顯示當時存下的 2D 內角。站直約 180°，越小越彎。</p>}
      {kind === 'flexion' && <p className="small muted">{source === 'model' ? '模型估計，顯示和站直比彎了多少。' : source === '3d' ? '3D 估計，站直時不一定是 0°。' : '站直約 0°。'}數字越大越彎。</p>}
      {[...report.warnings.filter(w => !directionShown || w !== direction),...report.before.warnings.map(w => '前測：' + w),...report.after.warnings.map(w => '後測：' + w)].map(w => <p className="compare-warning" key={w}>{w}</p>)}
      <details className="fold"><summary>量測方法與來源</summary>{(['before','after'] as const).map(role => {
        const { source: s, measurement: m } = report[role];
        return <p key={role}>{names[role]} · {s.sourceFilename} · {m.method} / {m.space} / {m.definition} · {s.pipeline} · QC {s.qcPolicyVersion} · 模型 {s.packageVersion} · 程式 {s.applicationVersion}</p>;
      })}</details>
    </section>
  </>;
}

export const ComparePanel = memo(function ComparePanel({ active, recent, notice, liveKeep, sources, onRecord, advanced, onSwitch }: {
  active: boolean; recent: ComparisonInput[]; notice: string; liveKeep: LiveKeep; sources: VideoSources;
  onRecord: (role: Role) => void; advanced: boolean; onSwitch: () => void;
}) {
  const [repetitions,setRepetitions] = useState({before:1,after:1});
  const [slots, setSlots] = useState({ before: empty, after: empty });
  const [joint, setJoint] = useState<Joint>('knee'), [side, setSide] = useState<AnatomicalSide>('left');
  const [method, setMethod] = useState<AxisMethod>('relative');
  const automatic = method === 'auto-squat';
  const [eventName, setEventName] = useState('深蹲最低點');
  function clearMarks() {
    setSlots(prev => ({ before: { ...prev.before, eventMark: null }, after: { ...prev.after, eventMark: null } }));
  }
  function resolve(slot: Slot) {
    const c = slot.choice;
    return c?.local ? localChoice(recent.find(r => r.source.sessionId === c.data.source.sessionId) ?? c.data) : c;
  }
  const before = resolve(slots.before), after = resolve(slots.after);
  const angles = useAngleModels(active && advanced ? [before?.data, after?.data] : []);
  const key = metricKey(joint, side);
  let report: Report | null = null, error = '', preview = false;
  if (active && advanced && before && after && angles.ready) {
    const a = selection(slots.before, angles.withModel(before)), b = selection(slots.after, angles.withModel(after));
    const revision = document.querySelector<HTMLMetaElement>('meta[name="build-revision"]')?.content;
    try {
      report = compare(a, b, key, revision, { method, repetitions, event: { name: eventName, before: slots.before.eventMark, after: slots.after.eventMark } });
    } catch (e) {
      error = e instanceof Error ? e.message : '無法比較。';
      if (e instanceof AlignmentError && !automatic) { report = compare(a, b, key, revision, { method: 'source' }); preview = true; }
    }
  }
  return <div className="pre-post" hidden={!active}>
    <div hidden={advanced}><VideoPairCompare visible={active && !advanced} liveKeep={liveKeep} sources={sources} onRecord={onRecord} renderResults={report => <Results report={report} preview={false} directionShown />} /></div>
    <button className="secondary compare-workflow-switch" onClick={onSwitch}>
      {advanced ? '返回影片比較' : '已有量測或研究 JSON'}
    </button>
    {active && advanced && <><section><div className="card-head"><h2>前後測比較</h2>
      <button disabled={slots.before.loading || slots.after.loading || (!before && !after)} onClick={() => setSlots({ before: slots.after, after: slots.before })}>交換前後測</button></div>
      <p className="muted">選取兩段量測或匯入研究 JSON。</p>
      {notice && <p className="compare-warning" role="status">{notice}</p>}
      <div className="compare-pair">{(['before','after'] as const).map(role =>
        <Picker key={role} role={role} slot={slots[role]} recent={recent} automatic={automatic} choice={role === 'before' ? before : after}
          update={slot => setSlots(prev => ({ ...prev, [role]: slot }))}/>)}</div>
      <div className="compare-measure"><label>比較角度<select disabled={automatic} value={joint} onChange={e => { setJoint(e.target.value as Joint); clearMarks(); }}>
        {Object.entries(joints).map(([k,v]) => <option value={k} key={k}>{v}</option>)}</select></label>
        <label>側別<select disabled={joint === 'trunkLean'} value={joint === 'trunkLean' ? 'midline' : side} onChange={e => { setSide(e.target.value as AnatomicalSide); clearMarks(); }}>
          {joint === 'trunkLean' ? <option value="midline">中線</option> : <><option value="left">身體左側</option><option value="right">身體右側</option></>}</select></label>
        <label>比較時間軸<select value={method} onChange={e => { const next = e.target.value as AxisMethod; setMethod(next); if (next === 'auto-squat') setJoint('knee'); }}>
          {(Object.keys(axisNames) as AxisMethod[]).map(m => <option key={m} value={m}>{axisNames[m]}</option>)}</select></label>
      </div>
      {automatic && <p className="small muted">同一人、從同一個方向拍的深蹲，依膝彎曲自動對齊。</p>}
      {automatic && report?.squatSet && <div className="compare-measure">{(['before','after'] as const).map(role => <label key={role}>{names[role]}查看哪一次
        <select value={report!.squatSet!.selected[role]} onChange={e=>{const index=Number(e.currentTarget.value);setRepetitions(p=>({...p,[role]:index}));}}>
          {report!.squatSet![role].repetitions.map(r=><option key={r.index} value={r.index}>第 {r.index} 次</option>)}
        </select></label>)}</div>}
      {automatic && report && <div role="status">{(['before','after'] as const).map(role => <p key={role}>{names[role]}自動辨識：開始 {seconds(report![role].interval.startMs)} 秒 · 最彎 {seconds(report!.alignment.event![role].sourceTimeMs)} 秒 · 站回 {seconds(report![role].interval.endMs)} 秒</p>)}</div>}
      {method === 'cycle' && <p className="small muted">0% 與 100% 對應各自的起點與終點。請自行核對所選區間是否包含完整動作。</p>}
      {method === 'event' && <>
        <label>共同事件名稱<input type="text" maxLength={64} value={eventName}
          onChange={e => { setEventName(e.target.value); clearMarks(); }}/></label>
        <p className="small muted">先選一段動作，再確認兩筆代表同一事件的影格。兩筆會對齊在 50%，前後兩段分別縮放。</p>
        {report && <div className="compare-pair">{(['before','after'] as const).map(role => <EventPicker key={role}
          title={names[role]} record={report[role]} mark={slots[role].eventMark} squat={eventName.trim() === '深蹲最低點' && joint === 'knee' && angleKind(report[role].measurement.definition) !== 'other'}
          onChange={eventMark => setSlots(prev => ({ ...prev, [role]: { ...prev[role], eventMark } }))}/>)}</div>}
      </>}
      {error && <p role="alert" className="error">{error}</p>}
    </section>
    {report && <Results report={report} preview={preview}/>}</>}
    {active && <details className="fold usage-guide" key={advanced ? 'data' : 'video'}><summary>使用說明</summary>
      {advanced ? <p>前、後測可分別使用本頁量測或下載過的單次研究 JSON。請確認側別相同，再指定各段的起訖時間。膝、髖彎曲：兩份都從側面拍時用 2D 角度，其他情況兩份都用模型估計（和站直比）。認不出深蹲或模型量不到時改用 3D 估計。上身前傾只能比較側面拍攝。</p> : <>
        <p>按「錄製前測」或「錄製後測」進入即時鏡頭。開啟整段錄影，站穩等量測開始，完成深蹲後按「停止」。在原片旁指定前測或後測，也可用「本頁錄影」選片。</p>
        <p>同一分頁可選 {MAX_DURATION_SECONDS / 60} 分鐘、500 MB 內的原片。重整或關閉前，先下載要保留的錄影。</p>
        <p>第一次比較前可按「預載 Heavy」，錄影或選片時會繼續下載。也可以直接按「分析並比較」。</p>
        <p>同一支可錄多次深蹲，每次都要看得到站回。遇到取樣缺口，先看還有幾次完整動作可比。展開「未計入」查看原片中斷的秒數。匯出的時間缺口數只算選取區間。</p>
        <p>若沒有完整動作，可只重錄中斷的那支。錄好後按「取代前測」或「取代後測」才換片。按「分析並比較」會沿用另一支的量測。「重新分析」會重算兩支。</p>
        <p>「蹲底對齊」會停在蹲底區間的中間，方便比較同一階段。這一次最彎幾度，請看表格的「最彎」。</p>
        <p>膝彎曲和上傳影片頁用同一套規則：站直約 0°，數字越大越彎。兩支都從側面拍時用畫面上的 2D 角度，其他情況兩支都用模型估計，顯示和站直比彎了多少，負值代表比站直的基準更直。模型量不到時，兩支都改用 3D 估計。上傳影片頁平常用 Full 找身體點，這裡用 Heavy，所以同一支影片可能差幾度到十幾度。上傳時選「研究重跑」也用 Heavy，數字就會相同。</p>
        <p>暫停時顯示該格的角度，骨架播放時會平滑，匯出用原本的取樣。N/A 代表這一格量不到，不會補值。</p>
      </>}
      <p>整組結果比較各自的中位數。區間統計與匯出以所選動作為準，後測減前測為差值。活動範圍（ROM）為有效角度的最大值減最小值。</p>
      <p>取樣覆蓋率是有紀錄的時槽占預定時槽的比例。無法確定分母時顯示 unknown。</p>
    </details>}
  </div>;
});
