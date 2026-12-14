import { useEffect, useRef } from 'react';
import { sourcePoint, type Point } from '../biomechanics/knee';
import { classifyView, LATERAL_INDICES, nearSide } from '../biomechanics/lateral';
import type { Sample } from '../domain/analysis';

const midpoint = (a: Point, b: Point): Point => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });

/** Current-frame geometry for viewing any movement, independent of standing calibration and squat cues. */
export function drawBodyReferences(ctx: CanvasRenderingContext2D, sample: Sample | undefined, width: number, height: number) {
  if (!sample?.tracking.accepted || (sample.review && sample.review.label !== 'correct-target')) return;
  const view = classifyView(sample.landmarks, width, height);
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
