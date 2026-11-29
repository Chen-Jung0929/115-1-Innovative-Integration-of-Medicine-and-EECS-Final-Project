import { memo, useMemo, useState } from 'react';
import { CartesianGrid, Line, LineChart, ResponsiveContainer, XAxis, YAxis } from 'recharts';
import type { AnatomicalSide } from '../domain/measurement';
import { downloadFile } from '../export/csv';
import { compare, comparisonCsv, extent, type Report, type Selection } from './report';
import { importResearch, joints, metricKey, type ComparisonInput, type Joint } from './session';
import './compare.css';

type Role = 'before' | 'after';
const names = { before: '前測', after: '後測' };
interface Choice { data: ComparisonInput; origin: string; local: boolean }
interface Slot { choice: Choice | null; start: string; end: string; loading: boolean; error: string }
const empty: Slot = { choice: null, start: '', end: '', loading: false, error: '' };
const localChoice = (data: ComparisonInput): Choice => ({ data, origin: '本頁量測', local: true });
const seconds = (ms: number) => String(ms / 1000);
const degrees = (v: number | null, signed = false) => v === null ? '—' : `${signed && v > 0 ? '+' : ''}${v.toFixed(1)}°`;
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

function Picker({ role, slot, choice, recent, update }: {
  role: Role; slot: Slot; choice: Choice | null; recent: ComparisonInput[]; update: (slot: Slot) => void;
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
  const localId = choice?.local ? choice.data.source.sessionId : '';
  const options = choice?.local && !recent.some(r => r.source.sessionId === localId) ? [choice.data, ...recent] : recent;
  return <fieldset disabled={slot.loading} className={role}>
    <legend>{title} <span>{role === 'before' ? 'Before' : 'After'}</span></legend>
    <label>本頁量測<select aria-label={title + '本頁量測'} value={localId} onChange={event => {
      const data = options.find(r => r.source.sessionId === event.target.value);
      update(data ? picked(localChoice(data)) : empty);
    }}>
      <option value="">{recent.length ? '選擇已完成的量測' : '本頁還沒有量測紀錄'}</option>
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
      <div className="compare-range">{(['start','end'] as const).map((key, index) => {
        const label = index ? '終點' : '起點', bound = index ? bounds.endMs : bounds.startMs;
        return <label key={key}>{label}（秒）<input type="number" step="any" aria-label={title + label + '（秒）'}
          min={seconds(bounds.startMs)} max={seconds(bounds.endMs)} value={slot[key]} placeholder={seconds(bound)}
          onChange={e => update({ ...slot, [key]: e.target.value })} /></label>;
      })}</div>
    </>}
  </fieldset>;
}

function chartPoints(result: Report['before']) {
  // A null breaks only this recording's line. Never align it to the other recording's timestamps.
  return result.samples.flatMap((s, i) => {
    const point = { seconds: s.sourceTimeMs / 1000, deg: s.valueDeg };
    const prev = result.samples[i - 1];
    return prev && (s.gapBefore || typeof result.source.samplingHz !== 'number')
      ? [{ seconds: (s.sourceTimeMs + prev.sourceTimeMs) / 2000, deg: null }, point] : [point];
  });
}
function Results({ report }: { report: Report }) {
  const a = report.before.stats, b = report.after.stats;
  const data = useMemo(() => ({ before: chartPoints(report.before), after: chartPoints(report.after) }), [report]);
  const lo = Math.min(report.before.interval.startMs, report.after.interval.startMs) / 1000;
  const hi = Math.max(report.before.interval.endMs, report.after.interval.endMs) / 1000;
  const valid = (s: typeof a) => `${s.valid} / ${s.total}（${s.validRate === null ? '—' : (s.validRate * 100).toFixed(1) + '%'}）`;
  const rows = [
    ['最大角度', degrees(a.maxDeg), degrees(b.maxDeg), degrees(report.change.peakDeg, true)],
    ['最小角度', degrees(a.minDeg), degrees(b.minDeg), '—'],
    ['活動範圍 ROM', degrees(a.romDeg), degrees(b.romDeg), degrees(report.change.romDeg, true)],
    ['有效／紀錄樣本', valid(a), valid(b), '—'],
    ['所選區間', (a.durationMs / 1000).toFixed(3) + ' 秒', (b.durationMs / 1000).toFixed(3) + ' 秒', '—'],
  ];
  return <>
    <section><div className="card-head"><h2>角度曲線</h2><div className="compare-legend"><span>前測</span><span>後測</span></div></div>
      <p className="small muted">來源時間（秒） · 角度（°） · 各自保留原始取樣時間</p>
      <div role="img" aria-label="前測與後測角度曲線，缺失處斷線">
        <ResponsiveContainer width="100%" height={230}><LineChart margin={{ top: 12, right: 24, bottom: 4, left: 0 }}>
          <CartesianGrid vertical={false}/><XAxis type="number" dataKey="seconds" domain={[lo, hi === lo ? hi + 0.001 : hi]} allowDataOverflow tickFormatter={v => String(Number(Number(v).toFixed(3)))}/>
          <YAxis width={42} unit="°" domain={['auto','auto']}/>
          {(['before','after'] as const).map(role => <Line key={role} data={data[role]} dataKey="deg" name={names[role]}
            stroke={role === 'before' ? '#0071c2' : '#cf5a13'} strokeDasharray={role === 'after' ? '6 3' : 'none'}
            strokeWidth={2} dot={{ r: 1.6 }} connectNulls={false} isAnimationActive={false}/>)}
        </LineChart></ResponsiveContainer>
      </div>
    </section>
    <section><div className="card-head"><h2>區間統計</h2><div className="compare-actions">
      <button onClick={() => downloadFile('pre-post-comparison.csv', comparisonCsv(report), 'text/csv;charset=utf-8')}>匯出比較 CSV</button>
      <button onClick={() => downloadFile('pre-post-comparison.json', JSON.stringify(report, null, 2), 'application/json')}>匯出比較 JSON</button>
    </div></div>
      <table><thead><tr>{['指標','前測','後測','後測 − 前測'].map(h => <th key={h}>{h}</th>)}</tr></thead>
        <tbody>{rows.map(([title, left, right, delta]) => <tr key={title}><th scope="row">{title}</th><td>{left}</td><td>{right}</td><td>{delta}</td></tr>)}</tbody></table>
      <p className="small muted">峰值取所選區間的最大角度。ROM 為有效角度的最大值減最小值。請確認兩次拍攝的視角與動作規程一致。</p>
      {[...report.warnings,...report.before.warnings.map(w => '前測：' + w),...report.after.warnings.map(w => '後測：' + w)].map(w => <p className="compare-warning" key={w}>{w}</p>)}
      <details className="fold"><summary>量測方法與來源</summary>{(['before','after'] as const).map(role => {
        const { source: s, measurement: m } = report[role];
        return <p key={role}>{names[role]} · {s.sourceFilename} · {m.method} / {m.space} / {m.definition} · {s.pipeline} · QC {s.qcPolicyVersion} · 模型 {s.packageVersion} · 程式 {s.applicationVersion}</p>;
      })}</details>
    </section>
  </>;
}

export const ComparePanel = memo(function ComparePanel({ active, recent, notice }: { active: boolean; recent: ComparisonInput[]; notice: string }) {
  const [slots, setSlots] = useState({ before: empty, after: empty });
  const [joint, setJoint] = useState<Joint>('knee'), [side, setSide] = useState<AnatomicalSide>('left');
  if (!active) return null;
  function resolve(slot: Slot) {
    const c = slot.choice;
    return c?.local ? localChoice(recent.find(r => r.source.sessionId === c.data.source.sessionId) ?? c.data) : c;
  }
  const before = resolve(slots.before), after = resolve(slots.after);
  const key = metricKey(joint, side);
  let report: Report | null = null, error = '';
  if (before && after) {
    try { report = compare(selection(slots.before, before), selection(slots.after, after), key,
      document.querySelector<HTMLMetaElement>('meta[name="build-revision"]')?.content); }
    catch (e) { error = e instanceof Error ? e.message : '無法比較。'; }
  }
  return <div className="pre-post">
    <section><div className="card-head"><h2>前後測比較</h2>
      <button disabled={slots.before.loading || slots.after.loading || (!before && !after)} onClick={() => setSlots({ before: slots.after, after: slots.before })}>交換前後測</button></div>
      <p className="muted">選擇本頁已完成的兩次量測，或分別匯入研究 JSON。可為每次量測指定動作起點與終點。</p>
      {notice && <p className="compare-warning" role="status">{notice}</p>}
      <div className="compare-pair">{(['before','after'] as const).map(role =>
        <Picker key={role} role={role} slot={slots[role]} recent={recent} choice={role === 'before' ? before : after}
          update={slot => setSlots(prev => ({ ...prev, [role]: slot }))}/>)}</div>
      <div className="compare-measure"><label>比較角度<select value={joint} onChange={e => setJoint(e.target.value as Joint)}>
        {Object.entries(joints).map(([k,v]) => <option value={k} key={k}>{v}</option>)}</select></label>
        <label>側別<select disabled={joint === 'trunkLean'} value={joint === 'trunkLean' ? 'midline' : side} onChange={e => setSide(e.target.value as AnatomicalSide)}>
          {joint === 'trunkLean' ? <option value="midline">中線</option> : <><option value="left">身體左側</option><option value="right">身體右側</option></>}</select></label></div>
      {error && <p role="alert" className="error">{error}</p>}
    </section>
    {report && <Results report={report}/>}
  </div>;
});
