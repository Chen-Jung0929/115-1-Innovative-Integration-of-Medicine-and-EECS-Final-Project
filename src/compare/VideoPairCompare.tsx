import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties, type ReactNode } from 'react';
import type { Sample, Session } from '../domain/analysis';
import { MAX_DURATION_SECONDS, samplingHzFrom } from '../domain/analysis';
import type { AnatomicalSide } from '../domain/measurement';
import { fullFrameSelection } from '../input/singleSubject';
import { availableForComparison, type VideoSources } from './useVideoSources';
import { loadVideo, seekFrame, VIDEO_ACCEPT } from '../input/video';
import { analyze } from '../motion/analyze';
import { sha256File } from '../motion/compare';
import { modelBytes } from '../pose/mediapipe';
import { cancelHeavyPreload, joinHeavyPreload, preloadStatus, startHeavyPreload, subscribePreload } from '../pose/heavyPreload';
import { heavyCapacity, WorkerUnavailable, type WorkerMode } from '../pose/sequential';
import { preparePoseRuntime } from '../pose/workerRuntime';
import { replayTimeMs } from '../motion/series';
import { reusableSession, runPair, type PairCache } from './runPair';
import { AnalysisProgress } from '../app/AnalysisProgress';
import type { LiveKeep } from '../app/LivePanel';
import { durationLabel } from '../app/analysisTiming';
import { PairReviewWindow } from './PairReviewWindow';
import { obliqueLines } from '../motion/liveLines';
import { AngleWords } from '../visualization/AngleWords';
import { AnglePicker } from '../visualization/AnglePicker';
import { anglesFor } from '../visualization/pictureAngles';
import { BodyReferenceOverlay } from '../visualization/BodyReferenceOverlay';
import { OverlayWords, type WordBoard } from '../visualization/OverlayWords';
import { FrontalOverlay, linesDrawn } from '../visualization/FrontalOverlay';
import { LineLegend } from '../visualization/LineLegend';
import { CueLines } from '../visualization/CueLines';
import { canDrawPelvis, PelvisOverlay, pelvisPointsForFrame, pelvisViewForClip } from '../visualization/PelvisOverlay';
import { StatusPill, uploadPill, type Pill } from '../visualization/StatusPill';
import { trunkNumberHot } from '../motion/shownAngles';
import { frontalTimeline, wholeClipView } from '../motion/frontalTimeline';
import { sampleWithFootHold } from '../motion/footHold';
import { angleModelVariant, loadAngleStudent, pelvisModelVariant, usePelvisStudent } from '../app/studentAsset';
import { SOURCE_SUFFIX } from '../app/flexionDisplay';
import { showDegrees, trackingNotices } from '../app/plain';
import type { AngleStudentModel } from '../biomechanics/angleStudent';
import { phaseClock, playbackPose, playbackRoles as roles, reviewRateFactor, type ReviewSpeed } from './pairPlayback';
import { Overlay } from '../visualization/Overlay';
import { AlignmentError, type Role } from './alignment';
import { describeExclusions } from './autoSquat';
import { compareSquatSeries, extent, incompleteText, SQUAT_ALIGNMENT_LABEL, type Report } from './report';
import { comparedSource, matchFlexion, VIEW_NAME, viewWarning } from './flexion';
import { bottomRows, otherAngles } from './otherAngles';
import { adaptSession, joints, metricKey } from './session';

const label = { before: '前測', after: '後測' };
type Pair<T> = Record<Role, T>;
/** `rejected`: measured but not trusted; only the label uses it, to say why. */
interface ViewedFrame { sample?: Sample | undefined; drawn?: Sample | undefined; rejected?: Sample | undefined }
const sideLabel = { left: '左膝', right: '右膝' };
/** The change is taken from the shown numbers, so that the row adds up. */
const tenth = (v: number) => Math.round(v * 10) / 10;
const tenths = (v: number | null, signed = false) => v === null ? 'N/A' : `${signed && v >= .05 ? '+' : ''}${(Math.round(v * 10) / 10 || 0).toFixed(1)}°`.replace('-', '−');
const message = (e: unknown) => e instanceof Error ? e.message : '影片無法處理，請換片再試。';

function closestObservation(report: Report[Role], phase: number) {
  return report.samples.reduce((best, s) =>
    Math.abs(s.alignedTime - phase) < Math.abs(best.alignedTime - phase) ? s : best);
}

function HeavyPreload() {
  const state = useSyncExternalStore(subscribePreload, preloadStatus);
  const loading = typeof state === 'object';
  // Keep rapid byte updates separate from screen reader status announcements.
  return <div className="compare-actions heavy-preload" data-loading={loading}>
    <span className="muted small" role="status">{state === 'ready' ? 'Heavy 已載入' :
      state === 'failed' ? 'Heavy 預載失敗' : loading ? '正在預載 Heavy' : ''}</span>
    {loading && <span className="muted small" title={state.detail}>{state.amount || '準備中'}</span>}
    {state !== 'ready' && <button type="button" className="secondary small"
      title={loading ? '停止下載' : '先下載模型，錄影或選片時可繼續載入'}
      onClick={loading ? cancelHeavyPreload : startHeavyPreload}>
      {loading ? '取消預載' : state === 'failed' ? '重試預載' : '預載 Heavy'}
    </button>}
  </div>;
}

export function VideoPairCompare({ renderResults, visible, liveKeep, sources, onRecord }: {
  visible: boolean;
  renderResults: (report: Report) => ReactNode;
  liveKeep: LiveKeep;
  sources: VideoSources;
  onRecord: (role: Role) => void;
}) {
  const { clips, errors, choose, assign, setAspect } = sources;
  const recordings = useSyncExternalStore(liveKeep.subscribe, liveKeep.getRecordings, liveKeep.getRecordings);
  const availableRecordings = recordings.filter(availableForComparison);
  const processing = recordings.some(r => r.status !== 'done');
  const beforeVideo = useRef<HTMLVideoElement>(null), afterVideo = useRef<HTMLVideoElement>(null);
  const scrubControls = useRef<HTMLDivElement>(null);
  const focusReview = useRef(false);
  const running = useRef<AbortController | null>(null), seeking = useRef<AbortController | null>(null);
  const [sessions, setSessions] = useState<Pair<Session> | null>(null);
  const [angleModel, setAngleModel] = useState<AngleStudentModel | null>(null);
  const cache = useRef<PairCache>({});
  const [reused, setReused] = useState<Role | null>(null);
  const [viewed, setViewed] = useState<Pair<ViewedFrame> | null>(null);
  const [readyPhase, setReadyPhase] = useState<number | null>(null);
  const [workError, setWorkError] = useState('');
  const [phase, setPhase] = useState(0);
  const [livePhase, setLivePhase] = useState(0);
  const livePhaseRef = useRef(0);
  const speedRef = useRef<ReviewSpeed>(0.5);
  const [speed, setSpeed] = useState<ReviewSpeed>(0.5);
  const [showLines, setShowLines] = useState(true);
  const [lineNames, setLineNames] = useState(false);
  const [wordBoards] = useState<Pair<WordBoard>>(() => ({ before: new Map(), after: new Map() }));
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
    cancelHeavyPreload();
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

  // A camera shortcut can replace a source while this screen is inactive. Never show
  // the previous pair's measurements, playback or downloads over either new source.
  useLayoutEffect(() => {
    running.current?.abort();
    seeking.current?.abort();
    for (const role of roles) if (cache.current[role]?.file !== clips[role]?.file) delete cache.current[role];
    setReused(null);
    setSessions(null); setReps({ before: 1, after: 1 });
    setViewed(null); setPhase(0); setReadyPhase(null); setPlaying(false);
    setWorkError(''); setSeekError(''); setPlaybackError(false); setCancelled(false); setElapsed(null);
  }, [clips.before?.url, clips.after?.url]);

  async function start() {
    const { before, after } = clips;
    if (!before || !after || running.current) return;
    const ctl = new AbortController();
    running.current = ctl;
    const { signal } = ctl;
    const started = performance.now();
    seeking.current?.abort();
    if (sessions) cache.current = {}; // Explicit 重新分析 always runs both originals.
    setReused(null);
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
      const showDownload = (detail: string) => {
        if (!signal.aborted) setProgress({ detail, done: 0, total: 0 });
      };
      await joinHeavyPreload(signal, showDownload);
      if (heavyCapacity()) void preparePoseRuntime(signal);
      // A small same-origin file. Without it the pair falls back to the 3D estimate, as on the upload page.
      const weights = loadAngleStudent('heavy').catch(() => null);
      // Both analyses use exactly the same downloaded/local built-in model bytes.
      const asset = await modelBytes(null, signal, true, 'heavy', showDownload);
      signal.throwIfAborted();
      const hz = samplingHzFrom(location.search);
      const hashes = { before:beforeHash, after:afterHash };
      const reuse: Partial<Pair<Session>> = {};
      for (const role of roles) {
        const saved = reusableSession(cache.current[role], picked[role].file, hashes[role], asset.hash, hz);
        if (saved) reuse[role] = saved;
      }
      const capacity = heavyCapacity(asset.hash);
      const parallel = capacity === 2 && roles.every(role => dimensions[role]!.width * dimensions[role]!.height <= 1920 * 1080);
      const planned = Math.ceil(videos.before.duration * hz) + Math.ceil(videos.after.duration * hz);
      const doneByRole = { before: 0, after: 0 };
      const run = async (role: Role, mode: WorkerMode) => {
        const { width, height } = dimensions[role]!;
        try {
          return await analyze(picked[role].url, picked[role].file.name, null, true, fullFrameSelection(width,height), signal,
            (done,total,detail)=> {
              if (signal.aborted) return;
              if (mode !== 'auto') {
                if (total) doneByRole[role] = done;
                setProgress({ detail:'正在分析前測與後測',done:doneByRole.before+doneByRole.after,total:planned });
              } else setProgress({ detail:label[role]+'：'+detail,done,total });
            },
            {asset,sourceSha256:hashes[role],samplingHz:hz,sourceFile:picked[role].file,workerMode:mode});
        } catch (e) {
          if (e instanceof WorkerUnavailable) throw e;
          throw new Error(label[role] + '：' + message(e));
        }
      };
      const {before:a, after:b} = await runPair(run, parallel, signal, reuse);
      signal.throwIfAborted();
      const fitting = await Promise.race([weights, new Promise<null>(done => setTimeout(done, 5000, null))]);
      signal.throwIfAborted();
      setAngleModel(fitting);
      cache.current = {before:{file:before.file,session:a},after:{file:after.file,session:b}};
      setReused(reuse.before ? 'before' : reuse.after ? 'after' : null);
      setSessions({ before:a, after:b });
      setElapsed((performance.now()-started)/1000);
    } catch (e) { if (!signal.aborted) { ctl.abort(); setWorkError(message(e)); } }
    finally { if (running.current === ctl) { running.current = null; setProgress(null); } }
  }

  const inputs = useMemo(() => {
    if (!sessions) return null;
    const selection = (session: Session) => {
      const data = { ...adaptSession(session), angleModel: angleModelVariant(session.metadata.model) === 'heavy' ? angleModel : null };
      return { data, interval:extent(data), origin:'本機影片分析' };
    };
    return { before: selection(sessions.before), after: selection(sessions.after) };
  },[sessions,angleModel]);
  const result = useMemo(() => {
    if (!inputs) return { series: null, error: '', details: [] as readonly string[], otherSide: null };
    const { before, after } = inputs;
    const revision = document.querySelector<HTMLMetaElement>('meta[name="build-revision"]')?.content;
    const seriesFor = (selected: AnatomicalSide) => compareSquatSeries(before, after, metricKey('knee', selected), revision);
    try {
      return { series: seriesFor(side), error: '', details: [] as readonly string[], otherSide: null };
    } catch (e) {
      const details = e instanceof AlignmentError ? e.details : [];
      const failedRole = e instanceof AlignmentError ? e.failedRole : undefined;
      const failedGaps = e instanceof AlignmentError ? e.sourceGaps : 0;
      // Engineers can read the same list in the browser console when a field test fails.
      if (details.length) console.info('[auto-squat] excluded segments', details);
      const otherSide: AnatomicalSide = side === 'left' ? 'right' : 'left';
      try { seriesFor(otherSide); }
      catch { return { series: null, error: message(e), details, failedRole, failedGaps, otherSide: null }; }
      return { series: null, error: message(e), details, failedRole, failedGaps, otherSide };
    }
  },[inputs,side]);

  const report = useMemo(() => result.series?.reportFor(reps.before,reps.after) ?? null,[result.series,reps]);
  const { otherSide, failedRole } = result;
  const gapCounts = roles.flatMap(role => {
    const count = result.series?.sourceGaps[role] ?? (role === failedRole ? result.failedGaps : 0);
    return count ? [label[role] + ' ' + count + ' 處'] : [];
  }).join('、');
  useEffect(() => {
    if (!visible || !report || !focusReview.current) return;
    focusReview.current = false;
    scrubControls.current?.focus();
  }, [report, visible]);
  const set = report?.squatSet;
  // The same readings as the curve, table and exports, by source time.
  const readings = useMemo(() => report && {
    before:new Map(report.before.samples.map(s=>[s.sourceTimeMs,s.valueDeg])),
    after:new Map(report.after.samples.map(s=>[s.sourceTimeMs,s.valueDeg])),
  },[report]);
  const source = report ? comparedSource(report.before.measurement) : null;
  const viewOf = (role: Role) => { const view = report?.[role].view; return view === 'unknown' ? null : view ?? null; };
  const direction = report ? viewWarning(viewOf('before'),viewOf('after'),source) : null;
  const observations = useMemo(() => sessions ? {
    before:new Map(sessions.before.samples.map(s=>[s.sourceTimeMs,s])),
    after:new Map(sessions.after.samples.map(s=>[s.sourceTimeMs,s])),
  } : null,[sessions]);

  const timelines = useMemo(() => {
    if (!sessions) return null;
    const build = (s: Session) => new Map(frontalTimeline(s.samples, s.metadata.sourceWidthPx,
      s.metadata.sourceHeightPx,undefined,undefined,undefined,angleModelVariant(s.metadata.model)!=='heavy').map(f=>[f.sampleIndex,f]));
    return {before:build(sessions.before),after:build(sessions.after)};
  },[sessions]);
  /** Oblique clips: the blue reference lines, drawn only (ADR-178). */
  const beforeView = viewOf('before'), afterView = viewOf('after');
  const oblique = useMemo(() => {
    if (!sessions) return null;
    const build = (s: Session, view: typeof beforeView) => view === 'oblique' ? obliqueLines(s.samples, s.metadata.sourceWidthPx, s.metadata.sourceHeightPx) : null;
    return { before: build(sessions.before, beforeView), after: build(sessions.after, afterView) };
  }, [sessions, beforeView, afterView]);
  /** Hip, trunk and shank of both clips, in the same source as the compared knee. */
  const others = useMemo(() => {
    if (!sessions || !inputs) return null;
    const [a, b] = matchFlexion(inputs.before.data, inputs.after.data);
    return { before: otherAngles(a, sessions.before), after: otherAngles(b, sessions.after) };
  },[sessions,inputs]);
  const bottom = useMemo(() => others && set ? bottomRows(
    { angles: others.before, view: viewOf('before'), bottoms: set.before.repetitions.map(r => r.bottomMs) },
    { angles: others.after, view: viewOf('after'), bottoms: set.after.repetitions.map(r => r.bottomMs) }, side) : [],[others,set,side]);
  const notices = useMemo(() => {
    if (!sessions) return null;
    const of = (s: Session) => trackingNotices(s.samples,'video',s.metadata.sourceWidthPx,s.metadata.sourceHeightPx);
    return { before: of(sessions.before), after: of(sessions.after) };
  },[sessions]);
  const pelvisStudent = usePelvisStudent(!!sessions, pelvisModelVariant(sessions?.before.metadata.model));
  const pelvisViews = useMemo(() => {
    if (!sessions) return null;
    const of = (s: Session) => pelvisViewForClip(s.samples, wholeClipView(s.samples,s.metadata.sourceWidthPx,s.metadata.sourceHeightPx));
    return { before: of(sessions.before), after: of(sessions.after) };
  },[sessions]);
  const lastPills = useRef<Partial<Pair<Pill | null>>>({});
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
      const sample = observations![role].get(mark.sourceTimeMs);
      return (sample ? replayTimeMs(sample) : mark.requestedTimeMs ?? mark.sourceTimeMs)/1000;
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
        await seekFrame(videos[role], target(role,p), signal, {
          expectedFrame: {
            sourceTimeMs: mark.sourceTimeMs,
            toleranceMs: mark.timeBasis === 'presentation' ? 2 : 500 / sessions![role].samplingHz,
          },
        });
        // The two decoders can deliver an earlier presentation after a jump. A pause
        // belongs to the exported mark, never to an adjacent (possibly valid) pose.
        const measured = observations![role].get(mark.sourceTimeMs);
        const sample = measured?.tracking.accepted && (!measured.review || measured.review.label === 'correct-target') ? measured : undefined;
        return {sample, rejected: sample ? undefined : measured};
      };
      const [before,after] = await Promise.all([jump('before'),jump('after')]);
      signal.throwIfAborted();
      setViewed({before,after});
      if (!playing) setReadyPhase(p);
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
            // Nothing to show until both videos have presented a frame.
            if (roles.every(r => Number.isFinite(presented[r]))) setViewed({before:draw('before'),after:draw('after')});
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

  // The slider changes before the debounced seek. Retire both old overlays
  // with their readings immediately, then publish both new frames together.
  const shownFrames = playing || (readyPhase === phase && !seekError) ? viewed : null;
  const postureFor = (r: Role) => {
    const index = shownFrames?.[r].sample?.sampleIndex;
    return index === undefined ? undefined : timelines?.[r].get(index);
  };
  const pelvisFor = (r: Role) => {
    const sample = shownFrames?.[r].drawn ?? shownFrames?.[r].sample, size = sessions?.[r].metadata;
    if (!size || !canDrawPelvis(sample, size.sourceWidthPx, size.sourceHeightPx)) return null;
    const points = pelvisPointsForFrame(sample, undefined, pelvisStudent, size.sourceWidthPx, size.sourceHeightPx, pelvisViews?.[r]);
    return points && { sample, points };
  };
  const pelvis = { before: pelvisFor('before'), after: pelvisFor('after') };
  /** The same label as on the upload page. Kept while a seek is in flight instead of flashing. */
  const pillFor = (r: Role): Pill | null => {
    if (!report || seekError) return null;
    if (!shownFrames) return lastPills.current[r] ?? null;
    const sample = shownFrames[r].sample ?? shownFrames[r].rejected;
    return uploadPill({ view: viewOf(r), frame: sample && timelines?.[r].get(sample.sampleIndex), notice: sample && notices?.[r].get(sample.sampleIndex), checks: showLines, flexion: source ?? '2d' });
  };
  const pills = { before: pillFor('before'), after: pillFor('after') };
  lastPills.current = pills;
  /** One colour key per kind of drawing on screen; view null = body lines only. */
  const legends = new Map(roles.flatMap(r => {
    const f = postureFor(r);
    if (!f?.tracked) return [];
    const view = linesDrawn(f) ? f.view : oblique?.[r] ? 'oblique' as const : null, kind = pelvis[r]?.points.kind, oldBaseline = view === 'side' ? f.sideFootAway : view === 'frontal' && f.footAway;
    return [[[view, kind, oldBaseline].join(), { view, kind, oldBaseline }] as const];
  }));
  const changeText = (deg: number | null) => deg === null ? '無法估計' :
    Math.abs(deg) < .05 ? '兩次接近' : `後測${deg>0?'多':'少'} ${Math.abs(deg).toFixed(1)}°`;
  function chooseSide(next: AnatomicalSide) {
    setViewed(null); setReadyPhase(null); setPhase(0); setPlaying(false);
    setReps({before:1,after:1}); setSide(next);
  }

  if (!visible) return null;
  const angleOffer = anglesFor(roles.map(viewOf).find(v => v === 'side' || v === 'oblique'));
  return <>
    <section className="pair-workflow" aria-labelledby="pair-title">
      <div className="card-head pair-heading">
        <h2 id="pair-title" tabIndex={-1}>比較兩次深蹲</h2>
        {!sessions && !progress && <HeavyPreload/>}
      </div>
      <p className="muted small">同一人，用同一個位置、方向和站姿拍，腳尖盡量朝前，下蹲前與站回後各留約 1 秒。
        {(clips.before?.recordingId || clips.after?.recordingId) && '原片用 Heavy 重算，有效取樣可能與即時量測不同。'}
      </p>
      {processing && <p role="status" className="small">正在儲存最新錄影…</p>}
      {!processing && recordings.length > availableRecordings.length &&
        <p className="small muted">僅列出 {MAX_DURATION_SECONDS / 60} 分鐘、500 MB 內的原片。</p>}
      <PairReviewWindow ready={!!report} visible={visible}>
      {report && <div className="pair-scrub" role="group" aria-label="共同播放控制" ref={scrubControls} tabIndex={-1}>
        <label className="pair-scrub-range">動作進度 <output>{shownPhase}%</output>
          <input aria-label="共同動作進度" type="range" min={0} max={100} step={1} value={shownPhase} onChange={e=>{setPlaying(false);setPhase(Number(e.currentTarget.value));}}/>
        </label>
        <div className="compare-actions">
          <button className="primary" disabled={!playing && !shownFrames} onClick={()=>{
            if (playing) { setPhase(livePhaseRef.current); setPlaying(false); }
            else { setPlaybackError(false); setReadyPhase(null); setLivePhase(phase>=100?0:phase); setPlaying(true); }
          }}>{playing?'暫停對照':'播放對照'}</button>
          <label className="pair-speed">播放速度<select aria-label="播放速度" value={speed} onChange={e=>{
            const next = Number(e.currentTarget.value) as ReviewSpeed;
            speedRef.current = next; setSpeed(next);
          }}><option value="0.25">0.25×</option><option value="0.5">0.5×</option><option value="1">正常</option></select></label>
          {[[0,'開始下蹲'],[50,SQUAT_ALIGNMENT_LABEL],[100,'站回']].map(([p,name])=>
            <button key={p} aria-pressed={shownPhase===p} onClick={()=>{setPlaying(false);setPhase(Number(p));}}>{name}</button>)}
          <label className="switch"><input type="checkbox" role="switch" checked={showLines} onChange={e=>setShowLines(e.currentTarget.checked)}/><span>顯示標線</span></label>
        </div>
        {seekError && <p role="alert">{seekError}</p>}
        {playbackError && <p role="status">影片暫時播不動，請用進度條或三個動作按鈕對照。</p>}
      </div>}
      {showLines && report && [...legends].map(([key,{view,kind,oldBaseline}],i)=><LineLegend key={key} view={view} checks={view !== null && view !== 'oblique'} standing={view === 'oblique'} oldBaseline={oldBaseline} pelvis={kind} names={lineNames} {...(i===0?{onNames:setLineNames}:{})}/>)}
      {showLines && report && <AnglePicker offer={angleOffer}/>}
      <div className="compare-pair">{roles.map(role => {
        const clip = clips[role], session = sessions?.[role], frame = report ? shownFrames?.[role] : undefined;
        // Drawn poses may be smoothed for playback. A displayed measurement always comes from the saved sample.
        const reviewedSample = playing ? undefined : frame?.sample;
        const bend = reviewedSample ? readings?.[role].get(reviewedSample.sourceTimeMs) ?? null : null;
        const view = viewOf(role);
        const posture = postureFor(role), now = frame?.sample && others?.[role].get(frame.sample.sourceTimeMs), other = reviewedSample && now, drawn = frame?.drawn ?? frame?.sample;
        const reading = (v: number | null | undefined) => playing ? '暫停查看' : !frame ? '—' : showDegrees(v);
        const width = session?.metadata.sourceWidthPx ?? 640, height = session?.metadata.sourceHeightPx ?? 360;
        const aspect = session ? width/height : clip?.aspect ?? 16/9;
        return <fieldset className={'pair-slot '+role} key={role}>
          <legend>{label[role]}</legend>
          <div className={'pair-stage'+(aspect < 1?' pair-stage-portrait':'')} style={{ '--pair-aspect': aspect } as CSSProperties}>
            <video ref={role === 'before' ? beforeVideo : afterVideo} src={clip?.url} preload="auto" playsInline muted
              onLoadedMetadata={e=>{
                const {videoWidth,videoHeight} = e.currentTarget;
                if (clip && videoWidth && videoHeight) setAspect(role, clip.url, videoWidth / videoHeight);
              }}
              disablePictureInPicture aria-label={label[role]+'影片預覽'} hidden={!clip} />
            {!clip && <button className="record-source" type="button" onClick={() => onRecord(role)}>
              錄製{label[role]}
            </button>}
            {session && frame && <Overlay sample={sampleWithFootHold(frame.drawn ?? frame.sample, posture?.footHold)} width={width} height={height} side="both" muted={showLines} />}
            {session && frame && showLines && <FrontalOverlay sample={sampleWithFootHold(frame.drawn ?? frame.sample, posture?.footHold)} frame={posture} width={width} height={height} board={wordBoards[role]} names={lineNames}/>}
            {/* Oblique: no posture checks, so only the body lines, like the live and upload pages. */}
            {session && frame && showLines && !linesDrawn(posture) && <BodyReferenceOverlay sample={frame.drawn ?? frame.sample} {...(oblique?.[role] && { shown: 'oblique' as const, lines: frame.sample && oblique[role]!.get(frame.sample.sampleIndex) })} width={width} height={height} board={wordBoards[role]} names={lineNames}/>}
            {session && drawn && posture && pills[role]?.tone === 'bad' && <CueLines cues={posture.cues} landmarks={(sampleWithFootHold(drawn, posture.footHold) ?? drawn).landmarks} width={width} height={height}/>}
            {session && showLines && pelvis[role] && <PelvisOverlay sample={sampleWithFootHold(pelvis[role].sample, posture?.footHold) ?? pelvis[role].sample} points={pelvis[role].points} width={width} height={height} board={wordBoards[role]} names={lineNames}/>}
            {/* Only the compared leg. Also while playing: the value is the saved sample's, as on the upload page. */}
            {session && frame && showLines && <AngleWords sample={drawn} shown={view} offer={anglesFor(view)} moving={playing} angles={{ knee: { [side]: showDegrees(frame.sample && readings?.[role].get(frame.sample.sourceTimeMs)) }, hip: { [side]: showDegrees(now?.hip[side]) }, trunk: showDegrees(now?.trunkLean), shank: now?.shank && { side: now.shank.side, text: showDegrees(now.shank.deg) } }} width={width} height={height} board={wordBoards[role]}/>}
            {session && frame && showLines && <OverlayWords board={wordBoards[role]} width={width} height={height}/>}
            {session && <StatusPill pill={pills[role]}/>}
          </div>
          {report && <p className="pair-frame-reading small"><span>{sideLabel[side]}彎曲{source && SOURCE_SUFFIX[source]}</span>
            <span className="muted">{view ? VIEW_NAME[view] : '看不出拍攝方向'}</span>
            <output aria-label={label[role]+'目前取樣角度'} title={reviewedSample ? `來源取樣 ${(reviewedSample.sourceTimeMs / 1000).toFixed(3)} 秒` : undefined}>
              {playing ? '暫停查看' : !frame ? '—' : bend !== null ? showDegrees(bend) : 'N/A'}
            </output>
          </p>}
          {report && <dl className="pair-other-readings small" aria-label={label[role]+'這一格的其他角度'}>
            <div><dt>{side === 'left' ? '左' : '右'}{joints.hip}{source && SOURCE_SUFFIX[source]}</dt><dd>{reading(other?.hip[side])}</dd></div>
            {(view === 'side' || view === 'oblique') && <div className={showLines && !playing && posture?.view === 'side' && trunkNumberHot(view, posture.cues) ? 'warn' : undefined}><dt>{joints.trunkLean}{view === 'oblique' && SOURCE_SUFFIX['3d']}</dt><dd>{reading(other?.trunkLean)}</dd></div>}
            {(view === 'side' || view === 'oblique') && <div><dt>小腿前傾{other?.shank && `（${other.shank.side === 'left' ? '左' : '右'}腳）`}</dt><dd>{reading(other?.shank?.deg)}</dd></div>}
          </dl>}
          <div className="pair-sources">
            <label>本頁錄影<select aria-label={label[role]+'本頁錄影'} value={clip?.recordingId ?? ''}
              disabled={!!progress || !availableRecordings.length} onChange={e => {
                const entry = availableRecordings.find(r => r.id === e.currentTarget.value);
                if (entry) assign(role, entry);
              }}>
              <option value="" disabled>{availableRecordings.length ? '選擇鏡頭錄影' : processing ? '影片處理中…' : '尚無可用錄影'}</option>
              {clip?.recordingId && !availableRecordings.some(r => r.id === clip.recordingId) &&
                <option disabled value={clip.recordingId}>已選取的原片 · {clip.file.name}</option>}
              {availableRecordings.map((r, i) => <option key={r.id} value={r.id} disabled={r.id === clips[role === 'before' ? 'after' : 'before']?.recordingId}>
                {i === 0 && r === recordings[0] ? '最新 · ' : ''}{new Date(r.startedAt).toLocaleTimeString('zh-TW', { hour12: false })} · {durationLabel((r.endedAt - r.startedAt) / 1000)}
              </option>)}
            </select></label>
            <label className="file-pick"><span className="file-btn">選擇本機檔案</span>
              <input type="file" aria-label={label[role]+'影片'} accept={VIDEO_ACCEPT} disabled={!!progress} onChange={e=>{
                const f = e.currentTarget.files?.[0]; e.currentTarget.value = ''; if (f) choose(role, f);
              }} />
            </label>
            {clip && <button type="button" className="clear-source" aria-label={'清除' + label[role] + '影片'}
              disabled={!!progress} onClick={() => choose(role, null)}>清除</button>}
          </div>
          {clip && !clip.recordingId && <p className="compare-source" title={clip.file.name}>{clip.file.name}</p>}
          {errors[role] && <p role="alert" className="error">{errors[role]}</p>}
          {set && <label className="rep-picker">{label[role]}有 {set[role].repetitions.length} 次可比較
            <select aria-label={label[role]+'查看哪一次'} value={reps[role]} onChange={e=>{
              const index = Number(e.currentTarget.value);
              setPlaying(false);setViewed(null);setReadyPhase(null);setPhase(0);setReps(prev=>({...prev,[role]:index}));
            }}>{set[role].repetitions.map(rep=><option key={rep.index} value={rep.index}>第 {rep.index} 次{rep.incomplete ? '（只比最彎）' : ''}</option>)}</select>
          </label>}
          {!playing && frame && !frame.sample && <p className="small">此影格沒有可對應的骨架</p>}
        </fieldset>;
      })}</div>
      <div className="compare-actions pair-primary">
        {progress ? <button className="secondary" onClick={()=>{running.current?.abort(); setCancelled(true);}}>取消分析</button> :
          <button className="primary" disabled={!clips.before || !clips.after} onClick={()=>void start()}>{sessions?'重新分析':'分析並比較'}</button>}
        <label>比較哪一邊<select aria-label="比較哪一側膝蓋" value={side} disabled={!!progress}
          onChange={e=>chooseSide(e.currentTarget.value as AnatomicalSide)}><option value="left">左邊</option><option value="right">右邊</option></select></label>
      </div>
      {progress && <AnalysisProgress phase={progress.detail} done={progress.done} total={progress.total}/>}
      {elapsed !== null && <p className="small muted">{reused
        ? `沿用${label[reused]}量測，本次用時 ${durationLabel(elapsed)}。`
        : `本次處理兩支影片共用時 ${durationLabel(elapsed)}。`}</p>}
      {cancelled && !progress && <p role="status">已取消。影片仍在，可重新分析。</p>}
      {workError && <p role="alert" className="error">{workError}</p>}
      {result.error && <div>
        <p role="alert" className="error">{sideLabel[side]}無法自動比較。{result.error}</p>
        <div className="compare-actions">
          {otherSide && <button className="secondary" onClick={()=>{focusReview.current = true; chooseSide(otherSide);}}>
            切換比較{sideLabel[otherSide]}
          </button>}
          {failedRole && <button type="button" className="secondary" onClick={() => onRecord(failedRole)}>
            重錄{label[failedRole]}
          </button>}
          {!otherSide && <span className="small muted">{failedRole
            ? '也可直接換片，另一支的量測會保留。'
            : '請換片或改用「已有量測或研究 JSON」選區間。'}</span>}
        </div>
        {!!result.details.length && <details className="fold excluded-list" open={result.details.length <= 3}>
          <summary>{gapCounts ? `原片取樣缺口 · ${gapCounts}，查看排除片段` : '哪些片段被排除、為什麼'}</summary>
          <ul>{result.details.map(line => <li key={line}>{line}</li>)}</ul>
        </details>}
      </div>}
      {report && <div className="pair-notes">
        {!playing && !shownFrames && !seekError && <p className="small">正在對照影格…</p>}
      </div>}
      </PairReviewWindow>
    </section>
    {report && set && <><section className="pair-summary" aria-label="這兩次差在哪裡">
      <h2>整組深蹲差在哪裡？</h2>
      <p>前測 {set.before.repetitions.length} 次 · 後測 {set.after.repetitions.length} 次可比較</p>
      {direction && <p className="compare-warning">{direction}</p>}
      <dl><div><dt>膝蓋最彎時（中位數）</dt><dd>{changeText(set.medianPeakFlexionChangeDeg)}</dd></div>
        <div><dt>膝蓋活動範圍（中位數）</dt><dd>{changeText(set.medianRomChangeDeg)}</dd></div></dl>
      {bottom.length > 0 && <table className="pair-bottom"><caption>蹲到底時的其他角度（整組中位數）</caption>
        <thead><tr>{['角度','前測','後測','後測 − 前測'].map(h => <th key={h} scope="col">{h}</th>)}</tr></thead>
        <tbody>{bottom.map(r => <tr key={r.key}><th scope="row">{r.key === 'hip' ? `${side === 'left' ? '左' : '右'}${joints.hip}${source ? SOURCE_SUFFIX[source] : ''}` : r.key === 'trunkLean' ? `${joints.trunkLean}${viewOf('before') === 'oblique' ? SOURCE_SUFFIX['3d'] : ''}` : '小腿前傾'}
          {r.legs && <span className="metric-note">{r.legs}</span>}</th>
          <td>{tenths(r.before)}</td><td>{tenths(r.after)}</td><td>{tenths(r.change === null ? null : tenth(r.after!) - tenth(r.before!), true)}</td></tr>)}</tbody></table>}
      {set.before.repetitions.length !== set.after.repetitions.length &&
        <p className="small">前後測次數不同。整組各取中位數。</p>}
      {roles.some(role => set[role].repetitions.some(rep => rep.incomplete)) && <p className="small">{incompleteText(set)}</p>}
      {!!(set.before.skippedSegments || set.after.skippedSegments) &&
        <p className="compare-warning">略過無法確認完整週期的片段：前測 {set.before.skippedSegments} 段、後測 {set.after.skippedSegments} 段。</p>}
      {!!(set.before.excluded.length || set.after.excluded.length) && <details className="fold excluded-list">
        <summary>未計入 {set.before.excluded.length + set.after.excluded.length} 段{gapCounts && ' · 原片取樣缺口 ' + gapCounts}</summary>
        <ul>{roles.flatMap(role => describeExclusions(set[role].excluded).map(line =>
          <li key={role + line}>{label[role]} {line}</li>))}</ul>
      </details>}
      <p className="small muted">下方顯示前測第 {set.selected.before} 次、後測第 {set.selected.after} 次。{source === 'model' ? '膝彎曲兩支都用模型估計，顯示和站直比彎了多少。'
        : source === '3d' ? '膝彎曲兩支都用 3D 估計，站直時不一定是 0°。' : '膝彎曲兩支都用畫面上的 2D 角度，站直約 0°。'}角度差異不代表療效。</p>
    </section>{renderedResults}</>}
  </>;
}
