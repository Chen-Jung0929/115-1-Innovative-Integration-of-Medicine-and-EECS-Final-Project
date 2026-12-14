import { useEffect, useRef } from 'react';
import { sourcePoint, type Point } from '../biomechanics/knee';
import { classifyView, LATERAL_INDICES, LATERAL_POLICY, nearSide, type ViewKind } from '../biomechanics/lateral';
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

/** View for the reference lines: side when the shoulders are narrow across the trunk; a lying body is judged across its trunk only; else the usual upright rule. */
export function referenceView(landmarks: readonly Landmark[], width: number, height: number): ViewKind | null {
  const r = acrossTrunkRatio(landmarks, width, height);
  if (r !== null && r <= LATERAL_POLICY.sideMaxRatio) return 'side';
  // Body lying down (trunk more than 45° from image vertical, e.g. push-up): anything short of a clearly frontal width is
  // a side view seen a little from above or below, where shoulder/hip lines would only run along the back.
  // The upright rule would misread a lying body either way, so it decides only for upright bodies.
  if (r !== null && lyingDown(landmarks, width, height)) return r < LATERAL_POLICY.frontalMinRatio ? 'side' : 'frontal';
  return classifyView(landmarks, width, height);
}

function lyingDown(landmarks: readonly Landmark[], width: number, height: number): boolean {
  const [ls, rs, lh, rh] = [11, 12, 23, 24].map(i => landmarks[i]!) as [Landmark, Landmark, Landmark, Landmark];
  const ax = ((lh.x + rh.x - ls.x - rs.x) / 2) * width, ay = ((lh.y + rh.y - ls.y - rs.y) / 2) * height;
  return Math.abs(ax) > Math.abs(ay);
}

/** Current-frame geometry for viewing any movement, independent of standing calibration and squat cues. */
export function drawBodyReferences(ctx: CanvasRenderingContext2D, sample: Sample | undefined, width: number, height: number) {
  if (!sample?.tracking.accepted || (sample.review && sample.review.label !== 'correct-target')) return;
  const view = referenceView(sample.landmarks, width, height);
  if (!view) return;
  const point = (i: number) => sourcePoint(sample.landmarks, i, width, height);
  const stroke = (a: Point | string, b: Point | string, color: string, dashed = false) => {
    if (typeof a === 'string' || typeof b === 'string') return;
    const unit = Math.max(2.5, width / 170);
    ctx.setLineDash(dashed ? [unit * 2, unit * 1.5] : []);
    ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y);
    ctx.strokeStyle = 'rgba(0,0,0,.55)'; ctx.lineWidth = unit * 2; ctx.stroke();
    ctx.strokeStyle = color; ctx.lineWidth = unit; ctx.stroke();
  };
  if (view === 'side') {
    const [shoulder, hip] = LATERAL_INDICES[nearSide(sample.landmarks)];
    stroke(point(shoulder), point(hip), '#78b9ff', true);
  } else {
    const ls = point(11), rs = point(12), lh = point(23), rh = point(24);
    stroke(ls, rs, '#ffdd57');
    stroke(lh, rh, '#ffdd57');
    if (typeof ls !== 'string' && typeof rs !== 'string' && typeof lh !== 'string' && typeof rh !== 'string') {
      stroke(midpoint(ls, rs), midpoint(lh, rh), '#78b9ff', true);
    }
  }
}

export function BodyReferenceOverlay({ sample, width, height }: { sample: Sample | undefined; width: number; height: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const ctx = ref.current?.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, width, height);
    drawBodyReferences(ctx, sample, width, height);
  }, [sample, width, height]);
  return <canvas ref={ref} width={width} height={height} className="reference-layer body-reference-layer" aria-label="肩線、髖關節連線與軀幹參考線" />;
}
