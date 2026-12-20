import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties } from 'react';
import type { Role } from '../compare/alignment';
import { availableForComparison, type VideoSources } from '../compare/useVideoSources';
import { MAX_DURATION_SECONDS, type Sample, type Session } from '../domain/analysis';
import { canRecord, downloadBlob, pickRecorderMime, recordingFile, recordingFilename, startCanvasRecorder, startRecorder, type SegmentRecorder } from '../input/recorder';
import { waitForStartup } from '../input/startup';
import { FEET_HINT } from '../biomechanics/feet';
import { createStallMonitor, recordingFormat, stallAdvice, STALL_THRESHOLD_MS, type RecordingHealth } from '../input/recordingHealth';
import { cameraErrorMessage, cameraUnavailableReason, listCameras, openCamera, stopCamera, streamDeviceId, type Facing } from '../input/camera';
import { fullFrameSelection } from '../input/singleSubject';
import { modelBytes, MODEL_LOAD_ERROR, MODEL_VERSION, type PoseEngine } from '../pose/mediapipe';
import { createSinglePoseEngine, preparePoseRuntime } from '../pose/workerRuntime';
import { createLiveAnalyzer, createReadyGate, dueForSample, liveSession, LIVE_SAMPLING_HZ, READY_POLICY, type LiveRunInfo } from '../motion/live';
import { coverage, nearestSample } from '../motion/series';
import { createLiveGapLog, inLiveGap } from '../motion/liveGaps';
import { createLiveAngles } from '../motion/liveAngles';
import { createPerformanceRecorder } from '../motion/livePerformance';
import type { LivePerformance } from '../domain/performance';
import { flexionProxy, kneeAngle } from '../biomechanics/knee';
import { downloadFile, toCsv } from '../export/csv';
import { Overlay } from '../visualization/Overlay';
import { AngleWords, liveAngleTexts } from '../visualization/AngleWords';
import { AnglePicker } from '../visualization/AnglePicker';
import { setLineNames, useLineNames, anglesFor, usePictureAngles } from '../visualization/pictureAngles';
import { BodyReferenceOverlay, lyingDown, referenceView } from '../visualization/BodyReferenceOverlay';
import { OverlayWords, type WordBoard } from '../visualization/OverlayWords';
import { GuideOverlay, liveGuideFrame, useHeldGuides } from '../visualization/GuideOverlay';
import { LineLegend } from '../visualization/LineLegend';
import { PelvisOverlay, pelvisPointsForFrame } from '../visualization/PelvisOverlay';
import { CueLines } from '../visualization/CueLines';
import { angleModelVariant, loadAngleStudent } from './studentAsset';
import { SOURCE_SUFFIX } from './flexionDisplay';
import type { AngleStudentModel } from '../biomechanics/angleStudent';
import { createCueShow, createLiveChecks, liveDeep } from '../motion/liveChecks';
import { POSITION_POLICY, createStartTimer, positionHint, type PositionHint, type PositionKind } from '../motion/livePosition';
import { trunkLeanFlagged, type Cue } from '../motion/frontalCues';
import { PositionGuide, StartCue, positionText } from './PositionGuide';
import { createLiveOverlayFrames, createRecordingLayer, type LiveOverlayFrame, type RecordingStyle } from '../visualization/recordingLayer';
import { AngleChart } from '../visualization/AngleChart';
import pkg from '../../package.json';
import { LiveAnglesTable, liveAnglesTitle } from './LiveAnglesTable';
import { durationLabel } from './analysisTiming';
import { createNoticeHold, noticeText, showAngle, showDegrees, trackingCause, TRACKING_TEXT, type TrackingNotice } from './plain';
import { createPitchRecorder, pitchFromOrientation, pitchLabel, requestOrientationPermission } from '../motion/devicePitch';
import { calibrationNote, liftSession, nearLegLength } from '../motion/world3d';
import { Skeleton3D } from '../visualization/Skeleton3D';
import { OFFLINE_CALIBRATION, occludedSide, wholeClipView } from '../motion/frontalTimeline';
import { defaultChartMetric } from '../motion/primaryAngle';
import { LIVE_TIP_IDS, ShootingTips } from './shootingTips';
import { FullPreload, PreparationHelp } from './FullPreload';
import { classifyView, shoulderYawDeg, trunkTurnDeg, viewRatio, type ViewKind } from '../biomechanics/lateral';
import { createLiveLines } from '../motion/liveLines';
import { createLiveView } from '../motion/liveView';
import { createViewHold, livePill, StatusPill } from '../visualization/StatusPill';
import { clampBody, createLiveBaseline, createPelvicTracker, nearKneeFlexion, sessionPelvicTiltAsync, type BodySize, type PelvicPoint } from '../motion/pelvicTilt';
import { PelvicMetric, showTiltChange, usePelvicWeights } from './PelvicTilt';
import { pelvisModelVariant, usePelvisStudentStatus } from './studentAsset';

type Side = 'left' | 'right' | 'both';
type Analyzer = ReturnType<typeof createLiveAnalyzer>;
type Ready = ReturnType<ReturnType<typeof createReadyGate>['observe']>;
const CHART_WINDOW_MS = 15000;
const MAX_KEPT_SEGMENTS = 10;

/** One plain line; numbers come from the recorder, never estimated. */
export function perfText(p: LivePerformance): string {
  const n = (v: number | null, d = 0) => v === null ? 'N/A' : v.toFixed(d);
  return `每秒處理 ${n(p.processedFps, 1)} 次（鏡頭 ${n(p.inputFps, 0)} fps）· 延遲中位數 ${n(p.latencyMs.p50)} ms、p95 ${n(p.latencyMs.p95)} ms${p.latencyMs.basis === 'presentation-callback' ? '（估計）' : ''} · 模型推論中位數 ${n(p.inferenceMs.p50)} ms · 掉幀 ${p.droppedFrames}`;
}

/** What the person should do while the app waits to start a segment by itself. */
export function waitStatus(ready: Ready | null): string {
  if (!ready || ready.reason === 'no-person') return '請站進畫面，頭到腳都要入鏡。站好就會自動開始。';
  if (ready.reason === 'multiple-people') return '畫面裡請只留一個人。';
  if (ready.reason === 'not-full-body') return '還沒拍到全身，請讓頭和腳都入鏡。';
  if (ready.reason === 'feet-not-visible') {
    const which = ready.missingFeet?.length ? `（${ready.missingFeet.map(f => f === 'left' ? '左腳' : '右腳').join('、')}看不清楚）` : '';
    return `${FEET_HINT}${which}。`;
  }
  return '請站好不動。';
}

/** Plain-language status for the person in front of the camera; detailed reasons stay in the export. */
export function liveStatus(sample: Sample | undefined, notice?: TrackingNotice | null): string {
  if (!sample) return '請站進畫面';
  const t = sample.tracking;
  const cause = notice?.cause ?? (t.accepted ? null : trackingCause(sample));
  if (t.state === 'MANUAL_REVIEW_REQUIRED') return `這一段已結束：${TRACKING_TEXT[cause === 'confirming' || !cause ? 'lost-track' : cause].problem}。`;
  // Reasons come from src/app/plain.ts and are held ≥ 0.5 s there, so the line does not flicker.
  if (notice) return notice.text;
  if (cause) return noticeText(cause, false, 'live');
  if (!sample.left.valid && !sample.right.valid) return '看不清楚膝蓋，請不要擋住腿。';
  return '量測中';
}

/** Camera sessions (open → close) whose recordings stay in memory; older ones are released (phones and tablets). */
const MAX_RECORDINGS = 3;
/** One recording stops after this long (about 500 MB for both videos); measuring continues. */
const MAX_RECORDING_MS = 30 * 60 * 1000;
/** Total size of finished recordings kept in the tab; older ones are released first (the newest is always kept). */
const RECORDING_BUDGET_BYTES = 600 * 1024 * 1024;

/** Drops the oldest finished recordings until the total fits the budget. Recordings are newest first. */
export function keepWithinBudget(recordings: CameraRecording[], budget = RECORDING_BUDGET_BYTES): CameraRecording[] {
  const size = (r: CameraRecording) => (r.raw?.size ?? 0) + (r.skeleton?.size ?? 0);
  let total = 0;
  return recordings.filter((r, i) => { total += size(r); return i === 0 || r.status !== 'done' || total <= budget; });
}

/**
 * Seeks a recorded video. MediaRecorder files often report an unknown (infinite) duration until the end is
 * reached once, and then cannot seek; jumping far ahead makes the browser compute it first.
 */
function seekRecording(v: HTMLVideoElement, seconds: number) {
  if (Number.isFinite(v.duration)) { v.currentTime = seconds; return; }
  let done = false;
  const back = () => { if (done) return; done = true; v.currentTime = seconds; };
  v.addEventListener('durationchange', back, { once: true });
  setTimeout(back, 1500); // Some engines never report the duration: seek anyway.
  v.currentTime = 1e101;
}

/** Identifies the open camera by device id, or by its label when the browser gives no id. */
const cameraKey = (s: MediaStream | null) => streamDeviceId(s) || (s?.getVideoTracks()[0]?.label ?? '');

/** One recording from opening the camera to closing it (ADR-095): raw camera picture and a skeleton copy. */
export type CameraRecording = { id: string; startedAt: number; endedAt: number | null; status: 'recording' | 'processing' | 'done'; raw: Blob | null; skeleton: Blob | null;
  /** What was recorded and whether the page stalled while recording (field report 2026-12-14). */
  format?: string; health?: RecordingHealth; skeletonWanted?: boolean };
/** Where a saved segment starts inside its camera recording. */
export type SegmentLink = { recordingId: string; offsetMs: number;
  /** The live page read this segment with the angle model, so 單片分析 does too, whatever the recogniser makes of the clip. */
  usedModel?: boolean };
/** Saved live results kept by the parent while the camera page is closed (ADR-092). Mutated in place. */
export type LiveKeep = {
  preferences: { facing: Facing; mirrored: boolean; record: boolean; referenceLines: boolean; moreGuides: boolean; /** The blue reference lines. */ blueLines: boolean };
  results: Session[];
  links: Record<string, SegmentLink>;
  getRecordings: () => CameraRecording[];
  setRecordings: (recordings: CameraRecording[]) => void;
  subscribe: (listener: () => void) => () => void;
};
export function createLiveKeep(): LiveKeep {
  const listeners = new Set<() => void>();
  let recordings: CameraRecording[] = [];
  return {
    preferences: { facing: 'user', mirrored: true, record: true, referenceLines: true, moreGuides: false, blueLines: true },
    results: [], links: {},
    getRecordings: () => recordings,
    setRecordings: next => { recordings = next; for (const listener of listeners) listener(); },
    subscribe: listener => { listeners.add(listener); return () => { listeners.delete(listener); }; },
  };
}

interface RecordingActions {
  clips?: VideoSources['clips'] | undefined;
  captureRole?: Role | null | undefined;
  onCompare?: VideoSources['assign'] | undefined;
  onFullAnalysis?: ((file: File, usedModel: boolean) => void) | undefined;
}

interface LivePanelProps extends RecordingActions {
  keep?: LiveKeep;
  model: File | null;
  side: Side;
  onSide: (side: Side) => void;
  disabled: boolean;
  body?: BodySize;
  onBody?: (b: BodySize) => void;
  onSaveSession?: (session: Session) => void;
}

export function LivePanel({ keep, model, side, onSide, disabled, onFullAnalysis, clips, captureRole, onCompare,
  body = clampBody({}), onBody = () => {}, onSaveSession }: LivePanelProps) {
  // Keep the same camera and recording choices when returning for the second take.
  const fallbackKeep = useRef<LiveKeep | null>(null);
  const store = keep ?? (fallbackKeep.current ??= createLiveKeep());
  const [referenceLines, setReferenceLines] = useState(store.preferences.referenceLines);
  /** Extra squat reference lines on the live picture; off by default and not drawn into the recording. */
  const [moreGuides, setMoreGuides] = useState(store.preferences.moreGuides);
  /** The blue reference lines have their own switch under the picture: off when they are too much. */
  const [blueLines, setBlueLines] = useState(store.preferences.blueLines);
  const lineNames = useLineNames();
  const [wordBoard] = useState<WordBoard>(() => new Map());
  const video = useRef<HTMLVideoElement>(null);
  const stream = useRef<MediaStream | null>(null);
  const engine = useRef<PoseEngine | null>(null);
  const analyzer = useRef<Analyzer | null>(null);
  const runInfo = useRef<Omit<LiveRunInfo, 'startedAt'> | null>(null);
  const segmentStart = useRef(0);
  const frameId = useRef<number | null>(null);
  const lastSampleMs = useRef<number | null>(null);
  const frameClock = useRef<ReturnType<typeof createStallMonitor> | null>(null);
  const watchdog = useRef<ReturnType<typeof setInterval> | null>(null);
  const gapLog = useRef(createLiveGapLog(STALL_THRESHOLD_MS));
  const [frameStalled, setFrameStalled] = useState(false);
  // ADR-167: camera angle shown on the picture while measuring; before that one position hint takes its place (ADR-168).
  const viewHold = useRef(createLiveView());
  const [cameraView, setCameraView] = useState<ViewKind | null>(null);
  const shownView = useRef<ViewKind | null>(null);
  // ADR-168: what to fix before measuring, and the squat prompts while measuring.
  const hintHold = useRef(createViewHold<PositionKind>(POSITION_POLICY.holdMs));
  const startTimer = useRef(createStartTimer());
  const [hint, setHint] = useState<PositionHint | null>(null);
  const [cues, setCues] = useState<Cue[]>([]);
  const liveChecks = useRef<ReturnType<typeof createLiveChecks> | null>(null), cueShow = useRef(createCueShow());
  // The last known angle: the pelvis number stays marked as oblique while the angle is worked out again after a stall.
  const obliqueView = useRef(false);
  // 「蹲得夠深」 as on an uploaded clip; held briefly so it does not flicker at the limit.
  const deepHold = useRef(createViewHold<boolean>(200)), [deep, setDeep] = useState(false);
  const [squatCues, setSquatCues] = useState(true);
  const squatRef = useRef(squatCues); squatRef.current = squatCues;
  const [reconnected, setReconnected] = useState(false);
  const opening = useRef<AbortController | null>(null);
  const canvas = useRef<HTMLCanvasElement | null>(null);
  const gate = useRef<ReturnType<typeof createReadyGate> | null>(null);
  const liveAngles = useRef<ReturnType<typeof createLiveAngles> | null>(null);
  // ADR-173: reference lines; they need to see the person stand, so they start in the wait before the start.
  const liveLines = useRef<ReturnType<typeof createLiveLines> | null>(null);
  // ADR-171: weights for this camera run's pose model. Squats only, as on the upload page; a failed load leaves the 3D estimate.
  const angleWeights = useRef<AngleStudentModel | null>(null);
  const newLiveAngles = (width: number, height: number) => createLiveAngles(width, height, () => squatRef.current ? angleWeights.current : null);
  const perf = useRef<ReturnType<typeof createPerformanceRecorder> | null>(null);
  const clockOffset = useRef(0);
  const warmUpMs = useRef(0);
  const pitchRec = useRef(createPitchRecorder());
  const noticeHold = useRef(createNoticeHold('live'));
  const [liveNotice, setLiveNotice] = useState<TrackingNotice | null>(null);
  const facingRef = useRef<Facing>('user');
  const [sensor, setSensor] = useState<'off' | 'on' | 'denied' | 'unsupported'>('off');
  const [livePitch, setLivePitch] = useState<number | null>(null);
  const [facing, setFacing] = useState(store.preferences.facing);
  const [mirrored, setMirrored] = useState(store.preferences.mirrored);
  const [cameraCount, setCameraCount] = useState(0);
  const [canSwitch, setCanSwitch] = useState(true);
  // Recordings (ADR-091, ADR-095): kept in memory on this device only, downloaded on request, never uploaded.
  const recordings = useSyncExternalStore(store.subscribe, store.getRecordings, store.getRecordings);
  const [record, setRecord] = useState(store.preferences.record);
  // The skeleton copy costs a full-frame canvas draw and a second encoder on every camera frame.
  const [recordSkeleton, setRecordSkeleton] = useState(true);
  // Start cue (field report 2026-12-14): a large check mark and an optional short beep, so a person
  // standing side-on does not have to keep looking back at the screen.
  const [beep, setBeep] = useState(true);
  const beepRef = useRef(beep); beepRef.current = beep;
  const [startCue, setStartCue] = useState(0);
  const [startGood, setStartGood] = useState(true);
  useEffect(() => {
    store.preferences = { facing, mirrored, record, referenceLines, moreGuides, blueLines };
  }, [store, facing, mirrored, record, referenceLines, moreGuides, blueLines]);
  const rec = useRef<{ id: string; raw: SegmentRecorder | null; skel: SegmentRecorder | null; mediaStartMs: number | null; timer: ReturnType<typeof setTimeout>; stalls: ReturnType<typeof createStallMonitor> } | null>(null);
  const pendingLink = useRef<SegmentLink | null>(null);
  const composite = useRef<{
    canvas: HTMLCanvasElement;
    annotate: NonNullable<ReturnType<typeof createRecordingLayer>>;
  } | null>(null);
  const overlayFrames = useRef<ReturnType<typeof createLiveOverlayFrames> | null>(null);
  const latest = useRef<LiveOverlayFrame | undefined>(undefined);
  const [state, setState] = useState<'off' | 'starting' | 'requesting' | 'live'>('off');
  const [preparing, setPreparing] = useState('');
  const [size, setSize] = useState({ width: 640, height: 360 });
  const [frame, setFrame] = useState<LiveOverlayFrame | undefined>();
  const sample = frame?.sample;
  // Start alongside Full, before the standing gate. Point estimates are not
  // the side-only pelvic tilt measurement and don't need its view classifier.
  const markerVariant = state === 'live' ? pelvisModelVariant(runInfo.current?.model) : 'full';
  const wantMarkers = referenceLines && state !== 'off' && (!model || state === 'live');
  const markers = usePelvisStudentStatus(wantMarkers, markerVariant);
  const angles = usePictureAngles();
  const recordingStyle = useRef<RecordingStyle>({ side, referenceLines, blueLines, angles, student: markers.model });
  recordingStyle.current = { side, referenceLines, blueLines, angles, student: markers.model };
  // ADR-101: experimental pelvic tilt change, side view only. Weights load when the camera first opens.
  const [pelvicWanted, setPelvicWanted] = useState(false);
  const pelvicWeights = usePelvicWeights(pelvicWanted);
  const pelvicTracker = useRef<ReturnType<typeof createPelvicTracker> | null>(null);
  // The frame loop is a long-lived closure: read the latest weights / body size through refs.
  const pelvicRef = useRef({ weights: pelvicWeights, body });
  pelvicRef.current = { weights: pelvicWeights, body };
  // A changed height/weight takes effect immediately: the next sample starts a fresh (primed) tracker and baseline.
  useEffect(() => { pelvicTracker.current = null; pelvicBase.current.reset(); }, [body.heightCm, body.massKg]);
  const pelvicBase = useRef(createLiveBaseline());
  /** Live view with persistence: a new view must hold 600 ms (same idea as view-hold-v1) before the card follows it. */
  const pelvicView = useRef<{ stable: boolean; cand: boolean; since: number }>({ stable: false, cand: false, since: 0 });
  const [livePelvic, setLivePelvic] = useState<{ side: boolean; point: PelvicPoint } | null>(null);
  const [recent, setRecent] = useState<Sample[]>([]);
  const [results, setResults] = useState<Session[]>(() => store.results);
  const [shown, setShown] = useState(0);
  const [ready, setReady] = useState<Ready | null>(null);
  const [measuring, setMeasuring] = useState(false);
  const [livePerf, setLivePerf] = useState<LivePerformance | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  // Leaving the camera page mid-segment saves that segment into the parent's keep instead of dropping it.
  useEffect(() => () => {
    const now = performance.now();
    opening.current?.abort(); endSegment(true, now); halt(now);
  }, []);
  useEffect(() => {
    if (!reconnected) return;
    const timer = setTimeout(() => setReconnected(false), 1800);
    return () => clearTimeout(timer);
  }, [reconnected]);
  useEffect(() => {
    const hidden = () => {
      if (document.visibilityState !== 'hidden') return;
      if (stream.current) stop('切換到其他分頁或 App 時，鏡頭已自動關閉並結束這一段量測。');
      else if (opening.current && !opening.current.signal.aborted) stop('已取消開啟鏡頭。');
    };
    document.addEventListener('visibilitychange', hidden);
    return () => document.removeEventListener('visibilitychange', hidden);
  });

  function halt(now = performance.now()) {
    if (watchdog.current !== null) clearInterval(watchdog.current);
    watchdog.current = null;
    stopRecording(now);
    frameClock.current = null;
    setFrameStalled(false); setReconnected(false);
    const v = video.current;
    if (v && frameId.current !== null) v.cancelVideoFrameCallback(frameId.current);
    frameId.current = null;
    stopCamera(stream.current, v); stream.current = null;
    engine.current?.close(); engine.current = null;
  }

  /** Ends the current live segment and keeps it for review / export. Never edits earlier samples. */
  function endSegment(unmounting = false, now = performance.now()): void {
    const a = analyzer.current, info = runInfo.current;
    analyzer.current = null;
    setMeasuring(false);
    latest.current = undefined;
    const link = pendingLink.current; pendingLink.current = null;
    if (a && info && a.samples.length) {
      gapLog.current.record(a.samples.at(-1), frameClock.current?.stalledMs(now) ?? 0);
      const session = liveSession(a.samples, { ...info, startedAt: segmentStart.current }, now, perf.current?.summary(), pitchRec.current.summary());
      const gaps = gapLog.current.finish(a.samples);
      if (gaps.length) session.liveFrameGaps = gaps;
      onSaveSession?.(session);
      if (link) store.links = { ...store.links, [session.metadata.sessionId]: { ...link, usedModel: session.samples.some(s => s.liveAngles?.source === 'model') } };
      if (unmounting) store.results = [session, ...store.results].slice(0, MAX_KEPT_SEGMENTS); // State setters do nothing after unmount.
      else { setResults(previous => [session, ...previous].slice(0, MAX_KEPT_SEGMENTS)); setShown(0); }
    }
  }

  function updateRecording(id: string, patch: Partial<CameraRecording>) {
    store.setRecordings(keepWithinBudget(store.getRecordings().map(r => r.id === id ? { ...r, ...patch } : r)));
  }

  /** Only the optional annotated copy includes the skeleton, reference lines and angles. */
  function startRecording(width: number, height: number, stalls: ReturnType<typeof createStallMonitor>) {
    if (!record || !stream.current || !canRecord()) return;
    const raw = startRecorder(stream.current);
    let skel: SegmentRecorder | null = null;
    if (recordSkeleton) {
      const c = document.createElement('canvas'); c.width = width; c.height = height;
      const annotate = createRecordingLayer(width, height);
      if (annotate && 'captureStream' in c) {
        composite.current = { canvas: c, annotate };
        drawComposite();
        skel = startCanvasRecorder(c);
      }
      if (!skel) composite.current = null;
    }
    if (!raw && !skel) return;
    const id = crypto.randomUUID();
    const timer = setTimeout(() => { stopRecording(); setNotice(`整段錄影已達 ${MAX_RECORDING_MS / 60000} 分鐘上限，之後不再錄影（量測照常進行）。`); }, MAX_RECORDING_MS);
    rec.current = { id, raw, skel, mediaStartMs: null, timer, stalls };
    const cameraFps = stream.current.getVideoTracks()[0]?.getSettings().frameRate ?? null;
    const format = recordingFormat(pickRecorderMime(t => MediaRecorder.isTypeSupported(t)), width, height, cameraFps);
    const recording: CameraRecording = { id, startedAt: Date.now(), endedAt: null, status: 'recording', raw: null, skeleton: null, format, skeletonWanted: recordSkeleton };
    store.setRecordings([recording, ...store.getRecordings()].slice(0, MAX_RECORDINGS));
  }

  /** Stops the camera recording; the videos become downloadable when the browser finishes writing them. */
  function stopRecording(now = performance.now()) {
    const r = rec.current;
    if (!r) return;
    const health = r.stalls.summary(now);
    if (health.endedDuringStall) drawComposite(true);
    rec.current = null; clearTimeout(r.timer); composite.current = null;
    updateRecording(r.id, { status: 'processing', endedAt: Date.now(), health });
    void Promise.all([r.raw ? r.raw.stop() : null, r.skel ? r.skel.stop() : null])
      .then(([raw, skeleton]) => updateRecording(r.id, { status: 'done', raw: raw ?? null, skeleton: skeleton ?? null }));
  }

  function drawComposite(stalled = false) {
    const target = composite.current, v = video.current;
    if (!target) return;
    const c = target.canvas;
    const ctx = c.getContext('2d');
    if (!ctx) return;
    if (v && v.readyState >= 2) ctx.drawImage(v, 0, 0, c.width, c.height);
    else { ctx.fillStyle = '#18212b'; ctx.fillRect(0, 0, c.width, c.height); }
    if (stalled) { drawCaption(ctx, '畫面卡住了 · 暫停量測'); return; }
    const current = latest.current;
    if (!current) return;
    const s = current.sample;
    target.annotate(ctx, current, recordingStyle.current);
    const k = s.liveAngles?.knee;
    const source = s.liveAngles ? SOURCE_SUFFIX[s.liveAngles.source] : '', style = recordingStyle.current;
    // The numbers beside the body already give the knees: writing them twice would show two numbers that differ by a moment.
    const text = `${style.referenceLines && style.angles?.has('knee') ? source && `膝、髖${source}　` : `左膝彎曲 ${showDegrees(k?.left)}　右膝彎曲 ${showDegrees(k?.right)}${source}　`}${(s.sourceTimeMs / 1000).toFixed(1)} 秒`;
    drawCaption(ctx, text);
  }

  function drawCaption(ctx: CanvasRenderingContext2D, text: string) {
    const size = Math.max(14, Math.round(ctx.canvas.width / 40));
    ctx.font = `600 ${size}px system-ui, sans-serif`;
    ctx.fillStyle = 'rgba(0,0,0,0.55)'; ctx.fillRect(0, 0, ctx.measureText(text).width + size, size * 1.8);
    ctx.fillStyle = '#fff'; ctx.textBaseline = 'middle'; ctx.fillText(text, size / 2, size * 0.9);
  }

  /** Wait hands-free for one still, full-body person before the next segment starts. */
  function enterWaiting() {
    gate.current?.reset(); liveAngles.current = null; liveLines.current = null; setReady(null); setFrame(undefined); setRecent([]);
    setLivePelvic(null); setReconnected(false); setHint(null); hintHold.current.reset(); startTimer.current.reset(); deepHold.current.reset(); setDeep(false); setCues([]);
  }

  /** Starts a new segment whose source time 0 is the camera media time of this frame (docs/ARCHITECTURE.md). */
  function beginSegment(width: number, height: number, mediaTimeMs: number) {
    const selection = fullFrameSelection(width, height);
    clockOffset.current = mediaTimeMs;
    perf.current = createPerformanceRecorder({ userAgent: navigator.userAgent, delegate: 'CPU', width, height, warmUpMs: warmUpMs.current, sourceClockOffsetMs: mediaTimeMs });
    if (runInfo.current) runInfo.current = { ...runInfo.current, selection, width, height };
    analyzer.current = createLiveAnalyzer(width, height, selection);
    frameClock.current?.measuring();
    gapLog.current = createLiveGapLog(STALL_THRESHOLD_MS);
    pelvicTracker.current = null; pelvicBase.current.reset(); setLivePelvic(null); pelvicView.current = { stable: false, cand: false, since: 0 };
    overlayFrames.current = createLiveOverlayFrames(width, height);
    segmentStart.current = performance.now(); lastSampleMs.current = null; pitchRec.current.reset();
    noticeHold.current = createNoticeHold('live', width, height); setLiveNotice(null);
    setFrame(undefined); setRecent([]); setMeasuring(true); setLivePerf(null); setCues([]);
    cueShow.current = createCueShow(); liveChecks.current = createLiveChecks(width, height, angleModelVariant(runInfo.current!.model) !== 'heavy');
    const r = rec.current;
    pendingLink.current = r && r.mediaStartMs !== null ? { recordingId: r.id, offsetMs: Math.max(0, mediaTimeMs - r.mediaStartMs) } : null;
  }

  function clearStaleFrame() {
    latest.current = undefined;
    if (!analyzer.current) gate.current?.reset();
    setFrameStalled(true); setFrame(undefined); setReady(null); viewHold.current.pause(); shownView.current = null; setCameraView(null); hintHold.current.reset(); startTimer.current.reset(); setHint(null); setCues([]);
    setLivePelvic(null); setLivePerf(null); setRecent([]); setReconnected(false);
  }

  function onFrame(meta: VideoFrameCallbackMetadata, monitor: ReturnType<typeof createStallMonitor>) {
    const v = video.current, a = analyzer.current, e = engine.current, c = canvas.current;
    if (!v || !e || !c) return;
    if (v.videoWidth !== c.width || v.videoHeight !== c.height) {
      stop('鏡頭畫面尺寸改變（可能是手機轉向），已結束這一段。請固定手機方向後重新開啟鏡頭。'); return;
    }
    const t = meta.mediaTime * 1000;
    const now = performance.now();
    const gap = monitor.frame(now, t);
    if (gap === null) return;
    if (gap > 0) {
      // The main thread may have been busy even when the watchdog could not run.
      gapLog.current.record(a?.samples.at(-1), gap);
      clearStaleFrame();
      if (a) setReconnected(true);
    }
    if (a) perf.current?.frame(t, meta.presentedFrames);
    if (rec.current && rec.current.mediaStartMs === null) rec.current.mediaStartMs = t; // Recording time 0 ≈ this frame.
    // Commit a new measurement (or clear a lost one) before painting this frame.
    if (dueForSample(lastSampleMs.current, t)) measureFrame(v, c, e, a, t, meta);
    drawComposite(!!a && !latest.current && analyzer.current === a);
  }

  function measureFrame(v: HTMLVideoElement, c: HTMLCanvasElement, e: PoseEngine, a: Analyzer | null,
    t: number, meta: VideoFrameCallbackMetadata) {
    const ctx = c.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(v, 0, 0, c.width, c.height); // Inference always sees the un-mirrored camera frame.
    const inferenceStart = performance.now();
    const candidates = e.detect(c, t); // The model keeps the raw monotonic camera clock across segments.
    const inferenceMs = performance.now() - inferenceStart;
    setFrameStalled(false);
    const person = candidates.length === 1 ? candidates[0]! : null;
    // Judged while upright, like an uploaded clip: a deep squat changes the proportions.
    const bent = person && (['left', 'right'] as const).some(s => (flexionProxy(kneeAngle(person, s, c.width, c.height)) ?? 0) > OFFLINE_CALIBRATION.relaxedMaxKneeFlexionDeg);
    const ratio = person && viewRatio(person, c.width, c.height);
    shownView.current = bent || (shownView.current && person && ratio !== null && lyingDown(person, c.width, c.height)) ? viewHold.current.bent(t) : viewHold.current.update(t, person && ratio !== null ? { ratio, yaw: shoulderYawDeg(person), turn: trunkTurnDeg(person) } : null, !!a);
    setCameraView(shownView.current); if (shownView.current) obliqueView.current = shownView.current === 'oblique';
    lastSampleMs.current = t;
    let current = a;
    const lines = liveLines.current ??= createLiveLines(c.width, c.height, angleModelVariant(runInfo.current!.model) !== 'heavy');
    if (!current) {
      lines(t, person, shownView.current);
      const r = gate.current?.observe(candidates, t) ?? null;
      liveAngles.current ??= newLiveAngles(c.width, c.height);
      liveAngles.current.warmUp(person, t, !!r && r.heldMs > 0);
      // ADR-168: one hint at a time; it must last 0.4 s before it replaces the one on the picture.
      const next = r && positionHint(candidates, r, c.width, c.height, squatRef.current && !!bent);
      // No 'stand still' until the angle is known: the tick needs it.
      const kind = hintHold.current.update(t, !next || (next.kind === 'hold' && !shownView.current) ? null : next.kind);
      setHint(old => next && kind === next.kind ? next : kind && old?.kind === kind ? old : null);
      const timer = r && next && startTimer.current.update(t, kind, next.kind, r, viewHold.current.changing() ? null : shownView.current);
      setReady(r && timer ? { ...r, heldMs: timer.heldMs } : r);
      if (!r || !timer?.start) return;
      setHint(null); hintHold.current.reset(); startTimer.current.reset(); setStartGood(timer.good);
      beginSegment(c.width, c.height, t);
      setNotice(r.feetClear === false ? '已開始，但腳看不清楚。兩隻腳都入鏡，才看得出膝蓋和腳尖有沒有對齊。' : '');
      setStartCue(n => n + 1); if (beepRef.current) playStartBeep();
      perf.current?.frame(t, meta.presentedFrames);
      current = analyzer.current!;
    }
    const next = current.step(candidates, t - clockOffset.current);
    if (!next) { if (current.full) { endSegment(); enterWaiting(); setNotice('已經量了 10 分鐘，先保存這一段。站好就會再開始下一段。'); } return; }
    lastSampleMs.current = t;
    const held = noticeHold.current.update(next);
    if (next.tracking.state === 'MANUAL_REVIEW_REQUIRED') {
      // The locked segment is never unlocked; it is saved as-is and the next one starts only after a fresh ready check.
      endSegment(); enterWaiting();
      const why = held && held.cause !== 'confirming' ? TRACKING_TEXT[held.cause].problem : TRACKING_TEXT['lost-track'].problem;
      setNotice(`${why}，這一段先停在這裡，已保存在下方。請站回畫面，站好就會再開始下一段。`);
      return;
    }
    // End-to-end latency: camera capture (or, if unavailable, frame presentation) to angle ready. Not inference time.
    const basis = meta.captureTime !== undefined ? 'capture-time' : 'presentation-callback';
    perf.current?.sample(next.sampleIndex, inferenceMs, performance.now() - (meta.captureTime ?? meta.presentationTime), basis);
    if (next.sampleIndex % LIVE_SAMPLING_HZ === 0) setLivePerf(perf.current?.summary() ?? null);
    next.liveAngles = (liveAngles.current ??= newLiveAngles(c.width, c.height)).read(next, t, shownView.current);
    const standing = lines(t, next.tracking.accepted ? next.landmarks : null, shownView.current);
    latest.current = overlayFrames.current!(next, shownView.current, standing);
    setFrame(latest.current); setLiveNotice(held);
    setDeep(deepHold.current.update(next.sourceTimeMs, squatRef.current && liveDeep(next, shownView.current, c.width, c.height)) ?? false);
    setCues(squatRef.current ? cueShow.current(next.sourceTimeMs, liveChecks.current?.(next, shownView.current, standing) ?? []) : []);
    const pw = pelvicRef.current.weights;
    if (!pelvicTracker.current && pw && pw !== 'error') pelvicTracker.current = createPelvicTracker(pw, pelvicRef.current.body);
    if (pelvicTracker.current) {
      // About 6 model steps per 10 Hz sample (≈2 ms on a desktop, measured in Node; phones are likely 3–5× slower).
      const tilt = pelvicTracker.current.push(next.sourceTimeMs, next.tracking.accepted ? next : null);
      const v = shownView.current ?? classifyView(next.landmarks, runInfo.current?.width ?? 1, runInfo.current?.height ?? 1), now = v === 'side' || v === 'oblique', pv = pelvicView.current;
      if (now !== pv.cand) { pv.cand = now; pv.since = next.sourceTimeMs; }
      if (pv.cand !== pv.stable && next.sourceTimeMs - pv.since >= 600) pv.stable = pv.cand;
      const sideView = pv.stable;
      const change = tilt === null ? null : pelvicBase.current.update(tilt, nearKneeFlexion(next), sideView);
      const point: PelvicPoint = { changeDeg: change, reason: change !== null ? null : !next.tracking.accepted ? 'not-tracked' : tilt === null ? 'missing-landmark' : sideView ? 'baseline-pending' : 'not-side' };
      setLivePelvic({ side: sideView, point });
      latest.current = { ...latest.current, pelvis: sideView ? showTiltChange(point.changeDeg) : null };
    }
    setRecent(previous => [...previous.filter(s => next.sourceTimeMs - s.sourceTimeMs <= CHART_WINDOW_MS), next]);
  }

  /** Opens the camera; facing/mirror can be passed directly when switching, before React state updates land. */
  async function start(useFacing: Facing = facing, useMirrored: boolean = mirrored): Promise<boolean> {
    setError(''); setNotice(''); viewHold.current.reset(); shownView.current = null; setCameraView(null);
    const v = video.current;
    if (!v) return false;
    const reason = cameraUnavailableReason({ isSecureContext: window.isSecureContext, hasMediaDevices: !!navigator.mediaDevices?.getUserMedia, hasFrameCallback: 'requestVideoFrameCallback' in HTMLVideoElement.prototype });
    if (reason) { setError(reason); return false; }
    opening.current?.abort();
    const controller = new AbortController(); opening.current = controller;
    setState('starting');
    if (beepRef.current) primeBeep(); // Browsers allow sound only after a click; this click counts.
    setPreparing(model ? '讀取本機模型…' : '準備辨識功能…');
    try {
      const prepareStart = performance.now();
      // ADR-100: the live camera uses Pose Landmarker Full (= LIVE_MODEL_VARIANT; written as a literal so the e2e
      // module mocks need not export it). A chosen local .task still wins.
      const runtime = preparePoseRuntime(controller.signal);
      const asset = await modelBytes(model, controller.signal, true, 'full', message => setPreparing(message));
      controller.signal.throwIfAborted();
      const modelPreparationMs = performance.now() - prepareStart;
      const variant = angleModelVariant({ assetId: asset.id, assetSha256: asset.hash });
      angleWeights.current = null;
      if (variant) void loadAngleStudent(variant).then(m => { if (!controller.signal.aborted) angleWeights.current = m; }, () => undefined);
      // The WASM runtime can take time to load. Keep the camera off until it is ready.
      setPreparing('準備辨識程式…');
      const files = await runtime;
      controller.signal.throwIfAborted();
      setPreparing('啟動辨識…');
      // Bound initialisation separately from the model and WASM downloads.
      const prepared = await waitForStartup(createSinglePoseEngine(asset.bytes, undefined, files),
        controller.signal, 30_000, new Error('啟動太久沒有回應，請重新開啟鏡頭。'), late => late.close());
      if (controller.signal.aborted) { prepared.close(); return false; }
      engine.current = prepared;
      setState('requesting');
      setPreparing('等待鏡頭授權與畫面…');
      const opened = await openCamera(v, useFacing, controller.signal, attempt =>
        setPreparing(attempt === 1 ? '鏡頭尚未就緒，正在重試…' : '鏡頭仍未就緒，正在最後一次重試…'));
      if (controller.signal.aborted) {
        stopCamera(opened, v.srcObject === opened ? v : null);
        return false;
      }
      stream.current = opened;
      setPelvicWanted(true);
      // Count cameras after permission (labels and ids are filled then). Any device with 2+ cameras may switch.
      void listCameras().then(c => { if (stream.current === opened) setCameraCount(c.length); }).catch(() => undefined);
      warmUpMs.current = performance.now() - prepareStart;
      const width = v.videoWidth, height = v.videoHeight;
      const c = document.createElement('canvas'); c.width = width; c.height = height; canvas.current = c;
      setSize({ width, height });
      runInfo.current = { width, height, selection: fullFrameSelection(width, height), displayMirrored: useMirrored, appVersion: pkg.version, modelPreparationMs,
        model: { packageVersion: MODEL_VERSION, assetId: asset.id, assetSha256: asset.hash, delegate: 'CPU' } };
      // A new MediaStream starts its own media clock. Within one stream keep timestamps monotonic.
      lastSampleMs.current = null;
      const monitor = createStallMonitor(STALL_THRESHOLD_MS, undefined, performance.now());
      frameClock.current = monitor;
      gate.current = createReadyGate(width, height); enterWaiting(); startRecording(width, height, monitor);
      let starting = true, rearmed = false;
      const scheduleFrame = () => {
        const id = v.requestVideoFrameCallback((_, meta) => {
          if (frameId.current !== id || frameClock.current !== monitor || stream.current !== opened) return;
          scheduleFrame();
          onFrame(meta, monitor);
          if (analyzer.current) starting = false;
        });
        frameId.current = id;
      };
      scheduleFrame();
      // No next callback is guaranteed. Clear the screen independently of sampling and recording.
      let paused = false;
      watchdog.current = setInterval(() => {
        if (frameClock.current !== monitor) return;
        const stalledMs = monitor.stalledMs(performance.now());
        const stale = stalledMs > 0;
        if (stale) {
          // Starting an encoder can strand a pending callback even after
          // preview succeeded. Resubscribe once on the same stream. Never
          // infer on a timer or reset a segment that has already measured.
          if (starting && !rearmed && frameId.current !== null) {
            rearmed = true;
            v.cancelVideoFrameCallback(frameId.current);
            scheduleFrame();
          } else if (starting && stalledMs >= 5_000) {
            stop('鏡頭沒有畫面，已停止。請重新開啟鏡頭。');
            return;
          }
          if (!paused || latest.current) clearStaleFrame();
          drawComposite(true);
        }
        paused = stale;
      }, 80);
      setState('live');
      return true;
    } catch (e) {
      // A cancelled attempt may finish after the next one has already opened.
      if (controller.signal.aborted) return false;
      controller.abort();
      halt();
      setState('off');
      setError(e instanceof DOMException ? cameraErrorMessage(e) : e instanceof Error ? e.message : String(e));
      return false;
    } finally {
      if (opening.current === controller) opening.current = null;
    }
  }

  /** Front/rear switch while live: saves the current segment, then reopens the other camera. Mirror only the front one. */
  async function switchCamera() {
    const previousFacing = facing, previousMirrored = mirrored, previousId = cameraKey(stream.current);
    const next: Facing = facing === 'user' ? 'environment' : 'user';
    setFacing(next); setMirrored(next === 'user');
    stop();
    if (!await start(next, next === 'user')) return;
    const nowId = cameraKey(stream.current);
    if (previousId && nowId === previousId) {
      // Two cameras, but neither says which way it faces (e.g. webcam + virtual camera): the browser reopened the same one.
      setFacing(previousFacing); setMirrored(previousMirrored); setCanSwitch(false);
      if (runInfo.current) runInfo.current = { ...runInfo.current, displayMirrored: previousMirrored };
      setNotice('這台裝置分不出前後鏡頭，仍是同一顆鏡頭。前一段（如果有）已保存在下方。');
      return;
    }
    setNotice(`已切換到${next === 'user' ? '前' : '後'}鏡頭。前一段（如果有）已保存在下方。`);
  }

  function stop(message = '已停止鏡頭。') {
    opening.current?.abort();
    const now = performance.now();
    endSegment(false, now); halt(now); setState('off'); setFrame(undefined); setReady(null); setNotice(message);
  }

  function restart() {
    if (!canvas.current) return;
    endSegment(); enterWaiting();
    setNotice('前一段已保存在下方。站好就會再開始下一段。');
  }

  // Phone tilt sensor (ADR-080): readings during a measured segment; its median becomes the segment's camera pitch.
  facingRef.current = facing;
  useEffect(() => {
    if (sensor !== 'on') return;
    const onTilt = (e: DeviceOrientationEvent) => {
      const p = pitchFromOrientation(e.beta, e.gamma, facingRef.current);
      setLivePitch(p);
      if (analyzer.current) pitchRec.current.add(p);
    };
    window.addEventListener('deviceorientation', onTilt);
    return () => window.removeEventListener('deviceorientation', onTilt);
  }, [sensor]);
  async function enableSensor() { const r = await requestOrientationPermission(); setSensor(r === 'granted' ? 'on' : r); }

  const live = state === 'live';
  const pill = livePill(cameraView, cues, liveNotice, sample?.liveAngles?.source, deep);
  // The picture sits below the settings card (a full screen down on a phone): bring it up once the camera is on.
  useEffect(() => {
    if (live) document.getElementById('live-view-title')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, [live]);
  const showReferenceLines = live && measuring && !frameStalled && referenceLines;
  const guideFrame = useMemo(() => showReferenceLines && moreGuides && sample ? liveGuideFrame(sample, size.width, size.height, cameraView) : undefined, [showReferenceLines, moreGuides, sample, size.width, size.height, cameraView]);
  const guideHeld = useHeldGuides(sample, guideFrame, size.width, size.height);
  const markerSample = showReferenceLines && frame?.pelvisView ? frame.sample : undefined;
  const pelvisDrawing = useMemo(() => markerSample ? pelvisPointsForFrame(markerSample, undefined, markers.model, size.width, size.height, frame?.pelvisView) : null,
    [markerSample, frame?.pelvisView, markers.model, size.width, size.height]);
  const pct = (s: 'left' | 'right') => { const value = analyzer.current ? coverage(analyzer.current.samples, s) : null; return value === null ? 'N/A' : `${(value * 100).toFixed(0)}%`; };
  const result = results[shown] ?? null;
  // Saved segment: the same whole-clip computation as an uploaded video, for its CSV export (side-view samples only).
  const [resultPelvic, setResultPelvic] = useState<Map<number, PelvicPoint> | null>(null);
  useEffect(() => {
    setResultPelvic(null);
    // Never during live measurement: the whole-clip pass would compete with the camera loop.
    if (!result || live || !pelvicWeights || pelvicWeights === 'error') return;
    const W = result.metadata.sourceWidthPx, H = result.metadata.sourceHeightPx;
    // Saved segment: fixed camera, so use the whole-clip view (like an uploaded clip). Oblique is kept as reference only.
    const view = wholeClipView(result.samples, W, H);
    if (view !== 'side' && view !== 'oblique') return;
    const ctl = new AbortController();
    void sessionPelvicTiltAsync(result.samples, pelvicWeights, body, () => true, ctl.signal).then(m => { if (m) setResultPelvic(m); });
    return () => ctl.abort();
  }, [result, live, pelvicWeights, body]);
  const resultLink = result ? store.links[result.metadata.sessionId] : undefined;
  const resultRec = resultLink ? recordings.find(r => r.id === resultLink.recordingId) : undefined;

  const resultLift = useMemo(() => result ? liftSession(result.samples, result.metadata.sourceWidthPx, result.metadata.sourceHeightPx, result.cameraPitch?.deg) : null, [result]);
  // ADR-113: a saved segment filmed from the front or obliquely shows the 3D-skeleton knee curve (same rule as uploads).
  const resultView = useMemo(() => result ? wholeClipView(result.samples, result.metadata.sourceWidthPx, result.metadata.sourceHeightPx) : null, [result]);
  const resultFar = useMemo(() => result ? occludedSide(result.samples, resultView) : null, [result, resultView]);
  const resultFarLen = useMemo(() => nearLegLength(resultLift?.poses, resultFar), [resultLift, resultFar]);
  // ADR-169: the saved curve is what the live page showed; older kept segments fall back to the whole-clip rule.
  const resultShown = useMemo(() => result?.samples.some(s => s.liveAngles) ?? false, [result]);
  const resultSources = useMemo(() => new Set(result?.samples.map(s => s.liveAngles?.source)), [result]);
  const resultEstimate = resultSources.has('model') ? '模型估計，和站直比' : resultSources.has('3d') ? '3D 估計' : null;
  const resultMetric = resultShown ? 'kneeLive' : defaultChartMetric(resultView, !!resultLift && resultLift.poses.size > 0);
  // Playback of a saved segment's video inside the page (ADR-092): the chart cursor and 3D skeleton follow the video time.
  const [playKind, setPlayKind] = useState<'skeleton' | 'raw'>('skeleton');
  const [playMs, setPlayMs] = useState<number | null>(null);
  const playBlob = resultRec ? (resultRec[playKind] ?? resultRec.raw ?? resultRec.skeleton) : null;
  const offsetS = (resultLink?.offsetMs ?? 0) / 1000;
  const player = useRef<HTMLVideoElement>(null);
  // Ignores the far-ahead jump of seekRecording, which is only there to make the browser compute the duration.
  const onPlayTime = (v: HTMLVideoElement) => { if (Number.isFinite(v.duration) && v.currentTime <= v.duration) setPlayMs((v.currentTime - offsetS) * 1000); };
  const gaps = result?.liveFrameGaps;
  const endedInGap = gaps?.at(-1)?.resumeSourceTimeMs === null;
  const playGap = playMs === null ? endedInGap : inLiveGap(gaps, playMs);
  const outside = !playGap && playMs !== null && !!result && (playMs < -150 || playMs > (result.samples.at(-1)?.sourceTimeMs ?? 0) + 150);
  const [playUrl, setPlayUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!playBlob) { setPlayUrl(null); return; }
    const url = URL.createObjectURL(playBlob); setPlayUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [playBlob]);
  // Segments of one camera session share the same video: choosing another segment only seeks it.
  useEffect(() => { const v = player.current; if (v && v.readyState >= 1) seekRecording(v, offsetS); }, [offsetS, playUrl]);
  useEffect(() => { setPlayMs(null); }, [shown, results, playKind]);
  // Mirror saved results into the parent's keep so they come back when the camera page reopens.
  useEffect(() => { store.results = results; }, [store, results]);
  // Never search past a gap or an invalid observation for an older pose.
  const cursorMs = playGap || outside || (playBlob && playMs === null) ? null : playMs ?? result?.samples.at(-1)?.sourceTimeMs ?? null;
  const pointed = result && cursorMs !== null ? nearestSample(result.samples, cursorMs, 150) : undefined;
  const resultLast = pointed?.tracking.accepted && (pointed.left.valid || pointed.right.valid) && resultLift?.poses.has(pointed.sampleIndex) ? pointed : undefined;

  return <>
    <section className="card camera-setup" aria-labelledby="live-title">
      <div className="card-head"><h2 id="live-title" tabIndex={-1}>
        即時鏡頭{captureRole && (captureRole === 'before' ? ' · 錄製前測' : ' · 錄製後測')}
      </h2>
        <div className="actions">
          {state === 'off' && !model && <FullPreload />}
          {state === 'off' && <button className="primary" disabled={disabled} onClick={() => void start()}>{error === MODEL_LOAD_ERROR ? '重試開啟鏡頭' : '開啟鏡頭'}</button>}
          {(state === 'starting' || state === 'requesting') && <>
            <span className="small" role="status">{preparing}</span>
            <button className="secondary" onClick={() => stop('已取消開啟鏡頭。')}>取消準備</button>
          </>}
          {live && measuring && <button className="secondary" onClick={restart}>結束這一段</button>}
          {live && <button className="primary" onClick={() => stop()}>停止</button>}
        </div>
      </div>
      <div className="live-options">
        {state === 'off' && <label className="compact">鏡頭方向<select value={facing} onChange={e => { const f = e.target.value as Facing; setFacing(f); setMirrored(f === 'user'); }}><option value="user">前鏡頭</option><option value="environment">後鏡頭</option></select></label>}
        {live && cameraCount > 1 && canSwitch && <button className="secondary" onClick={() => void switchCamera()}>切換到{facing === 'user' ? '後' : '前'}鏡頭</button>}
        <label className="switch"><input type="checkbox" role="switch" checked={record} disabled={state !== 'off'} onChange={e => setRecord(e.target.checked)} /><span>錄下整段影片</span></label>
        <label className="compact">顯示側別<select value={side} onChange={e => onSide(e.target.value as Side)}><option value="both">左右都看</option><option value="left">只看左邊</option><option value="right">只看右邊</option></select></label>
      </div>
      {/* Rarely changed settings stay folded, so on a phone the camera picture is close to the top. */}
      <details className="fold live-more"><summary>更多設定</summary><div className="live-options">
        {record && <label className="switch"><input type="checkbox" role="switch" checked={recordSkeleton} disabled={state !== 'off'} onChange={e => setRecordSkeleton(e.target.checked)} /><span>同時錄含骨架影片（較耗電腦效能）</span></label>}
        <label className="switch"><input type="checkbox" role="switch" checked={beep} onChange={e => { setBeep(e.target.checked); if (e.target.checked) primeBeep(); }} /><span>開始時提示音</span></label>
        <label className="switch"><input type="checkbox" role="switch" checked={mirrored} disabled={state !== 'off'} onChange={e => setMirrored(e.target.checked)} /><span>畫面像照鏡子</span></label>
        <label className="switch"><input type="checkbox" role="switch" checked={squatCues} onChange={e => setSquatCues(e.target.checked)} /><span>深蹲提示（紅線）</span></label>
        <label className="switch"><input type="checkbox" role="switch" checked={referenceLines} onChange={e => setReferenceLines(e.target.checked)} /><span>顯示標線</span></label>
        {referenceLines && <label className="switch"><input type="checkbox" role="switch" checked={moreGuides} onChange={e => setMoreGuides(e.target.checked)} /><span>更多參考線 Beta（不錄進影片）</span></label>}
        {sensor === 'off' && TILT_SENSOR_LIKELY && <button className="secondary" onClick={() => void enableSensor()}>讀取手機俯角</button>}
        {sensor === 'on' && <span className="muted small">{livePitch === null ? '等待手機傾斜感測器…（筆電通常沒有）' : `鏡頭俯角 ${livePitch.toFixed(0)}°（手機感測器）`}</span>}
        {sensor === 'denied' && <span className="muted small">未取得傾斜感測器權限（iPhone 需在 https 網址按按鈕允許）。</span>}
        {sensor === 'unsupported' && <span className="muted small">這個瀏覽器沒有傾斜感測器。</span>}
      </div></details>
      {state === 'off' && !error && !notice && <p className="muted small">
        一個人入鏡，頭到腳都要看得到。站好幾秒就會自動開始。前測和後測請用同一個位置、方向和站姿拍，腳尖盡量朝前。
      </p>}
      {record && !canRecord() && <p role="status" className="notice">瀏覽器不支援錄影，僅能保存量測。</p>}
      {!record && <p role="status" className="notice">本次只量測，沒有原片可供比較。</p>}
      {live && record && canRecord() && !rec.current && <p role="status">目前未錄影，量測仍在進行。</p>}
      {live && rec.current?.raw && recordSkeleton && !rec.current.skel &&
        <p role="status" className="small muted">無法錄製含骨架影片，仍會保留原片。</p>}
      {error === MODEL_LOAD_ERROR && <p>可到「上傳影片」選擇本機模型。</p>}{error && <p role="alert" className="error">{error}</p>}{notice && <p role="status" className="notice">{notice}</p>}
    </section>
    <section className="card" aria-labelledby="live-view-title" hidden={!live && state !== 'requesting'}><h2 id="live-view-title">即時畫面與角度</h2>
      {live && <p role="status" className={measuring && sample?.tracking.accepted && (sample.left.valid || sample.right.valid) && !liveNotice ? 'live-status' : 'live-status wait'}>
        <span>{frameStalled ? '畫面卡住了，先暫停量測' : measuring ? liveStatus(sample, liveNotice) : hint && hint.kind !== 'hold' ? positionText(hint, mirrored).filter(Boolean).join('，') : waitStatus(ready)}</span>
        {reconnected && !frameStalled && <span className="small">畫面恢復了</span>}
        <span className="live-status-end">{rec.current && <span className="recording-indicator">錄影中</span>}
          {/* The page scrolls to the picture when measuring starts; keep a way to stop right here. */}
          <button type="button" className="secondary live-stop" aria-label="停止鏡頭（畫面旁）" onClick={() => stop()}>停止</button></span>
      </p>}
      <div className="workspace"><div className="stage-col">
        <div className={mirrored ? 'video-stage mirrored' : 'video-stage'}
          style={{ '--source-ratio': size.width / size.height } as CSSProperties} hidden={state === 'off'}>
          <video ref={video} playsInline muted aria-label="即時鏡頭畫面" />
          {!frameStalled && <Overlay sample={sample} width={size.width} height={size.height} side={side} muted={showReferenceLines} />}
          {showReferenceLines && <BodyReferenceOverlay sample={sample} shown={cameraView} lines={frame?.lines} references={blueLines} width={size.width} height={size.height} board={wordBoard} mirrored={mirrored} names={lineNames} />}
          {guideFrame && <GuideOverlay sample={sample} frame={guideFrame} width={size.width} height={size.height} board={wordBoard} mirrored={mirrored} names={lineNames} held={guideHeld} />}
          {live && !frameStalled && measuring && pill?.tone === 'bad' && sample && <CueLines cues={cues} landmarks={sample.landmarks} width={size.width} height={size.height} />}
          {live && !frameStalled && measuring && !(startCue > 0 && startGood && !liveNotice && pill?.tone === 'wait') && <StatusPill pill={pill} />}
          {live && !frameStalled && !measuring && hint && <PositionGuide hint={hint} held={(ready?.heldMs ?? 0) / READY_POLICY.holdMs} width={size.width} height={size.height} mirrored={mirrored} />}
          {live && measuring && startCue > 0 && <StartCue key={startCue} squat={squatCues} good={startGood} width={size.width} height={size.height} onDone={() => setStartCue(0)} />}
          {markerSample && pelvisDrawing && <PelvisOverlay sample={markerSample} points={pelvisDrawing} width={size.width} height={size.height} board={wordBoard} mirrored={mirrored} names={lineNames} />}
          {showReferenceLines && sample?.liveAngles && <AngleWords sample={sample} shown={cameraView} angles={liveAngleTexts(sample, side, livePelvic?.side ? showTiltChange(livePelvic.point.changeDeg) : null)} moving width={size.width} height={size.height} board={wordBoard} mirrored={mirrored} />}
          {showReferenceLines && <OverlayWords board={wordBoard} width={size.width} height={size.height} />}
        </div>
        {live && referenceLines && markers.failed && <div className="actions">
          <span role="status" className="small">團隊標線載入失敗</span>
          <button type="button" className="secondary small" onClick={markers.retry}>重試標線</button>
        </div>}
        {live && referenceLines && !markers.model && !markers.failed && <p role="status" className="small muted">載入團隊標線…</p>}
        {showReferenceLines && markers.model && sample?.tracking.accepted && !pelvisDrawing &&
          <p className="small muted">這一格無法估計骨盆標線</p>}
        {showReferenceLines && <LineLegend view={sample && referenceView(sample.landmarks, size.width, size.height, cameraView)} checks={false} alerts={squatCues && cameraView !== 'oblique'} standing={blueLines} onStanding={setBlueLines} guides={!!guideFrame && guideFrame.view !== 'oblique'} live pelvis={pelvisDrawing?.kind} names={lineNames} onNames={setLineNames} />}
        {showReferenceLines && <AnglePicker offer={anglesFor(cameraView, { pelvis: true })} />}
        {live && measuring && livePerf && <PerformanceDetails perf={livePerf} />}
      </div><div className="readout" data-sample-index={sample?.sampleIndex} data-source-time-ms={sample?.sourceTimeMs}>
        <div className="group"><h3 className="group-title">{liveAnglesTitle(sample?.liveAngles)}</h3>
        <LiveAnglesTable sample={sample} trunkHot={measuring && trunkLeanFlagged(cues)} side={side} notice={liveNotice} stalled={frameStalled}>
          <p>膝彎曲是大腿和小腿之間的彎曲，髖彎曲是上身和大腿之間的彎曲，站直約 0°。側面用畫面上的 2D 角度，看得出方向時，往後伸展是負值；正面和斜前方用團隊模型估計，顯示和開始前站好時比彎了多少。模型還沒載入，或「深蹲提示」關閉後的下一段，改用 3D 估計，站直時不一定是 0°。</p>
          <p>上身前傾、小腿前傾是和畫面垂直線的夾角，0° = 直立，手機要擺正。上身前傾在側面量畫面，斜拍用 3D 估計；小腿前傾取靠近鏡頭的腳。兩個都不在正面顯示。</p>
          {(['left', 'right'] as const).filter(s => side === 'both' || side === s).map(s => <p key={s}>{s === 'left' ? '左' : '右'}膝 2D 內角（髖–膝–踝）{showAngle(sample?.[s])}，暫定屈曲 proxy {sample?.[s].valid ? `${flexionProxy(sample[s])!.toFixed(1)}°` : 'N/A'}，本段有效比例 {pct(s)}。</p>)}
        </LiveAnglesTable>
{live && livePelvic?.side && <div className="measurements"><PelvicMetric point={livePelvic.point} state={pelvicWeights === 'error' ? 'error' : 'ready'} body={body} onBody={onBody} oblique={obliqueView.current} /></div>}</div></div></div>
      {live && recent.length > 1 && <><p className="muted small">最近 15 秒的膝彎曲</p><AngleChart samples={recent} metric="kneeLive" side={side} timeMs={recent.at(-1)!.sourceTimeMs} size={size} /></>}
    </section>
    {recordings.length > 0 && <section className="card recordings" aria-labelledby="recordings-title">
      <div className="card-head">
        <h2 id="recordings-title">整段錄影</h2>
        <span className="small muted">僅存本分頁，重整前請下載。</span>
      </div>
      {recordings.map((r, i) => <RecordingRow key={r.id} r={r} latest={i === 0} live={state !== 'off'}
        measured={Object.values(store.links).some(link => link.recordingId === r.id)}
        usedModel={Object.values(store.links).some(link => link.recordingId === r.id && !!link.usedModel)}
        clips={clips} captureRole={captureRole} onCompare={onCompare} onFullAnalysis={onFullAnalysis} />)}
    </section>}
    {result && <section className="card" aria-labelledby="live-saved-title"><div className="card-head"><h2 id="live-saved-title">已保存的量測段與匯出</h2>
      {results.length > 1 && <label className="compact">選擇量測段<select value={shown} onChange={e => setShown(Number(e.target.value))}>{results.map((r, i) => <option key={r.metadata.sessionId} value={i}>{i === 0 ? '最新一段' : `前 ${i} 段`} · {(r.durationMs / 1000).toFixed(1)} 秒 · {r.samples.length} 格</option>)}</select></label>}</div>
      <div className="segment-summary">
        <p>這一段共 {result.samples.length} 格、{(result.durationMs / 1000).toFixed(1)} 秒。</p>
        <div className="actions">
          <button className="secondary" onClick={() => downloadFile(`knee-live-${result.metadata.sessionId}.csv`, toCsv(result, resultPelvic ? { pelvic: resultPelvic, body, ...(resultView === 'oblique' && { oblique: new Set(result.samples.map(s => s.sampleIndex)) }) } : undefined), 'text/csv;charset=utf-8')}>下載 CSV</button>
          <button className="secondary" onClick={() => downloadFile(`research-live-${result.metadata.sessionId}.json`, JSON.stringify(result, null, 2), 'application/json')}>下載研究 JSON</button>
        {live && <p className="muted small">停止鏡頭後才會計算骨盆前傾變化。</p>}</div>
      </div>
      {!!gaps?.length && <>
        <p role="status" className="compare-warning live-gap-summary">
          畫面卡住 {gaps.length} 次，{endedInGap ? '停止前還沒恢復' : '後來都恢復了'}。卡住時沒有量測。
        </p>
        <details className="live-perf live-gap-times"><summary>查看卡住的時間</summary>
          <ol>{gaps.map((gap, i) => {
            const next = result.samples[gap.afterSampleIndex + 1];
            return <li key={i}>本段第 {(gap.afterSourceTimeMs / 1000).toFixed(3)} 秒起卡住 {(gap.wallDurationMs / 1000).toFixed(2)} 秒。
              {next && gap.resumeSourceTimeMs !== null
                ? `第 ${(gap.resumeSourceTimeMs / 1000).toFixed(3)} 秒恢復，左膝${next.left.valid ? '有' : '沒有'}角度、右膝${next.right.valid ? '有' : '沒有'}角度。`
                : '停止前還沒恢復。'}
            </li>;
          })}</ol>
        </details>
      </>}
      {result.livePerformance && <PerformanceDetails perf={result.livePerformance} />}
        {playUrl && <div className="segment-playback">
          {resultRec?.raw && resultRec.skeleton && <div className="actions" role="group" aria-label="播放哪一支影片">
            <button className={playKind === 'skeleton' ? 'primary' : 'secondary'} aria-pressed={playKind === 'skeleton'} onClick={() => setPlayKind('skeleton')}>看含骨架</button>
            <button className={playKind === 'raw' ? 'primary' : 'secondary'} aria-pressed={playKind === 'raw'} onClick={() => setPlayKind('raw')}>看原始畫面</button></div>}
          <video ref={player} key={playUrl} src={playUrl} controls playsInline muted aria-label="這一段的錄影"
            onLoadedMetadata={e => seekRecording(e.currentTarget, offsetS)}
            onSeeking={e => onPlayTime(e.currentTarget)} onTimeUpdate={e => onPlayTime(e.currentTarget)} onSeeked={e => onPlayTime(e.currentTarget)} />
          {playMs !== null && playGap && <p className="muted small playback-gap">這時畫面卡住了，沒有量測。</p>}
          {outside && <p className="muted small">目前在量測段外。</p>}
          <p className="muted small">已跳到這一段開始的位置（第 {offsetS.toFixed(1)} 秒）。</p>
        </div>}
        {resultMetric === 'kneeLive' && <p className="muted small">膝彎曲曲線是量測當時畫面上的數字{resultEstimate ? `，不是側面的部分是${resultEstimate === '3D 估計' ? ' ' : ''}${resultEstimate}` : '（2D）'}。</p>}
        {resultMetric === 'knee3d' && <p className="muted small">{resultView === 'frontal' ? '正面拍攝' : resultView === 'oblique' ? '斜角拍攝' : '看不出拍攝方向'} · 膝彎曲曲線是 3D 估計</p>}
        <AngleChart samples={result.samples} side={side} metric={resultMetric} poses={resultLift?.poses ?? null} size={{ width: result.metadata.sourceWidthPx, height: result.metadata.sourceHeightPx }} timeMs={cursorMs} gaps={gaps} />
        {resultLift && resultLast && <Skeleton3D sample={resultLast} points={resultLift.poses.get(resultLast.sampleIndex)} note={calibrationNote(resultLift.context)} pitchText={pitchLabel(result.cameraPitch)} uprightDeg={resultLift.uprightDeg} supportDeg={resultLift.supportDeg ?? null} farSide={resultFar} farLegLength={resultFarLen} kneeLabels={resultLast.liveAngles && { left: showDegrees(resultLast.liveAngles.knee.left), right: showDegrees(resultLast.liveAngles.knee.right) }} />}
        {resultLink && !resultRec && <p className="muted small">原片已釋放，角度仍可下載。</p>}
        {resultRec?.status === 'recording' && <p className="muted small">鏡頭還在錄影，按「停止」關閉鏡頭後就能播放這一段。</p>}
        {resultRec?.status === 'processing' && <p className="muted small">影片處理中…</p>}
      <p className="small muted">影片和人體資料請妥善保管。</p>
    </section>}
    <details className="fold usage-guide"><summary>使用說明</summary>
      <PreparationHelp />
      <ShootingTips ids={LIVE_TIP_IDS} />
      <p>全身入鏡，站穩 {(READY_POLICY.holdMs / 1000).toFixed(1)} 秒後自動量測。找不到人時，請看畫面上的提示。一段結束後，重新站好就會開始下一段。</p>
      <p>錄影從開啟到關閉鏡頭。按「停止」後，在原片旁按「設為前測」或「設為後測」。同一分頁也可直接選「本頁錄影」。比較限 {MAX_DURATION_SECONDS / 60} 分鐘、500 MB 以內的原片。</p>
      <p>影像只在本機處理，不會上傳。分頁暫存最近 {MAX_KEPT_SEGMENTS} 段量測與 {MAX_RECORDINGS} 次錄影。每次最多錄 {MAX_RECORDING_MS / 60000} 分鐘，超過約 {RECORDING_BUDGET_BYTES / 1024 / 1024} MB 會先釋放舊錄影。請在關閉或重整前下載。</p>
      <p>膝、髖彎曲在側面顯示 2D 角度，正面和斜前方顯示模型估計，和上傳影片、前後測比較用同一種算法。上身前傾、小腿前傾在側面和斜角顯示。目標每秒 {LIVE_SAMPLING_HZ} 次。側面可辨別方向時，過伸顯示負值。模型估計以開始前站好的姿勢為 0°，所以要先站直。關閉「深蹲提示」時改用 3D 估計，站直時不一定是 0°。左右依個案身體，鏡像只改變畫面。N/A 代表無有效量測，曲線斷開。</p>
      <p>量測時超過 {STALL_THRESHOLD_MS / 1000} 秒沒有新影格，暫停顯示角度和標線。影格接回後，各膝分別判定。停止後可展開「查看卡住的時間」核對接回的首筆取樣。</p>
      <p>開啟「顯示標線」後，量測時會以紫色標出團隊模型估計的 C7、ASIS、PSIS 和骨盆線；正面或斜前方拍時看不到背後，只標兩側 ASIS。追蹤中斷時暫停顯示。骨盆前傾變化在側面和斜角估計，斜角僅供參考。</p>
      <p>開鏡前勾選「錄下整段影片」，在「更多設定」開啟「顯示標線」和「同時錄含骨架影片」。停止後按「看含骨架」或「下載含骨架」。錄影保留鏡頭原方向，前後測使用無標線的原片。</p>
      <p>沒錄到標線時，按「單片分析」重新分析原片。預設只看標線與角度，在「動作檢查」選深蹲或坐到站即可切換讀值。</p>
      <p>3D 骨架可拖曳旋轉，藍色為左側、橘色為右側。骨骼外形取自 OpenSim，僅用於顯示。手機俯角可協助修正顯示方向。研究 JSON 含原始點位和效能紀錄。</p>
    </details>
  </>;
}

const clock = (ms: number) => new Date(ms).toLocaleTimeString('zh-TW', { hour12: false });

function PerformanceDetails({ perf }: { perf: LivePerformance }) {
  return <details className="live-perf">
    <summary>執行速度</summary>
    <p>{perfText(perf)}</p>
  </details>;
}

function RecordingRow({ r, latest, live, measured, usedModel, clips, captureRole, onCompare, onFullAnalysis }:
  RecordingActions & { r: CameraRecording; latest: boolean; live: boolean; measured: boolean; usedModel: boolean }) {
  const ready = availableForComparison(r);
  const assigned = clips?.before?.recordingId === r.id ? 'before' : clips?.after?.recordingId === r.id ? 'after' : null;
  const suggested = captureRole ?? (!clips?.before ? 'before' : !clips.after ? 'after' : null);
  const advice = r.health && stallAdvice(r.health, r.skeletonWanted !== false);
  return <div className="recording-row" role="group" aria-label={`錄影 ${clock(r.startedAt)}`}>
    <span className="recording-time">{latest && <strong>最新</strong>} {clock(r.startedAt)} 開始 · {r.endedAt === null ? '錄影中…' : durationLabel((r.endedAt - r.startedAt) / 1000)}</span>
    {r.status === 'processing' && <span role="status" className="muted small">影片處理中…</span>}
    {r.status === 'done' && !r.raw?.size && <span role="status" className="muted small">沒有可用原片，無法比較。</span>}
    {r.format && <span className="muted small">{r.format}{r.skeletonWanted === false ? ' · 只錄原始畫面' : ''}</span>}
    {advice && <p role="status" className="compare-warning recording-health">{advice}</p>}
    {ready && !live && !measured && onFullAnalysis &&
      <p role="status" className="small recording-health">這次沒有開始量測，所以沒有標線。按「單片分析」檢查原片。</p>}
    {r.raw && !ready && r.status === 'done' && r.raw.size > 0 &&
      <span className="muted small">超出比較上限，請先裁至 {MAX_DURATION_SECONDS / 60} 分鐘、500 MB 內。</span>}
    {ready && onCompare && <div className="recording-assign">
      {assigned ? <span className="assigned-source">已設為{assigned === 'before' ? '前測' : '後測'}</span> :
        (['before', 'after'] as const).map(role => <button key={role} type="button"
          className={suggested === role ? 'primary' : 'secondary'}
          disabled={live} onClick={() => onCompare(role, r)}>
          {clips?.[role] ? '取代' : '設為'}{role === 'before' ? '前測' : '後測'}
        </button>)}
    </div>}
    {ready && onFullAnalysis && <button className="secondary" disabled={live} title="用完整分析畫面看整段"
      onClick={() => onFullAnalysis(recordingFile(r.raw, r.startedAt), usedModel)}>單片分析</button>}
    <div className="recording-downloads">
      {r.raw && <button title="下載整段影片（原始畫面）" onClick={() => downloadBlob(recordingFilename(r.startedAt, r.raw!.type), r.raw!)}>下載原片</button>}
      {r.skeleton && <button title="下載整段影片（含骨架）" onClick={() => downloadBlob(recordingFilename(r.startedAt, r.skeleton!.type, true), r.skeleton!)}>下載含骨架</button>}
    </div>
  </div>;
}

let beepContext: AudioContext | null = null;
/** Phones and tablets have a tilt sensor; laptops and desktops (fine pointer, no touch) almost never do. */
const TILT_SENSOR_LIKELY = typeof window !== 'undefined' && (navigator.maxTouchPoints > 0 || window.matchMedia?.('(pointer: coarse)').matches === true);

function primeBeep() { try { beepContext ??= new AudioContext(); void beepContext.resume(); } catch { /* no audio */ } }
/** One short, quiet tone. Silently does nothing where audio is unavailable or blocked. */
function playStartBeep() {
  try {
    beepContext ??= new AudioContext();
    const ctx = beepContext, osc = ctx.createOscillator(), gain = ctx.createGain();
    osc.frequency.value = 880; gain.gain.setValueAtTime(0.0001, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.25, ctx.currentTime + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.25);
    osc.connect(gain).connect(ctx.destination); osc.start(); osc.stop(ctx.currentTime + 0.27);
  } catch { /* no audio */ }
}
