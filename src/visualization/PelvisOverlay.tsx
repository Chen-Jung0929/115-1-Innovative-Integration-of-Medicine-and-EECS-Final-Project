import type { Word, WordBoard } from './OverlayWords';
import { useEffect, useRef } from 'react';
import { EST, overlayUnit } from './overlayStyle';
import type { Sample } from '../domain/analysis';
import { classifyView, LATERAL_INDICES, SIDE_PLUMB_INDICES, nearSide, type ViewKind } from '../biomechanics/lateral';
import { FRONTAL_LANDMARKS as FL } from '../biomechanics/frontal';
import { sourcePoint, type Point } from '../biomechanics/knee';
import { fitWorldToImage, project } from '../biomechanics/pelvisProjection';
import { predictStudentPoints, type PelvisStudentModel } from '../biomechanics/pelvisStudent';
import type { PelvisWorld } from '../motion/pelvicTilt';

export const PELVIS_COLOR = EST;
/** Frontal view (ADR-140): only the two ASIS, joined, i.e. the pelvis line the PT group asked for (not the hip-joint line). */
export const PELVIS_LEGEND_FRONTAL = '兩側 ASIS 連線（骨盆高低，估計）';

/** Which model placed the drawn points (ADR-107): the point model when it can run on this frame, else the enhancer. */
export type PelvisPointSource = 'student' | 'enhancer';
/**
 * `side`: near-side ASIS, PSIS (and C7) for side and oblique clips. `frontal` (ADR-140): PSIS and C7 sit on the back and
 * cannot be seen from the front, so a frontal clip draws only the left and right ASIS. `c7` stays on both kinds so callers
 * can ask whether C7 is drawn.
 */
export type PelvisDrawing =
  | { kind: 'side'; asis: Point; psis: Point; c7: Point | null; source: PelvisPointSource }
  | { kind: 'frontal'; asisLeft: Point; asisRight: Point; c7: null; source: 'student' };

export function canDrawPelvis(sample: Sample | undefined, width: number, height: number): sample is Sample {
  if (!sample?.tracking.accepted || (sample.review && sample.review.label !== 'correct-target')) return false;
  const [shoulder, hip] = LATERAL_INDICES[nearSide(sample.landmarks)];
  return typeof sourcePoint(sample.landmarks, shoulder, width, height) !== 'string' && typeof sourcePoint(sample.landmarks, hip, width, height) !== 'string';
}

/** Nose nearer the camera than the ears (MediaPipe depth: smaller = nearer), from the world landmarks when present. */
function noseTowardCamera(landmarks: readonly Sample['landmarks'][number][]): boolean | null {
  const depth = (i: number) => { const p = landmarks[i]; const d = p?.world?.[2] ?? p?.z; return typeof d === 'number' && Number.isFinite(d) ? d : null; };
  const nose = depth(0), le = depth(7), re = depth(8);
  if (nose === null || le === null || re === null) return null;
  return nose < (le + re) / 2;
}

/**
 * ADR-140: which pelvis drawing a clip gets. Frontal clips, and oblique clips filmed from the front (the face toward the
 * camera in most frames), get the two-ASIS drawing, since PSIS and C7 are hidden behind the body; side clips and oblique
 * clips filmed from behind keep the near-side ASIS, PSIS and C7. Decided once for the whole clip so it never flickers.
 */
export function pelvisViewForClip(samples: readonly Sample[], clipView: ViewKind | null | undefined): ViewKind | null {
  if (clipView !== 'oblique') return clipView ?? null;
  let front = 0, back = 0;
  for (const s of samples) {
    if (!s.tracking.accepted) continue;
    const t = noseTowardCamera(s.landmarks);
    if (t === true) front++; else if (t === false) back++;
  }
  return front > back ? 'frontal' : 'oblique';
}

/** One frame, no whole clip: frontal, or oblique with the face toward the camera (same rule as `pelvisViewForClip`). */
function frameLooksFrontal(sample: Sample, width: number, height: number): boolean {
  const v = classifyView(sample.landmarks, width, height);
  return v === 'frontal' || (v === 'oblique' && noseTowardCamera(sample.landmarks) === true);
}

/**
 * Live camera and its annotated recording (ADR-142): there is no whole clip, so the two-ASIS vs ASIS/PSIS/C7 choice
 * follows the frames but only switches after the new reading has held for `holdMs`, so a body near the side/oblique
 * limit does not flip the drawing every frame. Returns the `view` to pass to `pelvisPointsForFrame`.
 * `shown` is the camera angle named on the picture, read while the person is upright. Side and frontal decide the drawing
 * at once, so the marks and the label always agree: a deep squat seen from the side can look frontal frame by frame.
 */
export function createPelvisViewHold(holdMs = 600) {
  let stable: boolean | null = null, cand = false, since = 0;
  return (sample: Sample, width: number, height: number, shown?: ViewKind | null): ViewKind => {
    const t = sample.sourceTimeMs;
    if (shown === 'side' || shown === 'frontal') { stable = cand = shown === 'frontal'; since = t; return shown; }
    const now = shown === 'oblique' ? noseTowardCamera(sample.landmarks) ?? stable ?? true : frameLooksFrontal(sample, width, height);
    if (stable === null || t < since) { stable = cand = now; since = t; } // first frame, or a new segment restarted the clock
    if (now !== cand) { cand = now; since = t; }
    if (cand !== stable && t - since >= holdMs) stable = cand;
    return stable ? 'frontal' : 'side';
  };
}

/**
 * ADR-149: from the front the model's left–right ASIS height difference is unvalidated and drifts (≈4° standing with
 * arms down in the training poses, ≈13° with arms overhead, a pose it never saw). Keep the model's ASIS spacing, but lay the pair along the MediaPipe hip-joint line, so the drawn tilt is the tracked hip tilt.
 * ADR-150: the model's left–right centre also drifted (≈2 cm to one side in a frontal squat screenshot), so the centre is put on
 * the hip-joint midpoint along the hip line; only its distance above the hip line comes from the model.
 * Both hips must be tracked (visible, in frame, apart); otherwise the front ASIS are not drawn.
 */
export function levelWithHips(sample: Sample, asisL: Point, asisR: Point, width: number, height: number): { left: Point; right: Point } | null {
  const lh = sourcePoint(sample.landmarks, 23, width, height), rh = sourcePoint(sample.landmarks, 24, width, height);
  if (typeof lh === 'string' || typeof rh === 'string') return null;
  const dx = lh.x - rh.x, dy = lh.y - rh.y, len = Math.hypot(dx, dy);
  if (!(len > 1e-6)) return null;
  const ux = dx / len, uy = dy / len; // unit vector from the right hip toward the left hip
  const half = Math.hypot(asisL.x - asisR.x, asisL.y - asisR.y) / 2;
  // Centre: keep the model's height above/below the hip line, but put it left–right on the hip-joint midpoint
  // (ADR-150: from the front the pelvis is symmetric about the hip midpoint; the model's sideways guess drifted ~2 cm).
  const hx = (lh.x + rh.x) / 2, hy = (lh.y + rh.y) / 2;
  const mx = (asisL.x + asisR.x) / 2 - hx, my = (asisL.y + asisR.y) / 2 - hy;
  const along = mx * ux + my * uy;
  const cx = hx + mx - ux * along, cy = hy + my - uy * along;
  return { left: { x: cx + ux * half, y: cy + uy * half }, right: { x: cx - ux * half, y: cy - uy * half } };
}

/**
 * The near arm is raised overhead (upper arm more than 120° from the trunk), so the shoulder covers the back of the
 * neck and nobody can check the C7 estimate against the picture: C7 is left out (ADR-155). An arm held straight
 * forward (about 90°) keeps it.
 */
function armHidesNeck(sample: Sample, near: 'left' | 'right', width: number, height: number): boolean {
  const [s, e, h] = (near === 'left' ? [11, 13, 23] : [12, 14, 24]).map(i => sample.landmarks[i]);
  if (!s || !e || !h || e.visibility < 0.5) return false;
  const ax = (e.x - s.x) * width, ay = (e.y - s.y) * height, bx = (h.x - s.x) * width, by = (h.y - s.y) * height;
  return ax * bx + ay * by < -0.5 * Math.hypot(ax, ay) * Math.hypot(bx, by);
}

/**
 * Near-side ASIS, PSIS (and C7 when the point model ran) in video pixels for one frame. Preferred: the team's point
 * model (ADR-107, trained on mocap markers, ≈2–3 cm off in validation). Fallback: the enhancer points projected with
 * a per-frame world → image fit (ADR-103), e.g. while the model file loads or for older sessions without z/world.
 */
export function pelvisPointsForFrame(sample: Sample, pelvis: PelvisWorld | undefined, student: PelvisStudentModel | undefined, width: number, height: number,
  view?: ViewKind | null): PelvisDrawing | null {
  if (!canDrawPelvis(sample, width, height)) return null;
  const near = nearSide(sample.landmarks);
  const inFrame = ({ x, y }: Point) => Number.isFinite(x) && Number.isFinite(y) && x >= 0 && x <= width && y >= 0 && y <= height;
  const p = student ? predictStudentPoints(student, sample.landmarks, width, height) : null;
  // Review passes null when the clip has no consensus. Treat it like an omitted
  // view, not a side camera. A known clip view still takes priority over one frame.
  if (view == null ? frameLooksFrontal(sample, width, height) : view === 'frontal') {
    const level = p ? levelWithHips(sample, p.ASIS_L, p.ASIS_R, width, height) : null;
    return level && inFrame(level.left) && inFrame(level.right) ? { kind: 'frontal', asisLeft: level.left, asisRight: level.right, c7: null, source: 'student' } : null;
  }
  if (p) {
    const asis = near === 'left' ? p.ASIS_L : p.ASIS_R;
    const psis = near === 'left' ? p.PSIS_L : p.PSIS_R;
    if (inFrame(asis) && inFrame(psis)) return { kind: 'side', asis, psis, c7: inFrame(p.C7) && !armHidesNeck(sample, near, width, height) ? p.C7 : null, source: 'student' };
  }
  if (!pelvis || classifyView(sample.landmarks, width, height) !== 'side') return null;
  const A = fitWorldToImage(sample.landmarks, width, height);
  if (!A) return null;
  const asis = project(A, near === 'left' ? pelvis.LASIS : pelvis.RASIS), psis = project(A, near === 'left' ? pelvis.LPSIS : pelvis.RPSIS);
  return inFrame(asis) && inFrame(psis) ? { kind: 'side', asis, psis, c7: null, source: 'enhancer' } : null;
}

/** Fit the ink, never the model positions. Keep a clear connector even on a wide camera shot. */
function drawMarkerPair(ctx: CanvasRenderingContext2D, a: Point, b: Point, c7: Point | null, unit: number) {
  const dx = a.x - b.x, dy = a.y - b.y, span = Math.hypot(dx, dy);
  const radius = span < 1 ? unit : Math.min(unit * 3, span / 4);
  const pen = Math.min(unit, radius * 1.35);
  ctx.lineCap = 'round';
  // Finish all dark outlines before painting the ink so neither ring erases a short line.
  for (const outline of [true, false]) {
    ctx.strokeStyle = outline ? 'rgba(0,0,0,.8)' : PELVIS_COLOR;
    // Subpixel separation has no legible direction. Retain the centres and both labels.
    if (span >= 1) {
      const inset = radius / span;
      ctx.setLineDash(span > unit * 12 ? [unit * 2, unit * 1.6] : []);
      ctx.lineWidth = pen * (outline ? 1.35 : .8);
      ctx.beginPath();
      ctx.moveTo(b.x + dx * inset, b.y + dy * inset);
      ctx.lineTo(a.x - dx * inset, a.y - dy * inset);
      ctx.stroke();
    }
    for (const p of c7 ? [a, b, c7] : [a, b]) {
      const r = p === c7 ? unit * 3 : radius;
      ctx.setLineDash(r < unit * 1.5 ? [] : [unit * 1.4, unit]);
      ctx.lineWidth = p === c7 ? unit * (outline ? .8 : .6) : pen * (outline ? 1.1 : .65);
      ctx.beginPath(); ctx.arc(p.x, p.y, r, 0, 2 * Math.PI); ctx.stroke();
    }
  }
  ctx.setLineDash([]);

  // Draw a leader to a distant label from just outside its own ring.
  return (p: Point, tx: number, ty: number) => {
    const d = Math.hypot(tx - p.x, ty - p.y);
    if (d <= unit * 4.5) return;
    const weight = p === c7 ? unit : Math.max(unit * .6, pen);
    const offset = p === c7 ? unit * 3.2 : radius + weight;
    ctx.beginPath();
    ctx.moveTo(p.x + (tx - p.x) / d * offset, p.y + (ty - p.y) / d * offset);
    ctx.lineTo(tx, ty);
    ctx.lineWidth = weight * 1.4; ctx.strokeStyle = 'rgba(0,0,0,.6)'; ctx.stroke();
    ctx.lineWidth = weight * .7; ctx.strokeStyle = PELVIS_COLOR; ctx.stroke();
  };
}

/**
 * Drawing only (ADR-103, ADR-107): the estimated near-side ASIS and PSIS (hollow, dashed, muted), the line between them
 * and, from the point model, C7. No number is shown or derived from these points (the pelvic tilt number stays the
 * enhancer's, ADR-101).
 */
export function drawPelvis(ctx: CanvasRenderingContext2D, sample: Sample, points: PelvisDrawing, width: number, height: number, mirrored = false, labels = true, /** Where other words already are: the labels keep off them. */ taken: readonly { x: number; y: number; w: number; h: number }[] = []) {
  if (points.kind === 'frontal') { drawFrontal(ctx, sample, points, width, height, mirrored, labels, taken); return; }
  const near = nearSide(sample.landmarks);
  const display = (p: Point): Point => mirrored ? { x: width - p.x, y: p.y } : p;
  const asis = display(points.asis), psis = display(points.psis), c7 = points.c7 ? display(points.c7) : null;
  const unit = Math.max(2.5, width / 170);
  const leader = drawMarkerPair(ctx, asis, psis, c7, unit);
  if (!labels) return;
  ctx.font = `600 ${Math.round(unit * 4.2)}px system-ui, sans-serif`; ctx.textBaseline = 'top';
  // Label placement (ADR-105): keep clear of the side-view labels FrontalOverlay draws (600 weight, 5 units, middle
  // baseline): trunk lean behind the hip–shoulder midpoint, knee-forward in front of the knee, shoulder-vs-line above the
  // shoulder, baseline texts along the top edge; and of both pelvis circles.
  // Both labels are placed together: least overlap first, then closest to their own point, ASIS on the front side
  // and PSIS on the back side preferred, and never on top of each other. A short leader line marks a far label.
  const fontPx = Math.round(unit * 4.2);
  type Box = { x: number; y: number; w: number; h: number };
  const m = unit; // keep about one unit of space between boxes
  const overlap = (a: Box, b: Box) => Math.max(0, Math.min(a.x + a.w, b.x + b.w) + m - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) + m - Math.max(a.y, b.y));
  const busy: Box[] = [...taken];
  const [S, H, K, Ank, E, T] = LATERAL_INDICES[near].map(i => { const q = sourcePoint(sample.landmarks, i, width, height); return typeof q === 'string' ? null : display(q); });
  ctx.font = `600 ${Math.round(unit * 5)}px system-ui, sans-serif`;
  const front = T && E ? (Math.sign(T.x - E.x) || 1) : 1; // same rule as FrontalOverlay's side labels
  const valueBox = (text: string, x: number, yMid: number, align: 'left' | 'right' | 'center' = 'left') => {
    const w = ctx.measureText(text).width, h = unit * 7;
    const left = align === 'center' ? x - w / 2 : align === 'right' ? x - w : x;
    busy.push({ x: left - unit, y: yMid - h / 2, w: w + unit * 2, h });
  };
  if (H && S) valueBox('上身前傾 -00°', front > 0 ? Math.min(H.x, S.x) - unit * 4 : Math.max(H.x, S.x) + unit * 4, (H.y + S.y) / 2, front > 0 ? 'right' : 'left'); // behind the trunk, as drawn
  if (K) valueBox('膝超過腳尖 000%', K.x + front * unit * 5, K.y, front > 0 ? 'left' : 'right');
  // Same spot as FrontalOverlay: run toward the front when C7 is drawn (`shoulderLabelForward`, ADR-107).
  if (S) { if (c7) { const w = ctx.measureText('肩在線前 000%').width; valueBox('肩在線前 000%', front > 0 ? Math.min(S.x + unit * 4, width - w - unit) : Math.max(S.x - unit * 4, w + unit), S.y - unit * 7, front > 0 ? 'left' : 'right'); } else valueBox('肩在線前 000%', S.x, S.y - unit * 7, 'center'); }
  const earQ = sourcePoint(sample.landmarks, SIDE_PLUMB_INDICES[near].ear, width, height), ear = typeof earQ === 'string' ? null : display(earQ);
  for (const d of [S, H, K, Ank, ear]) if (d) busy.push({ x: d.x - unit * 2.5, y: d.y - unit * 2.5, w: unit * 5, h: unit * 5 }); // joint dots
  busy.push({ x: 0, y: 0, w: width, h: unit * 10 }); // 基準線（腳踝）／舊位置 texts near the top edge
  for (const c of c7 ? [asis, psis, c7] : [asis, psis]) busy.push({ x: c.x - unit * 3.4, y: c.y - unit * 3.4, w: unit * 6.8, h: unit * 6.8 });
  ctx.font = `600 ${fontPx}px system-ui, sans-serif`; ctx.textBaseline = 'top';
  const frontDir = asis.x >= psis.x ? 1 : -1;
  const candidates = (s: string, p: Point): Box[] => {
    const w = ctx.measureText(s).width, h = fontPx, out: Box[] = [];
    for (const r of [unit * 4, unit * 8, unit * 12]) for (let k = 0; k < 12; k++) {
      const a = k * Math.PI / 6, cx = p.x + Math.cos(a) * (r + w / 2), cy = p.y + Math.sin(a) * (r + h / 2);
      out.push({ x: Math.max(unit, Math.min(width - w - unit, cx - w / 2)), y: Math.max(unit, Math.min(height - h - unit, cy - h / 2)), w, h });
    }
    return out;
  };
  const distTo = (b: Box, p: Point) => Math.hypot(Math.max(b.x - p.x, 0, p.x - b.x - b.w), Math.max(b.y - p.y, 0, p.y - b.y - b.h));
  const cost = (b: Box, p: Point, wantDir: number) => {
    const over = busy.reduce((sum, o) => sum + overlap(b, o), 0);
    const wrongSide = Math.sign(b.x + b.w / 2 - p.x) === -wantDir ? unit * 6 : 0;
    return over * 10 + distTo(b, p) + wrongSide;
  };
  const aC = candidates('ASIS（估計）', asis), pC = candidates('PSIS（估計）', psis);
  let best: { a: Box; p: Box; c: number } | null = null;
  for (const pb of pC) {
    const pc = cost(pb, psis, -frontDir);
    if (best && pc >= best.c) continue;
    for (const ab of aC) {
      const c = pc + cost(ab, asis, frontDir) + overlap(ab, pb) * 100;
      if (!best || c < best.c) best = { a: ab, p: pb, c };
    }
  }
  if (!best) return;
  const draw = (s: string, b: Box, p: Point) => {
    leader(p, Math.max(b.x, Math.min(b.x + b.w, p.x)), Math.max(b.y, Math.min(b.y + b.h, p.y)));
    ctx.textAlign = 'left'; ctx.lineWidth = unit * 1.2; ctx.strokeStyle = 'rgba(0,0,0,.8)'; ctx.strokeText(s, b.x, b.y);
    ctx.fillStyle = EST; ctx.fillText(s, b.x, b.y);
  };
  draw('PSIS（估計）', best.p, psis); draw('ASIS（估計）', best.a, asis);
  if (c7) {
    // C7 (ADR-107): placed after the pelvis labels, same rules, preferring the back side. The white shoulder and ear
    // dots are already in `busy`; a label that is nearer to either of those dots than to C7 costs extra, so
    // 「C7」 is never read as naming the shoulder or the ear.
    busy.push(best.a, best.p);
    const others = [S, ear].filter((d): d is Point => !!d);
    let cb: Box | null = null, cc = Infinity;
    for (const b of candidates('C7（估計）', c7)) {
      const dc = distTo(b, c7), misread = others.some(d => distTo(b, d) < dc + unit * 2) ? unit * 40 : 0;
      const c = cost(b, c7, -frontDir) + misread;
      if (c < cc) { cc = c; cb = b; }
    }
    if (cb) draw('C7（估計）', cb, c7);
  }
}

/**
 * Which way the person faces on the picture, 1 to the right: the near foot's direction, not which mark is further left, since
 * deep in a squat ASIS and PSIS pass each other and their names swapped sides. With the foot end-on, the marks decide.
 */
export function facingOnPicture(landmarks: Sample['landmarks'], asisX: number, psisX: number, width: number, mirrored: boolean): 1 | -1 {
  const [, , , , heel, toe] = LATERAL_INDICES[nearSide(landmarks)], foot = ((landmarks[toe]?.x ?? 0) - (landmarks[heel]?.x ?? 0)) * width;
  return (Math.abs(foot) > overlayUnit(width) * 3 ? (mirrored ? -foot : foot) : asisX - psisX) < 0 ? -1 : 1;
}

export function PelvisOverlay({ sample, points, width, height, board, mirrored = false, names = false }: { sample: Sample; points: PelvisDrawing; width: number; height: number; board: WordBoard; mirrored?: boolean; /** Write ASIS, PSIS and C7 beside the marks. */ names?: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const ctx = ref.current?.getContext('2d'); if (!ctx) return;
    ctx.clearRect(0, 0, width, height);
    // On screen the words go through the shared word layer; a saved recording has none (and no colour key), so there
    // drawPelvis writes 「（估計）」 labels itself.
    drawPelvis(ctx, sample, points, width, height, mirrored, false);
    const unit = overlayUnit(width), flip = (p: Point): Point => mirrored ? { x: width - p.x, y: p.y } : p;
    const marks: [string, Point][] = points.kind === 'frontal' ? [['ASIS', points.asisLeft], ['ASIS', points.asisRight]] : [['ASIS', points.asis], ['PSIS', points.psis], ...(points.c7 ? [['C7', points.c7] as [string, Point]] : [])];
    const at = marks.map(([name, p]) => ({ name, p: flip(p) })), mid = (at[0]!.p.x + at[1]!.p.x) / 2;
    const forward = facingOnPicture(sample.landmarks, at[0]!.p.x, at[1]!.p.x, width, mirrored);
    const words = !names ? [] : at.map(({ name, p }): Word => {
      const right = points.kind === 'frontal' ? p.x >= mid : name === 'ASIS' ? forward > 0 : forward < 0;
      return { text: name, at: { x: p.x + (right ? 5 : -5) * unit, y: p.y }, align: right ? 'left' : 'right', level: 'name', point: true, color: EST, part: p,
        // From the front the hip numbers go below the level of the hips: these keep a steady place above (ADR-188).
        ...(points.kind === 'frontal' && { drop: -1, first: true }) };
    });
    board.set('pelvis', { words, marks: at.map(m => m.p), named: true });
    return () => { board.delete('pelvis'); };
  }, [sample, points, width, height, board, mirrored, names]);
  return <canvas ref={ref} width={width} height={height} className="reference-layer pelvis-layer" data-model-source={points.source} aria-label={points.kind === 'frontal' ? PELVIS_LEGEND_FRONTAL : '估計的骨盆前後連線及標記點'} />;
}

/**
 * Frontal clip (ADR-140): the left and right ASIS, the dashed line between them and one 「ASIS（估計）」 label beside each
 * point, on its outer side. PSIS and C7 are on the back and are not drawn from the front. The labels keep clear of the
 * joint dots, the hip-joint line and the 「基準線」 text FrontalOverlay draws.
 */
function drawFrontal(ctx: CanvasRenderingContext2D, sample: Sample, points: Extract<PelvisDrawing, { kind: 'frontal' }>, width: number, height: number, mirrored: boolean, labels: boolean, taken: readonly { x: number; y: number; w: number; h: number }[]) {
  const display = (p: Point): Point => mirrored ? { x: width - p.x, y: p.y } : p;
  const at = (i: number) => { const q = sourcePoint(sample.landmarks, i, width, height); return typeof q === 'string' ? null : display(q); };
  const a = display(points.asisLeft), b = display(points.asisRight);
  const unit = Math.max(2.5, width / 170);
  const leader = drawMarkerPair(ctx, a, b, null, unit);
  if (!labels) return;

  type Box = { x: number; y: number; w: number; h: number };
  const m = unit;
  const overlap = (u: Box, v: Box) => Math.max(0, Math.min(u.x + u.w, v.x + v.w) + m - Math.max(u.x, v.x)) * Math.max(0, Math.min(u.y + u.h, v.y + v.h) + m - Math.max(u.y, v.y));
  const busy: Box[] = [...taken, { x: 0, y: 0, w: width, h: unit * 10 }]; // 「基準線」 and other texts along the top edge
  const dotBox = (d: Point | null, r = unit * 2.5) => { if (d) busy.push({ x: d.x - r, y: d.y - r, w: r * 2, h: r * 2 }); };
  for (const i of [FL.leftShoulder, FL.rightShoulder, FL.leftHip, FL.rightHip, FL.leftKnee, FL.rightKnee, FL.leftHeel, FL.rightHeel, FL.leftToe, FL.rightToe, FL.leftEar, FL.rightEar, FL.nose]) dotBox(at(i));
  for (const c of [a, b]) dotBox(c, unit * 3.4);
  // FrontalOverlay's horizontal lines run 1.6× the joint spacing, centred.
  ctx.font = `600 ${Math.round(unit * 5)}px system-ui, sans-serif`;
  const lineBand = (l: Point | null, r: Point | null) => {
    if (!l || !r) return;
    const cx = (l.x + r.x) / 2, cy = (l.y + r.y) / 2, half = Math.hypot(l.x - r.x, l.y - r.y) / 2 * 1.6, dy = Math.abs(l.y - r.y) * 0.8 + unit * 1.5;
    busy.push({ x: cx - half, y: cy - dy, w: half * 2, h: dy * 2 });
  };
  lineBand(at(FL.leftShoulder), at(FL.rightShoulder));
  lineBand(at(FL.leftHip), at(FL.rightHip));

  const fontPx = Math.round(unit * 4.2);
  ctx.font = `600 ${fontPx}px system-ui, sans-serif`; ctx.textBaseline = 'top';
  const text = 'ASIS（估計）';
  const tw = ctx.measureText(text).width;
  const candidates = (p: Point, side: -1 | 1): Box[] => {
    const out: Box[] = [];
    for (const r of [unit * 4, unit * 8, unit * 12]) for (let k = 0; k < 12; k++) {
      const ang = k * Math.PI / 6, cx = p.x + Math.cos(ang) * (r + tw / 2), cy = p.y + Math.sin(ang) * (r + fontPx / 2);
      out.push({ x: Math.max(unit, Math.min(width - tw - unit, cx - tw / 2)), y: Math.max(unit, Math.min(height - fontPx - unit, cy - fontPx / 2)), w: tw, h: fontPx });
    }
    // The two labels have identical text. Keep them on opposite sides whenever
    // that leaves the joints and reference lines clear, including on a narrow stance.
    const outside = out.filter(b => side < 0 ? b.x + tw <= p.x - unit : b.x >= p.x + unit);
    const clear = (b: Box) => busy.every(o => !overlap(b, o));
    if (outside.some(clear)) return outside;
    // A nearby hip label can occupy the entire inner arc. Search outwards
    // before allowing a label to cross the body or run off the screen.
    for (let r = 4; r <= 32; r += 4) {
      const x = p.x + side * r * unit - (side < 0 ? tw : 0);
      if (x < unit || x + tw > width - unit) break;
      for (const dy of [0, -5, 5, -10, 10]) {
        const y = p.y + dy * unit - fontPx / 2;
        if (y < unit || y + fontPx > height - unit) continue;
        const b = { x, y, w: tw, h: fontPx };
        if (clear(b)) outside.push(b);
      }
    }
    return outside.some(clear) ? outside : out;
  };
  const distTo = (box: Box, p: Point) => Math.hypot(Math.max(box.x - p.x, 0, p.x - box.x - box.w), Math.max(box.y - p.y, 0, p.y - box.y - box.h));
  // Outer side of the body and above the point preferred: the thighs and the hip-joint line are below and between.
  const cost = (box: Box, p: Point, out: number) => {
    const over = busy.reduce((sum, o) => sum + overlap(box, o), 0);
    const inner = Math.sign(box.x + box.w / 2 - p.x) === -out ? unit * 8 : 0;
    const below = box.y > p.y ? unit * 4 : 0;
    return over * 10 + distTo(box, p) + inner + below;
  };
  const [lp, rp] = a.x <= b.x ? [a, b] : [b, a];
  const lC = candidates(lp, -1), rC = candidates(rp, 1);
  let best: { l: Box; r: Box; c: number } | null = null;
  for (const lb of lC) {
    const lc = cost(lb, lp, -1);
    if (best && lc >= best.c) continue;
    for (const rb of rC) {
      const c = lc + cost(rb, rp, 1) + overlap(lb, rb) * 100;
      if (!best || c < best.c) best = { l: lb, r: rb, c };
    }
  }
  if (!best) return;
  const draw = (box: Box, p: Point) => {
    leader(p, Math.max(box.x, Math.min(box.x + box.w, p.x)), Math.max(box.y, Math.min(box.y + box.h, p.y)));
    ctx.textAlign = 'left'; ctx.lineWidth = unit * 1.2; ctx.strokeStyle = 'rgba(0,0,0,.8)'; ctx.strokeText(text, box.x, box.y);
    ctx.fillStyle = EST; ctx.fillText(text, box.x, box.y);
  };
  draw(best.l, lp); draw(best.r, rp);
}
