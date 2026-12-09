import { describe, expect, it } from 'vitest';
import { humanPose, makeSample } from '../test/fixtures';
import { calibrationNote, groundForDisplay, liftSession, matchLegLength, nearLegLength, poseAt, sessionFlexion, supportTilt, uprightRotation } from './world3d';
import { flexion3D, type LiftContext, type Vec3 } from '../biomechanics/lift3d';

const withWorld = (dx = 0) => humanPose(dx).map(p => ({ ...p, world: [p.x - .5 - dx, p.y - .5, 0] as [number, number, number] }));
const at = (i: number, extra = {}) => makeSample({ sampleIndex: i, requestedTimeMs: i * 200, sourceTimeMs: i * 200, landmarks: withWorld(i * .01), ...extra });

describe('session 3D poses', () => {
  it('lifts only frames that passed subject QC and were not reviewed as the wrong person', () => {
    const lost = at(1); lost.tracking = { ...lost.tracking, accepted: false };
    const wrong = at(2, { review: { label: 'wrong-target', note: '', reviewedAt: '' } as never });
    const poses = liftSession([at(0), lost, wrong, at(3)], 640, 480).poses;
    expect([...poses.keys()]).toEqual([0, 3]);
    expect(sessionFlexion(poses, at(0), 'knee', 'left')).toBeCloseTo(0, 0);
    expect(sessionFlexion(poses, lost, 'knee', 'left')).toBeNull();
    expect(sessionFlexion(null, at(0), 'knee', 'left')).toBeNull();
  });

  it('display pose moves between neighbouring lifted samples, never across a long gap', () => {
    const samples = [at(0), at(1)], poses = liftSession(samples, 640, 480).poses;
    const mid = poseAt(samples, poses, 100, samples[0], 250)!;
    const a = poses.get(0)!, b = poses.get(1)!;
    expect(mid[25]![0]).toBeCloseTo((a[25]![0] + b[25]![0]) / 2, 6);
    expect(poseAt(samples, poses, 100, samples[0], 150)).toBe(a);
    expect(poseAt(samples, poses, 100, undefined, 250)).toBeUndefined();
  });

  it('says in plain words whether the straight-leg calibration was used', () => {
    const ctx = { legs: { left: { status: 'capped', correctionDeg: 10, standingExtension: 1, kneeDepthOffset: -0.04 }, right: { status: 'not-standing', correctionDeg: 0, standingExtension: 1, kneeDepthOffset: 0 } } } as unknown as LiftContext;
    expect(calibrationNote(ctx)).toBe('左膝已做站直校正（10°，已達上限）；右膝未校正（沒有偵測到可確認的站直畫面，鏡頭俯仰也可能讓系統判斷不出來）。');
    expect(calibrationNote(null)).toBeNull();
  });

  it('display pose stands on the floor grid at its centre, without changing any angle (ADR-093)', () => {
    const pose = liftSession([at(0)], 640, 480).poses.get(0)!;
    // Float the skeleton 0.4 m above the floor and 1 m sideways / back, as a drifting lift could.
    const floating = pose.map(p => [p[0] + 1, p[1] - 0.4, p[2] + 1] as Vec3);
    const shown = groundForDisplay(floating)!;
    expect(Math.max(...[27, 28, 29, 30, 31, 32].map(i => shown[i]![1]))).toBeCloseTo(0, 9);
    expect((shown[27]![0] + shown[28]![0]) / 2).toBeCloseTo(0, 9);
    expect((shown[27]![2] + shown[28]![2]) / 2).toBeCloseTo(0, 9);
    for (const joint of ['knee', 'hip'] as const) for (const side of ['left', 'right'] as const) expect(flexion3D(shown, joint, side)).toBeCloseTo(flexion3D(pose, joint, side)!, 9);
    // The pelvis keeps its height above the feet (a squat still goes down).
    const hipAboveFeet = (P: Vec3[]) => Math.max(...[27, 28].map(i => P[i]![1])) - (P[23]![1] + P[24]![1]) / 2;
    expect(hipAboveFeet(shown)).toBeCloseTo(hipAboveFeet(pose), 9);
    // Each foot is drawn flat: heel and toe at the same height.
    expect(shown[29]![1]).toBeCloseTo(shown[31]![1], 9);
    expect(shown[30]![1]).toBeCloseTo(shown[32]![1], 9);
    expect(groundForDisplay(undefined)).toBeUndefined();
    expect(floating[27]![1]).toBeCloseTo(pose[27]![1] - 0.4, 9); // input untouched
  });

  it('turns a clip upright from its standing frames with one rigid rotation (ADR-094)', () => {
    const pose = liftSession([at(0)], 640, 480).poses.get(0)!;
    const r = 20 * Math.PI / 180, c = Math.cos(r), sn = Math.sin(r);
    const tilted = pose.map(p => [p[0], c * p[1] - sn * p[2], sn * p[1] + c * p[2]] as Vec3); // lean 20° toward the camera
    // Squat frames (ankle→shoulder shorter) mixed in must not count as standing.
    const squat = tilted.map((p, i) => (i <= 24 ? [p[0], p[1] * 0.7, p[2] + 0.3] : p) as Vec3);
    const len = (P: Vec3[]) => Math.hypot(...[0, 1, 2].map(k => (P[11]![k]! + P[12]![k]!) / 2 - (P[27]![k]! + P[28]![k]!) / 2));
    expect(len(squat)).toBeLessThan(0.97 * len(tilted));
    const up = uprightRotation([squat, tilted, squat, tilted, squat, tilted, squat])!; // squat frames are the majority
    expect(up.deg).toBeCloseTo(20, 1);
    const m = up.rotation, fixed = tilted.map(p => [m[0]! * p[0] + m[1]! * p[1] + m[2]! * p[2], m[3]! * p[0] + m[4]! * p[1] + m[5]! * p[2], m[6]! * p[0] + m[7]! * p[1] + m[8]! * p[2]] as Vec3);
    const mid = (P: Vec3[], a: number, b: number) => [0, 1, 2].map(k => (P[a]![k]! + P[b]![k]!) / 2);
    const a = mid(fixed, 27, 28), sh = mid(fixed, 11, 12);
    expect(Math.hypot(sh[0]! - a[0]!, sh[2]! - a[2]!)).toBeLessThan(1e-6); // shoulders straight above the ankles
    for (const joint of ['knee', 'hip'] as const) for (const side of ['left', 'right'] as const) expect(flexion3D(fixed, joint, side)).toBeCloseTo(flexion3D(tilted, joint, side)!, 6);
    expect(uprightRotation([tilted, tilted])).toBeNull(); // too few frames
    const flat = pose.map(p => [p[0], p[2], -p[1]] as Vec3); // lying down: not a camera error
    expect(uprightRotation([flat, flat, flat])).toBeNull();
  });
});

describe('support tilt (lying poses never go under the floor)', () => {
  // Plank seen from the front: feet near the camera at y = 0, body running away from the camera (+z) but tilted
  // 25° downward, so the shoulders, hands and head end up under the feet's floor (y down).
  const plank = (dip: number): Vec3[] => {
    const a = 25 * Math.PI / 180, P: Vec3[] = Array.from({ length: 33 }, () => [0, 0, 0] as Vec3);
    const at = (along: number, up: number, x: number): Vec3 => [x, -up * Math.cos(a) + along * Math.sin(a), along * Math.cos(a) + up * Math.sin(a)];
    for (const [s, x] of [[0, 0.1], [1, -0.1]] as const) {
      P[27 + s] = at(0, 0.08, x); P[29 + s] = at(-0.05, 0.03, x); P[31 + s] = at(0.05, 0, x);
      P[25 + s] = at(0.45, 0.25, x); P[23 + s] = at(0.9, 0.4 - dip, x); P[11 + s] = at(1.4, 0.45, x);
      P[13 + s] = at(1.4, 0.2, x); P[15 + s] = at(1.4, 0, x);
    }
    P[0] = at(1.6, 0.45, 0);
    return P;
  };
  it('tilts a clip whose body goes under the floor, leaves every 3D angle unchanged', () => {
    const poses = [0, 0.05, 0.1, 0.05, 0].map(plank);
    const below = (P: Vec3[]) => Math.max(...[0, 11, 12, 15, 16].map(i => P[i]![1])) - Math.max(...[27, 28, 29, 30, 31, 32].map(i => P[i]![1]));
    expect(Math.max(...poses.map(below))).toBeGreaterThan(0.1);
    const t = supportTilt(poses)!;
    expect(t).not.toBeNull();
    expect(t.deg).toBeLessThanOrEqual(40);
    const rot = (P: Vec3[]) => P.map(p => [0, 1, 2].map(r => t.rotation[3 * r]! * p[0] + t.rotation[3 * r + 1]! * p[1] + t.rotation[3 * r + 2]! * p[2]) as Vec3);
    const m = t.rotation, det = m[0]! * (m[4]! * m[8]! - m[5]! * m[7]!) - m[1]! * (m[3]! * m[8]! - m[5]! * m[6]!) + m[2]! * (m[3]! * m[7]! - m[4]! * m[6]!);
    expect(det).toBeCloseTo(1, 9);
    for (const P of poses) {
      const Q = rot(P);
      expect(Math.abs(below(Q))).toBeLessThan(0.03); // hands back on the floor: neither under it nor floating
      expect(flexion3D(Q, 'knee', 'left')).toBeCloseTo(flexion3D(P, 'knee', 'left')!, 6);
      expect(flexion3D(Q, 'hip', 'right')).toBeCloseTo(flexion3D(P, 'hip', 'right')!, 6);
    }
  });
  it('leaves standing clips alone', () => {
    const stand = (squat: number): Vec3[] => {
      const P: Vec3[] = Array.from({ length: 33 }, () => [0, -1.6 + squat, 0] as Vec3);
      for (const [s, x] of [[0, 0.1], [1, -0.1]] as const) {
        P[27 + s] = [x, -0.08, 0]; P[29 + s] = [x, -0.02, 0.05]; P[31 + s] = [x, 0, -0.15];
        P[25 + s] = [x, -0.5 + squat / 3, -0.2 * squat]; P[23 + s] = [x, -0.9 + squat, 0.2 * squat];
        P[11 + s] = [x, -1.4 + squat, 0]; P[13 + s] = [x, -1.15 + squat, -0.1]; P[15 + s] = [x, -1.0 + squat, -0.2];
      }
      return P;
    };
    expect(supportTilt([0, 0.2, 0.4, 0.2, 0].map(stand))).toBeNull();
    // Toe touch / palms on the floor: hands at floor level with up to 4 cm of noise in a few frames.
    const touch = Array.from({ length: 40 }, (_, k) => { const P = stand(0.3); for (const i of [15, 16]) P[i] = [P[i]![0], k % 10 === 0 ? 0.04 : -0.01, -0.3]; return P; });
    expect(supportTilt(touch)).toBeNull();
  });
});

describe('occluded far leg drawn at the near leg length (display only)', () => {
  // Standing, slightly bent legs; the right (far) leg is 10% shorter and its foot floats.
  const pose = (): Vec3[] => {
    const p: Vec3[] = Array.from({ length: 33 }, () => [0, -1, 0] as Vec3);
    p[11] = [-.15, -1.4, 0]; p[12] = [.15, -1.4, 0];
    p[23] = [-.1, -.9, 0]; p[25] = [-.1, -.5, -.05]; p[27] = [-.1, -.08, 0]; p[29] = [-.1, 0, .05]; p[31] = [-.1, 0, -.15];
    p[24] = [.1, -.9, 0]; p[26] = [.1, -.54, -.045]; p[28] = [.1, -.162, 0]; p[30] = [.1, -.082, .05]; p[32] = [.1, -.082, -.15];
    return p;
  };
  const d = (a: Vec3, b: Vec3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
  it('takes the median near-leg lengths, null without a far side or poses', () => {
    const poses = new Map([[0, pose()], [1, pose()], [2, pose()]]);
    const len = nearLegLength(poses, 'right')!;
    expect(len.thigh).toBeCloseTo(d(pose()[23]!, pose()[25]!), 9);
    expect(len.shank).toBeCloseTo(d(pose()[25]!, pose()[27]!), 9);
    expect(nearLegLength(poses, null)).toBeNull();
    expect(nearLegLength(null, 'right')).toBeNull();
  });
  it('rescales only the far leg, keeps every knee/hip angle, moves the foot with the ankle, does not mutate', () => {
    const p = pose(), before = JSON.stringify(p), len = nearLegLength(new Map([[0, p]]), 'right')!;
    const q = matchLegLength(p, 'right', len)!;
    expect(JSON.stringify(p)).toBe(before);
    expect(d(q[24]!, q[26]!)).toBeCloseTo(len.thigh, 9);
    expect(d(q[26]!, q[28]!)).toBeCloseTo(len.shank, 9);
    for (const j of ['knee', 'hip'] as const) for (const s of ['left', 'right'] as const) expect(flexion3D(q, j, s)).toBeCloseTo(flexion3D(p, j, s)!, 6);
    for (const i of [11, 12, 23, 24, 25, 27, 29, 31]) expect(q[i]).toEqual(p[i]);
    const shift = (i: number) => q[i]!.map((v, k) => v - p[i]![k]!);
    for (const i of [30, 32]) shift(i).forEach((v, k) => expect(v).toBeCloseTo(shift(28)[k]!, 9));
    // After grounding, the far foot is now (about) on the floor instead of floating 8 cm up.
    const g = groundForDisplay(q)!;
    expect(Math.abs(g[30]![1])).toBeLessThan(.01);
  });
});
