import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import type { Sample, Session } from '../domain/analysis';
import { samplingHzFrom } from '../domain/analysis';
import type { AnatomicalSide } from '../domain/measurement';
import { fullFrameSelection } from '../input/singleSubject';
import { checkFile, loadVideo, seekFrame, VIDEO_ACCEPT } from '../input/video';
import { analyze } from '../motion/analyze';
import { sha256File } from '../motion/compare';
import { modelBytes } from '../pose/mediapipe';
import { AnalysisProgress } from '../app/AnalysisProgress';
import { durationLabel } from '../app/analysisTiming';
import { PairReviewWindow } from './PairReviewWindow';
import { Overlay } from '../visualization/Overlay';
import type { Role } from './alignment';
import { compareSquatSeries, extent, type Report } from './report';
import { adaptSession, metricKey } from './session';

const roles = ['before', 'after'] as const;
const label = { before: '前測', after: '後測' };
type Pair<T> = Record<Role, T>;
interface Clip { file: File; url: string }
interface ViewedFrame { sample: Sample | undefined; timeMs: number }
const empty = {before:null, after:null};
const message = (e: unknown) => e instanceof Error ? e.message : '影片無法處理，請換片再試。';

function closestObservation(report: Report[Role], phase: number) {
  return report.samples.reduce((best, s) =>
    Math.abs(s.alignedTime - phase) < Math.abs(best.alignedTime - phase) ? s : best);
}

export function VideoPairCompare({ renderResults, visible }: { visible: boolean; renderResults: (report: Report) => ReactNode }) {
  const beforeVideo = useRef<HTMLVideoElement>(null), afterVideo = useRef<HTMLVideoElement>(null);
  const urls = useRef<Pair<string | null>>({ ...empty });
  const running = useRef<AbortController | null>(null), seeking = useRef<AbortController | null>(null);
  const [clips, setClips] = useState<Pair<Clip | null>>(empty);
  const [sessions, setSessions] = useState<Pair<Session> | null>(null);
  const [viewed, setViewed] = useState<Pair<ViewedFrame> | null>(null);
  const [errors, setErrors] = useState<Pair<string>>({ before:'', after:'' });
  const [workError, setWorkError] = useState('');
  const [phase, setPhase] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [seekError, setSeekError] = useState('');
  const [reps, setReps] = useState<Pair<number>>({before:1,after:1});
  const [side, setSide] = useState<AnatomicalSide>('left');
  const [progress, setProgress] = useState<{ detail: string; done: number; total: number } | null>(null);
  const [elapsed, setElapsed] = useState<number | null>(null);
  const [cancelled, setCancelled] = useState(false);

  useEffect(() => () => {
    running.current?.abort();
    seeking.current?.abort();
    for (const r of roles) if (urls.current[r]) URL.revokeObjectURL(urls.current[r]!);
  }, []);

  function choose(role: Role, file?: File) {
    if (!file || running.current) return;
    seeking.current?.abort();
    if (urls.current[role]) URL.revokeObjectURL(urls.current[role]!);
    urls.current[role] = null;
    setSessions(null); setReps({before:1,after:1}); setViewed(null); setPhase(0); setPlaying(false); setWorkError(''); setSeekError(''); setCancelled(false);setElapsed(null);
    try {
      checkFile(file);
      const url = URL.createObjectURL(file);
      urls.current[role] = url;
      setClips(p => ({ ...p, [role]: { file, url } }));
      setErrors(p => ({ ...p, [role]: '' }));
    } catch (e) {
      setClips(p => ({ ...p, [role]: null }));
      setErrors(p => ({ ...p, [role]: message(e) }));
    }
  }

  async function start() {
    const { before, after } = clips;
    if (!before || !after || running.current) return;
    const ctl = new AbortController();
    running.current = ctl;
    const { signal } = ctl;
    const started = performance.now();
    seeking.current?.abort();
    setSessions(null); setReps({before:1,after:1}); setViewed(null); setPhase(0); setPlaying(false); setWorkError(''); setSeekError(''); setCancelled(false);setElapsed(null);
    setProgress({ detail:'正在檢查兩支影片', done:0, total:0 });
    try {
      const picked = { before, after };
      const videos = { before:beforeVideo.current!, after:afterVideo.current! };
      const dimensions: Partial<Pair<{ width: number; height: number }>> = {};
      for (const role of roles) {
        try { await loadVideo(videos[role], picked[role].url, signal); }
        catch (e) { throw new Error(label[role] + '：' + message(e)); }
        dimensions[role] = { width:videos[role].videoWidth, height:videos[role].videoHeight };
      }
      signal.throwIfAborted();
      const beforeHash = await sha256File(before.file);
      signal.throwIfAborted();
      const afterHash = await sha256File(after.file);
      signal.throwIfAborted();
      if (beforeHash === afterHash) throw new Error('兩邊是同一支影片。請分別選擇前測和後測的原片。');
      setProgress({ detail:'正在準備姿態模型', done:0, total:0 });
      // Both analyses use exactly the same downloaded/local built-in model bytes.
      const asset = await modelBytes(null, signal, true);
      signal.throwIfAborted();
      const run = async (role: Role, hash: string) => {
        const { width, height } = dimensions[role]!;
        try {
          return await analyze(picked[role].url, picked[role].file.name, null, true, fullFrameSelection(width,height), signal,
            (done,total,detail)=> { if (!signal.aborted) setProgress({ detail:label[role]+'：'+detail,done,total }); },
            {asset,sourceSha256:hash,samplingHz:samplingHzFrom(location.search)});
        } catch (e) { throw new Error(label[role] + '：' + message(e)); }
      };
      const a = await run('before', beforeHash);
      signal.throwIfAborted();
      const b = await run('after', afterHash);
      signal.throwIfAborted();
      setSessions({ before:a, after:b });
      setElapsed((performance.now()-started)/1000);
    } catch (e) { if (!signal.aborted) setWorkError(message(e)); }
    finally { if (running.current === ctl) { running.current = null; setProgress(null); } }
  }

  const result = useMemo(() => {
    if (!sessions) return { series:null, error:'' };
    const selection = (session: Session) => {
      const data = adaptSession(session);
      return { data, interval:extent(data), origin:'本機影片分析' };
    };
    try {
      return { series:compareSquatSeries(selection(sessions.before),selection(sessions.after),metricKey('knee',side),
        document.querySelector<HTMLMetaElement>('meta[name="build-revision"]')?.content), error:'' };
    } catch (e) { return { series:null, error:message(e) }; }
  },[sessions,side]);

  const report = useMemo(() => result.series?.reportFor(reps.before,reps.after) ?? null,[result.series,reps]);
  const set = report?.squatSet;
  const observations = useMemo(() => sessions ? {
    before:new Map(sessions.before.samples.map(s=>[s.sourceTimeMs,s])),
    after:new Map(sessions.after.samples.map(s=>[s.sourceTimeMs,s])),
  } : null,[sessions]);

  useEffect(() => {
    if (!visible || !report || !observations) return;
    const ctl = new AbortController(); seeking.current = ctl;
    const { signal } = ctl;
    setViewed(null); setSeekError('');
    const videos = { before:beforeVideo.current!, after:afterVideo.current! };
    async function jump(role: Role): Promise<ViewedFrame> {
      const mark = closestObservation(report![role],phase);
      const sample = observations![role].get(mark.sourceTimeMs);
      const decoded = await seekFrame(videos[role], (mark.requestedTimeMs ?? mark.sourceTimeMs)/1000,signal);
      // If variable-rate video or a different decode path lands on a different frame, do not draw stale landmarks.
      const same = Math.abs(decoded.sourceTimeMs-mark.sourceTimeMs) <= 2;
      return { timeMs:decoded.sourceTimeMs, sample:same ? sample : undefined };
    }
    void Promise.all([jump('before'),jump('after')]).then(([before,after])=>{
      if (!signal.aborted) setViewed({before,after});
    },()=>{ if (!signal.aborted) setSeekError('無法定位這個影格，請拖到附近再試。'); });
    return ()=>ctl.abort();
  },[report,observations,phase,visible]);

  useEffect(() => {
    if (!visible || seekError || phase >= 100 || !report) { setPlaying(false); return; }
    if (!playing || !viewed) return;
    const timer = setTimeout(() => setPhase(p=>Math.min(100,p+4)),175);
    return () => clearTimeout(timer);
  },[visible,seekError,phase,report,playing,viewed]);

  const changeText = (deg: number | null) => deg === null ? '無法估計' :
    Math.abs(deg) < .05 ? '兩次接近' : `後測${deg>0?'多':'少'} ${Math.abs(deg).toFixed(1)}°`;

  return <>
    <section className="pair-workflow" aria-labelledby="pair-title">
      <h2 id="pair-title">比較兩次深蹲</h2>
      <p>選同一人的前測與後測影片，再按「分析並比較」。請用同一側面角度，前後各錄一組深蹲。每次蹲完回到站姿；不用在每次之間停住。</p>
      <PairReviewWindow ready={!!report} visible={visible}>
      <div className="compare-pair">{roles.map(role => {
        const clip = clips[role], session = sessions?.[role], frame = report ? viewed?.[role] : undefined;
        const width = session?.metadata.sourceWidthPx ?? 640, height = session?.metadata.sourceHeightPx ?? 360;
        return <fieldset className={'pair-slot '+role} key={role}>
          <legend>{label[role]} <span>{role === 'before' ? '指導前' : '指導後'}</span></legend>
          <div className="pair-stage" style={{ '--pair-aspect': session ? String(width/height) : '16/9' } as CSSProperties}>
            <video ref={role === 'before' ? beforeVideo : afterVideo} src={clip?.url} preload="auto" playsInline muted
              disablePictureInPicture aria-label={label[role]+'影片預覽'} hidden={!clip} />
            {!clip && <p>尚未選擇{label[role]}影片</p>}
            {session && <Overlay sample={frame?.sample} width={width} height={height} side="both" />}
          </div>
          <label className="file-pick"><span className="file-btn">{clip?'更換':'選擇'}{label[role]}影片</span>
            <input type="file" aria-label={label[role]+'影片'} accept={VIDEO_ACCEPT} disabled={!!progress} onChange={e=>{
              const f = e.currentTarget.files?.[0]; e.currentTarget.value = ''; choose(role,f);
            }} />
          </label>
          {clip && <p className="compare-source" title={clip.file.name}>已選擇：{clip.file.name}</p>}
          {errors[role] && <p role="alert" className="error">{errors[role]}</p>}
          {set && <label className="rep-picker">{label[role]}有 {set[role].repetitions.length} 次可比較
            <select aria-label={label[role]+'查看哪一次'} value={reps[role]} onChange={e=>{
              const index = Number(e.currentTarget.value);
              setPlaying(false);setViewed(null);setPhase(0);setReps(prev=>({...prev,[role]:index}));
            }}>{set[role].repetitions.map(rep=><option key={rep.index} value={rep.index}>第 {rep.index} 次（{(rep.startMs/1000).toFixed(1)} 秒起）</option>)}</select>
          </label>}
          {frame && <p className="small">原片 {(frame.timeMs/1000).toFixed(2)} 秒{!frame.sample && ' · 此影格沒有可對應的骨架'}</p>}
        </fieldset>;
      })}</div>
      <div className="compare-actions pair-primary">
        {progress ? <button className="secondary" onClick={()=>{running.current?.abort(); setCancelled(true);}}>取消分析</button> :
          <button className="primary" disabled={!clips.before || !clips.after} onClick={()=>void start()}>{sessions?'重新分析':'分析並比較'}</button>}
        <label>比較哪一側膝蓋<select aria-label="比較哪一側膝蓋" value={side} disabled={!!progress} onChange={e=>{
          setViewed(null);setPhase(0);setPlaying(false);setReps({before:1,after:1});setSide(e.currentTarget.value as AnatomicalSide);
        }}><option value="left">身體左側</option><option value="right">身體右側</option></select></label>
      </div>
      {!clips.before || !clips.after ? <p className="small muted">兩支影片都選好後，即可開始。</p> : null}
      <p className="small muted">影片只在這台裝置上處理，不會上傳。</p>
      {progress && <AnalysisProgress phase={progress.detail} done={progress.done} total={progress.total}
        next={progress.detail.startsWith('前測：') ? '前測完成後還要分析後測。' : ''}/>}
      {elapsed !== null && <p className="small muted">本次處理兩支影片共用時 {durationLabel(elapsed)}。</p>}
      {cancelled && !progress && <p role="status">已取消。影片仍在，可重新分析。</p>}
      {workError && <p role="alert" className="error">{workError}</p>}
      {result.error && <p role="alert" className="error">無法自動比較。{result.error} 可換片或切換比較側別。</p>}
      {report && <div className="pair-scrub">
        <h3>一起看同一個動作階段</h3>
        <label>拖動進度，同時對照兩支影片 <output>{phase}%</output>
          <input aria-label="共同動作進度" type="range" min={0} max={100} step={1} value={phase} onChange={e=>{setPlaying(false);setPhase(Number(e.currentTarget.value));}}/>
        </label>
        <div className="compare-actions">
          <button onClick={()=>{ if (playing) setPlaying(false); else { if (phase===100) setPhase(0); setPlaying(true); } }}>{playing?'暫停對照':'逐格播放對照'}</button>
          {[[0,'開始下蹲'],[50,'膝彎最深'],[100,'站回']].map(([p,name])=>
            <button key={p} aria-pressed={phase===p} onClick={()=>{setPlaying(false);setPhase(Number(p));}}>{name}</button>)}
        </div>
        {!viewed && !seekError && <p className="small">正在對照影格…</p>}
        {seekError && <p role="alert">{seekError}</p>}
        <p className="small muted">進度以動作階段對齊，不代表兩支影片速度相同；骨架為模型估計。</p>
      </div>}
      </PairReviewWindow>
    </section>
    {report && set && <><section className="pair-summary" aria-label="這兩次差在哪裡">
      <h2>整組深蹲差在哪裡？</h2>
      <p>前測 {set.before.repetitions.length} 次 · 後測 {set.after.repetitions.length} 次可比較</p>
      <dl><div><dt>膝蓋最彎時（中位數）</dt><dd>{changeText(set.medianPeakFlexionChangeDeg)}</dd></div>
        <div><dt>膝蓋活動範圍（中位數）</dt><dd>{changeText(set.medianRomChangeDeg)}</dd></div></dl>
      {set.before.repetitions.length !== set.after.repetitions.length &&
        <p className="small">前後測次數不同。整組各用自己的中位數，不硬把每次配成一對。</p>}
      {!!(set.before.skippedSegments || set.after.skippedSegments) &&
        <p className="compare-warning">略過未完成或追蹤不可靠的片段：前測 {set.before.skippedSegments} 段、後測 {set.after.skippedSegments} 段。未計入整組。</p>}
      <p className="small muted">下方曲線與區間數字只看選中的前測第 {set.selected.before} 次、後測第 {set.selected.after} 次。2D 估計差異不代表治療效果。</p>
    </section>{renderResults(report)}</>}
  </>;
}
