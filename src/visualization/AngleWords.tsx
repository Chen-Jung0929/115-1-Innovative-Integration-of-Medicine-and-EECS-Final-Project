import { useEffect, useRef } from 'react';
import { sourcePoint, type Point } from '../biomechanics/knee';
import { nearSide, type ViewKind } from '../biomechanics/lateral';
import type { Sample } from '../domain/analysis';
import { referenceView } from './BodyReferenceOverlay';
import { showDegrees } from '../app/plain';
import { connections } from './Overlay';
import { angleArcs, arcLines, createSteadyNumbers, type Arc } from './angleArcs';
import { BODY, overlayUnit, useRunning, useTextScale } from './overlayStyle';
import { type Word, type WordBoard } from './OverlayWords';
import { usePictureAngles, type AngleId } from './pictureAngles';

type SideKey = 'left' | 'right';
type Pair = Partial<Record<SideKey, string | null>>;
/** What the page's own numbers say, already written out ("85°"); anything that is not a number of degrees is left off the picture. */
export interface AngleTexts { knee?: Pair; hip?: Pair; elbow?: Pair; arm?: Pair; trunk?: string | null; pelvis?: string | null; 'body-line'?: string | null; 'side-lean'?: string | null; shank?: { side: SideKey; text: string } | null | undefined }
/** Hip first: it has the tighter place, between the ASIS names and the knee. */
const JOINTS = [['hip', '髖', 23], ['knee', '膝', 25], ['elbow', '手肘', 13], ['arm', '上臂', 11]] as const;
/** Farthest a number may sit from its place beside the joint, in word heights. */
const REACH = 2.2;
export const isAngle = (t: string | null | undefined): t is string => !!t?.endsWith('°');

/**
 * ADR-185: the chosen angles beside the part they belong to. The values come from the page, so the picture and the cards
 * cannot differ. From the side the two sides of the body lie over each other: only the nearer one is written.
 * No names: the place and the arc say which angle it is. Only a number without an arc of its own kind (pelvis, body line) keeps one.
 */
export function angleWords(sample: Sample | undefined, angles: AngleTexts, chosen: ReadonlySet<AngleId>, width: number, height: number, shown?: ViewKind | null, arcs: readonly Arc[] = []): Word[] {
  if (!sample?.tracking.accepted || (sample.review && sample.review.label !== 'correct-target')) return [];
  const { landmarks } = sample, gap = overlayUnit(width), side = referenceView(landmarks, width, height, shown) === 'side', near = nearSide(landmarks);
  const at = (i: number): Point | null => { const p = sourcePoint(landmarks, i, width, height); return typeof p === 'string' ? null : p; };
  const between = (a: Point | null, b: Point | null, share = .5): Point | null => a && b ? { x: a.x + (b.x - a.x) * share, y: a.y + (b.y - a.y) * share } : null;
  const front = Math.sign(['left', 'right'].reduce((sum, _, i) => sum + (landmarks[31 + i]?.x ?? 0) - (landmarks[29 + i]?.x ?? 0), 0)) || 1;
  const word = (text: string, part: Point, out: number, more: Partial<Word> = {}): Word => ({ text, at: { x: part.x + out * gap * 5, y: part.y }, part, align: out > 0 ? 'left' : 'right', level: 'name', color: BODY, value: true, ...more });
  /** A word about a line: it may slide along it. */
  const along = (a: Point, b: Point): Partial<Word> => ({ slope: Math.abs(a.y - b.y) < 1 ? 0 : Math.max(-2, Math.min(2, (a.x - b.x) / (a.y - b.y))), run: Math.abs(a.y - b.y) * .35 });
  const one = side ? near === 'left' ? 0 : 1 : null, middle = (i: number) => one === null ? between(at(i), at(i + 1)) : at(i + one);
  const shoulder = middle(11), hip = middle(23), lying = !!shoulder && !!hip && Math.abs(shoulder.x - hip.x) > Math.abs(shoulder.y - hip.y) * 1.7;
  const arcOf = (id: AngleId, s?: SideKey): Partial<Word> => { const arc = arcs.find(a => a.id === id && a.side === s); return arc ? { arc } : {}; };
  const words = JOINTS.flatMap(([joint, name, index]) => {
    const texts = angles[joint];
    if (!texts || !chosen.has(joint)) return [];
    const has = (['left', 'right'] as const).filter(s => isAngle(texts[s]));
    return (side && has.length > 1 ? [near] : has).flatMap((s): Word[] => {
      const p = at(index + (s === 'left' ? 0 : 1)), other = at(index + (s === 'left' ? 1 : 0));
      if (!p) return [];
      // Side: under the knee-to-toe number in front, and behind the hip under the trunk number and PSIS. Else away from the
      // other leg, the hip one line lower so it clears the ASIS names, which come down to the hips in a deep squat.
      const leg = joint === 'knee' || joint === 'hip', out = side ? (joint === 'knee' ? front : -front) : other ? Math.sign(p.x - other.x) || 1 : s === 'left' ? 1 : -1;
      const text = texts[s]!, about = `${s === 'left' ? '左' : '右'}${name}`;
      // Nearer to its own joint than to the other leg's; lying, than to any other joint of the same side. Standing, the order down the leg is plain.
      const i = index + (s === 'left' ? 0 : 1), apart = [...(side ? [] : (leg ? [23, 25] : [11, 13]).map(k => k + (s === 'left' ? 1 : 0))), ...(side && lying ? [11, 13, 23, 25] : []).map(k => k + (s === 'left' ? 0 : 1)).filter(k => k !== i)].flatMap(k => at(k) ?? []);
      // Lying along the picture (push-up) there is no room beside a joint: under it, and the elbow on the side of the head.
      if (side && lying) return [joint === 'elbow' ? word(text, p, Math.sign(shoulder!.x - hip!.x), { about, ...arcOf(joint, s), within: REACH, apart }) : word(text, p, 1, { about, ...arcOf(joint, s), at: p, align: 'center', drop: 1.2, within: REACH, apart })];
      return [word(text, p, out, { about, ...arcOf(joint, s), drop: side && joint === 'knee' ? -.8 : 0, within: REACH, apart })];
    });
  });
  const trunk = between(shoulder, hip, .4), back = side ? -front : -1;
  if (trunk && shoulder && hip) {
    if (chosen.has('trunk') && isAngle(angles.trunk)) words.push(word(angles.trunk, trunk, back, { about: '上身前傾', ...arcOf('trunk'), ...along(shoulder, hip) }));
    if (chosen.has('side-lean') && isAngle(angles['side-lean'])) words.push(word(angles['side-lean'], trunk, back, { about: '上身側彎', ...arcOf('side-lean'), ...along(shoulder, hip) }));
    if (chosen.has('body-line') && isAngle(angles['body-line'])) words.push(word(`身體直線 ${angles['body-line']}`, between(shoulder, hip)!, 1, { align: 'center', at: { x: (shoulder.x + hip.x) / 2, y: Math.min(shoulder.y, hip.y) - gap * 10 } }));
  }
  if (chosen.has('shank') && angles.shank && isAngle(angles.shank.text)) {
    const i = angles.shank.side === 'left' ? 0 : 1, k = at(25 + i), a = at(27 + i), m = between(k, a), other = at(28 - i);
    if (k && a && m) words.push(word(angles.shank.text, m, side ? -front : other && other.x > a.x ? -1 : 1, { about: '小腿前傾', ...arcOf('shank'), ...along(a, k) }));
  }
  if (chosen.has('pelvis') && isAngle(angles.pelvis) && hip) words.push(word(`骨盆 ${angles.pelvis}`, hip, back, { drop: 1.1, within: REACH }));
  // The skeleton as drawn, and the line down the middle of the body: no number on top of it.
  const middleOf = (i: number) => between(at(i), at(i + 1)), clear = [...connections.map(([a, b]) => [at(a!), at(b!)] as const), [middleOf(11), middleOf(23)] as const].flatMap(([a, b]) => a && b ? [[a, b] as const] : []).concat(arcLines(arcs));
  return words.map(w => ({ ...w, clear }));
}

/** The numbers of the live page, for its picture and for the recording with the skeleton. */
export const liveAngleTexts = ({ liveAngles: a }: Sample, side: SideKey | 'both', pelvis: string | null): AngleTexts => {
  const pair = (v: { left: number | null; right: number | null }) => Object.fromEntries((['left', 'right'] as const).filter(s => side === 'both' || side === s).map(s => [s, showDegrees(v[s])]));
  return a ? { knee: pair(a.knee), hip: pair(a.hip), trunk: showDegrees(a.trunkLean), shank: a.shankLean && { side: a.shankLean.side, text: showDegrees(a.shankLean.deg) }, pelvis } : {};
};

/** Puts the chosen angles on the word board, each with its small arc; draws nothing itself. */
export function AngleWords({ sample, angles: given, shown, width, height, board, mirrored = false, moving }: { sample: Sample | undefined; angles: AngleTexts; shown: ViewKind | null | undefined; width: number; height: number; board: WordBoard; mirrored?: boolean; /** Left out: follows the video below. */ moving?: boolean }) {
  const chosen = usePictureAngles(), ref = useRef<HTMLCanvasElement>(null), steady = useRef<ReturnType<typeof createSteadyNumbers> | null>(null), textScale = useTextScale(ref);
  const running = useRunning(ref), moves = moving ?? running;
  // No dependency list on purpose, like OverlayWords: the values are rebuilt on every render.
  useEffect(() => {
    // Paused: exactly what the page says for this frame.
    if (!moves) steady.current = null;
    const angles = moves ? (steady.current ??= createSteadyNumbers())(given, performance.now()) : given;
    const arcs = angleArcs(sample, angles, chosen, width, height, overlayUnit(width) * textScale, shown), flip = (p: Point) => ({ x: width - p.x, y: p.y });
    const words = angleWords(sample, angles, chosen, width, height, shown, arcs);
    // The trunk number is written here only, and not at all when it is not chosen.
    board.set('angles', { marks: [], hides: ['上身前傾'],
      words: !mirrored ? words : words.map(w => ({ ...w, at: flip(w.at), part: flip(w.part!), ...(w.apart && { apart: w.apart.map(flip) }), ...(w.clear && { clear: w.clear.map(([a, b]) => [flip(a), flip(b)] as const) }),
        ...(w.arc && { arc: { ...w.arc, at: flip(w.arc.at), from: { x: -w.arc.from.x, y: w.arc.from.y }, to: { x: -w.arc.to.x, y: w.arc.to.y } } }),
        ...(w.slope === undefined ? {} : { slope: -w.slope }), align: w.align === 'center' ? 'center' : w.align === 'left' ? 'right' : 'left' })) });
    return () => { board.delete('angles'); };
  });
  // Only there to know its shown size and the video below it.
  return <canvas ref={ref} width={1} height={1} className="words-layer" aria-hidden="true" />;
}
