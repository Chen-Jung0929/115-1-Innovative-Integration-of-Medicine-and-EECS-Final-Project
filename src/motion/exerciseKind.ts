import type { Sample } from '../domain/analysis';

/**
 * Which kind of movement a whole uploaded clip shows (exercise-kind-v1, phone test 12/6): the app's prompts and
 * result wording are written for squats only, so other movements must not get squat advice. Engineering screen
 * on 2D image geometry, tuned on a public multi-view fitness dataset (7 exercises, front/side/diagonal); not a
 * clinical classifier. Sit-to-stand moves like a squat and is reported as squat-like.
 */
export type ExerciseKind = 'squat' | 'lying' | 'upper-body' | 'other' | 'unknown';
export const EXERCISE_POLICY = {
  version: 'exercise-kind-v1', minVisibility: 0.5, minFrames: 10,
  /** Torso (hip→shoulder) tilted more than this from vertical = lying / prone frame. */
  lyingTiltDeg: 55, lyingShare: 0.5,
  /** Squat: the knee bends a lot over the clip and the hips come down toward the ankles. */
  squatKneeRangeDeg: 55, squatHipDropTorso: 0.55,
  /** Knees stay nearly straight the whole clip (5th percentile of the more bent knee). */
  straightKneeDeg: 140,
} as const;

export interface ExerciseGuess {
  kind: ExerciseKind;
  frames: number;
  lyingShare: number | null;
  kneeRangeDeg: number | null;
  hipDropTorso: number | null;
}

const quantile = (values: number[], p: number): number => {
  const s = [...values].sort((a, b) => a - b);
  return s[Math.floor(p * (s.length - 1))]!;
};

export function guessExercise(samples: readonly Pick<Sample, 'landmarks' | 'tracking'>[], width: number, height: number): ExerciseGuess {
  const P = EXERCISE_POLICY;
  const tilt: number[] = [], knee: number[] = [], hipToAnkle: number[] = [], torso: number[] = [];
  for (const s of samples) {
    const L = s.landmarks;
    if (!s.tracking.accepted || L.length < 29) continue;
    const pt = (i: number) => { const p = L[i]!; return p.visibility >= P.minVisibility && Number.isFinite(p.x) && Number.isFinite(p.y) ? { x: p.x * width, y: p.y * height } : null; };
    const [ls, rs, lh, rh] = [pt(11), pt(12), pt(23), pt(24)];
    if (!ls || !rs || !lh || !rh) continue;
    const sx = (ls.x + rs.x) / 2, sy = (ls.y + rs.y) / 2, hx = (lh.x + rh.x) / 2, hy = (lh.y + rh.y) / 2;
    const t = Math.hypot(sx - hx, sy - hy);
    if (!(t >= 5)) continue;
    torso.push(t);
    tilt.push(Math.atan2(Math.abs(hx - sx), hy - sy) * 180 / Math.PI);
    const angles = ([[23, 25, 27], [24, 26, 28]] as const).map(([a, b, c]) => {
      const A = pt(a), B = pt(b), C = pt(c);
      if (!A || !B || !C) return null;
      const u = [A.x - B.x, A.y - B.y], v = [C.x - B.x, C.y - B.y], d = Math.hypot(u[0]!, u[1]!) * Math.hypot(v[0]!, v[1]!);
      return d > 0 ? Math.acos(Math.max(-1, Math.min(1, (u[0]! * v[0]! + u[1]! * v[1]!) / d))) * 180 / Math.PI : null;
    }).filter((a): a is number => a !== null);
    if (angles.length) knee.push(Math.min(...angles));
    const ankles = [pt(27), pt(28)].filter((p): p is { x: number; y: number } => p !== null);
    if (ankles.length) hipToAnkle.push(ankles.reduce((sum, p) => sum + p.y, 0) / ankles.length - hy);
  }
  const frames = tilt.length;
  if (frames < P.minFrames) return { kind: 'unknown', frames, lyingShare: null, kneeRangeDeg: null, hipDropTorso: null };
  const lyingShare = tilt.filter(a => a > P.lyingTiltDeg).length / frames;
  const torsoPx = quantile(torso, 0.5);
  const kneeRangeDeg = knee.length >= P.minFrames ? quantile(knee, 0.95) - quantile(knee, 0.05) : null;
  const hipDropTorso = hipToAnkle.length >= P.minFrames ? (quantile(hipToAnkle, 0.95) - quantile(hipToAnkle, 0.05)) / torsoPx : null;
  const guess = { frames, lyingShare, kneeRangeDeg, hipDropTorso };
  if (lyingShare >= P.lyingShare) return { kind: 'lying', ...guess };
  if (kneeRangeDeg !== null && hipDropTorso !== null && kneeRangeDeg >= P.squatKneeRangeDeg && hipDropTorso >= P.squatHipDropTorso) return { kind: 'squat', ...guess };
  if (knee.length >= P.minFrames && quantile(knee, 0.05) >= P.straightKneeDeg) return { kind: 'upper-body', ...guess };
  return { kind: 'other', ...guess };
}

/** Plain sentence for the result area when the clip is not a squat; null when squat (or not enough to tell). */
export function exerciseNotice(kind: ExerciseKind): string | null {
  const what = kind === 'lying' ? '身體接近水平的動作（例如伏地挺身）' : kind === 'upper-body' ? '站著、只動上半身的動作' : kind === 'other' ? '不是深蹲的動作' : null;
  return what && `這段影片看起來是${what}。目前只支援深蹲，所以深蹲的提示和檢查線已隱藏；下面的角度只是畫面上量到的數字，不能當成這個動作做得好不好的判斷。`;
}
