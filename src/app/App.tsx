import { useRegressionTools } from '../validation/useRegressionTools';
import { useVideoSources } from '../compare/useVideoSources';
import type { Role } from '../compare/alignment';
import { AnalysisProgress } from './AnalysisProgress';
import { durationLabel } from './analysisTiming';
import { ComparePanel } from '../compare/ComparePanel';
import { useRecentMeasurements } from '../compare/useRecentMeasurements';
import {fullFrameSelection} from '../input/singleSubject';
import {DEFAULT_PIPELINE} from '../domain/pipeline';
import {sha256File} from '../motion/compare';
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { SAMPLING_HZ, samplingHzFrom, type Sample, type Session } from '../domain/analysis';
import { MODEL_URL, LIVE_MODEL_URL, MODEL_VERSION, MODEL_LOAD_ERROR } from '../pose/mediapipe';
import { heavyCapacity } from '../pose/sequential';
import { joinHeavyPreload } from '../pose/heavyPreload';
import { preparePoseRuntime } from '../pose/workerRuntime';
import { checkFile, loadVideo, seekFrame, observePresentedFrame, VIDEO_ACCEPT, DECODE_HELP, SEEK_POSITION_TOLERANCE_SECONDS } from '../input/video';
import { analyze } from '../motion/analyze';
import { coverage, nearestSample, replayTimeMs, reviewSample, smoothedSample } from '../motion/series';
import { flexionProxy } from '../biomechanics/knee';
import { clinicalFlexion, type FlexionJoint } from '../biomechanics/clinicalFlexion';
import type { AngleValue } from '../domain/measurement';
import { downloadFile, toCsv } from '../export/csv';
import { Overlay } from '../visualization/Overlay';
import type { SubjectSelection } from '../domain/tracking';
import { AngleChart, CHART_METRICS, MODEL_CHART_METRICS, UPRIGHT_CHART_METRICS, type ChartMetric } from '../visualization/AngleChart';
import { hipFlexionProxy } from '../biomechanics/posture';
import { Metric } from './Metric';
import { OBLIQUE_NOTE, PelvicMetric, showTiltChange, usePelvicWeights } from './PelvicTilt';
import { clampBody, pelvisAtTime, sessionPelvicTiltAsync, type BodySize, type PelvicPoint } from '../motion/pelvicTilt';
import { clipLines, obliqueLines } from '../motion/liveLines';
import { BodyReferenceOverlay, offFeet, referenceView } from '../visualization/BodyReferenceOverlay';
import { canDrawPelvis, PelvisOverlay, pelvisPointsForFrame, pelvisViewForClip } from '../visualization/PelvisOverlay';
import { angleModelVariant, loadAngleStudent, pelvisModelVariant, usePelvisStudent, type AngleModelVariant } from './studentAsset';
import type { AngleStudentModel } from '../biomechanics/angleStudent';
import { sessionModelFlexion } from '../motion/modelAngles';
import { calibrationNote, liftSession, nearLegLength, poseAt, sessionFlexion } from '../motion/world3d';
import { MANUAL_PITCH_RANGE, manualPitch, pitchLabel } from '../motion/devicePitch';
import { Skeleton3D } from '../visualization/Skeleton3D';
import { CueLines } from '../visualization/CueLines';
import { StatusPill, uploadPill } from '../visualization/StatusPill';
import { clinicalFlexionDetail, kneeToeNote, kneeToeValue, plainReason, qcStatus, reviewTimeText, showAngle, showDegrees, SIGNED_FLEXION_HELP, SIGNED_KNEE_HELP, trackingNotices, UNSIGNED_FLEXION_HELP } from './plain';
import { sampleWithFootHold } from '../motion/footHold';
import { frontalTimeline, kneeToeView, occludedSide, sagittalView, shankLean, wholeVideoView, type BaselineSource, type ViewChoice } from '../motion/frontalTimeline';
import { defaultChartMetric, flexionSource } from '../motion/primaryAngle';
import { cardAlt, cardValue, signedDeg, SOURCE_SUFFIX, ViewSourceNote, sourceNote } from './flexionDisplay';
import { flexion3D } from '../biomechanics/lift3d';
import { AngleWords, type AngleTexts } from '../visualization/AngleWords';
import { AnglePicker } from '../visualization/AnglePicker';
import { anglesFor, type AngleId } from '../visualization/pictureAngles';
import { trunkLeanFrom, trunkLeanShown, trunkNumberHot, uploadShownAngles } from '../motion/shownAngles';
import { OverlayWords, type WordBoard } from '../visualization/OverlayWords';
import { FrontalOverlay, linesDrawn } from '../visualization/FrontalOverlay';
import { GuideOverlay, heldGuides } from '../visualization/GuideOverlay';
import { LineLegend } from '../visualization/LineLegend';
import { CUE_POLICY, type Cue } from '../motion/frontalCues';
import { sessionExerciseCues } from '../motion/exerciseCues';
import { createLiveKeep, LivePanel } from './LivePanel';
import { FullPreload, PreparationHelp } from './FullPreload';
import { VideoReview } from './VideoReview';
import { VideoResultSummary } from './VideoResultSummary';
import { videoResultSummary, videoTrackingMessage } from './videoResultStatus';
import { ShootingTips } from './shootingTips';
import { ACTIVITY_LABELS, recogniseSegments, MODEL_MOVEMENTS, modelRuleAt, segmentAt, squatRuleAt, TRUNK_BENDS, type RecognisedActivity } from './activityModel';
import { ACTIVITY_MODEL } from './activityWeights';
import { clipCameraView, exerciseReadings, exerciseView } from './exerciseAngles';

/** Which readouts are shown. Squat and sit-to-stand have their own; other exercises show skeleton and knee angles. */
type VideoActivity = 'unspecified' | 'squat' | 'sit-to-stand' | 'push-up' | 'other';
/** A camera handoff can keep its reference markers without enabling exercise-specific readings. */
type ActivityChoice = 'markers' | 'auto' | 'unspecified' | RecognisedActivity;
type VideoOrigin = 'upload' | 'recording';
const clock = (ms: number) => { const t = Math.max(0, Math.round(ms / 1000)); return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`; };
const ACTIVITY_CHOICES: [ActivityChoice, string][] = [['auto', '自動辨識'], ...Object.entries(ACTIVITY_LABELS) as [RecognisedActivity, string][], ['unspecified', '不指定動作']];
const LEGS_ONLY: readonly (RecognisedActivity | null)[] = ['walking', 'lunge', 'leg-raise', 'jump-landing'];
const SCOPE_TEXT: Record<VideoActivity | 'legs', string> = {
  squat: '顯示全部角度與姿勢提示。', 'sit-to-stand': '顯示骨架、膝、髖角度與骨盆估計點。',
  'push-up': '顯示骨架、膝、髖角度與這個動作的角度。', other: '顯示骨架、膝、髖角度與這個動作的角度。', legs: '顯示骨架、標線和膝、髖角度。', unspecified: '顯示骨架、標線和角度，不指定動作。',
};
/** Curves about the posture of a body on its feet. */
/** Which readouts a recognised exercise gets: squat and sit-to-stand have their own; the rest show skeleton and knee angles. */
function recognisedView(a: RecognisedActivity | null): VideoActivity {
  return a === 'squat' || a === 'sit-to-stand' || a === 'push-up' ? a : a ? 'other' : 'unspecified';
}

// Fixed at build time. The public bundle has no research controls or runtime switch.
const regression = import.meta.env.DEV && import.meta.env.MODE === 'regression';
if (regression) void import('../validation/regression.css');
const useWorkspace = regression ? useRegressionTools : () => null;

/** A trunk further than this from the vertical on the picture, off the feet, is not squatting. */
const LYING_TRUNK_DEG = 65;
/** Which picture angle a reading of exerciseAngles.ts is. */
const ROW_ANGLE: Record<string, AngleId> = { elbow: 'elbow', arm: 'arm', 'body-line': 'body-line', 'side-lean': 'side-lean', 'trunk-forward': 'trunk' };
export function App() {
  const sourceFile=useRef<File|null>(null);
  const video = useRef<HTMLVideoElement>(null);
  const url = useRef<string | null>(null);
  const uiSeek=useRef<AbortController|null>(null);
  const task = useRef<AbortController | null>(null);
  const [info, setInfo] = useState<{ name: string; duration: number; width: number; height: number; origin: VideoOrigin } | null>(null);
  const [model, setModel] = useState<File | null>(null);
  const [analysisProfile, setAnalysisProfile] = useState<'standard' | 'fast' | 'heavy'>('standard');
  const standardHz = samplingHzFrom(globalThis.location?.search ?? '');
  const fastAnalysis = analysisProfile === 'fast';
  const samplingHz = fastAnalysis ? 5 : standardHz;
  const modelVariant = analysisProfile === 'heavy' ? 'heavy' : 'full';
  const [storedSession, setSession] = useState<Session | null>(null);
  const [stale,setStale]=useState(false);
  const [history,setHistory]=useState<Session[]>([]);
  const [busy, setBusy] = useState(false);
  const session=stale||busy?null:storedSession;
  const [loading, setLoading] = useState(false);
  const [progress, setProgress] = useState({ done: 0, total: 0, phase: '' });
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [{ timeMs, playbackEstimated }, setReviewTime] = useState({ timeMs: 0, playbackEstimated: false });
  const [seeking, setSeeking] = useState(false);
  const [side, setSide] = useState<'left' | 'right' | 'both'>('both');
  const [speed, setSpeed] = useState<number>(DEFAULT_SPEED);
  useEffect(() => { const v = video.current; if (v) { v.defaultPlaybackRate = speed; v.playbackRate = speed; } }, [speed]);
  const [selection,setSelection]=useState<SubjectSelection|null>(null);
  const [, setSampleIndex] = useState(0);
  /** The sample the slider last showed: playback passes moments without one (the end of a clip, a gap). */
  const shownIndex = useRef(0);
  const [chartMetric,setChartMetric]=useState<ChartMetric>('knee');
  const [chosenActivity, setActivity] = useState<ActivityChoice>('auto');
  /** The recording being reviewed was read with the angle model on the camera page. */
  const [liveUsedModel, setLiveUsedModel] = useState(false);
  // Only automatic review follows the classified exercise. A new live recording may include
  // unmeasured lead-in or interruptions, and a guessed label must not hide its reference points.
  const fromRecording = info?.origin === 'recording';
  const markerReview = chosenActivity === 'markers';
  const cameraView = useMemo(() => session ? clipCameraView(session.samples, session.metadata.sourceWidthPx || 1, session.metadata.sourceHeightPx || 1) : 'unknown', [session]);
  const segments = useMemo(() => session && (chosenActivity === 'auto' || chosenActivity === 'markers') ? recogniseSegments(session.samples, session.metadata.sourceWidthPx || 1, session.metadata.sourceHeightPx || 1, ACTIVITY_MODEL) : [], [session, chosenActivity]);
  const currentSegment = segmentAt(segments, timeMs);
  const recognisedNow = currentSegment?.activity ?? null;
  const shownExercise = chosenActivity === 'auto' ? recognisedNow : markerReview || chosenActivity === 'unspecified' ? null : chosenActivity;
  const activity: VideoActivity = recognisedView(shownExercise);
  const [frontalView,setFrontalView]=useState(true);
  /** Extra therapist reference lines (尚未驗證): hand–foot, trunk vs shank, knee in/out, centre of mass. */
  const [moreGuides,setMoreGuides]=useState(true);
  const [lineNames,setLineNames]=useState(false);
  const [wordBoard]=useState<WordBoard>(()=>new Map());
  const squatChecks = activity === 'squat';
  /** Per sample, not per playback position. Opened from 單片分析, a recording keeps the model the camera page read it with (ADR-171). */
  const squatAt = (t: number) => markerReview && liveUsedModel || (chosenActivity === 'auto' || markerReview ? squatRuleAt(segments, t, liveUsedModel) : squatChecks);
  /** Knee and hip from the team's angle model: the movements it learned, where it beats the 3D estimate (ADR-182). */
  const modelAt = (t: number) => squatAt(t) || (chosenActivity === 'auto' || markerReview ? modelRuleAt(segments, t, liveUsedModel) : !!shownExercise && MODEL_MOVEMENTS.includes(shownExercise));
  const bendNow = modelAt(timeMs), anyModel = !!shownExercise && MODEL_MOVEMENTS.includes(shownExercise) || liveUsedModel || segments.some(s => s.activity !== null && MODEL_MOVEMENTS.includes(s.activity));
  const exerciseAt = (t: number): RecognisedActivity | null => chosenActivity === 'auto' ? segmentAt(segments, t)?.activity ?? null : markerReview || chosenActivity === 'unspecified' ? null : chosenActivity;
  const showSquatLines = squatChecks && frontalView;
  const [baselineSource,setBaselineSource]=useState<BaselineSource>('standing-trunk');
  const [obliqueRef,setObliqueRef]=useState(false);
  const [viewChoice,setViewChoice]=useState<ViewChoice>('auto');
  /** Optional body size for the experimental pelvic tilt change (ADR-101); shared by video and camera. */
  const [body, setBody] = useState<BodySize>(() => clampBody({}));
  const [mode, setMode] = useState<'video' | 'camera' | 'compare' | 'measurements'>('video');
  const comparing = mode === 'compare' || mode === 'measurements';
  const sources = useVideoSources();
  const [captureRole, setCaptureRole] = useState<Role | null>(null);
  const showCamera = useCallback((role: Role | null) => {
    video.current?.pause();
    setCaptureRole(role);
    setMode('camera');
  }, []);
  const switchCompare = useCallback(() => {
    setMode(current => current === 'measurements' ? 'compare' : 'measurements');
  }, []);
  useEffect(() => {
    if (mode === 'camera' || mode === 'compare') {
      document.getElementById(mode === 'camera' ? 'live-title' : 'pair-title')?.focus({ preventScroll: true });
      window.scrollTo(0, 0);
    }
  }, [mode]);
  const { recent, notice: comparisonNotice, remember } = useRecentMeasurements();
  useEffect(() => { if (storedSession) remember(storedSession); }, [storedSession, remember]);
  // A recorded live segment sent to the upload view (ADR-092) is analyzed as soon as it has loaded.
  const autoRun=useRef(false);
  // Saved live segments and recordings outlive the camera page, so a trip to the upload view does not clear them.
  const [liveKeep] = useState(createLiveKeep);
  useEffect(()=>{ if(!autoRun.current||loading||busy)return; autoRun.current=false; if(info&&selection&&!error)void run(); });

  useEffect(() => {
    const v = video.current!;
    let id = 0, stopped = false;
    if (v.requestVideoFrameCallback) {
      const frame = (_: number, data: VideoFrameCallbackMetadata) => {
        if (stopped) return;
        observePresentedFrame(v,data.mediaTime);
        setReviewTime({ timeMs: data.mediaTime * 1000, playbackEstimated: false });
        setSeeking(v.seeking);
        id = v.requestVideoFrameCallback(frame);
      };
      id = v.requestVideoFrameCallback(frame);
    }
    return () => { stopped = true; if (id) v.cancelVideoFrameCallback(id); task.current?.abort(); uiSeek.current?.abort(); if (url.current) URL.revokeObjectURL(url.current); };
  }, []);

  async function choose(file: File | undefined, origin: VideoOrigin = 'upload', usedModel = false) {
    if (!file || !video.current) return;
    task.current?.abort(); uiSeek.current?.abort();
    const controller = new AbortController(); task.current = controller;
    video.current.pause();
    sourceFile.current=file; workspace?.reset();
    setActivity(origin === 'recording' ? 'markers' : 'auto');setLiveUsedModel(usedModel);setChartMetric('knee');
    if (origin === 'recording') {
      setFrontalView(true);
      // Never automatically start a research rerun because it was selected for the previous file.
      setAnalysisProfile(profile => profile === 'heavy' ? 'standard' : profile);
    }
    setSelection(null); setSession(null); setStale(false); setInfo(null); setError(''); setNotice(''); setBusy(false); setLoading(true);
    setReviewTime({ timeMs: 0, playbackEstimated: false }); setSeeking(true);
    if (url.current) URL.revokeObjectURL(url.current);
    url.current = null;
    try {
      checkFile(file); url.current = URL.createObjectURL(file);
      await loadVideo(video.current, url.current, controller.signal);
      controller.signal.throwIfAborted();
      const defaultSelection=fullFrameSelection(video.current.videoWidth,video.current.videoHeight);
      setInfo({ name: file.name, duration: video.current.duration, width: video.current.videoWidth, height: video.current.videoHeight, origin });
      setSelection(defaultSelection);
    } catch (e) {
      if (!controller.signal.aborted) { setError(message(e)); video.current.removeAttribute('src'); video.current.load(); if (url.current) URL.revokeObjectURL(url.current); url.current = null; }
    } finally { if (!controller.signal.aborted) {setLoading(false);setSeeking(false);} }
  }

  async function run() {
    if (!url.current || !info || !selection) return;
    task.current?.abort(); uiSeek.current?.abort();
    const controller = new AbortController(); task.current = controller;
    const started = performance.now();
    video.current?.pause(); setError(''); setNotice(''); setBusy(true); setProgress({ done: 0, total: 0, phase: '正在準備姿態辨識功能' }); setSampleIndex(0);
    try {
      const heavyFile = modelVariant === 'heavy' && !workspace ? sourceFile.current : null;
      if (modelVariant === 'heavy' && !model) {
        await joinHeavyPreload(controller.signal, phase => setProgress({ done:0, total:0, phase }));
        if (heavyFile && selection.correctionSource === 'controlled-single-default' && heavyCapacity()) {
          void preparePoseRuntime(controller.signal);
        }
      }
      const sourceSha256=sourceFile.current?await sha256File(sourceFile.current):undefined;controller.signal.throwIfAborted();
      const result = await analyze(url.current, info.name, model, true, structuredClone(selection), controller.signal, (done, total, phase) => {
        if (!controller.signal.aborted) setProgress({ done, total, phase });
      },{pipeline:workspace?.config ?? DEFAULT_PIPELINE,samplingHz,modelVariant,...(sourceSha256?{sourceSha256}:{}),
        ...(heavyFile ? {sourceFile:heavyFile} : {})});
      controller.signal.throwIfAborted(); if(storedSession)setHistory(h=>[...h,storedSession]);setSession({...result,analysisRevision:{...result.analysisRevision,parentSessionId:storedSession?.metadata.sessionId??null}});setStale(false);
      // Open on the most bent knee (smallest measured 2D interior angle), not on frame 0, which is often
      // standing or before the person is in view. Display only: no value changes.
      const opening = deepestKneeSample(result.samples);
      setSampleIndex(opening); shownIndex.current = opening;
      if (video.current && result.samples[opening]) video.current.currentTime = replayTimeMs(result.samples[opening]) / 1000;
      // Bring the video and readings into view (on a phone they sit a full screen below the button).
      // Wait for the result layout to settle; scroll only when the review card is not already near the top.
      setTimeout(() => {
        const title = document.getElementById('review-title'), top = title?.getBoundingClientRect().top;
        if (title && top !== undefined && (top < 0 || top > window.innerHeight * 0.35)) window.scrollTo({ top: window.scrollY + top - 12, behavior: 'smooth' });
      }, 600);
      setNotice(`分析完成；本次用時 ${durationLabel((performance.now()-started)/1000)}。`);
    } catch (e) {
      if (!controller.signal.aborted) {
        controller.abort(); // Also stop a pending runtime fetch if the model failed.
        setError(message(e));
      }
    } finally { if (task.current === controller) setBusy(false); }
  }
  function cancel() { task.current?.abort(); setBusy(false); setNotice('已取消分析，保留先前的完整結果。'); }
  async function seekPlayback(seconds:number, expectedMs?:number) {
    if(!video.current)return;
    uiSeek.current?.abort();const controller=new AbortController();uiSeek.current=controller;
    video.current.pause();setSeeking(true);
    try {
      const frame=await seekFrame(video.current,seconds,controller.signal, expectedMs === undefined ? {} :
        {expectedFrame:{sourceTimeMs:expectedMs,toleranceMs:1}});
      if (!controller.signal.aborted) setReviewTime({
        timeMs: frame.sourceTimeMs, playbackEstimated: frame.timeBasis === 'seek-position-estimate',
      });
    }
    catch(e){if(!controller.signal.aborted)setError(message(e));}
    finally{if(!controller.signal.aborted)setSeeking(false);}
  }
  function jump(index:number) {
    setSampleIndex(index); shownIndex.current = index;const sample=session?.samples[index];
    if(sample)void seekPlayback(replayTimeMs(sample)/1000, sample.decode.method === 'webcodecs' ? sample.sourceTimeMs : undefined);
  }
  const exact = session && !seeking ? reviewSample(session.samples, timeMs, playbackEstimated,
    video.current?.paused ? video.current.currentTime * 1000 : undefined, SEEK_POSITION_TOLERANCE_SECONDS * 1000) : undefined;
  // Between samples (playing or paused): show the closest analyzed frame (at most half an interval away) and say so.
  // Windows follow the session's own rate, so old 5 Hz sessions still display as before (ADR-081).
  const hz = session?.samplingHz && session.samplingHz > 0 ? session.samplingHz : SAMPLING_HZ;
  const held = !exact && session && !seeking ? nearestSample(session.samples, timeMs, nearestMs(hz)) : undefined;
  const sample = exact ?? held;
  if (sample) shownIndex.current = sample.sampleIndex;
  const workspace = useWorkspace({
    info, video, url, sourceFile, task, uiSeek, model, modelVariant, samplingHz, selection,
    session, storedSession, sample, busy, loading, seeking, timeMs, seekPlayback, setSelection,
    setSession, setHistory, setSampleIndex: index => { setSampleIndex(index); if (typeof index === 'number') shownIndex.current = index; }, setStale, setBusy, setError, setNotice, setProgress,
  });
  const selecting = workspace?.selecting ?? false;
  // Drawing only: skeleton and check lines glide between samples; every number still comes from `sample`.
  const drawn = held && session ? smoothedSample(session.samples, timeMs, held, smoothMaxGapMs(hz)) : sample;
  const lift3d = useMemo(() => session ? liftSession(session.samples, session.metadata.sourceWidthPx, session.metadata.sourceHeightPx, session.cameraPitch?.deg) : null, [session]);
  const poses3d = lift3d?.poses ?? null;
  const pose3d = poses3d && session && sample ? (held ? poseAt(session.samples, poses3d, timeMs, held, smoothMaxGapMs(hz)) : poses3d.get(sample.sampleIndex)) : undefined;
  const frontal = useMemo(() => session && info ? frontalTimeline(session.samples, info.width, info.height, baselineSource, obliqueRef, viewChoice, angleModelVariant(session.metadata.model) !== 'heavy') : [], [session, info, baselineSource, obliqueRef, viewChoice]);
  const frontalFrame = sample ? frontal.find(f => f.sampleIndex === sample.sampleIndex) : undefined;
  /** Oblique clip, not being checked as another view: the blue reference lines, drawn only (ADR-178). */
  const obliqueClip = frontal.find(f => f.clipView)?.clipView === 'oblique';
  const oblique = useMemo(() => obliqueClip && session && info ? obliqueLines(session.samples, info.width, info.height) : null, [obliqueClip, session, info]);
  const guideHold = useMemo(() => {
    if (!moreGuides || !session || !info) return null;
    const frames = new Map(frontal.map(f => [f.sampleIndex, f]));
    return heldGuides(session.samples.flatMap(s => { const frame = frames.get(s.sampleIndex); return frame ? [{ sample: sampleWithFootHold(s, frame.footHold) ?? s, frame }] : []; }), info.width, info.height);
  }, [moreGuides, session, info, frontal]);
  // ADR-152: side view, held near-foot points for drawing only (numbers other than knee-past-toe use the raw sample).
  const drawnFeet = sampleWithFootHold(drawn, frontalFrame?.footHold);
  /** ADR-113: whole-clip view decides whether the big knee/hip number is 2D (side) or the 3D skeleton (frontal/oblique). */
  // Whole clip only (never frame by frame); the manual 「檢查方式」 choice wins over the automatic view.
  const clipView = viewChoice === 'side' ? 'side' : viewChoice === 'frontal' ? 'frontal' : frontal.find(f => f.clipView)?.clipView ?? null;
  const clipHas3d = !!session?.samples.some(s => s.landmarks.some(p => p.world));
  // ADR-101: experimental pelvic tilt change from standing, side view only (display/export, not persisted).
  // Which side the body hides depends on where the camera was, not on the check the user forced, so use the auto whole-clip view.
  const farSide = useMemo(() => session ? occludedSide(session.samples, frontal.find(f => f.clipView)?.clipView ?? null) : null, [session, frontal]);
  const farLegLength = useMemo(() => nearLegLength(poses3d, farSide), [poses3d, farSide]);
  /** Not checked as a squat (ADR-180): the same lines as the live page for any movement. */
  const general = useMemo(() => !squatChecks && clipView && session && info ? clipLines(session.samples, info.width, info.height, clipView) : null, [squatChecks, clipView, session, info]);
  /** Off the feet (push-up, lying), sample by sample. Within a squat stretch only a trunk near level counts: the end of a push-up can fall in it. Nothing measured against the vertical means anything there. */
  const lyingAt = useCallback((s: Sample | undefined) => !!s?.tracking.accepted && !!info && offFeet(s.landmarks, info.width, info.height)
    && (!squatAt(s.sourceTimeMs) || (s.posture?.raw.trunkLean.rawAngleDeg ?? 0) > LYING_TRUNK_DEG),
    // squatAt is rebuilt on every render; these are what it reads.
    [info, segments, chosenActivity, markerReview, liveUsedModel]);
  const lyingNow = lyingAt(sample);
  /** Obliquely, the lean of a trunk that stays near upright is read on the picture (ADR-181). */
  const trunkViewAt = useCallback((s: Sample) => clipView === 'oblique' && !squatAt(s.sourceTimeMs) && !TRUNK_BENDS.includes(exerciseAt(s.sourceTimeMs)) ? 'side' as const : clipView,
    // squatAt and exerciseAt are rebuilt on every render; these are what they read.
    [clipView, segments, chosenActivity, markerReview, liveUsedModel]);
  const trunkView = sample ? trunkViewAt(sample) : clipView;
  const lyingClip = !!session && session.samples.some(s => s.tracking.accepted) && session.samples.every(s => !s.tracking.accepted || lyingAt(s));
  const sideIndex = useMemo(() => new Set(frontal.filter(sagittalView).map(f => f.sampleIndex)), [frontal]);
  // ADR-168: shown for an oblique view too, in orange and as reference only.
  const obliqueIndex = useMemo(() => new Set(frontal.filter(f => sagittalView(f) === 'oblique').map(f => f.sampleIndex)), [frontal]);
  const frameOblique = !!frontalFrame && sagittalView(frontalFrame) === 'oblique';
  const pelvicWeights = usePelvicWeights(sideIndex.size > 0);
  const [pelvic, setPelvic] = useState<Map<number, PelvicPoint> | null>(null);
  useEffect(() => {
    setPelvic(null);
    if (!session || !sideIndex.size || !pelvicWeights || pelvicWeights === 'error') return;
    const ctl = new AbortController();
    void sessionPelvicTiltAsync(session.samples, pelvicWeights, body, s => sideIndex.has(s.sampleIndex), ctl.signal).then(m => { if (m) setPelvic(m); });
    return () => ctl.abort();
  }, [session, sideIndex, pelvicWeights, body]);
  const frameSide = !!sample && sideIndex.has(sample.sampleIndex);
  const sourceWidth = info?.width ?? 640;
  const sourceHeight = info?.height ?? 360;
  const showReferenceLines = frontalView && !!session && !selecting;
  /** This frame is drawn from the clip's own direction; a frame that looks different keeps only its body lines. */
  const generalNow = !squatChecks && !!clipView && !!drawn?.tracking.accepted && !offFeet(drawn.landmarks, sourceWidth, sourceHeight) && referenceView(drawn.landmarks, sourceWidth, sourceHeight, oblique && 'oblique') === clipView;
  const useSquatOverlay = showSquatLines && linesDrawn(frontalFrame);
  const exerciseRows = exerciseReadings(shownExercise, sample?.landmarks, sourceWidth, sourceHeight, exerciseView(clipView, cameraView), sample?.tracking.armJump)
    // The same number as the general card below.
    .filter(row => row.id !== 'trunk-forward' || lyingNow);
  /** The marker model learned squats and sit-to-stand only; other movements get the points too (ADR-180). */
  const markersTrained = squatChecks || activity === 'sit-to-stand';
  const markerSample = showReferenceLines && canDrawPelvis(drawn, sourceWidth, sourceHeight) && (markersTrained || !offFeet(drawn.landmarks, sourceWidth, sourceHeight)) ? drawn : undefined;
  const wholeFrameMarkers = session?.run?.pipeline.id !== 'roi-crop';
  const pelvisStudent = usePelvisStudent(!!markerSample && wholeFrameMarkers, pelvisModelVariant(session?.metadata.model));
  // ADR-140: where the camera stands for the whole clip (auto view, not the manual check choice) decides the pelvis drawing.
  const pelvisView = useMemo(() => session ? pelvisViewForClip(session.samples, wholeVideoView(session.samples, session.metadata.sourceWidthPx, session.metadata.sourceHeightPx)) : null, [session]);
  const pelvisDrawing = markerSample && session ? pelvisPointsForFrame(markerSample,
    pelvic && !obliqueIndex.size ? pelvisAtTime(session.samples, pelvic, timeMs, markerSample, smoothMaxGapMs(hz)) : undefined,
    wholeFrameMarkers ? pelvisStudent : undefined, sourceWidth, sourceHeight, pelvisView) : null;
  /** ADR-112/114/115: knee/hip flexion from the team's angle model (version picked by the session's pose model): small text on side clips, the big number on other squat clips. */
  const angleVariant = session ? angleModelVariant(session.metadata.model) : null;
  const [angleStudent, setAngleStudent] = useState<{ variant: AngleModelVariant; model: AngleStudentModel } | undefined>(undefined);
  useEffect(() => {
    if (!anyModel || !angleVariant || angleStudent?.variant === angleVariant) return;
    let alive = true;
    loadAngleStudent(angleVariant).then(m => { if (alive) setAngleStudent({ variant: angleVariant, model: m }); }, () => { /* no model numbers; 2D/3D stay */ });
    return () => { alive = false; };
  }, [anyModel, angleVariant, angleStudent]);
  const modelFlexMap = useMemo(() => anyModel && session && angleStudent && angleStudent.variant === angleVariant ? sessionModelFlexion(angleStudent.model, session.samples, session.metadata.sourceWidthPx, session.metadata.sourceHeightPx) : null, [anyModel, session, angleStudent, angleVariant]);
  const modelForClip = bendNow && !!modelFlexMap && modelFlexMap.size > 0;
  // A curve is offered only when the card beside it can have a number from this camera view (ADR-170).
  const chartOffered = (k: ChartMetric) => MODEL_CHART_METRICS.includes(k) ? modelForClip : lyingClip && UPRIGHT_CHART_METRICS.includes(k) ? false
    : k === 'trunkLean' ? trunkLeanShown(clipView) : k === 'kneeToe' ? clipView === 'frontal' : k === 'pelvicTilt' ? sideIndex.size > 0 : true;
  const chartShown: ChartMetric = chartOffered(chartMetric) ? chartMetric : defaultChartMetric(clipView, clipHas3d, modelForClip);
  // ADR-113/119: the default curve follows the big number (model curve when the model gives this clip values, off side view).
  useEffect(() => { if (session) setChartMetric(m => (m === 'knee' || m === 'knee3d' || m === 'kneeModel') ? defaultChartMetric(clipView, clipHas3d, modelForClip) : m); }, [session, clipView, clipHas3d, modelForClip]);
  const modelFlex = (joint: 'knee' | 'hip', s: 'left' | 'right') => (sample && bendNow ? modelFlexMap?.get(sample.sampleIndex)?.[`${joint}_${s === 'left' ? 'L' : 'R'}`] : undefined) ?? null;
  const notices = useMemo(() => session ? trackingNotices(session.samples, 'video', session.metadata.sourceWidthPx, session.metadata.sourceHeightPx) : null, [session]);
  const trackNotice = sample ? notices?.get(sample.sampleIndex) ?? null : null;
  const videoResult = useMemo(() => session ? videoResultSummary(session.samples) : null, [session]);
  const playbackStatus = sample && session && videoResult && !selecting ? videoTrackingMessage(
    sample, session.metadata.sourceWidthPx, session.metadata.sourceHeightPx,
    videoResult.lockStarts.get(sample.sampleIndex), videoResult.restarts.get(sample.sampleIndex),
  ) : null;
  // While a seek is in flight there is no sample yet: keep the last prompt instead of flashing "no result".
  // The gated side-view metric; from an oblique view the same formula, marked as reference only (ADR-168).
  const shank = frameOblique && sample ? shankLean(sample, sourceWidth, sourceHeight) : frontalFrame?.view === 'side' && !frontalFrame.approximate ? frontalFrame.lateral : null;
  const exerciseCues = useMemo(() => session ? sessionExerciseCues(session.samples, exerciseAt, clipView, session.metadata.sourceWidthPx || 1, session.metadata.sourceHeightPx || 1) : null, [session, segments, chosenActivity, clipView]);
  const lastCue = useRef<{ exercise: readonly Cue[]; frame: typeof frontalFrame; hasSample: boolean; notice: typeof trackNotice } | null>(null);
  const cue = seeking && lastCue.current ? lastCue.current : { exercise: (frontalView && sample && exerciseCues?.get(sample.sampleIndex)) || [], frame: frontalFrame, hasSample: !!sample, notice: trackNotice };
  if (!seeking) lastCue.current = cue;
  const pill = uploadPill({ view: frontal.find(f => f.clipView)?.clipView ?? null, frame: cue.frame, notice: cue.notice, checks: showSquatLines, flexion: flexionSource(clipView, modelForClip, clipHas3d ? 0 : null), exercise: cue.exercise });
  // The whole-video calibration note is only true when the clip never had a live standing lock.
  const everStoodStill = useMemo(() => frontal.some(f => f.calibration === 'standing-lock'), [frontal]);
  const pct = (s: 'left' | 'right') => { const value = session ? coverage(session.samples, s) : null; return value === null ? 'N/A' : `${(value * 100).toFixed(1)}%`; };

  const knee = (s: 'left' | 'right') => sample?.[s];
  const sideName = (s: 'left' | 'right') => s === 'left' ? '左' : '右';
  const sides = (['left','right'] as const).filter(s => side === 'both' || side === s);
  /** Clinical signed flexion (ADR-100) of the displayed sample; display only, stored data keeps the interior angle. */
  const flexOf = (joint: FlexionJoint, s: 'left' | 'right', angle: AngleValue | undefined) => sample && session ? clinicalFlexion(sample.landmarks, session.metadata.sourceWidthPx, session.metadata.sourceHeightPx, joint, s, angle) : null;

  /** The big knee number, from the same source on the card and on the 3D figure (ADR-171). */
  const kneeCard = (s: 'left' | 'right') => {
    const angle = knee(s), f = flexOf('knee', s, angle);
    const w = angle?.valid ? (pose3d ? flexion3D(pose3d, 'knee', s) : sessionFlexion(poses3d, sample, 'knee', s)) : null, m = angle?.valid ? modelFlex('knee', s) : null;
    const src = flexionSource(clipView, modelForClip, w);
    return { angle, f, w, m, src, value: cardValue(src, f, m, w) };
  };
  const hipCard = (s: 'left' | 'right') => {
    const angle = sample?.posture?.final.hip[s], f = flexOf('hip', s, angle);
    const w = angle?.valid ? (pose3d ? flexion3D(pose3d, 'hip', s) : sessionFlexion(poses3d, sample, 'hip', s)) : null, m = angle?.valid ? modelFlex('hip', s) : null;
    const src = flexionSource(clipView, modelForClip, w);
    return { angle, f, w, m, src, value: cardValue(src, f, m, w) };
  };
  /** The same texts as the cards, for the picture (ADR-185). */
  const rowText = (id: string) => { const r = exerciseRows.find(q => q.id === id); return r && r.value !== null ? `${r.value}${r.unit}` : null; };
  const upright = !lyingNow && clipView !== 'frontal';
  const pictureAngles: AngleTexts = {
    knee: Object.fromEntries(sides.map(s => [s, kneeCard(s).value])), hip: Object.fromEntries(sides.map(s => [s, hipCard(s).value])),
    elbow: Object.fromEntries(sides.map(s => [s, rowText(`elbow-${s}`)])), arm: Object.fromEntries(sides.map(s => [s, rowText(`arm-${s}`)])),
    trunk: rowText('trunk-forward') ?? (upright ? showDegrees(trunkLeanFrom(trunkView, sample)) : null), 'body-line': rowText('body-line'), 'side-lean': rowText('side-lean'),
    shank: upright && shank?.tibiaLean.valid ? { side: shank.side, text: showDegrees(shank.tibiaLean.value) } : null,
    pelvis: frameSide && !lyingNow && pelvic ? showTiltChange(pelvic.get(sample!.sampleIndex)?.changeDeg) : null,
  };
  const angleOffer = anglesFor(clipView, { lying: lyingNow, pelvis: true, more: exerciseRows.filter(r => !r.note.includes('拍攝時')).map(r => ROW_ANGLE[r.id.replace(/-(left|right)$/, '')]!) });
  const activitySelector = <label className="compact">{fromRecording ? '動作' : '改成'}
    <select aria-label="影片動作" aria-describedby="activity-scope" value={chosenActivity} disabled={busy} onChange={event => setActivity(event.target.value as ActivityChoice)}>
      {fromRecording && <option value="markers">標線與角度</option>}
      {ACTIVITY_CHOICES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
    </select>
  </label>;

  return <div className="app">
    <header className="topbar"><div className="brand"><p className="eyebrow">臺大 115-1 醫學電資創意整合專題</p><h1>關節動作分析研究工作台</h1><p>影像只在這台裝置上處理，不會上傳</p></div>
      <div className="segmented" role="group" aria-label="工作模式">
        <button aria-pressed={mode==='video'} onClick={()=>setMode('video')}>上傳影片</button>
        <button aria-pressed={mode==='camera'} disabled={busy||loading||selecting} onClick={()=>showCamera(null)}>即時鏡頭</button>
        <button aria-pressed={comparing} disabled={busy||loading||selecting} onClick={() => {
          video.current?.pause(); setMode('compare');
        }}>前後測比較</button>
      </div>
    </header>
    <main>
    {mode==='camera' && <LivePanel captureRole={captureRole} clips={sources.clips}
      onCompare={(role, recording) => { sources.assign(role, recording); setMode('compare'); }}
      onSaveSession={remember} body={body} onBody={setBody} keep={liveKeep} model={model} side={side} onSide={setSide} disabled={busy||loading} onFullAnalysis={(file,usedModel)=>{setMode('video');autoRun.current=true;void choose(file, 'recording', usedModel);}} />}
    <ComparePanel active={comparing} recent={recent} notice={comparisonNotice} liveKeep={liveKeep}
      sources={sources} onRecord={showCamera} advanced={mode === 'measurements'}
      onSwitch={switchCompare}/>
    <div hidden={mode!=='video'}>
    <section className="card setup" aria-label="選擇影片">
      <div className="setup-row">
        <label className="file-pick"><span className="file-btn">{info ? '更換影片' : '選擇影片'}</span><span className="hint">影片檔：MP4、MOV、M4V、WebM，10 分鐘、500 MB 以內</span><input type="file" accept={VIDEO_ACCEPT} disabled={busy || loading} onChange={e => { const f = e.currentTarget.files?.[0]; e.currentTarget.value = ''; void choose(f); }} /></label>
        <div className="actions">
          {mode === 'video' && !busy && !model && modelVariant === 'full' && <FullPreload />}
          {busy ? <button className="secondary" onClick={cancel}>取消分析</button> : <button className="primary" disabled={!info || !selection || selecting || loading} onClick={() => void run()}>{error === MODEL_LOAD_ERROR ? '重試分析' : session ? '重新分析' : '開始分析'}</button>}
        </div>
      </div>
      {loading && <p role="status">讀取影片中…</p>}
      {info && <p className="file-info">{info.name} · {info.duration.toFixed(2)} 秒 · {info.width} × {info.height} 像素</p>}
      {info && <div className="activity-scope">
        <label className="compact long">分析模式
          <select aria-label="分析模式" aria-describedby="analysis-mode-help" value={analysisProfile} disabled={busy}
            onChange={event => { setAnalysisProfile(event.target.value as typeof analysisProfile); if (storedSession) setStale(true); }}>
            <option value="standard">標準（{model ? '本機模型' : 'Full'}，每秒 {standardHz} 次）</option>
            <option value="fast">快速（{model ? '本機模型' : 'Full'}，每秒 5 次）</option>
            <option value="heavy">研究重跑（{model ? '本機模型' : 'Heavy'}，每秒 {standardHz} 次）</option>
          </select>
        </label>
        <p id="analysis-mode-help" className="muted small" hidden={!fastAnalysis}>快速模式可能略過短暫動作。</p>

        <p id="activity-scope" className="muted small" role="status">
          {markerReview ? '錄影先看標線和角度。可在「動作檢查」選擇動作。' : chosenActivity === 'auto'
            ? !session ? '分析後會自動辨識動作。'
              : segments.length > 1 ? `這支影片有 ${segments.length} 段不同動作，畫面會跟著目前這段切換。目前這段：${recognisedNow ? ACTIVITY_LABELS[recognisedNow] : '沒有認出特定動作'}。`
              : !recognisedNow ? '沒有認出特定動作，先顯示骨架、標線和膝、髖角度。'
              : `看起來是${ACTIVITY_LABELS[recognisedNow]}（系統自動辨識）。${SCOPE_TEXT[LEGS_ONLY.includes(recognisedNow) ? 'legs' : activity]}`
            : chosenActivity === 'unspecified' ? SCOPE_TEXT.unspecified : `已改為${ACTIVITY_LABELS[chosenActivity]}（整支影片）。${SCOPE_TEXT[LEGS_ONLY.includes(shownExercise) ? 'legs' : activity]}`}
        </p>
        {chosenActivity === 'auto' && segments.length > 1 && <ol className="activity-segments" aria-label="各段動作">
          {segments.map(seg => <li key={seg.startMs}>
            <button type="button" className="segment-jump" aria-current={seg === currentSegment ? 'true' : undefined} disabled={busy}
              onClick={() => { const i = session?.samples.findIndex(x => x.sourceTimeMs >= seg.startMs) ?? -1; if (i >= 0) jump(i); }}>
              <span className="segment-time">{clock(seg.startMs)}–{clock(seg.endMs)}</span> {seg.activity ? ACTIVITY_LABELS[seg.activity] : '沒有認出'}
            </button></li>)}
        </ol>}
        {!fromRecording && <details className="fold activity-fix"><summary>判斷不對？</summary>
          {activitySelector}
        </details>}
      </div>}
      {busy && <AnalysisProgress phase={progress.phase} done={progress.done} total={progress.total}/>}
      {error && <p role="alert" className="error">{error}</p>}{notice && <p role="status" className="notice">{notice}</p>}
      {videoResult && <VideoResultSummary result={videoResult} />}
      {!info && <p className="muted small">單人、固定鏡頭、全身入鏡。</p>}
      {workspace?.restore}
      <details className="fold"><summary>辨識模型設定</summary>
        <p>上傳影片的標準、快速模式與即時鏡頭使用 <a href={LIVE_MODEL_URL} target="_blank" rel="noreferrer">Pose Landmarker Full</a>。研究重跑可選 <a href={MODEL_URL} target="_blank" rel="noreferrer">Pose Landmarker Heavy</a>。選了本機 .task 時，影片與鏡頭都用這個檔案。辨識套件版本 {MODEL_VERSION}。</p>
        <label>本機 .task 模型<input type="file" accept=".task" disabled={busy} onChange={e => { setModel(e.target.files?.[0] ?? null); e.target.value = ''; if(storedSession)setStale(true); }} /></label>
        {model && <p>{model.name} <button className="secondary" disabled={busy} onClick={() => { setModel(null); if(storedSession)setStale(true); }}>恢復預設模型</button></p>}
        <p>研究 JSON 會記錄實際模型來源、套件版本與 SHA-256。</p>
        {storedSession && <p>上次影片分析來源：{storedSession.metadata.model.assetId}<br />SHA-256：{storedSession.metadata.model.assetSha256}</p>}
      </details>
    </section>
    {stale && storedSession && <aside className="banner" role="status">舊分析已過期，請重新分析。
      <button className="secondary" onClick={()=>downloadFile(`archived-${storedSession.metadata.sessionId}.json`,JSON.stringify(storedSession,null,2),'application/json')}>下載舊分析 JSON（原設定）</button></aside>}
    {history.length>0 && <details className="fold"><summary>先前分析存檔</summary>{history.map(s=><p key={s.metadata.sessionId}><button className="secondary" onClick={()=>downloadFile(`archived-${s.metadata.sessionId}.json`,JSON.stringify(s,null,2),'application/json')}>下載 {s.metadata.sessionId}</button></p>)}</details>}
    <section className="card" aria-labelledby="review-title" hidden={!info && !loading}>
      <div className="card-head"><h2 id="review-title">動作檢查</h2>
        <div className="toolbar">
          {fromRecording && activitySelector}
          {info && <label className="switch"><input type="checkbox" role="switch" checked={frontalView} onChange={e=>setFrontalView(e.target.checked)} /><span>顯示標線</span></label>}
          {info && showSquatLines && <label className="switch"><input type="checkbox" role="switch" checked={moreGuides} onChange={e=>setMoreGuides(e.target.checked)} /><span>更多參考線 Beta</span></label>}
          <label className="compact">顯示側別<select value={side} onChange={e => setSide(e.target.value as typeof side)}><option value="both">左右都看</option><option value="left">只看左邊</option><option value="right">只看右邊</option></select></label>
        </div>
      </div>
      {showSquatLines && <details className="fold check-settings"><summary>檢查設定</summary><div className="toolbar">
          <label className="compact long">基準線位置<select aria-label="基準線位置" value={baselineSource} onChange={e=>setBaselineSource(e.target.value as BaselineSource)}><option value="standing-trunk">站直時的軀幹中線（預設）</option><option value="heel-midpoint">兩腳跟中點</option></select></label>
          <label className="compact long">檢查方式<select aria-label="檢查方式" value={viewChoice} onChange={e=>setViewChoice(e.target.value as ViewChoice)}><option value="auto">自動判斷拍攝角度（預設）</option><option value="frontal">一律用正面檢查</option><option value="side">一律用側面檢查</option></select></label>
          {viewChoice==='auto' && <label className="switch"><input type="checkbox" role="switch" checked={obliqueRef} onChange={e=>setObliqueRef(e.target.checked)} /><span>斜角也判斷（僅供參考）</span></label>}
        </div></details>}
      <div className={session ? "workspace" : "workspace preview-only"}><div className="stage-col">
        <VideoReview video={video} duration={info?.duration} time={timeMs / 1000}
          disabled={selecting || busy || loading || mode !== 'video'}
          onSeek={seconds => void seekPlayback(seconds)}
          status={playbackStatus && <aside role="status" aria-label="目前取樣的追蹤狀態"
            className={playbackStatus.warning ? 'banner warn' : 'banner'}>{playbackStatus.text}</aside>}
          samples={session && session.samples.length > 0 ? expanded => {
            const last = session.samples.length - 1;
            const index = Math.min(last, shownIndex.current);
            return <>
              <label className="scrub">逐格檢查<input aria-label="已分析取樣" type="range" min={0} max={last} disabled={selecting} value={index} onChange={e => jump(Number(e.target.value))} /><span className="muted">#{index} / {last}</span></label>
              {expanded && <div className="review-steps">
                <button className="secondary" type="button" disabled={index <= 0} onClick={() => jump(index - 1)}>上一格</button>
                <button className="secondary" type="button" disabled={index >= last} onClick={() => jump(index + 1)}>下一格</button>
              </div>}
            </>;
          } : undefined}>
          {expanded => <div className="video-stage" style={info ? { '--source-ratio': info.width / info.height } as CSSProperties : undefined}>
            <video ref={video} controls={!selecting && !expanded} playsInline
              onPlay={() => { if (selecting) video.current?.pause(); }}
              onLoadedMetadata={event => { event.currentTarget.defaultPlaybackRate = speed; event.currentTarget.playbackRate = speed; }}
              onSeeking={() => setSeeking(true)}
              onSeeked={() => {
                const v = video.current;
                if (!v) return;
                // A completed seek alone supplies a position. Only a frame callback supplies a PTS.
                setReviewTime({ timeMs: v.currentTime * 1000, playbackEstimated: true });
                setSeeking(false);
              }}
              onError={() => { if (info) { setError(`影片播放解碼失敗：${DECODE_HELP}`); setSession(null); } }} />
            <Overlay sample={drawnFeet} width={sourceWidth} height={sourceHeight} side={side} diagnostic={workspace?.diagnostic ?? false} muted={showReferenceLines} />
            {/* Beta guides sit under the check lines, so no guide line crosses a value on the picture. */}
            {showReferenceLines && useSquatOverlay && moreGuides && <GuideOverlay sample={drawnFeet} frame={frontalFrame} width={sourceWidth} height={sourceHeight} board={wordBoard} names={lineNames} held={sample && guideHold?.get(sample.sampleIndex)} />}
            {showReferenceLines && useSquatOverlay && <FrontalOverlay sample={drawnFeet} frame={frontalFrame} width={sourceWidth} height={sourceHeight} board={wordBoard} names={lineNames} />}
            {showReferenceLines && !useSquatOverlay && <BodyReferenceOverlay sample={drawn} {...(generalNow ? { clip: { trunk: lyingNow ? null : trunkLeanFrom('side', sample) }, lines: sample && general?.get(sample.sampleIndex), ...(oblique && { shown: 'oblique' as const }) } : oblique && { shown: 'oblique' as const, lines: sample && oblique.get(sample.sampleIndex) })} width={sourceWidth} height={sourceHeight} board={wordBoard} names={lineNames} />}
            {session && !selecting && pill?.tone === 'bad' && cue.frame && drawnFeet && <CueLines cues={cue.exercise.length ? cue.exercise : cue.frame.cues} landmarks={drawnFeet.landmarks} width={sourceWidth} height={sourceHeight} />}
            {markerSample && pelvisDrawing && <PelvisOverlay sample={sampleWithFootHold(markerSample, frontalFrame?.footHold) ?? markerSample} points={pelvisDrawing} width={sourceWidth} height={sourceHeight} board={wordBoard} names={lineNames} />}
            {showReferenceLines && session && !selecting && <AngleWords sample={sample && drawn} shown={clipView} angles={pictureAngles} offer={angleOffer} width={sourceWidth} height={sourceHeight} board={wordBoard} />}
            {showReferenceLines && <OverlayWords board={wordBoard} width={sourceWidth} height={sourceHeight} />}
            {session && !selecting && <StatusPill pill={pill} />}
            {workspace?.overlay}
          </div>}
        </VideoReview>
        {showReferenceLines && useSquatOverlay
          ? <LineLegend names={lineNames} onNames={setLineNames} view={frontalFrame?.view} guides={moreGuides && (frontalFrame?.view === 'side' || !frontalFrame?.approximate)} oldBaseline={frontalFrame?.view === 'side' ? !!frontalFrame?.sideFootAway : !!frontalFrame?.footAway} pelvis={pelvisDrawing?.kind} />
          : showReferenceLines && <LineLegend names={lineNames} onNames={setLineNames} view={drawn && referenceView(drawn.landmarks, sourceWidth, sourceHeight, oblique && 'oblique')} checks={false} alerts={shownExercise === 'push-up' && clipView === 'side' || shownExercise === 'bicep-curl'} standing={generalNow || (!!oblique && !!drawn && !offFeet(drawn.landmarks, sourceWidth, sourceHeight))} legs={generalNow} baseline={!generalNow || !!(sample && general?.get(sample.sampleIndex)?.baseline)} oldBaseline={generalNow && !!(sample && general?.get(sample.sampleIndex)?.baseline?.old)} pelvis={pelvisDrawing?.kind} />}
        {showReferenceLines && <AnglePicker offer={angleOffer} />}
        {pelvisDrawing?.source === 'enhancer' && <p className="small muted">目前使用備用的骨盆估計。</p>}
        {showSquatLines && session && !selecting && frontalFrame?.calibration==='whole-video' && frontalFrame.view==='frontal' && !everStoodStill && <p className="muted small">找不到站穩的畫面，基準線用最接近站直的幾格。</p>}
        <div className="speed" role="group" aria-label="播放速度"><span className="muted small">播放速度</span><div className="segmented small-seg">{SPEEDS.map(r=><button key={r} aria-pressed={speed===r} onClick={()=>setSpeed(r)}>{r===1?'正常':`${r}×`}</button>)}</div></div>
        {session && <p className="muted small">{reviewTimeText(timeMs, sample, !!held, playbackEstimated)}</p>}
        {session && !selecting && <Skeleton3D sample={drawn} points={pose3d} note={calibrationNote(lift3d?.context)} pitchText={pitchLabel(session.cameraPitch)} uprightDeg={lift3d?.uprightDeg ?? null} supportDeg={lift3d?.supportDeg ?? null} farSide={farSide} farLegLength={farLegLength} kneeLabels={{ left: kneeCard('left').value, right: kneeCard('right').value }}>
          <label className="compact pitch-input">拍攝時手機俯角（°）<input type="number" inputMode="decimal" min={MANUAL_PITCH_RANGE.min} max={MANUAL_PITCH_RANGE.max} step={1} placeholder="未提供" disabled={session.cameraPitch?.source === 'device-orientation'}
            value={session.cameraPitch ? String(Math.round(session.cameraPitch.deg)) : ''} onChange={e => { if (!storedSession) return; const p = manualPitch(e.target.value); const { cameraPitch: _old, ...rest } = storedSession; setSession(p ? { ...rest, cameraPitch: p } : rest); }} /></label>
        </Skeleton3D>}
      </div><div className="readout" hidden={!session}>
        <div className="group"><h3 className="group-title">膝蓋</h3>{sample && <ViewSourceNote view={clipView} model={modelForClip} has3d={clipHas3d} />}{sample && sides.some(s => knee(s)?.valid) && flexionSource(clipView, modelForClip, null) !== 'model' && <p className="muted small">{flexionSource(clipView, modelForClip, clipHas3d ? 0 : null) === '2d' && (clipView === 'side' || sides.some(s => flexOf('knee', s, knee(s))?.signed)) ? (squatChecks ? SIGNED_FLEXION_HELP : SIGNED_KNEE_HELP) : UNSIGNED_FLEXION_HELP}</p>}<div className="measurements">
        {sides.map(s => {
          const { angle, f, w, m, src, value } = kneeCard(s);
          return <Metric key={s} name={`${sideName(s)}膝彎曲${SOURCE_SUFFIX[src]}`} value={value} alt={cardAlt(src, f, m, w)} note={angle?.valid ? sourceNote(src, clipView) : plainReason(angle, !!sample, trackNotice)}>
            <p>2D 膝彎曲 {clinicalFlexionDetail(f)}。髖、膝、踝的內角 {showAngle(angle)}。</p>
            <p>暫定屈曲 proxy {angle?.valid ? `${flexionProxy(angle)!.toFixed(1)}°` : 'N/A'}。本側有效取樣 {pct(s)}。</p>
            <p>{qcStatus(angle, !!sample)}</p>
            {squatChecks && <p>模型估計（和站直比）{m === null ? 'N/A' : signedDeg(m)}</p>}
            <p>3D 估計 {w === null ? 'N/A' : `${w.toFixed(1)}°`}</p></Metric>;
        })}
        </div></div>
        {exerciseRows.length > 0 && shownExercise && <div className="group"><h3 className="group-title">{ACTIVITY_LABELS[shownExercise]}（畫面 2D 估計）</h3><div className="measurements">
          {exerciseRows.map(r => <Metric key={r.id} name={r.name} warn={cue.exercise.some(c => r.id === 'body-line' && c.parts.includes('body-line'))} value={r.value === null ? 'N/A' : `${r.value}${r.unit}`} note={r.value === null ? (!sample ? '尚未量到' : r.note.includes('拍攝時') || r.note.includes('不判斷') ? r.note : '這一格看不清楚這個部位') : r.note}><p>{r.how}</p><p>從畫面上的骨架點直接計算。</p></Metric>)}
        </div></div>}
        {session && <div className="group"><h3 className="group-title">{squatChecks ? '深蹲姿勢（暫定）' : lyingNow ? '髖' : clipView === 'frontal' ? '髖和膝的位置' : '髖、上身、小腿和骨盆'}</h3><div className="posture-measurements">
        {sides.map(s => {
          const { angle, f, w, m, src, value } = hipCard(s);
          return <Metric key={s} name={`${sideName(s)}髖彎曲${SOURCE_SUFFIX[src]}`} value={value} alt={cardAlt(src, f, m, w)} note={angle?.valid ? sourceNote(src, clipView) : plainReason(angle, !!sample, trackNotice)}>
            <p>2D 髖彎曲 {clinicalFlexionDetail(f)}。肩、髖、膝的內角 {showAngle(angle)}。</p>
            <p>暫定髖屈曲 proxy {angle?.valid ? `${hipFlexionProxy(angle)!.toFixed(1)}°` : 'N/A'}。{qcStatus(angle, !!sample)}</p>
            <p>模型估計（和站直比）{m === null ? 'N/A' : signedDeg(m)}，3D 估計 {w === null ? 'N/A' : `${w.toFixed(1)}°`}。</p></Metric>;
        })}
        {clipView !== 'frontal' && !lyingNow && <Metric name={`上身前傾${trunkView === 'oblique' ? SOURCE_SUFFIX['3d'] : ''}`} warn={showSquatLines && frontalFrame?.view === 'side' && trunkNumberHot(clipView, frontalFrame.cues)} value={showDegrees(trunkLeanFrom(trunkView, sample))} note={!trunkLeanShown(clipView) ? '看不出拍攝方向，不顯示' : trunkLeanFrom(trunkView, sample) !== null ? '0° = 上身直立' : plainReason(sample?.posture?.final.trunkLean, !!sample, trackNotice)}>
          <p>兩髖中點→兩肩中點連線與畫面垂直線的夾角（0° = 直立；手機需擺正）。側面在畫面上量。斜前方拍時，彎得多的動作（深蹲、坐到站、划船、跳下落地）和腿側抬，畫面上看到的前傾和實際差比較多，所以改用 3D 估計；上身大致直立的動作在畫面上量比較準。和動作捕捉比對：深蹲側面平均誤差約 3°，斜前方約 4–5°；走路約 2°。正面不顯示。</p><p>{qcStatus(sample?.posture?.final.trunkLean, !!sample)}</p></Metric>}
        {clipView !== 'frontal' && !lyingNow && <Metric name="小腿前傾" value={shank?.tibiaLean.valid ? showDegrees(shank.tibiaLean.value) : 'N/A'}
          note={shank?.tibiaLean.valid ? `靠鏡頭側：${sideName(shank.side)}腳；0° = 小腿垂直` : !sample || shank ? '這一格看不清楚腳的方向' : '只在側面和斜角拍攝時顯示'}>
          <p>取靠近鏡頭的腳，在畫面上量腳踝到膝蓋的連線與垂直線的角度。膝蓋往腳尖方向為正；相機需擺正。這是 2D 姿勢估計，不是踝關節背屈角度。前後測比較列出同一個角度。</p>
          <p>斜拍時畫面上的角度不等於真正的小腿角度：和動作捕捉比對（9 人深蹲），斜前方的鏡頭平均誤差約 4–6°，和側面的 5° 相近；接近正面時約 13°，所以正面不顯示。</p>
        </Metric>}
        {frameSide && !lyingNow && <PelvicMetric point={pelvic?.get(sample!.sampleIndex)} state={pelvicWeights === 'error' ? 'error' : pelvic ? 'ready' : 'loading'} body={body} onBody={setBody} oblique={frameOblique} />}
        {/* As on the live page, a number that does not suit the camera angle is left out (ADR-169). */}
        {!lyingNow && (clipView === 'frontal' || !clipView || kneeToeView(frontalFrame) === 'frontal') && sides.map(s => {
          const view = kneeToeView(frontalFrame);
          const saved = sample?.posture?.final.kneeToe[s], v: typeof saved = saved?.valid && view !== 'frontal' ? { valid: false, value: null, invalidReasons: ['unsupported-view'] } : saved;
          return <Metric key={`toe-${s}`} name={`${sideName(s)}膝對腳尖線`} value={kneeToeValue(v)} warn={showSquatLines && !!frontalFrame?.cues.some(c => c.id === `knee-${s}`)} note={squatChecks && v?.valid && v.value > CUE_POLICY.kneeToeHipWidths && !(((k => k ? flexionProxy(k) : null)(knee(s)) ?? 0) >= CUE_POLICY.kneeMinFlexionDeg) ? '站直時不判斷，蹲下才檢查' : kneeToeNote(v, view, !!sample, trackNotice, squatChecks)}>
            <p>膝蓋離「過腳尖的鉛垂線」多遠，以髖寬（兩個髖關節點的距離）為單位；+ = 膝在內側（膝蓋內夾）。標準是在線上或微外側，且左右對稱；只在正面拍攝時顯示。</p><p>{qcStatus(v, !!sample)}</p></Metric>;
        })}
        </div></div>}
      </div></div>
    </section>
    {workspace?.hint}
    <section className="card" aria-labelledby="chart-title" hidden={!session}><div className="card-head"><h2 id="chart-title">角度曲線與匯出</h2>
      {session && <label className="compact long">曲線指標<select aria-label="曲線指標" value={chartShown} onChange={e=>setChartMetric(e.target.value as ChartMetric)}>{(Object.keys(CHART_METRICS) as ChartMetric[]).filter(k => k !== 'kneeLive' && chartOffered(k)).map(k=><option key={k} value={k}>{CHART_METRICS[k].label}</option>)}</select></label>}</div>
      {session ? <><AngleChart samples={session.samples} side={side} timeMs={timeMs} metric={chartShown} poses={poses3d} size={{ width: session.metadata.sourceWidthPx, height: session.metadata.sourceHeightPx }} pelvic={pelvic} model={modelFlexMap} view={trunkViewAt} hidden={lyingAt} caution={chartShown==='pelvicTilt'&&obliqueIndex.size>0} />{chartShown==='pelvicTilt'&&obliqueIndex.size>0&&<p className="caution-note">{OBLIQUE_NOTE}</p>}{MODEL_CHART_METRICS.includes(chartShown)&&<p className="muted small">模型估計，和站直比彎了多少。</p>}{chartShown.endsWith('3d')&&!session.samples.some(s=>s.landmarks.some(p=>p.world))&&<p>這次分析沒有 3D 骨架點，請重新分析。</p>}{chartShown!=='knee'&&chartShown!=='knee3d'&&chartShown!=='kneeModel'&&!session.samples.some(s=>s.posture)&&<p>此分析版本沒有姿勢指標，請重新分析。</p>}
        <p className="muted small">已分析 {session.samples.length} 格（每秒約 {hz} 格）· 看不清楚的地方曲線會斷開</p>
        <div className="actions">
        <button className="secondary" onClick={() => downloadFile(`knee-${session.metadata.sessionId}.csv`, toCsv(session, { pelvic, body, oblique: obliqueIndex, shown: uploadShownAngles(session.samples, session.metadata.sourceWidthPx, session.metadata.sourceHeightPx, { view: clipView, poses: poses3d, model: modelFlexMap, bend: s => modelAt(s.sourceTimeMs), lying: lyingAt, trunkView: trunkViewAt }) }), 'text/csv;charset=utf-8')}>下載 CSV</button>
        <button className="secondary" onClick={() => downloadFile(`research-${session.metadata.sessionId}.json`, JSON.stringify(session, null, 2), 'application/json')}>下載研究 JSON</button>
      </div><p className="muted small">輸出含人體資料，請妥善保管。</p></> : <p className="muted">目前沒有分析結果。</p>}
    </section>
    {workspace?.panel}
    <details className="fold usage-guide"><summary>使用說明</summary>
      <PreparationHelp />
      <ShootingTips {...(squatChecks || !info ? {} : { ids: activity === 'sit-to-stand' ? ['side', 'oblique', 'clothing', 'frame'] : ['clothing', 'frame'] })} />
      <h3>分析與回放</h3>
      <p>{fromRecording ? '即時錄影以原片重新分析。預設顯示標線與膝、髖角度，在「動作檢查」選擇動作或自動辨識即可切換讀值。' : '上傳後會自動辨識動作，認錯時可在「判斷不對？」改。'}長片可用快速模式預覽。回放不會重新分析，用「逐格檢查」核對來源時間與角度，沒有角度的時間請看「分析完成摘要」。N/A 代表該筆無有效量測。</p>
      <p>左右以個案身體為準。畫面 2D 彎曲在站直時約為 0°，側面可辨認方向時，負值表示朝伸展方向。接近 0° 的偏差可能來自模型。暫定屈曲 proxy 為 180° 減 2D 內角。</p>
      <p>紫色骨盆線與 C7、ASIS、PSIS 是模型估計位置；正面或斜前方拍時只標兩側 ASIS。骨盆前傾只看相對站姿的變化。</p>
      {squatChecks && <>
        <h3>深蹲姿勢與角度</h3>
        <p>請先站穩約 1 秒。畫面上白色是身體，藍色是參考線，紫色是估計位置，紅色是要注意的地方。正面的藍色基準線是站姿中線，側面的通過近側腳踝。淡色虛線代表基準已移動，請重新站穩。開啟「斜角也判斷」時，斜角的姿勢提示僅供參考。</p>
        <p>側面以畫面 2D 為主。其他方向優先用團隊模型估計，顯示和站直比彎了多少，和即時鏡頭、前後測比較用同一種算法。無法建立站姿基準時改用 3D 估計，站直時不一定是 0°。上身前傾、小腿前傾在側面和斜角顯示，斜角的上身前傾用 3D 估計。骨盆前傾變化在斜角僅供參考。</p>
        <p>團隊依 Full 或 Heavy 選用對應的角度模型。模型以實驗室 9 人的深蹲資料驗證，日常手機拍攝仍待確認。不同來源的角度不宜直接相減。提示依據 2D，門檻仍待治療師確認。</p>
      </>}
      <h3>3D 骨架與匯出</h3>
      <p>拖曳可旋轉骨架。藍色為個案左側、橘色為右側，半透明側受遮擋。深度為模型估計，腳部對齊格線。骨骼外形取自 OpenSim，僅用於顯示。已知拍攝俯角時可輸入 0–30°，鏡頭朝下為正。</p>
      <p>CSV 有 2D 角度、有效狀態，以及畫面上顯示的數字和來源（shown_ 開頭的欄位）。研究 JSON 含來源檔名、人體點位、取樣時間與模型版本。請於關閉或重整分頁前下載，限授權人員存取。</p>
    </details>
    </div>
    </main>
    <footer className="disclaimer">學術概念驗證。量測未經臨床驗證，不提供醫療診斷或治療建議。</footer>
  </div>;
}
/** Index of the sample with the smallest valid knee interior angle on either side (0 when none). */
function deepestKneeSample(samples: readonly { left: { valid: boolean; rawAngleDeg: number | null }; right: { valid: boolean; rawAngleDeg: number | null } }[]): number {
  let best = 0, bestAngle = Infinity;
  samples.forEach((s, i) => {
    for (const k of [s.left, s.right]) if (k.valid && k.rawAngleDeg !== null && k.rawAngleDeg < bestAngle) { bestAngle = k.rawAngleDeg; best = i; }
  });
  return best;
}
/** Half a sampling interval plus decoder jitter: every frame maps to its closest analyzed sample (5 Hz → 120 ms, 10 Hz → 70 ms). */
const nearestMs = (hz: number) => 500 / hz + 20;
/** Skeleton smoothing only bridges neighbouring samples (one interval plus jitter), never a gap (5 Hz → 250 ms, 10 Hz → 150 ms). */
const smoothMaxGapMs = (hz: number) => 1000 / hz + 50;
/** Slow motion by default: easier for PTs to follow, and the sampled skeleton keeps up with the body better. */
const SPEEDS = [0.25, 0.5, 1] as const;
const DEFAULT_SPEED = 0.5;
function message(error: unknown): string { return error instanceof Error ? error.message : String(error); }
