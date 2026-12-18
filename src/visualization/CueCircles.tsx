import type { Landmark } from '../domain/analysis';
import { sourcePoint, type Point } from '../biomechanics/knee';
import { nearSide } from '../biomechanics/lateral';
import type { BodyPart, Cue } from '../motion/frontalCues';
import { ALERT, overlayUnit } from './overlayStyle';

export interface CueMark { key: string; x: number; y: number; rx: number; ry: number; /** Degrees, clockwise on screen. */ turn: number }

/** Where to circle the prompt in large text (the first): the knee, or the whole trunk, head, shoulders or hips. The others are only named in the label. */
export function cueMarks(cues: readonly Pick<Cue, 'id' | 'parts'>[], landmarks: readonly Landmark[], width: number, height: number): CueMark[] {
  const at = (i: number): Point | null => { const p = sourcePoint(landmarks, i, width, height); return typeof p === 'string' ? null : p; };
  const mid = (a: Point | null, b: Point | null) => a && b ? { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } : a ?? b;
  const near = nearSide(landmarks) === 'left' ? 0 : 1, S = mid(at(11), at(12)), H = mid(at(23), at(24));
  if (!S || !H) return [];
  const torso = Math.hypot(S.x - H.x, S.y - H.y), span = (a: Point | null, b: Point | null) => a && b ? Math.hypot(a.x - b.x, a.y - b.y) / 2 : 0;
  // Seen from the front in a deep squat the trunk looks short: the shoulders then give the body's size, so a ring never shrinks behind the lines.
  const size = Math.max(torso, 2.2 * span(at(11), at(12)));
  const ring = (key: string, p: Point | null, rx: number, ry = rx, turn = 0): CueMark | null => p && { key, x: p.x, y: p.y, rx, ry, turn };
  const mark = (part: BodyPart): CueMark | null => {
    switch (part) {
      case 'knee-left': return ring('knee-left', at(25), size * .28);
      case 'knee-right': return ring('knee-right', at(26), size * .28);
      case 'side-knee': return ring(near ? 'knee-right' : 'knee-left', at(25 + near), size * .28);
      case 'head': return ring('head', at(0), size * .3);
      case 'shoulder': return ring('shoulder', S, span(at(11), at(12)) + size * .16, size * .2);
      case 'pelvis': return ring('pelvis', H, span(at(23), at(24)) + size * .2, size * .27);
      default: return ring('trunk', mid(S, H), torso * .66, Math.max(torso * .34, span(at(11), at(12)) + torso * .12), Math.atan2(S.y - H.y, S.x - H.x) * 180 / Math.PI);
    }
  };
  const first = cues[0], part = first?.id === 'shift' ? 'pelvis' : first?.parts[0], m = part && mark(part);
  return m ? [m] : [];
}

/** ADR-168, ADR-177: a red ring on the body part named by the red pill, with which it comes and goes. Place it before the line layers: the skeleton stays on top. */
export function CueCircles({ cues, landmarks, width, height }: { cues: readonly Pick<Cue, 'id' | 'parts'>[]; landmarks: readonly Landmark[]; width: number; height: number }) {
  const unit = overlayUnit(width);
  return <svg className="cue-circles" viewBox={`0 0 ${width} ${height}`} aria-hidden="true">
    {cueMarks(cues, landmarks, width, height).map(m => <g key={m.key} fill="none" transform={`rotate(${m.turn} ${m.x} ${m.y})`}>
      <ellipse cx={m.x} cy={m.y} rx={m.rx} ry={m.ry} fill={ALERT} fillOpacity={.16} stroke="rgba(0,0,0,.35)" strokeWidth={unit * 1.7} />
      <ellipse cx={m.x} cy={m.y} rx={m.rx} ry={m.ry} stroke={ALERT} strokeWidth={unit} /></g>)}
  </svg>;
}
