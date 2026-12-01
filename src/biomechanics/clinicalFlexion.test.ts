import { describe, expect, it } from 'vitest';
import type { Landmark } from '../domain/analysis';
import { CLINICAL_FLEXION_POLICY, clinicalFlexion, facingDirection, signedFlexionDeg } from './clinicalFlexion';
import { kneeAngle } from './knee';
import { hipAngle } from './posture';
import { sideViewPose as sidePose } from '../test/fixtures';

const W = 1000, H = 1000;
const rad = (d: number) => d * Math.PI / 180;

const knee = (lm: Landmark[], side: 'left' | 'right' = 'left') => clinicalFlexion(lm, W, H, 'knee', side, kneeAngle(lm, side, W, H));
const hip = (lm: Landmark[], side: 'left' | 'right' = 'left') => clinicalFlexion(lm, W, H, 'hip', side, hipAngle(lm, side, W, H));

describe('signedFlexionDeg (pure geometry)', () => {
  it('straight segment reads 0°, flexion positive, extension negative, for both facings', () => {
    const hipP = { x: 0, y: 0 }, kneeP = { x: 0, y: 100 };
    expect(signedFlexionDeg(hipP, kneeP, { x: 0, y: 200 }, 1, 'posterior')).toBeCloseTo(0, 9);
    expect(signedFlexionDeg(hipP, kneeP, { x: -100, y: 100 }, 1, 'posterior')).toBeCloseTo(90, 9); // ankle behind (facing +x)
    expect(signedFlexionDeg(hipP, kneeP, { x: 100 * Math.sin(rad(5)), y: 100 + 100 * Math.cos(rad(5)) }, 1, 'posterior')).toBeCloseTo(-5, 9);
    expect(signedFlexionDeg(hipP, kneeP, { x: 100, y: 100 }, -1, 'posterior')).toBeCloseTo(90, 9); // facing −x: behind = +x
    expect(signedFlexionDeg(hipP, kneeP, { x: 100, y: 100 }, 1, 'anterior')).toBeCloseTo(90, 9); // hip: distal in front
  });
  it('deep flexion near 180° does not wrap to a negative value', () => {
    const hipP = { x: 0, y: 0 }, kneeP = { x: 0, y: 100 };
    const at = (deg: number) => ({ x: kneeP.x - 100 * Math.sin(rad(deg)), y: kneeP.y + 100 * Math.cos(rad(deg)) });
    expect(signedFlexionDeg(hipP, kneeP, at(175), 1, 'posterior')).toBeCloseTo(175, 6);
    expect(signedFlexionDeg(hipP, kneeP, at(185), 1, 'posterior')).toBeCloseTo(175, 6); // folded past 180 → same magnitude, positive
  });
  it('a wrong facing during deep flexion (beyond 90°) cannot read as extension', () => {
    const hipP = { x: 0, y: 0 }, kneeP = { x: 0, y: 100 };
    const ankle = { x: -100 * Math.sin(rad(120)), y: 100 + 100 * Math.cos(rad(120)) };
    expect(signedFlexionDeg(hipP, kneeP, ankle, 1, 'posterior')).toBeCloseTo(120, 6);
    expect(signedFlexionDeg(hipP, kneeP, ankle, -1, 'posterior')).toBeCloseTo(120, 6);
  });
  it('rejects degenerate and non-finite input', () => {
    expect(signedFlexionDeg({ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 1 }, 1, 'posterior')).toBeNull();
    expect(signedFlexionDeg({ x: 0, y: 0 }, { x: 0, y: 1 }, { x: Number.NaN, y: 1 }, 1, 'posterior')).toBeNull();
  });
});

describe('clinicalFlexion — knee (knee-flexion-clinical-signed-v1)', () => {
  it('straight leg = 0°, signed, side view', () => {
    const r = knee(sidePose());
    expect(r).toMatchObject({ signed: true, definition: CLINICAL_FLEXION_POLICY.kneeDefinition });
    expect(r!.valueDeg).toBeCloseTo(0, 6);
  });
  it('90° flexion = +90°', () => { expect(knee(sidePose({ kneeFlexDeg: 90 }))!.valueDeg).toBeCloseTo(90, 6); });
  it('5° hyperextension = −5° (the old proxy showed +5°)', () => {
    const lm = sidePose({ kneeFlexDeg: -5 });
    expect(knee(lm)!.valueDeg).toBeCloseTo(-5, 6);
    expect(180 - (kneeAngle(lm, 'left', W, H) as { rawAngleDeg: number }).rawAngleDeg).toBeCloseTo(5, 6);
  });
  it('mirrored person facing left gives the same signed values', () => {
    for (const k of [0, 45, 90, -5]) expect(knee(sidePose({ kneeFlexDeg: k, facing: -1 }))!.valueDeg).toBeCloseTo(k, 6);
    expect(facingDirection(sidePose({ facing: -1 }), W, H)).toBe(-1);
    expect(facingDirection(sidePose(), W, H)).toBe(1);
  });
  it('far-side leg uses the same facing', () => {
    expect(knee(sidePose({ kneeFlexDeg: -5 }), 'right')!.valueDeg).toBeCloseTo(-5, 1);
    expect(knee(sidePose({ kneeFlexDeg: 60, facing: -1 }), 'right')!.valueDeg).toBeCloseTo(60, 0);
  });
  it('magnitude always equals 180° − stored interior angle (stored data stays the source of truth)', () => {
    for (const k of [-15, -5, 0, 10, 45, 90, 130]) for (const f of [1, -1] as const) {
      const lm = sidePose({ kneeFlexDeg: k, hipFlexDeg: 40, trunkLeanDeg: 30, facing: f });
      const a = kneeAngle(lm, 'left', W, H) as { rawAngleDeg: number };
      expect(Math.abs(knee(lm)!.valueDeg)).toBeCloseTo(180 - a.rawAngleDeg, 6);
      expect(knee(lm)!.valueDeg).toBeCloseTo(k, 6);
    }
  });
});

describe('clinicalFlexion — hip (hip-flexion-clinical-signed-v1)', () => {
  it('standing 0°, knee in front = flexion, knee behind = extension (negative)', () => {
    expect(hip(sidePose())!.valueDeg).toBeCloseTo(0, 6);
    expect(hip(sidePose({ hipFlexDeg: 30 }))!.valueDeg).toBeCloseTo(30, 6);
    expect(hip(sidePose({ hipFlexDeg: -10 }))!.valueDeg).toBeCloseTo(-10, 6);
    expect(hip(sidePose({ hipFlexDeg: -10, facing: -1 }))!.valueDeg).toBeCloseTo(-10, 6);
    expect(hip(sidePose())!.definition).toBe(CLINICAL_FLEXION_POLICY.hipDefinition);
  });
  it('deep squat: trunk leaning forward 45° with a horizontal thigh reads +135°', () => {
    expect(hip(sidePose({ trunkLeanDeg: 45, hipFlexDeg: 135, kneeFlexDeg: 110 }))!.valueDeg).toBeCloseTo(135, 6);
    expect(hip(sidePose({ trunkLeanDeg: 45, hipFlexDeg: 135, kneeFlexDeg: 110, facing: -1 }))!.valueDeg).toBeCloseTo(135, 6);
  });
});

describe('unsigned fallback', () => {
  it('frontal view: unsigned 180° − interior, hyperextension shows positive and is marked unsigned', () => {
    const lm = sidePose({ kneeFlexDeg: -5, view: 'frontal' });
    const r = knee(lm)!;
    expect(r.signed).toBe(false);
    expect(r.definition).toBe(CLINICAL_FLEXION_POLICY.kneeUnsignedDefinition);
    expect(r.valueDeg).toBeCloseTo(5, 6);
    expect(facingDirection(lm, W, H)).toBeNull();
  });
  it('oblique view: unsigned', () => {
    const lm = sidePose({ kneeFlexDeg: -5, view: 'oblique' });
    expect(facingDirection(lm, W, H)).toBeNull();
    expect(knee(lm)).toMatchObject({ signed: false });
    expect(knee(lm)!.valueDeg).toBeCloseTo(5, 6);
  });
  it('foot too short to tell the facing → unsigned', () => {
    const r = knee(sidePose({ kneeFlexDeg: -5, foot: 20 }))!;
    expect(r.signed).toBe(false);
    expect(r.valueDeg).toBeCloseTo(5, 6);
  });
  it('nose pointing opposite to the toes → facing undecided → unsigned (never a wrong sign)', () => {
    const r = hip(sidePose({ hipFlexDeg: -10, noseAhead: -40 }))!;
    expect(r.signed).toBe(false);
    expect(r.definition).toBe(CLINICAL_FLEXION_POLICY.hipUnsignedDefinition);
    expect(r.valueDeg).toBeCloseTo(10, 6);
  });
  it('invisible nose is ignored, the foot alone decides', () => {
    const lm = sidePose({ kneeFlexDeg: -5, noseAhead: -40 });
    lm[0] = { ...lm[0]!, visibility: 0.1 };
    expect(knee(lm)).toMatchObject({ signed: true });
    expect(knee(lm)!.valueDeg).toBeCloseTo(-5, 6);
  });
  it('invalid interior angle → null (never 0)', () => {
    expect(clinicalFlexion(sidePose(), W, H, 'knee', 'left', { valid: false, rawAngleDeg: null, invalidReasons: ['low-confidence'] })).toBeNull();
    expect(clinicalFlexion(sidePose(), W, H, 'knee', 'left', undefined)).toBeNull();
  });
});
