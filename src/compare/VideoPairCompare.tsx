import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties, type ReactNode } from 'react';
import type { Sample, Session } from '../domain/analysis';
import { MAX_DURATION_SECONDS, samplingHzFrom } from '../domain/analysis';
import type { AnatomicalSide } from '../domain/measurement';
import { fullFrameSelection } from '../input/singleSubject';
import { recordingFile } from '../input/recorder';
import { checkFile, loadVideo, seekFrame, VIDEO_ACCEPT } from '../input/video';
import { analyze } from '../motion/analyze';
import { sha256File } from '../motion/compare';
import { modelBytes } from '../pose/mediapipe';
import { AnalysisProgress } from '../app/AnalysisProgress';
import type { LiveKeep } from '../app/LivePanel';
import { durationLabel } from '../app/analysisTiming';
import { PairReviewWindow } from './PairReviewWindow';
import { FrontalLegend, FrontalOverlay, linesDrawn } from '../visualization/FrontalOverlay';
import { frontalTimeline } from '../motion/frontalTimeline';
import { phaseClock, playbackPose, playbackRoles as roles, reviewRateFactor, type ReviewSpeed } from './pairPlayback';
import { Overlay } from '../visualization/Overlay';
import { AlignmentError, type Role } from './alignment';
import { describeExclusions } from './autoSquat';
import { compareSquatSeries, extent, type Report } from './report';
import { adaptSession, metricKey } from './session';

const label = { before: '前測', after: '後測' };
type Pair<T> = Record<Role, T>;
interface Clip { file: File; url: string; aspect?: number; recordingId: string | null }
interface ViewedFrame { sample?: Sample | undefined; drawn?: Sample | undefined }
const sideLabel = { left: '左膝', right: '右膝' };
const empty = {before:null, after:null};
const message = (e: unknown) => e instanceof Error ? e.message : '影片無法處理，請換片再試。';

function closestObservation(report: Report[Role], phase: number) {
  return report.samples.reduce((best, s) =>
    Math.abs(s.alignedTime - phase) < Math.abs(best.alignedTime - phase) ? s : best);
}

export function VideoPairCompare({ renderResults, visible, liveKeep }: { visible: boolean; renderResults: (report: Report) => ReactNode; liveKeep: LiveKeep }) {
  const recordings = useSyncExternalStore(liveKeep.subscribe, liveKeep.getRecordings, liveKeep.getRecordings);
  const availableRecordings = recordings.filter(r => r.status === 'done' && r.raw && r.endedAt !== null &&
    r.endedAt - r.startedAt <= MAX_DURATION_SECONDS * 1000);
  const beforeVideo = useRef<HTMLVideoElement>(null), afterVideo = useRef<HTMLVideoElement>(null);
  const scrubControls = useRef<HTMLDivElement>(null);
  const focusReview = useRef(false);
  const urls = useRef<Pair<string | null>>({ ...empty });
  const running = useRef<AbortController | null>(null), seeking = useRef<AbortController | null>(null);
  const [clips, setClips] = useState<Pair<Clip | null>>(empty);
  const [sessions, setSessions] = useState<Pair<Session> | null>(null);
  const [viewed, setViewed] = useState<Pair<ViewedFrame> | null>(null);
  const [readyPhase, setReadyPhase] = useState<number | null>(null);
  const [errors, setErrors] = useState<Pair<string>>({ before:'', after:'' });
  const [workError, setWorkError] = useState('');
  const [phase, setPhase] = useState(0);
  const [livePhase, setLivePhase] = useState(0);
  const livePhaseRef = useRef(0);
  const speedRef = useRef<ReviewSpeed>(0.5);
  const [speed, setSpeed] = useState<ReviewSpeed>(0.5);
  const [showLines, setShowLines] = useState(true);
  const [playing, setPlaying] = useState(false);
  const [seekError, setSeekError] = useState('');
  const [playbackError, setPlaybackError] = useState(false);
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

  useEffect(() => {
    if (visible) return;
    setPlaying(false);
    setViewed(null);
    setReadyPhase(null);
    if (running.current) {
      running.current.abort();
      setCancelled(true);
    }
  }, [visible]);

  function choose(role: Role, file?: File, recordingId: string | null = null) {
    if (!file || running.current) return;
    seeking.current?.abort();
    if (urls.current[role]) URL.revokeObjectURL(urls.current[role]!);
    urls.current[role] = null;
    setSessions(null); setReps({before:1,after:1}); setViewed(null); setPhase(0); setPlaying(false); setWorkError(''); setSeekError(''); setPlaybackError(false); setCancelled(false);setElapsed(null);
    try {
      checkFile(file);
      const url = URL.createObjectURL(file);
      urls.current[role] = url;
      setClips(p => ({ ...p, [role]: { file, url, recordingId } }));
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
    setSessions(null); setReps({before:1,after:1}); setViewed(null); setPhase(0); setPlaying(false); setWorkError(''); setSeekError(''); setPlaybackError(false); setCancelled(false);setElapsed(null);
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
    if (!sessions) return { series: null, error: '', details: [] as readonly string[], otherSide: null };
    const selection = (session: Session) => {
      const data = adaptSession(session);
      return { data, interval:extent(data), origin:'本機影片分析' };
    };
    const before = selection(sessions.before), after = selection(sessions.after);
    const revision = document.querySelector<HTMLMetaElement>('meta[name="build-revision"]')?.content;
    const seriesFor = (selected: AnatomicalSide) => compareSquatSeries(before, after, metricKey('knee', selected), revision);
    try {
      return { series: seriesFor(side), error: '', details: [] as readonly string[], otherSide: null };
    } catch (e) {
      const details = e instanceof AlignmentError ? e.details : [];
      // Engineers can read the same list in the browser console when a field test fails.
      if (details.length) console.info('[auto-squat] excluded segments', details);
      const otherSide: AnatomicalSide = side === 'left' ? 'right' : 'left';
      try { seriesFor(otherSide); }
      catch { return { series: null, error: message(e), details, otherSide: null }; }
      return { series: null, error: message(e), details, otherSide };
    }
  },[sessions,side]);

  const report = useMemo(() => result.series?.reportFor(reps.before,reps.after) ?? null,[result.series,reps]);
  const { otherSide } = result;
  useEffect(() => {
    if (!visible || !report || !focusReview.current) return;
    focusReview.current = false;
    scrubControls.current?.focus();
  }, [report, visible]);
  const set = report?.squatSet;
  const observations = useMemo(() => sessions ? {
    before:new Map(sessions.before.samples.map(s=>[s.sourceTimeMs,s])),
    after:new Map(sessions.after.samples.map(s=>[s.sourceTimeMs,s])),
  } : null,[sessions]);

  const timelines = useMemo(() => {
    if (!sessions) return null;
    const build = (s: Session) => new Map(frontalTimeline(s.samples, s.metadata.sourceWidthPx,
      s.metadata.sourceHeightPx).map(f=>[f.sampleIndex,f]));
    return {before:build(sessions.before),after:build(sessions.after)};
  },[sessions]);
  const playbackSamples = useMemo(() => {
    if (!report || !observations) return null;
    const pick = (role: Role) => report[role].samples.flatMap(m=>{
      const sample = observations[role].get(m.sourceTimeMs);
      return sample ? [sample] : [];
    });
    return {before:pick('before'),after:pick('after')};
  },[report,observations]);
  const renderedResults = useMemo(()=>report ? renderResults(report) : null,[report,renderResults]);
  const shownPhase = playing ? livePhase : phase;

  useEffect(() => {
    if (!visible || !report || !observations || !playbackSamples || !sessions) return;
    const ctl = new AbortController(); seeking.current = ctl;
    const { signal } = ctl;
    const videos = { before:beforeVideo.current!, after:afterVideo.current! };
    let raf = 0, previous = -Infinity, pending = 0;
    const frameIds: Pair<number> = {before:0,after:0};
    const presented: Pair<number> = {before:NaN,after:NaN};
    const sampleAt = (role: Role, p: number) => closestObservation(report[role],p);
    const target = (role: Role, p: number) => {
      const mark = sampleAt(role,p);
      return (mark.requestedTimeMs ?? mark.sourceTimeMs)/1000;
    };
    const drawProgress = (p: number) => {
      livePhaseRef.current = p;
      setLivePhase(p);
    };
    const stop = (p: number) => { setPhase(p); setPlaying(false); };
    function watch(role: Role) {
      const v = videos[role];
      frameIds[role] = v.requestVideoFrameCallback((_now, data)=>{
        if (signal.aborted) return;
        if (!v.seeking) presented[role] = data.mediaTime * 1000;
        watch(role);
      });
    }
    async function position(p: number) {
      for (const r of roles) videos[r].pause();
      const jump = async (role: Role): Promise<ViewedFrame> => {
        const mark = sampleAt(role,p);
        const frame = await seekFrame(videos[role],target(role,p),signal);
        const measured = observations![role].get(mark.sourceTimeMs);
        const same = Math.abs(frame.sourceTimeMs-mark.sourceTimeMs)<=2;
        if (same) {
          const sample = measured?.tracking.accepted && (!measured.review || measured.review.label === 'correct-target') ? measured : undefined;
          return {sample};
        }
        // A paused decoder can show an adjacent presentation frame or report a seek-position estimate.
        // Reuse bounded playback drawing at the resolved time, not stale landmarks from the requested mark.
        // Measurements and exports still use the recorded observations, not this optional drawing.
        return playbackPose(playbackSamples![role],frame.sourceTimeMs,sessions![role].samplingHz);
      };
      const [before,after] = await Promise.all([jump('before'),jump('after')]);
      signal.throwIfAborted();
      setViewed({before,after});
      setReadyPhase(p);
    }
    async function segment(from: number, to: number) {
      signal.throwIfAborted();
      const start = {before:videos.before.currentTime,after:videos.after.currentTime};
      const end = {before:target('before',to),after:target('after',to)};
      const clock = phaseClock(start,end);
      if (!clock.duration) return;
      const resume = (role: Role) => videos[role].play();
      let appliedSpeed: ReviewSpeed | undefined;
      const updateSpeed = () => {
        if (speedRef.current === appliedSpeed) return;
        appliedSpeed = speedRef.current;
        const factor = reviewRateFactor(clock.duration,appliedSpeed,(to-from)/50);
        for (const r of roles) {
          // A zero length means this side is already at the next anchor.
          if (clock.rates[r]) videos[r].playbackRate = Math.max(.0625,clock.rates[r]*factor);
        }
      };
      updateSpeed();
      await Promise.all(roles.map(role=>clock.rates[role] ? resume(role) : undefined));
      signal.throwIfAborted();
      await new Promise<void>((resolve,reject)=>{
        const abort = () => reject(signal.reason);
        signal.addEventListener('abort',abort,{once:true});
        let lastMovement = performance.now(), lastFraction = -1;
        const tick = (now: number) => {
          updateSpeed();
          const fraction = {before:clock.progress('before',videos.before.currentTime),after:clock.progress('after',videos.after.currentTime)};
          const slowest = Math.min(fraction.before,fraction.after);
          if (slowest > lastFraction) { lastMovement = now; lastFraction = slowest; }
          for (const r of roles) {
            // If one decoder lags, let it catch up without seeking on every render.
            const other = r === 'before' ? 'after' : 'before';
            const v = videos[r];
            if (fraction[r] >= 1 || fraction[r]-fraction[other] > .12) v.pause();
            else if (v.paused && fraction[r]-fraction[other] < .05) void resume(r).catch(reject);
          }
          if (now-previous>=33) {
            previous = now;
            drawProgress(Math.min(to-1,Math.round(from+(to-from)*slowest)));
            const draw = (r: Role) => playbackPose(playbackSamples![r],presented[r],sessions![r].samplingHz);
            setViewed({before:draw('before'),after:draw('after')});
          }
          if (slowest >= 1 || now-lastMovement > 3000 || roles.some(r=>videos[r].error)) {
            signal.removeEventListener('abort',abort);
            if (slowest>=1) resolve(); else reject(new Error('playback-stalled'));
            return;
          }
          raf = requestAnimationFrame(tick);
        };
        raf = requestAnimationFrame(tick);
      });
    }
    setSeekError('');
    if (!playing) {
      // Coalesce slider events so the decoder sees the final requested position, not every pointer event.
      pending = window.setTimeout(()=>{
        setViewed(null);
        void position(phase).catch(()=>{if (!signal.aborted) setSeekError('無法定位這個影格，請拖到附近再試。');});
      },65);
    } else {
      const first = phase >= 100 ? 0 : phase;
      drawProgress(first);
      void (async ()=>{
        if (phase >= 100) await position(0);
        for (const r of roles) watch(r);
        if (first < 50) { await segment(first,50); await position(50); drawProgress(50); }
        await segment(Math.max(first,50),100);
        signal.throwIfAborted();
        stop(100);
      })().catch(()=>{
        if (!signal.aborted) {
          // Keep the comparison usable if the device cannot play both streams continuously.
          for (const r of roles) videos[r].pause();
          cancelAnimationFrame(raf);
          setPlaybackError(true);
          setPlaying(false);
        }
      });
    }
    const onVisibility = () => { if (document.hidden && playing) stop(livePhaseRef.current); };
    document.addEventListener('visibilitychange',onVisibility);
    return ()=>{
      ctl.abort(); clearTimeout(pending); cancelAnimationFrame(raf);
      document.removeEventListener('visibilitychange',onVisibility);
      for (const r of roles) {
        if (frameIds[r]) videos[r].cancelVideoFrameCallback(frameIds[r]);
        videos[r].pause(); videos[r].playbackRate = 1;
      }
    };
  },[report,observations,playbackSamples,sessions,phase,visible,playing]);

  const postureFor = (r: Role) => {
    const index = viewed?.[r].sample?.sampleIndex;
    return index === undefined ? undefined : timelines?.[r].get(index);
  };
  const views = [...new Set(roles.map(postureFor).filter(linesDrawn).map(f=>f!.view))];
  const changeText = (deg: number | null) => deg === null ? '無法估計' :
    Math.abs(deg) < .05 ? '兩次接近' : `後測${deg>0?'多':'少'} ${Math.abs(deg).toFixed(1)}°`;
  function chooseSide(next: AnatomicalSide) {
    setViewed(null); setReadyPhase(null); setPhase(0); setPlaying(false);
    setReps({before:1,after:1}); setSide(next);
  }

  if (!visible) return null;
  return <>
    <section className="pair-workflow" aria-labelledby="pair-title">
      <h2 id="pair-title">比較兩次深蹲</h2>
      <p className="muted small">同一人、同一側面角度，前後各錄一組深蹲。</p>
      <PairReviewWindow ready={!!report} visible={visible}>
      {report && <div className="pair-scrub" role="group" aria-label="共同播放控制" ref={scrubControls} tabIndex={-1}>
        <label className="pair-scrub-range">動作進度 <output>{shownPhase}%</output>
          <input aria-label="共同動作進度" type="range" min={0} max={100} step={1} value={shownPhase} onChange={e=>{setPlaying(false);setPhase(Number(e.currentTarget.value));}}/>
        </label>
        <div className="compare-actions">
          <button className="primary" disabled={!playing && (!viewed || readyPhase!==phase || !!seekError)} onClick={()=>{
            if (playing) { setPhase(livePhaseRef.current); setPlaying(false); }
            else { setPlaybackError(false); setLivePhase(phase>=100?0:phase); setPlaying(true); }
          }}>{playing?'暫停對照':'播放對照'}</button>
          <label className="pair-speed">對照速度<select aria-label="對照速度" value={speed} onChange={e=>{
            const next = Number(e.currentTarget.value) as ReviewSpeed;
            speedRef.current = next; setSpeed(next);
          }}><option value="0.25">0.25× 極慢</option><option value="0.5">0.5× 慢速</option><option value="1">1× 一般</option></select></label>
          {[[0,'開始下蹲'],[50,'膝彎最深'],[100,'站回']].map(([p,name])=>
            <button key={p} aria-pressed={shownPhase===p} onClick={()=>{setPlaying(false);setPhase(Number(p));}}>{name}</button>)}
          <label><input type="checkbox" checked={showLines} onChange={e=>setShowLines(e.currentTarget.checked)}/> 顯示姿勢標線</label>
        </div>
        {seekError && <p role="alert">{seekError}</p>}
        {playbackError && <p role="status">影片暫時播不動，請用進度條或三個動作按鈕對照。</p>}
      </div>}
      <div className="compare-pair">{roles.map(role => {
        const clip = clips[role], session = sessions?.[role], frame = report ? viewed?.[role] : undefined;
        // Drawn poses may be smoothed for playback. A displayed measurement always comes from the saved sample.
        const reviewedSample = !playing && readyPhase === phase && !seekError ? frame?.sample : undefined;
        const knee = reviewedSample?.[side];
        const posture = postureFor(role);
        const width = session?.metadata.sourceWidthPx ?? 640, height = session?.metadata.sourceHeightPx ?? 360;
        const aspect = session ? width/height : clip?.aspect ?? 16/9;
        return <fieldset className={'pair-slot '+role} key={role}>
          <legend>{label[role]} <span>{role === 'before' ? '指導前' : '指導後'}</span></legend>
          <div className={'pair-stage'+(aspect < 1?' pair-stage-portrait':'')} style={{ '--pair-aspect': aspect } as CSSProperties}>
            <video ref={role === 'before' ? beforeVideo : afterVideo} src={clip?.url} preload="auto" playsInline muted
              onLoadedMetadata={e=>{
                const {videoWidth,videoHeight} = e.currentTarget;
                if (clip && videoWidth && videoHeight) setClips(prev=>{
                  const current = prev[role], ratio = videoWidth/videoHeight;
                  return current?.url === clip.url && current.aspect!==ratio ? {...prev,[role]:{...current,aspect:ratio}} : prev;
                });
              }}
              disablePictureInPicture aria-label={label[role]+'影片預覽'} hidden={!clip} />
            {!clip && <p>尚未選擇{label[role]}影片</p>}
            {session && <Overlay sample={frame?.drawn ?? frame?.sample} width={width} height={height} side="both" muted={showLines && linesDrawn(posture)} />}
            {session && showLines && <FrontalOverlay sample={frame?.drawn ?? frame?.sample} frame={posture} width={width} height={height}/>}
          </div>
          {report && <p className="pair-frame-reading small"><span>{sideLabel[side]} 2D 內角</span>
            <output aria-label={label[role]+'目前取樣角度'} title={reviewedSample ? `來源取樣 ${(reviewedSample.sourceTimeMs / 1000).toFixed(3)} 秒` : undefined}>
              {playing ? '暫停查看' : readyPhase !== phase || seekError ? '—' : knee?.valid ? `${knee.rawAngleDeg.toFixed(1)}°` : '停判'}
            </output>
          </p>}
          <div className="pair-sources">
            <label>本頁錄影<select aria-label={label[role]+'本頁錄影'} value={clip?.recordingId ?? ''}
              disabled={!!progress || !availableRecordings.length} onChange={e => {
                const entry = availableRecordings.find(r => r.id === e.currentTarget.value);
                if (entry?.raw) choose(role, recordingFile(entry.raw, entry.startedAt), entry.id);
              }}>
              <option value="" disabled>{availableRecordings.length ? '選擇鏡頭錄影' : recordings.some(r => r.status !== 'done') ? '影片處理中…' : '無可選錄影'}</option>
              {clip?.recordingId && !availableRecordings.some(r => r.id === clip.recordingId) &&
                <option disabled value={clip.recordingId}>已選取的錄影</option>}
              {availableRecordings.map(r => <option key={r.id} value={r.id} disabled={r.id === clips[role === 'before' ? 'after' : 'before']?.recordingId}>
                {new Date(r.startedAt).toLocaleTimeString('zh-TW', { hour12: false })} · {durationLabel((r.endedAt! - r.startedAt) / 1000)}
              </option>)}
            </select></label>
            <label className="file-pick"><span className="file-btn">選擇本機檔案</span>
              <input type="file" aria-label={label[role]+'影片'} accept={VIDEO_ACCEPT} disabled={!!progress} onChange={e=>{
                const f = e.currentTarget.files?.[0]; e.currentTarget.value = ''; choose(role,f);
              }} />
            </label>
          </div>
          {clip && !clip.recordingId && <p className="compare-source" title={clip.file.name}>{clip.file.name}</p>}
          {errors[role] && <p role="alert" className="error">{errors[role]}</p>}
          {set && <label className="rep-picker">{label[role]}有 {set[role].repetitions.length} 次可比較
            <select aria-label={label[role]+'查看哪一次'} value={reps[role]} onChange={e=>{
              const index = Number(e.currentTarget.value);
              setPlaying(false);setViewed(null);setPhase(0);setReps(prev=>({...prev,[role]:index}));
            }}>{set[role].repetitions.map(rep=><option key={rep.index} value={rep.index}>第 {rep.index} 次</option>)}</select>
          </label>}
          {!playing && readyPhase === phase && frame && !frame.sample && <p className="small">此影格沒有可對應的骨架</p>}
        </fieldset>;
      })}</div>
      <div className="compare-actions pair-primary">
        {progress ? <button className="secondary" onClick={()=>{running.current?.abort(); setCancelled(true);}}>取消分析</button> :
          <button className="primary" disabled={!clips.before || !clips.after} onClick={()=>void start()}>{sessions?'重新分析':'分析並比較'}</button>}
        <label>比較哪一側膝蓋<select aria-label="比較哪一側膝蓋" value={side} disabled={!!progress}
          onChange={e=>chooseSide(e.currentTarget.value as AnatomicalSide)}><option value="left">身體左側</option><option value="right">身體右側</option></select></label>
      </div>
      {progress && <AnalysisProgress phase={progress.detail} done={progress.done} total={progress.total}
        next={progress.detail.startsWith('前測：') ? '前測完成後還要分析後測。' : ''}/>}
      {elapsed !== null && <p className="small muted">本次處理兩支影片共用時 {durationLabel(elapsed)}。</p>}
      {cancelled && !progress && <p role="status">已取消。影片仍在，可重新分析。</p>}
      {workError && <p role="alert" className="error">{workError}</p>}
      {result.error && <div>
        <p role="alert" className="error">{sideLabel[side]}無法自動比較。{result.error}</p>
        {!!result.details.length && <details className="fold excluded-list" open>
          <summary>哪些片段被排除、為什麼</summary>
          <ul>{result.details.map(line => <li key={line}>{line}</li>)}</ul>
        </details>}
        {otherSide ? <button className="secondary" onClick={()=>{focusReview.current = true; chooseSide(otherSide);}}>
          切換比較{sideLabel[otherSide]}
        </button> : <p className="small muted">可更換影片，或到「進階」手動選擇已量測的區間。</p>}
      </div>}
      {report && <div className="pair-notes">
        {!playing && !viewed && !seekError && <p className="small">正在對照影格…</p>}
        {showLines && views.map(view=><FrontalLegend key={view} view={view}/>)}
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
        <p className="compare-warning">略過無法確認完整週期的片段：前測 {set.before.skippedSegments} 段、後測 {set.after.skippedSegments} 段。</p>}
      {!!(set.before.excluded.length || set.after.excluded.length) && <details className="fold excluded-list">
        <summary>沒有算進去的片段（{set.before.excluded.length + set.after.excluded.length} 段）</summary>
        <ul>{roles.flatMap(role => describeExclusions(set[role].excluded).map(line =>
          <li key={role + line}>{label[role]} {line}</li>))}</ul>
      </details>}
      <p className="small muted">下方曲線與區間數字只看選中的前測第 {set.selected.before} 次、後測第 {set.selected.after} 次。2D 估計差異不代表治療效果。</p>
    </section>{renderedResults}</>}
    <details className="fold"><summary>使用說明</summary>
      <p>在即時鏡頭開啟錄影，完成一組深蹲後按「停止」。前後各錄一支影片，再用「本頁錄影」選取原片。每次蹲完先回到站姿，可直接接下一次。</p>
      <p>可選擇本頁暫存、最長 {MAX_DURATION_SECONDS / 60} 分鐘的原始錄影。關閉或重新整理分頁前請先下載要保留的影片。</p>
      <p>兩支影片以動作階段對齊。暫停時顯示分析取樣的 2D 膝內角，彎得越深角度越小。即時鏡頭顯示的是膝彎曲角。骨架會用鄰近影格平滑顯示，角度與匯出使用原取樣。</p>
    </details>
  </>;
}
