import { useEffect, useRef } from 'react';
import { sourcePoint, type Point } from '../biomechanics/knee';
import { classifyView, LATERAL_INDICES, LATERAL_POLICY, nearSide, type ViewKind } from '../biomechanics/lateral';
import { showDegrees } from '../app/plain';
import { gateReason } from '../tracking/gate';
import type { LiveLines } from '../motion/liveLines';
import { BODY, REF, REF_OLD, overlayUnit } from './overlayStyle';
import type { Word, WordBoard } from './OverlayWords';
import type { Landmark, Sample } from '../domain/analysis';

const midpoint = (a: Point, b: Point): Point => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });

/**
 * Shoulder width across the trunk (the part of the shoulder line perpendicular to the shoulder→hip axis) / trunk length.
 * Same as `viewRatio` for an upright body, but it still reads ≈0 side-on when the body lies down (push-up, plank), where
 * the image-horizontal shoulder spacing runs along the body and looked like a frontal view (ADR-141).
 */
export function acrossTrunkRatio(landmarks: readonly Landmark[], width: number, height: number): number | null {
  const p = [11, 12, 23, 24].map(i => landmarks[i]);
  if (p.some(q => !q || !Number.isFinite(q.x) || !Number.isFinite(q.y))) return null;
  const [ls, rs, lh, rh] = p.map(q => ({ x: q!.x * width, y: q!.y * height })) as [Point, Point, Point, Point];
  const ax = (lh.x + rh.x - ls.x - rs.x) / 2, ay = (lh.y + rh.y - ls.y - rs.y) / 2, torso = Math.hypot(ax, ay);
  if (!(torso > 1e-6)) return null;
  return Math.abs((rs.x - ls.x) * ay - (rs.y - ls.y) * ax) / (torso * torso);
}

/** View for the reference lines. On the live page an upright or squatting body follows the view on the label (`shown`): side when the shoulders are narrow across the trunk; a lying body is judged across its trunk only; else the usual upright rule. */
export function referenceView(landmarks: readonly Landmark[], width: number, height: number, shown?: ViewKind | null): ViewKind | null {
  const r = acrossTrunkRatio(landmarks, width, height);
  if (r !== null && shown && !offFeet(landmarks, width, height)) return shown;
  if (r !== null && r <= LATERAL_POLICY.sideMaxRatio) return 'side';
  // Body lying down (trunk more than 45° from image vertical, e.g. push-up): anything short of a clearly frontal width is
  // a side view seen a little from above or below, where shoulder/hip lines would only run along the back.
  // The upright rule would misread a lying body either way, so it decides only for upright bodies.
  if (r !== null && lyingDown(landmarks, width, height)) return r < LATERAL_POLICY.frontalMinRatio ? 'side' : 'frontal';
  return classifyView(landmarks, width, height);
}

export function lyingDown(landmarks: readonly Landmark[], width: number, height: number): boolean {
  const [ls, rs, lh, rh] = [11, 12, 23, 24].map(i => landmarks[i]!) as [Landmark, Landmark, Landmark, Landmark];
  const ax = ((lh.x + rh.x - ls.x - rs.x) / 2) * width, ay = ((lh.y + rh.y - ls.y - rs.y) / 2) * height;
  return Math.abs(ax) > Math.abs(ay);
}

/** Lying, or in a plank: shoulder to ankle runs more across than up as well. A deep forward lean on the feet is not lying down. */
export function offFeet(landmarks: readonly Landmark[], width: number, height: number): boolean {
  if (landmarks.length < 29) return false; // Nobody found in this frame.
  const [ls, rs, la, ra] = [11, 12, 27, 28].map(i => landmarks[i]!) as [Landmark, Landmark, Landmark, Landmark];
  return lyingDown(landmarks, width, height) && Math.abs(la.x + ra.x - ls.x - rs.x) * width > Math.abs(la.y + ra.y - ls.y - rs.y) * height;
}

/** Current-frame geometry for viewing any movement, independent of standing calibration and squat cues. Returns the names of the lines it drew. `lines`: what the live page adds; `references`: draw the blue ones among them. */
export function drawBodyReferences(ctx: CanvasRenderingContext2D, sample: Sample | undefined, width: number, height: number, shown?: ViewKind | null, lines?: LiveLines | null, references = true, /** An uploaded clip that is not checked as a squat (ADR-180): legs from the front too, and the trunk number beside its line. */ clip?: { trunk: number | null } | null): Word[] {
  const words: Word[] = [];
  if (!sample?.tracking.accepted || (sample.review && sample.review.label !== 'correct-target')) return words;
  const view = referenceView(sample.landmarks, width, height, shown);
  if (!view) return words;
  const gap = overlayUnit(width), name = (text: string, at: Point, part: Point, align: Word['align'] = 'left', along?: Pick<Word, 'slope' | 'run' | 'ends' | 'value'>) => { words.push({ text, at, part, align, level: 'name', ...along }); };
  // A name may move along its own line before it moves away from it.
  const along = (a: Point, b: Point) => ({ slope: Math.abs(a.y - b.y) < 1 ? 0 : Math.max(-2, Math.min(2, (b.x - a.x) / (b.y - a.y))), run: Math.abs(a.y - b.y) * 0.35 });
  const point = (i: number) => sourcePoint(sample.landmarks, i, width, height);
  const stroke = (a: Point | string, b: Point | string, color: string) => {
    if (typeof a === 'string' || typeof b === 'string') return;
    const unit = Math.max(2.5, width / 170);
    ctx.setLineDash([]);
    ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y);
    ctx.strokeStyle = 'rgba(0,0,0,.55)'; ctx.lineWidth = unit * 2; ctx.stroke();
    ctx.strokeStyle = color; ctx.lineWidth = unit; ctx.stroke();
  };
  // What the live page adds, under the body lines and placed as on the upload page. A lying body has no standing line.
  const live = lines && !offFeet(sample.landmarks, width, height) ? lines : null;
  if (live && references) {
    const { baseline: b, toes, standing, side } = live;
    const vertical = (x: number, from: number, to: number, color: string, w: number, dash: number[] = []) => {
      ctx.setLineDash(dash); ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(x, from); ctx.lineTo(x, to);
      ctx.strokeStyle = 'rgba(0,0,0,.55)'; ctx.lineWidth = w + gap * 1.2; ctx.stroke();
      ctx.strokeStyle = color; ctx.lineWidth = w; ctx.stroke(); ctx.setLineDash([]);
    };
    if (b) {
      vertical(b.x, 0, Math.min(height, b.footY + gap * (view === 'side' ? 8 : 4)), b.old ? REF_OLD : REF, gap * 1.1, b.old ? [gap * 3, gap * 2.5] : []);
      if (!b.old) words.push({ text: '基準線', at: { x: b.x + gap * 2, y: gap * 6 }, align: 'left', level: 'name', color: REF, slides: true });
    }
    for (const t of toes) vertical(t.x, t.y, t.kneeY - gap * (view === 'side' ? 14 : 10), REF, gap * 0.9, [gap * 2.5, gap * 2.2]);
    // One name is enough for the pair of toe lines.
    const t = toes.find(q => q.out > 0) ?? toes[0];
    if (t) words.push({ text: '腳尖線', at: { x: t.x + t.out * gap * 4, y: t.y - gap * 10 }, part: { x: t.x, y: t.y - gap * 10 }, align: t.out > 0 ? 'left' : 'right', level: 'name', color: REF });
    const dashed = (a: Point, b: Point, dash: number[]) => {
      ctx.setLineDash(dash); ctx.lineCap = 'round'; ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y);
      ctx.strokeStyle = 'rgba(0,0,0,.55)'; ctx.lineWidth = gap * 1.9; ctx.stroke();
      ctx.strokeStyle = REF; ctx.lineWidth = gap * 0.7; ctx.stroke(); ctx.setLineDash([]);
    };
    // Front: the standing slope of the shoulder and hip lines, moved with the body, so the opening to the white line shows a tilt.
    if (standing && view === 'frontal') for (const [i, j, deg] of [[11, 12, standing.shoulderDeg], [23, 24, standing.hipDeg]] as const) {
      const p = point(i), q = point(j);
      if (typeof p === 'string' || typeof q === 'string') continue;
      const c = midpoint(p, q), half = Math.hypot(p.x - q.x, p.y - q.y) * 0.8, r = deg * Math.PI / 180, dx = Math.cos(r) * half * standing.leftDir, dy = Math.sin(r) * half;
      dashed({ x: c.x + dx, y: c.y + dy }, { x: c.x - dx, y: c.y - dy }, [gap * 2.5, gap * 2]);
    }
    if (side && view === 'side') {
      // As on the upload page: no percentages while the near knee cannot be trusted.
      const sure = !gateReason(sample.tracking, [side.near]);
      const [s, h, k] = LATERAL_INDICES[side.near].map(i => point(i)) as [Point | string, Point | string, Point | string], f = side.facing;
      const ahead = f > 0 ? 'left' as const : 'right' as const, back = f > 0 ? 'right' as const : 'left' as const;
      if (typeof s !== 'string' && typeof h !== 'string') {
        const len = Math.hypot(s.x - h.x, s.y - h.y), y = h.y - len * 0.75;
        dashed(h, { x: h.x, y: h.y - len }, [gap * 2.5, gap * 2]);
        // Upright, it lies on the trunk line: no separate name.
        if (Math.abs(s.x - h.x) > len * 0.15) words.push({ text: '垂直線', at: { x: h.x - f * gap * 3, y }, part: { x: h.x, y }, align: back, level: 'name', color: REF, slope: 0, run: len * 0.25, /* Before the trunk lean, which would otherwise sit on this line. */ value: true });
      }
      if (sure && b && side.shoulderAhead !== null && typeof s !== 'string') {
        dashed({ x: b.x, y: s.y }, s, [gap * 1.5, gap * 1.5]);
        words.push({ text: `肩${side.shoulderAhead >= 0 ? '在線前' : '在線後'} ${Math.round(Math.abs(side.shoulderAhead) * 100)}%`, at: { x: s.x + f * gap * 4, y: s.y - gap * 7 }, part: s, align: ahead, level: 'name', color: REF, value: true });
      }
      if (sure && side.kneePast !== null && typeof k !== 'string') words.push({ text: side.kneePast > 0 ? `膝超過腳尖 ${Math.round(side.kneePast * 100)}%` : '膝在腳尖後方', at: { x: k.x + f * gap * 5, y: k.y }, part: k, align: ahead, level: 'name', color: REF, value: true });
    }
  }
  /** Joint dots of the live page, as on the upload page. */
  const dots = (ps: readonly (Point | string)[], r = gap * 1.6) => { for (const p of ps) if ((live || clip || view === 'oblique') && typeof p !== 'string') { ctx.fillStyle = BODY; ctx.strokeStyle = '#101b1e'; ctx.lineWidth = gap * 0.5; ctx.beginPath(); ctx.arc(p.x, p.y, r, 0, 2 * Math.PI); ctx.fill(); ctx.stroke(); } };
  if (view === 'side') {
    const [shoulder, hip, knee, ankle, heel, toe] = LATERAL_INDICES[nearSide(sample.landmarks)];
    const s = point(shoulder), h = point(hip);
    stroke(s, h, BODY);
    if (typeof s !== 'string' && typeof h !== 'string') {
      // Behind the trunk, away from the arms.
      const front = Math.sign(sample.landmarks[toe]!.x - sample.landmarks[heel]!.x) || 1;
      const part = { x: s.x + (h.x - s.x) * 0.4, y: s.y + (h.y - s.y) * 0.4 };
      const lean = !live ? null : clip ? clip.trunk : sample.liveAngles?.view === 'side' ? sample.liveAngles.trunkLean : null;
      name(lean == null ? '上身' : `上身前傾 ${showDegrees(lean)}`, { x: part.x - front * gap * 4, y: part.y }, part, front > 0 ? 'right' : 'left', { ...along(s, h), ...(lean == null ? {} : { value: true }) });
      const k = point(knee), a = point(ankle);
      if (live && typeof k !== 'string' && typeof a !== 'string') {
        stroke(a, k, BODY);
        const mid = midpoint(a, k);
        name('小腿', { x: mid.x - front * gap * 5, y: mid.y }, mid, front > 0 ? 'right' : 'left', along(a, k));
      }
      dots([s, h, k, a]);
    }
  } else {
    const ls = point(11), rs = point(12), lh = point(23), rh = point(24);
    // On the live page they run past the joints as on the upload page, as far as the standing slope they are compared with.
    const longer = (a: Point | string, b: Point | string): [Point | string, Point | string] => {
      if (!live || view !== 'frontal' || typeof a === 'string' || typeof b === 'string') return [a, b];
      const dx = (a.x - b.x) * 0.3, dy = (a.y - b.y) * 0.3;
      return [{ x: a.x + dx, y: a.y + dy }, { x: b.x - dx, y: b.y - dy }];
    };
    const shoulders = longer(ls, rs), hips = longer(lh, rh);
    // Oblique (ADR-178): no check lines here, so the legs are drawn as well, and the nearer one is named.
    const legs = view === 'oblique' || clip ? ([[23, 25, 27], [24, 26, 28]] as const).map(leg => leg.map(point)) : [];
    for (const [h, k, a] of legs) { stroke(h!, k!, BODY); stroke(k!, a!, BODY); }
    stroke(...shoulders, BODY);
    stroke(...hips, BODY);
    for (const [[a, b], text] of [[shoulders, '肩線'], [hips, '髖關節連線']] as const) {
      if (typeof a !== 'string' && typeof b !== 'string') { const end = a.x > b.x ? a : b; name(text, { x: end.x + gap * (live && view === 'frontal' ? 2 : 5), y: end.y }, end, 'left', text === '肩線' ? { ends: [a, b] } : {}); }
    }
    if (typeof ls !== 'string' && typeof rs !== 'string' && typeof lh !== 'string' && typeof rh !== 'string') {
      const top = midpoint(ls, rs), low = midpoint(lh, rh), part = { x: top.x + (low.x - top.x) * 0.4, y: top.y + (low.y - top.y) * 0.4 };
      stroke(top, low, BODY);
      // The other side from 肩線 and 髖關節連線, where there is room between them.
      name('身體中線', { x: part.x - gap * 4, y: part.y }, part, 'right', along(top, low));
    }
    if (legs.length) {
      const near = nearSide(sample.landmarks) === 'left' ? 0 : 1, leg = legs[near]!, other = legs[1 - near]!;
      for (const [i, text] of [[0, '大腿'], [1, '小腿']] as const) {
        const a = leg[i]!, b = leg[i + 1]!, c = other[i + 1]!;
        if (typeof a === 'string' || typeof b === 'string') continue;
        // On the side away from the other leg.
        const m = midpoint(a, b), out = typeof c !== 'string' && c.x > b.x ? -1 : 1;
        name(text, { x: m.x + out * gap * 5, y: m.y }, m, out > 0 ? 'left' : 'right', along(a, b));
      }
    }
    dots([ls, rs, lh, rh, point(25), point(26), ...(legs.length ? [point(27), point(28)] : [])], gap * 2);
  }
  return words;
}

export function BodyReferenceOverlay({ sample, shown, lines, clip, references = true, width, height, board, mirrored = false, names = false }: { sample: Sample | undefined; /** The view on the label: live page, and oblique clips on the others. */ shown?: ViewKind | null; /** What is drawn besides the body lines (live page, and oblique clips on the others). */ clip?: { trunk: number | null } | null | undefined; lines?: LiveLines | null | undefined; /** Draw the blue lines among them. */ references?: boolean; width: number; height: number; board: WordBoard; mirrored?: boolean; /** Also write what each line is called. */ names?: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const ctx = ref.current?.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, width, height);
    const words = drawBodyReferences(ctx, sample, width, height, shown, lines, references, clip && { trunk: clip.trunk });
    // CSS mirrors the lines; the words sit on their own layer, so only their places are flipped.
    // The knee and ankle dots of the live page: no word on top of them.
    const joints = !sample || !(lines || clip) ? [] : (shown === 'oblique' || clip ? [23, 24, 25, 26, 27, 28] : [25, 26, 27, 28]).flatMap(i => { const p = sourcePoint(sample.landmarks, i, width, height); return typeof p === 'string' ? [] : [mirrored ? { x: width - p.x, y: p.y } : p]; });
    board.set('body', { marks: joints, words: !names ? [] : !mirrored ? words : words.map(w => ({ ...w, at: { x: width - w.at.x, y: w.at.y }, ...(w.part && { part: { x: width - w.part.x, y: w.part.y } }), ...(w.ends && { ends: w.ends.map(p => ({ x: width - p.x, y: p.y })) }), ...(w.slope === undefined ? {} : { slope: -w.slope }), align: w.align === 'left' ? 'right' : 'left' })) });
    return () => { board.delete('body'); };
  }, [sample, shown, lines, clip?.trunk, !!clip, references, width, height, board, mirrored, names]);
  return <canvas ref={ref} width={width} height={height} className="reference-layer body-reference-layer" aria-label="肩線、髖關節連線、軀幹與參考線" />;
}
