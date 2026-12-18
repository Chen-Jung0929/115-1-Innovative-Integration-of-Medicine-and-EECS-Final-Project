import { useEffect, useRef } from 'react';
import { sourcePoint, type Point } from '../biomechanics/knee';
import { classifyView, LATERAL_INDICES, LATERAL_POLICY, nearSide, type ViewKind } from '../biomechanics/lateral';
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
  if (r !== null && shown && !lyingDown(landmarks, width, height)) return shown;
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

/** Current-frame geometry for viewing any movement, independent of standing calibration and squat cues. Returns the names of the lines it drew. */
export function drawBodyReferences(ctx: CanvasRenderingContext2D, sample: Sample | undefined, width: number, height: number, shown?: ViewKind | null, lines?: LiveLines | null): Word[] {
  const words: Word[] = [];
  if (!sample?.tracking.accepted || (sample.review && sample.review.label !== 'correct-target')) return words;
  const view = referenceView(sample.landmarks, width, height, shown);
  if (!view) return words;
  const gap = overlayUnit(width), name = (text: string, at: Point, part: Point, align: Word['align'] = 'left', along?: Pick<Word, 'slope' | 'run' | 'ends'>) => { words.push({ text, at, part, align, level: 'name', ...along }); };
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
  // Standing baseline and toe lines (live page), under the body lines. A lying body has no standing line.
  if (lines && !lyingDown(sample.landmarks, width, height)) {
    const vertical = (x: number, from: number, to: number, color: string, w: number, dash: number[] = []) => {
      ctx.setLineDash(dash); ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(x, from); ctx.lineTo(x, to);
      ctx.strokeStyle = 'rgba(0,0,0,.55)'; ctx.lineWidth = w + gap * 1.2; ctx.stroke();
      ctx.strokeStyle = color; ctx.lineWidth = w; ctx.stroke(); ctx.setLineDash([]);
    };
    const b = lines.baseline;
    if (b) {
      vertical(b.x, 0, Math.min(height, b.footY + gap * (view === 'side' ? 8 : 4)), b.old ? REF_OLD : REF, gap * 1.1, b.old ? [gap * 3, gap * 2.5] : []);
      if (!b.old) words.push({ text: '基準線', at: { x: b.x + gap * 2, y: gap * 6 }, align: 'left', level: 'name', color: REF, slides: true });
    }
    for (const t of lines.toes) vertical(t.x, t.y, t.kneeY - gap * (view === 'side' ? 14 : 10), REF, gap * 0.9, [gap * 2.5, gap * 2.2]);
    // One name is enough for the pair of toe lines.
    const t = lines.toes.find(q => q.out > 0) ?? lines.toes[0];
    if (t) words.push({ text: '腳尖線', at: { x: t.x + t.out * gap * 4, y: t.y - gap * 10 }, part: { x: t.x, y: t.y - gap * 10 }, align: t.out > 0 ? 'left' : 'right', level: 'name', color: REF });
  }
  if (view === 'side') {
    const [shoulder, hip, , , heel, toe] = LATERAL_INDICES[nearSide(sample.landmarks)];
    const s = point(shoulder), h = point(hip);
    stroke(s, h, BODY);
    if (typeof s !== 'string' && typeof h !== 'string') {
      // Behind the trunk, away from the arms.
      const front = Math.sign(sample.landmarks[toe]!.x - sample.landmarks[heel]!.x) || 1;
      const part = { x: s.x + (h.x - s.x) * 0.4, y: s.y + (h.y - s.y) * 0.4 };
      name('上身', { x: part.x - front * gap * 4, y: part.y }, part, front > 0 ? 'right' : 'left', along(s, h));
    }
  } else {
    const ls = point(11), rs = point(12), lh = point(23), rh = point(24);
    stroke(ls, rs, BODY);
    stroke(lh, rh, BODY);
    for (const [a, b, text] of [[ls, rs, '肩線'], [lh, rh, '髖關節連線']] as const) {
      if (typeof a !== 'string' && typeof b !== 'string') { const end = a.x > b.x ? a : b; name(text, { x: end.x + gap * 5, y: end.y }, end, 'left', text === '肩線' ? { ends: [a, b] } : {}); }
    }
    if (typeof ls !== 'string' && typeof rs !== 'string' && typeof lh !== 'string' && typeof rh !== 'string') {
      const top = midpoint(ls, rs), low = midpoint(lh, rh), part = { x: top.x + (low.x - top.x) * 0.4, y: top.y + (low.y - top.y) * 0.4 };
      stroke(top, low, BODY);
      // The other side from 肩線 and 髖關節連線, where there is room between them.
      name('身體中線', { x: part.x - gap * 4, y: part.y }, part, 'right', along(top, low));
    }
  }
  return words;
}

export function BodyReferenceOverlay({ sample, shown, lines, width, height, board, mirrored = false, names = false }: { sample: Sample | undefined; /** Live page: the view on the label. */ shown?: ViewKind | null; /** Live page: standing baseline and toe lines. */ lines?: LiveLines | null | undefined; width: number; height: number; board: WordBoard; mirrored?: boolean; /** Also write what each line is called. */ names?: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const ctx = ref.current?.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, width, height);
    const words = drawBodyReferences(ctx, sample, width, height, shown, lines);
    // CSS mirrors the lines; the words sit on their own layer, so only their places are flipped.
    board.set('body', { marks: [], words: !names ? [] : !mirrored ? words : words.map(w => ({ ...w, at: { x: width - w.at.x, y: w.at.y }, ...(w.part && { part: { x: width - w.part.x, y: w.part.y } }), ...(w.ends && { ends: w.ends.map(p => ({ x: width - p.x, y: p.y })) }), ...(w.slope === undefined ? {} : { slope: -w.slope }), align: w.align === 'left' ? 'right' : 'left' })) });
    return () => { board.delete('body'); };
  }, [sample, shown, lines, width, height, board, mirrored, names]);
  return <canvas ref={ref} width={width} height={height} className="reference-layer body-reference-layer" aria-label="肩線、髖關節連線、軀幹、基準線與腳尖線" />;
}
