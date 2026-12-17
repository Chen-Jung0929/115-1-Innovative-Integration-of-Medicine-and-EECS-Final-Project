import { useEffect, useMemo, useRef } from 'react';
import type { Sample } from '../domain/analysis';
import { flexionProxy, type Point } from '../biomechanics/knee';
import { lowSquat } from '../motion/frontalCues';
import { createWordHold } from '../motion/wordHold';
import { createFrontalSquat } from '../motion/frontalSquat';
import { createShankTrust } from '../motion/shankTrust';
import { footInView } from '../biomechanics/feet';
import { measureLateral } from '../biomechanics/lateral';
import { referenceView } from './BodyReferenceOverlay';
import { BODY, EST, REF, kneeWedge, overlayUnit } from './overlayStyle';
import type { BoardEntry, Word, WordBoard } from './OverlayWords';
import { ARM_POINTS } from '../tracking/armJump';
import { GUIDE_POLICY, GUIDE_POLICY_LEAVING, GUIDE_POLICY_LINGER, type GuidePolicy, frontalComText, frontalGuides, frontalHandText, kneeText, trunkShankText, sideGuides, sideHandText } from '../biomechanics/guides';
import type { FrontalFrame } from '../motion/frontalTimeline';

/** Same four colour meanings as the check lines (overlayStyle.ts). */
const HAND = REF, PARALLEL = REF, COM = EST;
/** A line with nothing to point out stays faint. */
const QUIET = 0.5;

/** What the overlay needs from a frame: the uploaded-video FrontalFrame has it, the live camera builds it per sample. */
export type GuideFrame = Pick<FrontalFrame, 'view' | 'lateral' | 'tracked' | 'approximate'> & Partial<Pick<FrontalFrame, 'cues' | 'shankOk'>>;

/** Live camera: view and side metrics of the current sample alone (no whole clip to judge from). */
export function liveGuideFrame(sample: Sample, width: number, height: number): GuideFrame {
  const view = referenceView(sample.landmarks, width, height);
  return { view, lateral: view === 'side' ? measureLateral(sample.landmarks, width, height) : null, tracked: sample.tracking.accepted, approximate: false };
}

/** What one sample alone cannot tell, from `heldGuides` (upload) or `useHeldGuides` (live). */
export interface SteadyGuides {
  /** Word keys (`wordKey`) that have held long enough to be shown; null = not held yet, show all. */
  keys: ReadonlySet<string> | null;
  /** Trunk–shank difference, median of the last 0.3 s, so the number can be read; null when there is none. */
  diffDeg: number | null;
  /** False while the ankle point is clearly misplaced: no shank line and no remark about it. */
  shankOk: boolean;
  /** Frontal view: the hips are clearly lower than when standing. */
  squatting: boolean;
}
export interface GuideOptions { mirrored?: boolean; /** Also name every line and mark. */ names?: boolean; /** Also name the shoulder, hip and trunk lines (live camera, where no check lines name them). */ bodyNames?: boolean;
  /** What has held over the last samples; leave out to judge this sample alone. */ held?: SteadyGuides | undefined;
  /** Only for the hold itself: judge by the leaving limits, without drawing a held remark on until the hold lets go. */ judging?: boolean }
const NOTHING: BoardEntry = { words: [], marks: [] };
/** The same remark whatever its number or size, so a changing value does not restart its hold. */
export const wordKey = (text: string) => text.replace(/[\d略]+/g, '');

/**
 * Extra therapist reference lines (尚未驗證, display only): hand–foot vertical lines, the shank direction
 * drawn through the hip to compare with the trunk, frontal knee in/out offset and an estimated centre of
 * mass. Drawn on its own canvas under the squat check lines; every number is 2D image geometry.
 * Returns the words instead of drawing them (OverlayWords.tsx): only what is off, plus every name with `names`.
 * Mirrored preview: the lines are flipped here and not with CSS, so the words stay readable.
 */
export function drawGuides(ctx: CanvasRenderingContext2D, sample: Sample | undefined, frame: GuideFrame | undefined, width: number, height: number, { mirrored = false, names = false, bodyNames = false, held, judging = false }: GuideOptions = {}): BoardEntry {
  ctx.clearRect(0, 0, width, height);
  if (!sample || !frame || !frame.tracked || !sample.tracking.accepted || (sample.review && sample.review.label !== 'correct-target')) return NOTHING;
  const unit = overlayUnit(width);
  // ADR-151: an arm that jumped this frame is not drawn, so it must not feed the hand line or the centre of mass either.
  const jumped = new Set<number>([...(sample.tracking.armJump?.left ? ARM_POINTS.left : []), ...(sample.tracking.armJump?.right ? ARM_POINTS.right : [])]);
  const landmarks = jumped.size ? sample.landmarks.map((p, i) => jumped.has(i) ? { ...p, visibility: 0 } : p) : sample.landmarks;
  ctx.save();
  if (mirrored) { ctx.translate(width, 0); ctx.scale(-1, 1); }
  const words: Word[] = [], marks: Point[] = [];
  const line = (a: Point, b: Point, color: string, w = unit * 0.8, dash: number[] = []) => {
    ctx.setLineDash(dash); ctx.lineCap = 'round';
    ctx.strokeStyle = 'rgba(0,0,0,.5)'; ctx.lineWidth = w + unit; ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
    ctx.strokeStyle = color; ctx.lineWidth = w; ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke(); ctx.setLineDash([]);
  };
  const ring = (p: Point, color: string, r = unit * 2.4) => {
    ctx.lineWidth = unit * 0.9; ctx.strokeStyle = 'rgba(0,0,0,.7)'; ctx.beginPath(); ctx.arc(p.x, p.y, r, 0, 2 * Math.PI); ctx.stroke();
    ctx.strokeStyle = color; ctx.lineWidth = unit * 0.6; ctx.stroke();
  };
  /** Target mark (ring + cross), a shape no other layer uses. */
  const comMark = (p: Point) => {
    const r = unit * 2.6;
    ctx.lineWidth = unit * 1.3; ctx.strokeStyle = 'rgba(0,0,0,.75)'; ctx.beginPath(); ctx.arc(p.x, p.y, r, 0, 2 * Math.PI); ctx.stroke();
    ctx.lineWidth = unit * 0.7; ctx.strokeStyle = COM; ctx.stroke();
    ctx.beginPath(); ctx.moveTo(p.x - r * 1.5, p.y); ctx.lineTo(p.x + r * 1.5, p.y); ctx.moveTo(p.x, p.y - r * 1.5); ctx.lineTo(p.x, p.y + r * 1.5);
    ctx.lineWidth = unit * 0.5; ctx.stroke();
    // Filled centre: tells it from the open ASIS/PSIS circles when they overlap.
    ctx.fillStyle = COM; ctx.beginPath(); ctx.arc(p.x, p.y, unit * 1.1, 0, 2 * Math.PI); ctx.fill();
  };
  const quiet = (ok: boolean, draw: () => void) => { ctx.globalAlpha = ok ? QUIET : 1; draw(); ctx.globalAlpha = 1; };
  const say = (text: string | null, name: string, at: Point, align: 'left' | 'right', color: string) => { const t = text ?? (names ? name : null); if (t) words.push({ text: t, at, align, level: text ? 'note' : 'name', color }); };
  const at = (i: number): Point => ({ x: landmarks[i]!.x * width, y: landmarks[i]!.y * height });
  /** The remark if it is past its limit and has held; one already shown stays until the hold lets go of it, so it never flashes. */
  const steady = (say: (p: GuidePolicy) => string | null, now = true): string | null => {
    const text = (now ? say(GUIDE_POLICY) : null) ?? (!held?.keys ? null : judging ? (now ? say(GUIDE_POLICY_LEAVING) : null) : say(GUIDE_POLICY_LINGER));
    return text && (!held?.keys || held.keys.has(wordKey(text))) ? text : null;
  };
  const done = (): BoardEntry => {
    ctx.restore();
    if (!mirrored) return { words, marks };
    // The places are flipped with the picture, the letters are not.
    const flip = (p: Point): Point => ({ x: width - p.x, y: p.y });
    return { words: words.map(w => ({ ...w, at: flip(w.at), align: w.align === 'left' ? 'right' : 'left' })), marks: marks.map(flip) };
  };

  if (frame.view === 'side' && frame.lateral) {
    const lat = frame.lateral;
    const g = sideGuides(landmarks, width, height, lat.side);
    // Same rule as the toe line: no foot-based line on guessed foot points.
    if (!g || !footInView(sample.landmarks, lat.side)) { ctx.restore(); return NOTHING; }
    const ahead = g.forward > 0 ? 'left' as const : 'right' as const, behind = g.forward > 0 ? 'right' as const : 'left' as const;
    // Hand–foot line: vertical through the middle of the foot, up to above the hand.
    if (g.hand) {
      const { wrist, offset } = g.hand, text = steady(p => g.split ? null : sideHandText(offset, p)), top = Math.max(0, Math.min(wrist.y, g.midFoot.y) - unit * 10);
      quiet(!text, () => line({ x: g.midFoot.x, y: g.midFoot.y }, { x: g.midFoot.x, y: top }, HAND, unit * 0.7, [unit * 1.2, unit * 1.6]));
      ring(wrist, HAND);
      if (text) line({ x: g.midFoot.x, y: wrist.y }, wrist, HAND, unit * 1.2);
      say(text, '手腳對齊線', { x: wrist.x + g.forward * unit * 5, y: wrist.y }, ahead, HAND);
    }
    // Shank direction through the hip, only low in the squat (same depth rule as the trunk–shank prompt).
    const shankOk = held?.shankOk ?? true, diffDeg = held?.diffDeg ?? g.parallel?.diffDeg ?? 0;
    const low = shankOk && lowSquat(lat, flexionProxy(lat.side === 'left' ? sample.left : sample.right));
    const leaning = g.parallel && shankOk ? steady(p => trunkShankText(diffDeg, p), low) : null;
    if (g.parallel && (low || leaning)) {
      const { from, to } = g.parallel, text = leaning;
      quiet(!text, () => line(from, to, PARALLEL, unit * 1.1, [unit * 3, unit * 1.6]));
      say(text, '小腿方向', { x: to.x + g.forward * unit * 3, y: to.y - unit * 2 }, ahead, PARALLEL);
    }
    // The position only: along the foot the estimate is too far forward to call anyone off balance (ADR-157).
    if (g.com) {
      const { point } = g.com;
      comMark(point); marks.push(point);
      say(null, '重心', { x: point.x + g.forward * unit * 5, y: point.y }, ahead, COM);
    }
    if (names && bodyNames) { const s = at(lat.side === 'left' ? 11 : 12), h = at(lat.side === 'left' ? 23 : 24); words.push({ text: '上身', at: { x: Math[g.forward > 0 ? 'min' : 'max'](s.x, h.x) - g.forward * unit * 4, y: s.y + (h.y - s.y) * 0.3 }, align: behind, level: 'name', color: BODY }); }
    return done();
  }
  if (frame.view !== 'frontal' || frame.approximate) { ctx.restore(); return NOTHING; }
  const g0 = frontalGuides(landmarks, width, height, { left: flexionProxy(sample.left), right: flexionProxy(sample.right) });
  if (!g0) { ctx.restore(); return NOTHING; }
  // Same rule as the toe lines: a foot hidden or cut off gets no foot-based line (and no centre-of-mass estimate).
  const clear = { left: footInView(sample.landmarks, 'left'), right: footInView(sample.landmarks, 'right') };
  const g = { ...g0, feet: { left: clear.left ? g0.feet.left : null, right: clear.right ? g0.feet.right : null }, knee: { left: clear.left ? g0.knee.left : null, right: clear.right ? g0.knee.right : null }, com: clear.left && clear.right ? g0.com : null };
  // Screen direction away from the body's midline on each side.
  const leftDir = Math.sign(at(23).x - at(24).x) || 1, outDir = { left: leftDir, right: -leftDir };
  const away = (dir: number) => dir > 0 ? 'left' as const : 'right' as const;
  // Hand–foot lines: one vertical per foot; drawn only while that arm is raised.
  for (const s of ['left', 'right'] as const) {
    const f = g.feet[s];
    if (!f?.wrist || f.wristOut === null) continue;
    const { wrist } = f, text = steady(p => frontalHandText(s, f.wristOut!, p));
    quiet(!text, () => line({ x: f.x, y: f.footY }, { x: f.x, y: Math.max(0, wrist.y - unit * 10) }, HAND, unit * 0.7, [unit * 1.2, unit * 1.6]));
    ring(wrist, HAND);
    if (text) line({ x: f.x, y: wrist.y }, wrist, HAND, unit * 1.2);
    say(text, '手腳對齊線', { x: wrist.x + outDir[s] * unit * 5, y: wrist.y }, away(outDir[s]), HAND);
  }
  // Knee in/out: the gap to the toe line is filled. A prompted knee is drawn in red by the check lines instead.
  const prompted = new Set(frame.cues?.flatMap(c => c.parts));
  for (const s of ['left', 'right'] as const) {
    const k = g.knee[s], text = k && steady(p => kneeText(s, k.inward, p)), toe = at(s === 'left' ? 31 : 32);
    if (!k || !text || prompted.has(`knee-${s}`)) continue;
    kneeWedge(ctx, toe, k.knee, unit, BODY);
    words.push({ text, at: { x: (outDir[s] > 0 ? Math.max(k.knee.x, k.toeX) : Math.min(k.knee.x, k.toeX)) + outDir[s] * unit * 5, y: k.knee.y }, align: away(outDir[s]), level: 'note', color: BODY });
  }
  if (g.com) {
    const { point, towardLeft, floorY } = g.com;
    // Checked against force plates in squats only, so someone standing is not judged.
    const text = steady(p => frontalComText(towardLeft, p), held?.squatting ?? false);
    if (text) line(point, { x: point.x, y: floorY }, COM, unit * 0.9, [unit * 1.2, unit * 1.6]);
    comMark(point); marks.push(point);
    say(text, '重心', { x: point.x + unit * 5, y: point.y }, 'left', COM);
  }
  if (names && bodyNames) for (const [a, b, name] of [[11, 12, '肩線'], [23, 24, '髖關節連線']] as const) {
    const p = at(a), q = at(b), end = p.x > q.x ? p : q; words.push({ text: name, at: { x: end.x + unit * 5, y: end.y }, align: 'left', level: 'name', color: BODY });
  }
  return done();
}

const NO_INK = new Proxy({}, { get: () => () => undefined, set: () => true }) as CanvasRenderingContext2D;
const DIFF_WINDOW_MS = 300;
/** Feed samples in time order; going back in time starts over. */
function createSteadyGuides(width: number, height: number) {
  const hold = createWordHold(), trust = createShankTrust(width, height), squat = createFrontalSquat(width, height);
  let recent: { timeMs: number; diff: number }[] = [];
  return (sample: Sample, frame: GuideFrame): SteadyGuides => {
    const now = sample.sourceTimeMs, side = frame.view === 'side' && frame.tracked && frame.lateral ? frame.lateral.side : null;
    const flex = side && flexionProxy(sample[side]), trusted = trust(now, sample.landmarks, side, flex);
    // Uploads: the same answer as the prompt (the points here may be held ones, ADR-152).
    const shankOk = frame.shankOk ?? trusted, squatting = squat(now, sample.landmarks, frame.view === 'frontal' && frame.tracked && !frame.approximate);
    recent = side ? recent.filter(r => r.timeMs < now && now - r.timeMs <= DIFF_WINDOW_MS) : [];
    // Low in the squat only, as judged: samples from the way down would drag the median.
    const diff = side && shankOk && lowSquat(frame.lateral!, flex) ? sideGuides(sample.landmarks, width, height, side)?.parallel?.diffDeg : undefined;
    if (diff !== undefined) recent.push({ timeMs: now, diff });
    const sorted = recent.map(r => r.diff).sort((a, b) => a - b), n = sorted.length;
    const diffDeg = n ? (sorted[(n - 1) >> 1]! + sorted[n >> 1]!) / 2 : null;
    // What is past its limit now, plus what is shown and not yet clearly back inside. A red prompt replaces the knee
    // remark on screen; for the hold the knee is still off.
    const bare = { ...frame, cues: [] };
    const said = (keys: ReadonlySet<string> | null) => drawGuides(NO_INK, sample, bare, width, height, { held: { keys, diffDeg, shankOk, squatting }, judging: !!keys }).words.map(w => wordKey(w.text));
    return { keys: hold(now, shown => [...said(null), ...said(shown)]), diffDeg, shankOk, squatting };
  };
}
/** Uploaded video: what to show at each sample, by sample index. */
export function heldGuides(samples: readonly { sample: Sample; frame: GuideFrame }[], width: number, height: number): Map<number, SteadyGuides> {
  const step = createSteadyGuides(width, height);
  return new Map(samples.map(({ sample, frame }) => [sample.sampleIndex, step(sample, frame)]));
}
/** Live camera: the same, one sample at a time. */
export function useHeldGuides(sample: Sample | undefined, frame: GuideFrame | undefined, width: number, height: number): SteadyGuides | undefined {
  const step = useMemo(() => createSteadyGuides(width, height), [width, height]);
  return useMemo(() => sample && frame ? step(sample, frame) : undefined, [step, sample, frame]);
}

export function GuideOverlay({ sample, frame, width, height, board, mirrored = false, names = false, bodyNames = false, held }: { sample: Sample | undefined; frame: GuideFrame | undefined; width: number; height: number; board: WordBoard } & GuideOptions) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const ctx = ref.current?.getContext('2d'); if (!ctx) return;
    board.set('guides', drawGuides(ctx, sample, frame, width, height, { mirrored, names, bodyNames, held }));
    return () => { board.delete('guides'); };
  }, [sample, frame, width, height, board, mirrored, names, bodyNames, held]);
  return <canvas ref={ref} width={width} height={height} className="guide-layer" aria-label="治療師參考線：手腳對齊、上身與小腿、膝蓋內外與重心（Beta，僅供參考）" />;
}
