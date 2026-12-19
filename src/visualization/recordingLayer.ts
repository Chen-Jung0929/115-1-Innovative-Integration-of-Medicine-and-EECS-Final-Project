import type { Sample } from '../domain/analysis';
import type { AnatomicalSide } from '../domain/measurement';
import type { PelvisStudentModel } from '../biomechanics/pelvisStudent';
import type { ViewKind } from '../biomechanics/lateral';
import type { LiveLines } from '../motion/liveLines';
import { drawSkeleton } from './Overlay';
import { drawBodyReferences } from './BodyReferenceOverlay';
import { angleArcs, createSteadyNumbers } from './angleArcs';
import { angleWords, liveAngleTexts } from './AngleWords';
import { paintWords, placeWords, type WordMemory } from './OverlayWords';
import { overlayUnit, tagFont } from './overlayStyle';
import type { AngleId } from './pictureAngles';
import { canDrawPelvis, createPelvisViewHold, drawPelvis, pelvisPointsForFrame } from './PelvisOverlay';

export interface LiveOverlayFrame {
  /** The view on the status label, when there is one. */
  shown?: ViewKind;
  sample: Sample;
  pelvisView: ViewKind | null;
  /** What the live page draws besides the body lines, when this frame has it. */
  lines?: LiveLines;
  /** Pelvic tilt change as the page shows it. */
  pelvis?: string | null;
}

/** One decision per measurement, shared by React and the faster recording loop.
 * A new segment always starts with its own camera view, even within the same file. */
export function createLiveOverlayFrames(width: number, height: number) {
  const hold = createPelvisViewHold();
  return (sample: Sample, shown?: ViewKind | null, lines?: LiveLines | null): LiveOverlayFrame => ({
    sample,
    pelvisView: canDrawPelvis(sample, width, height) ? hold(sample, width, height, shown) : null,
    ...(shown ? { shown } : {}),
    ...(lines ? { lines } : {}),
  });
}

export interface RecordingStyle {
  side: AnatomicalSide | 'both';
  referenceLines: boolean;
  /** The blue lines among them (the switch under the live picture); on unless turned off. */
  blueLines?: boolean;
  /** Which angles to write beside the body, as under the live picture (ADR-185). */
  angles?: ReadonlySet<AngleId>;
  student: PelvisStudentModel | undefined;
}

/** One transparent, unmirrored layer per recording. The camera runs faster
 * than the measurements. Repaint only on a new sample or a style change. */
export function createRecordingLayer(width: number, height: number) {
  const layer = document.createElement('canvas');
  layer.width = width; layer.height = height;
  const ctx = layer.getContext('2d');
  if (!ctx) return null;
  const memory: WordMemory = new Map(), steady = createSteadyNumbers(), unit = overlayUnit(width);
  let last: LiveOverlayFrame | undefined;
  let previous: RecordingStyle | undefined;
  return (output: Pick<CanvasRenderingContext2D, 'drawImage'>, frame: LiveOverlayFrame, style: RecordingStyle) => {
    const { sample, pelvisView } = frame;
    if (!sample.tracking.accepted || (sample.review && sample.review.label !== 'correct-target')) return;
    if (sample !== last?.sample || frame.shown !== last.shown || pelvisView !== last.pelvisView || previous?.side !== style.side || previous.referenceLines !== style.referenceLines || previous.blueLines !== style.blueLines ||
        previous.angles !== style.angles || frame.pelvis !== last.pelvis || previous.student !== style.student) {
      ctx.clearRect(0, 0, width, height);
      ctx.save();
      drawSkeleton(ctx, sample, width, height, style.side, false, style.referenceLines);
      ctx.restore();
      if (style.referenceLines) {
        ctx.save();
        drawBodyReferences(ctx, sample, width, height, frame.shown, frame.lines, style.blueLines ?? true);
        ctx.restore();
        // Mirror the live display only. The original and its annotated copy
        // share camera coordinates and the label text must read left to right.
        const points = pelvisView && pelvisPointsForFrame(sample, undefined, style.student, width, height, pelvisView);
        // Numbers first: the pelvis labels have more places to go. The text line along the top edge stays clear.
        ctx.save();
        ctx.font = tagFont(unit);
        const rings = !points ? [] : points.kind === 'frontal' ? [points.asisLeft, points.asisRight] : [points.asis, points.psis, ...(points.c7 ? [points.c7] : [])];
        const joints = [11, 12, 23, 24, 25, 26, 27, 28].flatMap(i => { const p = sample.landmarks[i]; return p && p.visibility >= .5 ? [{ x: p.x * width, y: p.y * height }] : []; });
        // A recording never stands still, so its numbers change a few times a second, as in the live picture.
        const angles = steady(liveAngleTexts(sample, style.side, frame.pelvis ?? null), sample.sourceTimeMs), arcs = style.angles ? angleArcs(sample, angles, style.angles, width, height, unit, frame.shown) : [];
        const words = !style.angles ? [] : placeWords([
          { words: angleWords(sample, angles, style.angles, width, height, frame.shown, arcs), marks: joints }, { words: [], marks: rings, named: true },
        ], t => ctx.measureText(t).width, width, height, unit, null, memory, [{ x: 0, y: 0, w: width, h: unit * 10 }]);
        ctx.restore();
        if (points) {
          ctx.save();
          drawPelvis(ctx, sample, points, width, height, false, true, words);
          ctx.restore();
        }
        ctx.save(); paintWords(ctx, words, unit, width); ctx.restore();
      }
      last = frame;
      previous = style;
    }
    output.drawImage(layer, 0, 0);
  };
}
