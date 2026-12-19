import type { Landmark } from '../domain/analysis';
import type { ViewKind } from '../biomechanics/lateral';
import type { RecognisedActivity } from './activityModel';

/**
 * Exercise-specific readouts for the recognised upper-body and whole-body exercises (squat and sit-to-stand keep their
 * own validated readouts). All values are plain 2D image angles from the pose landmarks of the shown frame; they are
 * display-only estimates that have not been checked against lab measurements, and no existing angle is changed.
 */
export interface ExerciseReading { id: string; name: string; value: number | null; unit: '°'; note: string; how: string }

type P = { x: number; y: number };
const MIN_VISIBILITY = 0.5;
const deg = (r: number) => r * 180 / Math.PI;
function interior(a: P, b: P, c: P) {
  const u = { x: a.x - b.x, y: a.y - b.y }, v = { x: c.x - b.x, y: c.y - b.y };
  const n = Math.hypot(u.x, u.y) * Math.hypot(v.x, v.y);
  return n > 0 ? deg(Math.acos(Math.max(-1, Math.min(1, (u.x * v.x + u.y * v.y) / n)))) : null;
}

export type CameraView = 'side' | 'front' | 'oblique' | 'unknown';
/** The page's own view of the clip (ADR-170, the label on the picture) wins; the hip-width rule only fills in when that is unknown. */
export const exerciseView = (clip: ViewKind | null, byHips: CameraView): CameraView => clip === 'frontal' ? 'front' : clip ?? byHips;
const viewOf = (hipWidth: number | null): CameraView => hipWidth === null ? 'unknown' : hipWidth < .18 ? 'side' : hipWidth > .28 ? 'front' : 'unknown';
function hipWidthRatio(landmarks: readonly Landmark[] | undefined | null, width: number, height: number): number | null {
  if (!landmarks || landmarks.length < 33) return null;
  const p = (i: number) => { const l = landmarks[i]!; return l.visibility >= MIN_VISIBILITY ? { x: l.x * width, y: l.y * height } : null; };
  const ls = p(11), rs = p(12), lh = p(23), rh = p(24);
  if (!ls || !rs || !lh || !rh) return null;
  const torso = Math.hypot((ls.x + rs.x - lh.x - rh.x) / 2, (ls.y + rs.y - lh.y - rh.y) / 2);
  return torso > 0 ? Math.hypot(lh.x - rh.x, lh.y - rh.y) / torso : null;
}
/** The camera angle of a whole recording (median over its frames), so that single odd frames, such as a forward bend
 *  that spreads the hip points, do not flip the view. */
export function clipCameraView(frames: readonly { landmarks?: readonly Landmark[] | null }[], width: number, height: number): CameraView {
  const r = frames.map(f => hipWidthRatio(f.landmarks, width, height)).filter((v): v is number => v !== null).sort((a, b) => a - b);
  return r.length < 5 ? 'unknown' : viewOf(r[Math.floor(r.length / 2)]!);
}

const FRONT_HIDDEN = '正面拍攝時不顯示';
const SIDES = [['left', '左', 0], ['right', '右', 1]] as const;
const I = { shoulder: 11, elbow: 13, wrist: 15, hip: 23, knee: 25, ankle: 27 } as const;

export function exerciseReadings(activity: RecognisedActivity | null, landmarks: readonly Landmark[] | undefined, width: number, height: number, clipView?: CameraView,
  armJump?: { left: boolean; right: boolean }): ExerciseReading[] {
  if (!activity || activity === 'squat' || activity === 'sit-to-stand') return [];
  const ok = !!landmarks && landmarks.length >= 33;
  const pt = (i: number): P | null => {
    const l = ok ? landmarks![i] : undefined;
    return l && l.visibility >= MIN_VISIBILITY ? { x: l.x * width, y: l.y * height } : null;
  };
  // ADR-151: a jumped elbow/wrist gives no arm reading for that side in this frame.
  const jumpedArm = (s: 0 | 1) => !!(s === 0 ? armJump?.left : armJump?.right);
  const joint = (k: keyof typeof I, s: 0 | 1) => (k === 'elbow' || k === 'wrist') && jumpedArm(s) ? null : pt(I[k] + s);
  const jumpNote = '這一格手肘或手腕點突然跳開，不判斷';
  const midOf = (k: keyof typeof I): P | null => { const a = joint(k, 0), b = joint(k, 1); return a && b ? { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } : a ?? b; };
  const ang = (a: P | null, b: P | null, c: P | null) => a && b && c ? interior(a, b, c) : null;
  const round = (v: number | null) => v === null ? null : Math.round(v);

  const elbowFlex = SIDES.map(([id, zh, s]) => {
    const v = ang(joint('shoulder', s), joint('elbow', s), joint('wrist', s));
    return { id: `elbow-${id}`, name: `${zh}手肘彎曲`, value: round(v === null ? null : 180 - v), unit: '°' as const,
      note: jumpedArm(s) ? jumpNote : '0° = 手臂打直', how: '肩、肘、腕三點在畫面上的夾角，用 180° 減去。手臂越彎，數字越大。' };
  });
  const armRaise = (label: string, note: string) => SIDES.map(([id, zh, s]) => ({
    id: `arm-${id}`, name: `${zh}${label}`, value: round(ang(joint('hip', s), joint('shoulder', s), joint('elbow', s))), unit: '°' as const,
    note: jumpedArm(s) ? jumpNote : note, how: '髖、肩、肘三點在畫面上的夾角：上臂和軀幹之間的角度。' }));
  const sh = midOf('shoulder'), hp = midOf('hip'), an = midOf('ankle');
  const trunkForward = sh && hp ? round(deg(Math.atan2(Math.abs(sh.x - hp.x), hp.y - sh.y))) : null;
  // Camera angle from the hip width seen against the trunk length (hips stay level in these exercises, unlike the
  // shoulders): on the fitness dataset the hip width is under 0.22 trunk lengths in 95% of side-view frames and over
  // 0.32 in 95% of front-view frames.
  // When the whole recording's view is known (clipCameraView) it wins over this single frame.
  const torso = sh && hp ? Math.hypot(sh.x - hp.x, sh.y - hp.y) : 0;
  const view: CameraView = clipView && clipView !== 'unknown' ? clipView : viewOf(hipWidthRatio(landmarks, width, height));
  // Elbow bend in the image is only trustworthy when the forearm moves across the picture, not towards the camera:
  // from the front that holds for the shoulder press only.
  const elbows = activity === 'shoulder-press' || view !== 'front' ? elbowFlex
    : elbowFlex.map(r => ({ ...r, value: null, note: FRONT_HIDDEN }));

  switch (activity) {
    case 'push-up': {
      let line: number | null = null, note = '0° = 肩、髖、踝成一直線';
      const a = view === 'front' ? null : ang(sh, hp, an);
      if (view === 'front') note = FRONT_HIDDEN;
      if (a !== null && sh && hp && an) {
        line = Math.round(180 - a);
        const t = (hp.x - sh.x) / ((an.x - sh.x) || 1e-6), lineY = sh.y + (an.y - sh.y) * t;
        if (line >= 3) note = hp.y > lineY ? '臀部往下沉' : '臀部往上翹';
      }
      return [...elbows, { id: 'body-line', name: '身體直線偏差', value: line, unit: '°', note,
        how: '肩、髖、踝三點的夾角，用 180° 減去。從側面拍時最準。' }];
    }
    case 'bicep-curl':
      return [...elbows, ...armRaise('上臂離開身體', '0° = 上臂貼著身體；彎舉時應盡量不動').map(r => view === 'front'
        ? { ...r, value: null, note: FRONT_HIDDEN } : r)];
    case 'tricep-extension':
      return [...elbows, ...armRaise('上臂上舉', '180° = 上臂直直舉過頭；伸展時應盡量不動')];
    case 'arm-raise':
      // Arms lifted out to the side move towards or away from a side camera: nothing to measure there.
      return armRaise('手臂上舉', '0° = 手臂垂下；90° = 平舉').map(r => view === 'side' ? { ...r, value: null, note: '側面拍攝時不顯示' } : r);
    case 'shoulder-press':
      return [...armRaise('手臂上舉', '0° = 手臂垂下；180° = 舉到頭頂正上方'), ...elbowFlex];
    case 'bent-over-row':
      return [{ id: 'trunk-forward', name: '上身前傾', value: view === 'side' ? trunkForward : null, unit: '°',
        note: view !== 'side' ? '只在側面拍攝時顯示' : '0° = 上身直立；90° = 上身水平',
        how: '兩髖中點到兩肩中點的連線和垂直線的夾角。從側面拍時最準。' }, ...elbows];
    case 'side-bend': {
      // Also require the shoulders to spread across the picture: a forward bend seen from the side can spread the hip points.
      const ls = joint('shoulder', 0), rs = joint('shoulder', 1);
      const facing = view === 'front' && !!ls && !!rs && Math.abs(ls.x - rs.x) > .5 * torso;
      const raw = sh && hp && facing ? deg(Math.atan2(sh.x - hp.x, hp.y - sh.y)) : null;
      const bentOver = raw !== null && Math.abs(raw) > 60; // shoulders not above the hips: bending forward, e.g. picking up the weights
      const lean = bentOver ? null : raw;
      return [{ id: 'side-lean', name: '上身側彎', value: lean === null ? null : Math.round(Math.abs(lean)), unit: '°',
        note: view !== 'front' ? '只在正面拍攝時顯示' : !facing ? '這一格身體沒有正對鏡頭，不判斷' : bentOver ? '上身沒有直立（可能正在彎腰），這一格不判斷' : lean === null || Math.abs(lean) < 2 ? '0° = 上身直立' : `往畫面${lean > 0 ? '右' : '左'}邊彎`,
        how: '兩髖中點到兩肩中點的連線和垂直線的夾角。從正面拍時最準。' }];
    }
    default: return []; // Legs and whole body: the knee, hip and trunk readings say it all.
  }
}
