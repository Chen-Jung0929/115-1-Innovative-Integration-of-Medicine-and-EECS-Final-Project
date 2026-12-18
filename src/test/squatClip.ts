import { readFileSync } from 'node:fs';
import { parseAngleStudent } from '../biomechanics/angleStudent';
import type { Landmark, Session } from '../domain/analysis';
import { fullFrameSelection } from '../input/singleSubject';
import { createLiveAnalyzer, liveSession } from '../motion/live';
import { sideViewPose } from './fixtures';

/** Synthetic person facing the camera: thigh and shank bend in depth only, so the image hardly shows the bend. */
export function facingPose(flex: number, kneeDepthError = 0, world = true, W = 720, H = 1280): Landmark[] {
  const PX = 300, a = 0.4 * flex * Math.PI / 180, b = 0.6 * flex * Math.PI / 180;
  const P: [number, number, number][] = Array.from({ length: 33 }, () => [0, -1.4, 0]);
  for (const [s, x] of [[0, 0.1], [1, -0.1]] as const) {
    P[27 + s] = [x, -0.08, 0]; P[25 + s] = [x, -0.08 - 0.42 * Math.cos(a), -0.42 * Math.sin(a)];
    const k = P[25 + s]!, hip: [number, number, number] = [x, k[1] - 0.42 * Math.cos(b), k[2] + 0.42 * Math.sin(b)];
    P[23 + s] = hip; P[29 + s] = [x, 0, 0.05]; P[31 + s] = [x, 0, -0.15]; P[11 + s] = [x * 1.6, hip[1] - 0.5, hip[2]];
    for (const i of [13, 15, 17, 19, 21]) P[i + s] = [x * 2, hip[1] - 0.2, hip[2] - 0.1];
  }
  P[0] = [0, P[11]![1] - 0.25, P[11]![2]];
  const h = P[23]!;
  return P.map((p, i) => ({ x: 0.5 + p[0] * PX / W, y: 0.85 + p[1] * PX / H, visibility: 1, presence: 1,
    ...(world && { world: [p[0], p[1] - h[1], p[2] - h[2] - (i === 25 || i === 26 ? kneeDepthError : 0)] as [number, number, number] }) }));
}

/** The same side-view person with 3D points: the picture turned into metres, so 2D and 3D describe the same bend. */
export function sidePose(flex: number): Landmark[] {
  const pose = sideViewPose({ kneeFlexDeg: flex, hipFlexDeg: flex * 0.8, trunkLeanDeg: flex * 0.2 });
  const hip = pose[23]!, far = new Set([8, 12, 24, 26, 28, 30, 32]);
  return pose.map((p, i) => ({ ...p, presence: 1, world: [(p.x - hip.x) * 2, (p.y - hip.y) * 2, i === 0 ? 0.1 : far.has(i) ? 0.2 : 0] }));
}

export const angleModel = parseAngleStudent(JSON.parse(readFileSync('public/student/angles-student-v1.json', 'utf8')));
const vectors = JSON.parse(readFileSync('src/test/fixtures/angleStudent.synthetic.json', 'utf8')) as { what: string; W: number; H: number; landmarks: Landmark[] }[];
/** Bends between two model-ready poses (0 = standing, 100 = deep): the angle model needs depth (z) too, which the simpler poses above lack. */
export function blendedPose(camera: string) {
  const at = (pose: string) => vectors.find(v => v.what.includes(`${camera} ${pose}`))!, st = at('standing'), dp = at('deep');
  const mix = (a: number, b: number, k: number) => a + (b - a) * k;
  return { width: st.W, height: st.H, pose: (flex: number): Landmark[] => st.landmarks.map((p, i) => {
    const q = dp.landmarks[i]!, k = flex / 100;
    return { ...p, x: mix(p.x, q.x, k), y: mix(p.y, q.y, k), z: mix(p.z!, q.z!, k), world: p.world!.map((w, j) => mix(w, q.world![j]!, k)) as [number, number, number] };
  }) };
}

/** One squat to `deep` degrees, filmed at 10 Hz, as an analysed video. */
export function squatClip(id: string, pose: (flex: number) => Landmark[], deep: number, width: number, height: number): Session {
  const selection = fullFrameSelection(width, height), analyzer = createLiveAnalyzer(width, height, selection);
  const bend = [...Array<number>(10).fill(0), ...Array.from({ length: 10 }, (_, i) => deep * (i + 1) / 10), deep, deep,
    ...Array.from({ length: 10 }, (_, i) => deep * (9 - i) / 10), ...Array<number>(10).fill(0)];
  bend.forEach((flex, i) => analyzer.step([pose(flex)], i * 100));
  const session = liveSession(analyzer.samples, { width, height, selection, displayMirrored: false, startedAt: 0, modelPreparationMs: 0, appVersion: 'test',
    model: { packageVersion: 'x', assetId: 'local-task-file', assetSha256: 'abc', delegate: 'CPU' } });
  return { ...session, metadata: { ...session.metadata, sessionId: id, inputKind: 'video' }, run: { ...session.run!, sourceSha256: `synthetic-${id}` } };
}
