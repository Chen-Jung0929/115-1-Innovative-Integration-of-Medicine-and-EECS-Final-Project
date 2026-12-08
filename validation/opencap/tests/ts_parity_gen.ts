// Regenerates tests/fixtures/ts_parity.json from the WEBSITE TypeScript (needs PR #22 src/biomechanics/clinicalFlexion.ts).
// From the repo root:  npx esbuild validation/opencap/tests/ts_parity_gen.ts --bundle --platform=node --outfile=/tmp/gen.cjs && node /tmp/gen.cjs /tmp/raw.json
// then convert with:   python validation/opencap/tests/compact_parity.py /tmp/raw.json
import { kneeAngle } from '../../../src/biomechanics/knee';
import { hipAngle } from '../../../src/biomechanics/posture';
import { clinicalFlexion, facingDirection } from '../../../src/biomechanics/clinicalFlexion';
import { classifyView, nearSide } from '../../../src/biomechanics/lateral';
import { flexion3D } from '../../../src/biomechanics/lift3d';
import { writeFileSync } from 'node:fs';

let seed = 20261206;
const rnd = () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
const W = 720, H = 1280;

function pose(kind: number) {
  // kind 0 side facing +x, 1 side facing -x, 2 frontal, 3 oblique, 4 random noise
  const f = kind === 1 ? -1 : 1;
  const width = kind === 2 ? 0.35 : kind === 3 ? 0.15 : 0.01 + rnd() * 0.02;
  const knee = rnd() * 120 - 10, hip = rnd() * 120 - 10, trunk = rnd() * 50;
  const deg = Math.PI / 180;
  const cx = 0.5, hy = 0.5;
  const pts: { x: number; y: number }[] = Array.from({ length: 33 }, () => ({ x: cx, y: 0.3 }));
  const thigh = 0.12, shank = 0.12, torso = 0.18;
  for (const [s, sgn] of [[0, 1], [1, -1]] as const) {
    const off = sgn * width / 2; // left = +x for frontal
    const H0 = { x: cx + off, y: hy };
    const S = { x: H0.x + f * Math.sin(trunk * deg) * torso, y: H0.y - Math.cos(trunk * deg) * torso };
    const thighAng = (hip - trunk) * deg; // thigh forward from vertical-down
    const K = { x: H0.x + f * Math.sin(thighAng) * thigh * (kind === 2 ? 0.3 : 1), y: H0.y + Math.cos(thighAng) * thigh };
    const shankAng = thighAng - knee * deg;
    const A = { x: K.x + f * Math.sin(shankAng) * shank * (kind === 2 ? 0.3 : 1), y: K.y + Math.cos(shankAng) * shank };
    const E = { x: A.x - f * 0.015, y: A.y + 0.01 }, T = { x: A.x + f * 0.05, y: A.y + 0.015 };
    const idx = s === 0 ? { S: 11, H: 23, K: 25, A: 27, E: 29, T: 31, ear: 7 } : { S: 12, H: 24, K: 26, A: 28, E: 30, T: 32, ear: 8 };
    pts[idx.S] = S; pts[idx.H] = H0; pts[idx.K] = K; pts[idx.A] = A; pts[idx.E] = E; pts[idx.T] = T;
    pts[idx.ear] = { x: S.x, y: S.y - 0.06 };
  }
  pts[0] = { x: pts[7]!.x + f * (rnd() < 0.85 ? 0.02 : -0.02), y: pts[7]!.y };
  return pts.map((p, i) => {
    const jitter = kind === 4 ? 0.05 : 0.003;
    const r5 = (v: number) => Math.round(v * 1e5) / 1e5; const x = r5(p.x + (rnd() - 0.5) * jitter), y = r5(p.y + (rnd() - 0.5) * jitter);
    const visibility = r5(rnd() < 0.08 ? rnd() * 0.5 : 0.5 + rnd() * 0.5);
    const world: [number, number, number] = [r5((x - 0.5) * 1.5 + (rnd() - 0.5) * 0.05), r5((y - 0.5) * 1.5), r5((rnd() - 0.5) * 0.3)];
    return { x, y, visibility, presence: rnd() < 0.03 ? 0.4 : 0.99, world };
  });
}

const cases = [];
for (let n = 0; n < 150; n++) {
  const lms = pose(n % 5);
  const exp: Record<string, unknown> = { view: classifyView(lms, W, H), nearSide: nearSide(lms), facing: facingDirection(lms, W, H) };
  for (const side of ['left', 'right'] as const) {
    const k = clinicalFlexion(lms, W, H, 'knee', side, kneeAngle(lms, side, W, H));
    const h = clinicalFlexion(lms, W, H, 'hip', side, hipAngle(lms, side, W, H));
    exp[`knee_${side}_2d`] = k ? k.valueDeg : null; exp[`knee_${side}_signed`] = k ? k.signed : false;
    exp[`hip_${side}_2d`] = h ? h.valueDeg : null; exp[`hip_${side}_signed`] = h ? h.signed : false;
    exp[`knee_${side}_3d`] = flexion3D(lms.map(p => p.world), 'knee', side);
    exp[`hip_${side}_3d`] = flexion3D(lms.map(p => p.world), 'hip', side);
  }
  cases.push({ width: W, height: H, landmarks: lms, expected: exp });
}
writeFileSync(process.argv[2]!, JSON.stringify({ source: 'feat/heavy-model-signed-angles (PR #22) src/biomechanics, synthetic poses', cases }));
