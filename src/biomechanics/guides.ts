import type { Landmark } from '../domain/analysis';
import { sourcePoint, type Point } from './knee';

/**
 * Extra therapist reference lines (iteration 58): the lines physiotherapists draw by eye on a squat
 * (Movement analysis handout p.2–5, p.7). All values are 2D image-plane geometry from MediaPipe points,
 * NOT clinical measurements, and have not been checked against a reference system (尚未驗證).
 * Display-only: nothing here feeds prompts, exports or thresholds.
 */
export const GUIDE_POLICY = {
  version: 'therapist-guides-v1',
  status: 'unverified-2d-display-only',
  /** Side view: knee this many shank lengths in front of the hip tells which way the person faces, to catch swapped heel/toe points. */
  facingCheckShank: 0.4,
  /** Side view: a hand counts as raised when the wrist is above the shoulder by this many shank lengths. */
  armsRaisedShank: 0.1,
  /** Frontal: the same, in hip widths. */
  armsRaisedHipWidths: 0.1,
  /** Side view: hand within this many shank lengths of the mid-foot line = "over the foot". */
  handOverFootShank: 0.2,
  /** Side view: trunk–tibia angle beyond this many degrees either way = hip or knee bias (Straub & Powers 2024). */
  biasDeg: 10,
  /** Frontal: knee offset from the toe line shown once it reaches this many hip widths. */
  kneeOffsetHipWidths: 0.1,
  /** Frontal: knee flexion proxy at or above this = squatting (same 30° as the knee prompts, CUE_POLICY.kneeMinFlexionDeg). */
  squatKneeFlexionDeg: 30,
  /** Frontal: wrist within this many hip widths of its foot line = "hand over the foot". */
  handOverFootHipWidths: 0.25,
  /** Frontal: centre of mass within this fraction of half the foot spacing = "between the feet". 0.3 called a symmetric standing person (holding dumbbells) "toward the left foot"
   * (user report 2026-12-15): a 2D estimate is not finer than about half of half the stance. */
  comCentredHalfStance: 0.5,
  /**
   * Side view: MediaPipe's toe point is the base of the toes (foot_index), short of the toe tip, and a squat
   * foreshortens the foot, so the centre of mass is called past the toes only beyond this fraction of the heel→toe-point length.
   */
  comPastToeFoot: 1.25,
} as const;

/**
 * Segment masses and centre-of-mass positions (fraction from the proximal point), Dempster via Winter
 * (Biomechanics and Motor Control of Human Movement, table 4.1). Forearm includes the hand.
 */
const SEGMENTS: readonly { mass: number; from: number[]; to: number[]; at: number }[] = [
  { mass: 0.081, from: [7, 8], to: [7, 8], at: 0 }, // head: ear midpoint (one ear or the nose when needed)
  { mass: 0.497, from: [11, 12], to: [23, 24], at: 0.5 }, // trunk: shoulder midpoint → hip midpoint
  { mass: 0.028, from: [11], to: [13], at: 0.436 }, { mass: 0.028, from: [12], to: [14], at: 0.436 }, // upper arm
  { mass: 0.022, from: [13], to: [15], at: 0.682 }, { mass: 0.022, from: [14], to: [16], at: 0.682 }, // forearm + hand
  { mass: 0.1, from: [23], to: [25], at: 0.433 }, { mass: 0.1, from: [24], to: [26], at: 0.433 }, // thigh
  { mass: 0.0465, from: [25], to: [27], at: 0.433 }, { mass: 0.0465, from: [26], to: [28], at: 0.433 }, // shank
  { mass: 0.0145, from: [29], to: [31], at: 0.5 }, { mass: 0.0145, from: [30], to: [32], at: 0.5 }, // foot: heel → toe
];
/** The same segment on the other side (left index ↔ right index differ by one). */
const mirror = (i: number) => (i >= 11 ? (i % 2 === 1 ? i + 1 : i - 1) : i);

const mean = (ps: Point[]): Point => ({ x: ps.reduce((s, p) => s + p.x, 0) / ps.length, y: ps.reduce((s, p) => s + p.y, 0) / ps.length });

/**
 * Whole-body centre of mass in the image (pixels), from 12 segments. A limb segment whose points are not
 * reliable borrows the other side's segment (in a side view the far arm/leg is usually hidden); head and
 * trunk must be reliable. Returns null when that is not possible. Rough 2D estimate, not validated.
 */
export function centreOfMass(landmarks: readonly Landmark[], width: number, height: number): Point | null {
  const pts = (ids: number[]): Point | null => {
    const ps = ids.map(i => sourcePoint(landmarks, i, width, height));
    return ps.every(p => typeof p !== 'string') ? mean(ps as Point[]) : null;
  };
  let x = 0, y = 0;
  for (const s of SEGMENTS) {
    let a = pts(s.from), b = pts(s.to);
    // Head: either ear (the far one is often hidden side-on), else the nose.
    if (s.from[0] === 7 && !a) a = b = pts([7]) ?? pts([8]) ?? pts([0]);
    let borrowed = false;
    if ((!a || !b) && s.from[0]! >= 11 && s.from.length === 1) { a = pts(s.from.map(mirror)); b = pts(s.to.map(mirror)); borrowed = true; }
    if (!a || !b) return null;
    // A borrowed far-side limb is placed relative to the far side's own proximal joint when that is visible.
    let ox = 0, oy = 0;
    if (borrowed) {
      const own = pts(s.from), near = pts(s.from.map(mirror));
      if (own && near) { ox = own.x - near.x; oy = own.y - near.y; }
    }
    x += s.mass * (a.x + (b.x - a.x) * s.at + ox);
    y += s.mass * (a.y + (b.y - a.y) * s.at + oy);
  }
  return Number.isFinite(x) && Number.isFinite(y) ? { x, y } : null;
}

const pt = (l: readonly Landmark[], i: number, w: number, h: number): Point | null => { const p = sourcePoint(l, i, w, h); return typeof p === 'string' ? null : p; };
const NEAR = { left: { shoulder: 11, elbow: 13, wrist: 15, hip: 23, knee: 25, ankle: 27, heel: 29, toe: 31 }, right: { shoulder: 12, elbow: 14, wrist: 16, hip: 24, knee: 26, ankle: 28, heel: 30, toe: 32 } } as const;

export interface SideGuides {
  /** +1 when the person faces image-right (heel → toe), −1 when facing left. */
  forward: number;
  /** Vertical line through the middle of the near foot (heel–toe midpoint). */
  midFoot: Point;
  heel: Point;
  toe: Point;
  /** Near wrist and how far it is in front of the mid-foot line (shank lengths, + = toward the toes); null when the arm is not raised or not visible. */
  hand: { wrist: Point; offset: number } | null;
  /** Shank direction drawn through the hip, as long as the trunk, to compare with the trunk; null when the hip or shoulder is not available. */
  parallel: { from: Point; to: Point; diffDeg: number } | null;
  /** Centre of mass and where it falls along the near foot (0 = heel, 1 = MediaPipe toe point, which sits near the base of the toes); null when unavailable. */
  com: { point: Point; alongFoot: number } | null;
}

/** Side-view guide geometry for the near side; null when the near leg or foot is not reliable. */
export function sideGuides(landmarks: readonly Landmark[], width: number, height: number, side: 'left' | 'right', p: typeof GUIDE_POLICY = GUIDE_POLICY): SideGuides | null {
  const n = NEAR[side], g = (i: number) => pt(landmarks, i, width, height);
  const S = g(n.shoulder), H = g(n.hip), K = g(n.knee), A = g(n.ankle), heel = g(n.heel), toe = g(n.toe);
  if (!K || !A || !heel || !toe) return null;
  const forward = Math.sign(toe.x - heel.x);
  const shank = Math.hypot(K.x - A.x, K.y - A.y), footLen = Math.abs(toe.x - heel.x);
  if (forward === 0 || !(shank > 1) || !(footLen > 1)) return null;
  // A bent knee is in front of the hip. If heel→toe says the opposite, the model swapped the foot points: every
  // forward/backward word would be reversed, so show nothing for this frame.
  if (H && Math.abs(K.x - H.x) > p.facingCheckShank * shank && Math.sign(K.x - H.x) !== forward) return null;
  const midFoot = { x: (heel.x + toe.x) / 2, y: Math.max(heel.y, toe.y) };
  // Either wrist may be the clearer one in a side view; use the near one, else the far one.
  const wrist = g(n.wrist) ?? g(side === 'left' ? 16 : 15);
  const raised = !!wrist && !!S && S.y - wrist.y > p.armsRaisedShank * shank;
  const hand = raised && wrist ? { wrist, offset: (wrist.x - midFoot.x) * forward / shank } : null;
  let parallel: SideGuides['parallel'] = null;
  if (H && S) {
    // Both leans from the very points drawn (the feet may be held, ADR-152), so words and lines can never disagree.
    const lean = (low: Point, high: Point) => Math.atan2((high.x - low.x) * forward, low.y - high.y) * 180 / Math.PI;
    const len = Math.hypot(S.x - H.x, S.y - H.y), ux = (K.x - A.x) / shank, uy = (K.y - A.y) / shank;
    parallel = { from: H, to: { x: H.x + ux * len, y: H.y + uy * len }, diffDeg: lean(H, S) - lean(A, K) };
  }
  const c = centreOfMass(landmarks, width, height);
  const com = c ? { point: c, alongFoot: (c.x - heel.x) * forward / footLen } : null;
  return { forward, midFoot, heel, toe, hand, parallel, com };
}

export interface FrontalGuides {
  /** Vertical line through each foot (heel–toe midpoint) and that side's wrist offset from it, in hip widths (+ = outward); wrist null unless raised. */
  feet: Record<'left' | 'right', { x: number; footY: number; wrist: Point | null; wristOut: number | null } | null>;
  /** Knee offset from the toe line in hip widths (+ = inward, toward the other leg), only while squatting; null otherwise. */
  knee: Record<'left' | 'right', { knee: Point; toeX: number; inward: number } | null>;
  /** Centre of mass and its sideways position between the feet: −1 = over the right foot, +1 = over the left foot. */
  com: { point: Point; towardLeft: number; floorY: number } | null;
}

/**
 * Frontal-view guide geometry; null when the hips are not reliable.
 * `kneeFlexionDeg`: the knee flexion proxy per side (biomechanics/knee.ts flexionProxy), the same value the knee
 * prompts use. Seen from the front the 2D hip–knee–ankle angle stays near straight until the squat is deep, so it is
 * not used to decide "squatting".
 */
export function frontalGuides(landmarks: readonly Landmark[], width: number, height: number, kneeFlexionDeg: { left: number | null; right: number | null }, p: typeof GUIDE_POLICY = GUIDE_POLICY): FrontalGuides | null {
  const g = (i: number) => pt(landmarks, i, width, height);
  const lh = g(23), rh = g(24);
  if (!lh || !rh || Math.abs(lh.x - rh.x) < 4) return null;
  const hipWidth = Math.hypot(lh.x - rh.x, lh.y - rh.y), leftDir = Math.sign(lh.x - rh.x);
  const feet = { left: null, right: null } as FrontalGuides['feet'], knee = { left: null, right: null } as FrontalGuides['knee'];
  for (const s of ['left', 'right'] as const) {
    const n = NEAR[s], heel = g(n.heel), toe = g(n.toe), sh = g(n.shoulder), wr = g(n.wrist), K = g(n.knee);
    const outward = s === 'left' ? leftDir : -leftDir;
    if (heel && toe) {
      const x = (heel.x + toe.x) / 2;
      const raised = !!wr && !!sh && wr.y < sh.y - p.armsRaisedHipWidths * hipWidth;
      feet[s] = { x, footY: Math.max(heel.y, toe.y), wrist: raised ? wr : null, wristOut: raised && wr ? (wr.x - x) * outward / hipWidth : null };
    }
    const flex = kneeFlexionDeg[s];
    if (K && toe && flex !== null && flex >= p.squatKneeFlexionDeg) knee[s] = { knee: K, toeX: toe.x, inward: (toe.x - K.x) * outward / hipWidth };
  }
  const c = centreOfMass(landmarks, width, height);
  let com: FrontalGuides['com'] = null;
  if (c && feet.left && feet.right && Math.abs(feet.left.x - feet.right.x) > 1) {
    const mid = (feet.left.x + feet.right.x) / 2, half = (feet.left.x - feet.right.x) / 2;
    com = { point: c, towardLeft: (c.x - mid) / half, floorY: Math.max(feet.left.footY, feet.right.footY) };
  }
  return { feet, knee, com };
}

/** Plain-language labels (shown on the video). */
export function sideHandText(offset: number, p: typeof GUIDE_POLICY = GUIDE_POLICY): string {
  if (Math.abs(offset) <= p.handOverFootShank) return '手在腳的正上方';
  return offset > 0 ? '手往前掉（在腳的前方）' : '手在腳的後方';
}
/**
 * Trunk–tibia angle (trunk lean minus shank lean) low in the squat (the caller checks depth). Described, not judged:
 * Straub & Powers 2024 (IJSPT 19(4):490–501) read more than 10° either way as a hip- or knee-extensor bias, and within
 * 10° as neutral. Our angle is a 2D image estimate, so the bias is an inference, not a measured load.
 */
export function trunkShankText(diffDeg: number, p: typeof GUIDE_POLICY = GUIDE_POLICY): string {
  const d = Math.round(diffDeg);
  if (d > p.biasDeg) return `上身比小腿多前傾 ${d}°：偏髖部出力`;
  if (d < -p.biasDeg) return `小腿比上身多前傾 ${-d}°：偏膝蓋出力`;
  return `上身和小腿差 ${Math.abs(d)}°：髖膝出力差不多`;
}
export function sideComText(alongFoot: number, p: typeof GUIDE_POLICY = GUIDE_POLICY): string {
  if (alongFoot < 0) return '重心在腳跟後面';
  if (alongFoot < 1 / 3) return '重心在腳跟上方';
  if (alongFoot <= 2 / 3) return '重心在腳掌中間';
  if (alongFoot <= 1) return '重心在前腳掌';
  // Between the toe point and the tolerance: the toe point is short of the toe tip, so say "near the toes".
  if (alongFoot <= p.comPastToeFoot) return '重心約在腳尖';
  return '重心超過腳尖';
}
export function frontalComText(towardLeft: number, p: typeof GUIDE_POLICY = GUIDE_POLICY): string {
  if (Math.abs(towardLeft) <= p.comCentredHalfStance) return '重心在兩腳中間';
  return towardLeft > 0 ? '重心偏向左腳' : '重心偏向右腳';
}
/** Both raised hands against their foot lines (+ = outside); one raised hand is described on its own. */
export function frontalHandText(out: { left: number | null; right: number | null }, p: typeof GUIDE_POLICY = GUIDE_POLICY): string | null {
  const t = p.handOverFootHipWidths, word = (v: number) => (Math.abs(v) <= t ? 0 : v > 0 ? 1 : -1);
  const l = out.left, r = out.right;
  if (l === null && r === null) return null;
  if (l === null || r === null) {
    const v = (l ?? r)!, who = l !== null ? '左手' : '右手';
    return word(v) === 0 ? `${who}在腳的正上方` : `${who}在腳的${v > 0 ? '外側' : '內側'}`;
  }
  const a = word(l), b = word(r);
  if (a === 0 && b === 0) return '手在腳的正上方';
  if (a === b) return a > 0 ? '手比腳寬' : '手比腳窄';
  return '兩手不對稱';
}
export function kneeText(side: 'left' | 'right', inward: number): string {
  return `${side === 'left' ? '左' : '右'}膝${inward > 0 ? '往內' : '往外'}`;
}
