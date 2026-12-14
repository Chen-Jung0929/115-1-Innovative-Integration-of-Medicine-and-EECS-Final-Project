import type { Sample } from '../domain/analysis';
import type { AnatomicalSide } from '../domain/measurement';
import type { PelvisStudentModel } from '../biomechanics/pelvisStudent';
import { drawSkeleton } from './Overlay';
import { drawBodyReferences } from './BodyReferenceOverlay';
import { createPelvisViewHold, drawPelvis, pelvisPointsForFrame } from './PelvisOverlay';

export interface RecordingStyle {
  side: AnatomicalSide | 'both';
  referenceLines: boolean;
  student: PelvisStudentModel | undefined;
}

/** One transparent, unmirrored layer per recording. The camera runs faster
 * than the measurements. Repaint only on a new sample or a style change. */
export function createRecordingLayer(width: number, height: number) {
  const layer = document.createElement('canvas');
  layer.width = width; layer.height = height;
  const ctx = layer.getContext('2d');
  if (!ctx) return null;
  let last: Sample | undefined;
  const pelvisView = createPelvisViewHold();
  let previous: RecordingStyle | undefined;
  return (output: Pick<CanvasRenderingContext2D, 'drawImage'>, sample: Sample, style: RecordingStyle) => {
    if (!sample.tracking.accepted || (sample.review && sample.review.label !== 'correct-target')) return;
    if (sample !== last || previous?.side !== style.side || previous.referenceLines !== style.referenceLines ||
        previous.student !== style.student) {
      ctx.clearRect(0, 0, width, height);
      ctx.save();
      drawSkeleton(ctx, sample, width, height, style.side, false, style.referenceLines);
      ctx.restore();
      if (style.referenceLines) {
        ctx.save();
        drawBodyReferences(ctx, sample, width, height);
        ctx.restore();
        // Mirror the live display only. The original and its annotated copy
        // share camera coordinates and the label text must read left to right.
        const points = pelvisPointsForFrame(sample, undefined, style.student, width, height, pelvisView(sample, width, height));
        if (points) {
          ctx.save();
          drawPelvis(ctx, sample, points, width, height);
          ctx.restore();
        }
      }
      last = sample;
      previous = style;
    }
    output.drawImage(layer, 0, 0);
  };
}
