import type { Landmark } from '../domain/analysis';
import { headPoint } from '../biomechanics/frontal';
import { sourcePoint, type Point } from '../biomechanics/knee';
import { nearSide } from '../biomechanics/lateral';
import type { BodyPart, Cue } from '../motion/frontalCues';
import { ALERT, BODY, overlayUnit } from './overlayStyle';

/** A stretch of the skeleton to draw in red: a line with its white joints, a joint to draw red, or both. */
export interface CueMark { key: string; line?: [Point, Point]; joints: Point[]; hot?: Point }

/** The part of the skeleton each prompt is about. One mark per place, on the same lines the page already draws in white. */
export function cueMarks(cues: readonly Pick<Cue, 'id' | 'parts'>[], landmarks: readonly Landmark[], width: number, height: number): CueMark[] {
  const at = (i: number): Point | null => { const p = sourcePoint(landmarks, i, width, height); return typeof p === 'string' ? null : p; };
  const near = nearSide(landmarks) === 'left' ? 0 : 1;
  /** Runs past both joints as far as the white shoulder and hip lines do. */
  const across = (key: string, l: Point | null, r: Point | null): CueMark | null => {
    if (!l || !r) return null;
    const dx = (l.x - r.x) * .3, dy = (l.y - r.y) * .3;
    return { key, line: [{ x: l.x + dx, y: l.y + dy }, { x: r.x - dx, y: r.y - dy }], joints: [l, r] };
  };
  const knee = (side: number): CueMark | null => {
    const k = at(25 + side), a = at(27 + side);
    return k && { key: side ? 'knee-right' : 'knee-left', ...(a && { line: [a, k] as [Point, Point] }), joints: a ? [a] : [], hot: k };
  };
  const mid = (a: Point | null, b: Point | null) => a && b ? { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } : null;
  const trunk = (s: Point | null, h: Point | null): CueMark | null => s && h && { key: 'trunk', line: [h, s], joints: [h, s] };
  const mark = (part: BodyPart): CueMark | null => {
    switch (part) {
      case 'body-line': { const m = trunk(at(11 + near), at(23 + near)); return m && { ...m, joints: [m.line![1]], hot: m.line![0] }; }
      case 'upper-arm': { const s = at(11 + near), e = at(13 + near); return s && e && { key: 'upper-arm', line: [s, e], joints: [s, e] }; }
      case 'knee-left': return knee(0);
      case 'knee-right': return knee(1);
      case 'side-knee': return knee(near);
      case 'head': { const p = headPoint(landmarks, width, height); return typeof p === 'string' ? null : { key: 'head', joints: [], hot: p }; }
      case 'shoulder': return across('shoulder', at(11), at(12));
      case 'pelvis': return across('pelvis', at(23), at(24));
      case 'trunk': return trunk(mid(at(11), at(12)), mid(at(23), at(24)));
      default: return trunk(at(11 + near), at(23 + near));
    }
  };
  const out = new Map<string, CueMark>();
  for (const part of cues.flatMap(c => c.id === 'shift' ? ['pelvis' as const] : c.parts)) { const m = mark(part); if (m) out.set(m.key, m); }
  return [...out.values()];
}

/** ADR-177: the part of the skeleton a prompt is about turns red, together with the red pill. Over the white lines, under the words. */
export function CueLines({ cues, landmarks, width, height }: { cues: readonly Pick<Cue, 'id' | 'parts'>[]; landmarks: readonly Landmark[]; width: number; height: number }) {
  const unit = overlayUnit(width), marks = cueMarks(cues, landmarks, width, height);
  const dot = (p: Point, key: string, fill: string, r: number) => <circle key={key} cx={p.x} cy={p.y} r={r} fill={fill} stroke="#101b1e" strokeWidth={unit * .5} />;
  return <svg className="cue-lines" viewBox={`0 0 ${width} ${height}`} aria-hidden="true">
    {marks.flatMap(m => m.line ? [['rgba(0,0,0,.55)', 2.8], [ALERT, 1.7]].map(([c, w]) =>
      <line key={`${m.key}-${w}`} x1={m.line![0].x} y1={m.line![0].y} x2={m.line![1].x} y2={m.line![1].y} stroke={c as string} strokeWidth={unit * (w as number)} strokeLinecap="round" />) : [])}
    {marks.flatMap(m => m.joints.map((p, i) => dot(p, `${m.key}-${i}`, BODY, unit * 1.6)))}
    {marks.map(m => m.hot && dot(m.hot, `${m.key}-hot`, ALERT, unit * 2.4))}
  </svg>;
}
