import { describe, expect, it } from 'vitest';
import type { Landmark } from '../domain/analysis';
import { centreOfMass, frontalComText, frontalGuides, frontalHandText, kneeText, trunkShankText, sideComText, sideGuides, sideHandText } from './guides';

const v = (x: number, y: number, visibility = 1): Landmark => ({ x, y, visibility });

/** Symmetric standing person facing the camera (person's left = image right), 100×100 image. */
function front(): Landmark[] {
  const p: Landmark[] = Array.from({ length: 33 }, () => v(0.5, 0.1));
  p[7] = v(0.53, 0.1); p[8] = v(0.47, 0.1);
  p[11] = v(0.6, 0.2); p[12] = v(0.4, 0.2); p[13] = v(0.62, 0.35); p[14] = v(0.38, 0.35); p[15] = v(0.62, 0.48); p[16] = v(0.38, 0.48);
  p[23] = v(0.56, 0.5); p[24] = v(0.44, 0.5); p[25] = v(0.57, 0.7); p[26] = v(0.43, 0.7); p[27] = v(0.57, 0.9); p[28] = v(0.43, 0.9);
  p[29] = v(0.57, 0.92); p[30] = v(0.43, 0.92); p[31] = v(0.57, 0.95); p[32] = v(0.43, 0.95);
  return p;
}

describe('centre of mass (2D segment estimate)', () => {
  it('lies on the midline of a symmetric pose, between shoulders and knees', () => {
    const c = centreOfMass(front(), 100, 100)!;
    expect(c.x).toBeCloseTo(50, 6);
    expect(c.y).toBeGreaterThan(20); expect(c.y).toBeLessThan(70);
  });
  it('moves toward a side when the whole body shifts that way', () => {
    const p = front().map(q => ({ ...q, x: q.x + 0.05 }));
    expect(centreOfMass(p, 100, 100)!.x).toBeCloseTo(55, 6);
  });
  it('borrows the other side for a hidden limb and gives up when the trunk is hidden', () => {
    const p = front(); p[16] = v(0.38, 0.48, 0.1);
    expect(centreOfMass(p, 100, 100)).not.toBeNull();
    const q = front(); q[11] = v(0.6, 0.2, 0.1);
    expect(centreOfMass(q, 100, 100)).toBeNull();
  });
});

const STAND = { left: 5, right: 5 }, SQUAT = { left: 60, right: 60 };

describe('frontal guides', () => {
  it('centre of mass between the feet reads as centred; a shifted trunk leans toward that foot', () => {
    expect(frontalComText(frontalGuides(front(), 100, 100, STAND)!.com!.towardLeft)).toBeNull();
    const p = front();
    for (const i of [0, 7, 8, 11, 12, 13, 14, 15, 16, 23, 24]) p[i] = { ...p[i]!, x: p[i]!.x + 0.06 }; // upper body toward image right = person's left
    expect(frontalComText(frontalGuides(p, 100, 100, SQUAT)!.com!.towardLeft)).toBe('重心偏左腳');
  });
  it('centre-of-mass words: within half of half the stance is centred', () => {
    expect(frontalComText(0.45)).toBeNull();
    expect(frontalComText(0.55)).toBe('重心偏左腳');
    expect(frontalComText(-0.55)).toBe('重心偏右腳');
  });
  it('knee offset only while squatting; + = inward (toward the other leg)', () => {
    expect(frontalGuides(front(), 100, 100, STAND)!.knee.left).toBeNull(); // straight leg
    const p = front();
    p[23] = v(0.56, 0.62); p[24] = v(0.44, 0.62); p[25] = v(0.52, 0.72); p[26] = v(0.48, 0.72); // squat, knees in
    const g = frontalGuides(p, 100, 100, SQUAT)!;
    expect(g.knee.left!.inward).toBeGreaterThan(0.3);
    expect(kneeText('left', g.knee.left!.inward)).toBe(`左膝${g.knee.left!.inward < 0.45 ? '略' : ''}往內`);
    expect([0.14, -0.19, 0.3, -0.5].map(v => kneeText('right', v))).toEqual([null, null, '右膝略往內', '右膝往外']); // 0.14: nobody could see it (user report)
    p[25] = v(0.62, 0.72);
    expect(kneeText('left', frontalGuides(p, 100, 100, SQUAT)!.knee.left!.inward)).toMatch(/^左膝略?往外$/);
  });
  it('knee offset uses the knee flexion value, not the frontal 2D angle (which stays near straight)', () => {
    const p = front(); p[25] = v(0.52, 0.7);
    expect(frontalGuides(p, 100, 100, STAND)!.knee.left).toBeNull();
    expect(frontalGuides(p, 100, 100, SQUAT)!.knee.left!.inward).toBeGreaterThan(0.3);
  });
  it('hand words: nothing while over the foot, else which hand and which way', () => {
    expect(frontalHandText('left', 0.1)).toBeNull();
    expect(frontalHandText('left', 0.6)).toBe('左手偏外');
    expect(frontalHandText('right', -0.5)).toBe('右手偏內');
  });
  it('hand–foot lines carry a wrist only when the arm is raised above the shoulder', () => {
    expect(frontalGuides(front(), 100, 100, STAND)!.feet.left!.wrist).toBeNull();
    const p = front(); p[15] = v(0.57, 0.02); p[16] = v(0.43, 0.02);
    const g = frontalGuides(p, 100, 100, SQUAT)!;
    expect(g.feet.left!.wristOut).toBeCloseTo(0, 6); expect(g.feet.right!.wristOut).toBeCloseTo(0, 6);
  });
});

/** Side view facing +x, left side near; squatting with the shank leaning 30° forward. */
function side(trunkLeanDeg: number, wristX: number | null): Landmark[] {
  const p: Landmark[] = Array.from({ length: 33 }, () => v(0.5, 0.2, 0.2));
  const rad = (d: number) => d * Math.PI / 180;
  const A = { x: 0.5, y: 0.9 }, K = { x: A.x + Math.sin(rad(30)) * 0.2, y: A.y - Math.cos(rad(30)) * 0.2 };
  const H = { x: K.x - 0.18, y: K.y - 0.02 }, S = { x: H.x + Math.sin(rad(trunkLeanDeg)) * 0.25, y: H.y - Math.cos(rad(trunkLeanDeg)) * 0.25 };
  p[7] = v(S.x + 0.02, S.y - 0.08); p[8] = v(S.x + 0.02, S.y - 0.08, 0.3);
  p[11] = v(S.x, S.y); p[23] = v(H.x, H.y); p[25] = v(K.x, K.y); p[27] = v(A.x, A.y); p[29] = v(0.47, 0.92); p[31] = v(0.58, 0.92);
  p[12] = v(S.x, S.y); p[24] = v(H.x, H.y);
  p[13] = v(S.x + 0.03, S.y - 0.1); p[15] = wristX === null ? v(S.x + 0.1, S.y + 0.05) : v(wristX, S.y - 0.2);
  return p;
}

describe('side guides', () => {
  it('trunk vs shank: the line follows the shank from the hip, the words give the difference without a verdict', () => {
    const g = sideGuides(side(50, null), 100, 100, 'left')!.parallel!;
    expect((g.to.x - g.from.x) / (g.from.y - g.to.y)).toBeCloseTo(Math.tan(30 * Math.PI / 180), 6);
    expect(g.diffDeg).toBeCloseTo(20, 6);
    expect(trunkShankText(g.diffDeg)).toBe('上身多前傾 20°：偏髖出力');
    expect(trunkShankText(-36)).toBe('小腿多前傾 36°：偏膝出力');
    for (const d of [10, 3, 0, -3, -10]) expect(trunkShankText(d)).toBeNull();
  });
  it('heel and toe points swapped (foot pointing away from the bent knee): no side guides', () => {
    const p = side(50, null); [p[29], p[31]] = [p[31]!, p[29]!];
    expect(sideGuides(p, 100, 100, 'left')).toBeNull();
  });
  it('hand ahead of the mid-foot line = hands falling forward; over it = aligned; not raised = none', () => {
    expect(sideGuides(side(30, null), 100, 100, 'left')!.hand).toBeNull();
    const midFootX = (0.47 + 0.58) / 2;
    expect(sideHandText(sideGuides(side(30, midFootX), 100, 100, 'left')!.hand!.offset)).toBeNull();
    expect(sideHandText(sideGuides(side(30, midFootX + 0.15), 100, 100, 'left')!.hand!.offset)).toBe('手往前掉');
  });
  it('split stance (user report): the centre of mass between the feet is not "past the toes", and the hands are not judged', () => {
    const p = side(30, null), apart = p.map(q => ({ ...q })); apart[30] = v(0.77, 0.92); apart[32] = v(0.88, 0.92); // other foot visible, further forward
    for (const i of [0, 7, 8, 11, 12, 13, 14]) { p[i] = { ...p[i]!, x: p[i]!.x + 0.4 }; apart[i] = { ...apart[i]!, x: apart[i]!.x + 0.4 }; }
    const one = sideGuides(p, 100, 100, 'left')!, two = sideGuides(apart, 100, 100, 'left')!;
    expect(one.split).toBe(false); expect(two.split).toBe(true);
    expect(sideComText(one.com!.alongFoot)).toBe('重心超過腳尖'); expect(one.com!.overFeet).toBe(false);
    expect(two.com!.alongFoot).toBeGreaterThan(1.25); expect(two.com!.overFeet).toBe(true);
  });
  it('centre of mass position along the foot in words', () => {
    expect(sideComText(-0.3)).toBe('重心在腳跟後面');
    expect(sideComText(-0.1)).toBeNull(); // people simply standing (review 2026-12-15)
    for (const ok of [0.1, 0.5, 0.9, 1.1]) expect(sideComText(ok)).toBeNull(); // toe point is short of the toe tip
    expect(sideComText(1.4)).toBe('重心超過腳尖');
    expect(sideGuides(side(30, null), 100, 100, 'left')!.com).not.toBeNull();
  });
});
