// Anatomical bone meshes (OpenSim LaiUhlrich2022 geometry via opencap-viewer, Apache-2.0; see
// public/bones/) posed from MediaPipe world landmarks. Display only (ADR-070). Segments are
// pre-aligned: proximal joint at the origin, distal joint at (0, -L, 0), X anterior, Y up, Z right.
import * as THREE from 'three';

const unit = (v: THREE.Vector3) => v.clone().normalize();

function basis(y: THREE.Vector3, zRef: THREE.Vector3): THREE.Quaternion {
  const Y = unit(y);
  const Z = zRef.clone().sub(Y.clone().multiplyScalar(Y.dot(zRef))).normalize();
  const X = new THREE.Vector3().crossVectors(Y, Z);
  return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(X, Y, Z));
}

/** Lateral axis of a hinge from the limb plane, falling back to the body axis when the limb is straight. */
function hingeAxis(prox: THREE.Vector3, mid: THREE.Vector3, dist: THREE.Vector3, bodyRight: THREE.Vector3): THREE.Vector3 {
  const a = prox.clone().sub(mid), b = dist.clone().sub(mid);
  const n = new THREE.Vector3().crossVectors(a, b);
  const sin = n.length() / (a.length() * b.length() + 1e-9);
  if (n.dot(bodyRight) < 0) n.negate();
  const w = Math.min(1, Math.max(0, (sin - 0.15) / 0.25));
  return bodyRight.clone().multiplyScalar(1 - w).add(n.normalize().multiplyScalar(w)).normalize();
}

export interface Bones { group: THREE.Group; update(P: THREE.Vector3[]): void; /** Draw one side’s limbs see-through (occluded side in side-view clips), or none. */ fade(side: 'left' | 'right' | null): void }

/** `head`: first triangle and triangle count of the skull and jaw inside the torso mesh, drawn as their own part. */
type BoneIndex = Record<string, { L: number; v: [number, number]; f: [number, number]; head?: [number, number] }>;
/** Where the skull sits on the top neck vertebra, in torso-mesh units (scaled with the torso). */
const NECK = new THREE.Vector3(-0.008, 0.108, 0);
/** The nose tip lies this far below the ear line when the head is level. */
const NOSE_DROP = 12 * Math.PI / 180;
/** The face points are noisy in depth: the skull turns at most this far from the trunk. */
const MAX_HEAD_TURN = Math.PI / 3;

/** Skull orientation from nose and ears, held within a believable range of the trunk; the trunk's own when they are missing. */
export function headTurn(torso: THREE.Quaternion, nose?: THREE.Vector3 | null, earL?: THREE.Vector3 | null, earR?: THREE.Vector3 | null): THREE.Quaternion {
  const out = torso.clone();
  if (!nose || !earL || !earR) return out;
  const right = earR.clone().sub(earL), fwd = nose.clone().sub(earL.clone().add(earR).multiplyScalar(0.5));
  const up = new THREE.Vector3().crossVectors(right, fwd);
  if (!(up.length() > 0.2 * right.length() * fwd.length())) return out;
  const q = basis(up, right).multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), NOSE_DROP));
  return out.rotateTowards(q, MAX_HEAD_TURN);
}
function fetchAssets(baseUrl: string) {
  return Promise.all([
    fetch(`${baseUrl}bones.json`).then(r => { if (!r.ok) throw new Error('bones.json'); return r.json() as Promise<BoneIndex>; }),
    fetch(`${baseUrl}bones.bin`).then(r => { if (!r.ok) throw new Error('bones.bin'); return r.arrayBuffer(); }),
  ]);
}

// Keep only the site's static mesh files. Each scene owns its mutable geometry.
let cached: { baseUrl: string; assets: ReturnType<typeof fetchAssets> } | undefined;
export async function createBones(scene: THREE.Scene, baseUrl: string): Promise<Bones> {
  if (cached?.baseUrl !== baseUrl) cached = { baseUrl, assets:fetchAssets(baseUrl) };
  const current = cached;
  try {
    const [meta, bin] = await current.assets;
    return buildBones(scene, meta, bin.slice(0));
  } catch (error) {
    if (cached === current) cached = undefined;
    throw error;
  }
}

function buildBones(scene: THREE.Scene, meta: BoneIndex, bin: ArrayBuffer): Bones {
  const group = new THREE.Group();
  const seg: Record<string, { mesh: THREE.Mesh; L: number }> = {};
  for (const [name, m] of Object.entries(meta)) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(bin, m.v[0], m.v[1] * 3), 3));
    const faces = new Uint32Array(bin, m.f[0], m.f[1] * 3);
    g.setIndex(new THREE.BufferAttribute(faces, 1));
    g.computeVertexNormals();
    const side = name.endsWith('_l') ? 0x9cc3f5 : name.endsWith('_r') ? 0xf5c09c : 0xece4d4;
    const mesh = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: side, roughness: 0.55 }));
    mesh.matrixAutoUpdate = false;
    group.add(mesh);
    seg[name] = { mesh, L: m.L };
    if (m.head) {
      // Draw the model's own skull once, as a part that can follow the face (a ball used to be drawn over it).
      const from = m.head[0] * 3, to = from + m.head[1] * 3, skull = g.clone();
      skull.setIndex(new THREE.BufferAttribute(faces.slice(from, to), 1));
      const body = new Uint32Array(faces.length - (to - from)); body.set(faces.subarray(0, from)); body.set(faces.subarray(to), from);
      g.setIndex(new THREE.BufferAttribute(body, 1));
      skull.translate(-NECK.x, -NECK.y, -NECK.z);
      const part = new THREE.Mesh(skull, mesh.material); part.matrixAutoUpdate = false;
      group.add(part); seg.head = { mesh: part, L: 1 };
    }
  }
  scene.add(group);
  const place = (name: string, pos: THREE.Vector3, q: THREE.Quaternion, s: number) => seg[name]?.mesh.matrix.compose(pos, q, new THREE.Vector3(s, s, s));
  const limb = (name: string, prox: THREE.Vector3, dist: THREE.Vector3, zRef: THREE.Vector3) => {
    const s = prox.distanceTo(dist) / (seg[name]?.L ?? 1);
    place(name, prox, basis(prox.clone().sub(dist), zRef), s);
    return s;
  };
  const tmp = new THREE.Vector3();
  function update(P: THREE.Vector3[]) {
    const p = (i: number) => P[i]!;
    const up = new THREE.Vector3(0, 1, 0);
    const right = unit(p(24).clone().sub(p(23)));
    const shRight = unit(p(12).clone().sub(p(11)));
    const midHip = p(23).clone().add(p(24)).multiplyScalar(0.5);
    const midSh = p(11).clone().add(p(12)).multiplyScalar(0.5);
    // MediaPipe hip points sit wider than the joint centres, so size the pelvis from thigh length.
    const thighScale = (p(24).distanceTo(p(26)) / (seg.femur_r?.L ?? 1) + p(23).distanceTo(p(25)) / (seg.femur_l?.L ?? 1)) / 2;
    place('pelvis', midHip, basis(up, right), thighScale);
    const trunk = limb('torso', midSh, midHip, shRight), trunkTurn = basis(midSh.clone().sub(midHip), shRight);
    place('head', NECK.clone().multiplyScalar(trunk).applyQuaternion(trunkTurn).add(midSh), headTurn(trunkTurn, P[0], P[7], P[8]), trunk);
    for (const [s, hip, knee, ank, heel, toe, sh, el, wr] of [['r', 24, 26, 28, 30, 32, 12, 14, 16], ['l', 23, 25, 27, 29, 31, 11, 13, 15]] as const) {
      const legAxis = hingeAxis(p(hip), p(knee), p(ank), right);
      limb(`femur_${s}`, p(hip), p(knee), legAxis);
      const shin = limb(`tibia_${s}`, p(knee), p(ank), legAxis);
      const fwd = unit(p(toe).clone().sub(p(heel)));
      const footRight = new THREE.Vector3().crossVectors(fwd, up).normalize();
      const footUp = new THREE.Vector3().crossVectors(footRight, fwd);
      place(`foot_${s}`, p(ank), basis(footUp, footRight), shin);
      const armAxis = hingeAxis(p(sh), p(el), p(wr), shRight);
      limb(`humerus_${s}`, p(sh), p(el), armAxis);
      limb(`forearm_${s}`, p(el), p(wr), armAxis);
    }
    // The landmarks already stand on y = 0 (ADR-093), but the foot meshes sit up to ~11 cm higher or lower than
    // the heel/toe landmarks; lift the whole group so the lowest foot-mesh point touches the floor.
    let low = Infinity;
    for (const s of ['foot_l', 'foot_r']) {
      const m = seg[s]?.mesh; if (!m) continue;
      const pos = m.geometry.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < pos.count; i += 4) { tmp.fromBufferAttribute(pos, i).applyMatrix4(m.matrix); if (tmp.y < low) low = tmp.y; }
    }
    group.position.y = Number.isFinite(low) ? -low : 0;
  }
  function fade(side: 'left' | 'right' | null) {
    const tag = side === 'left' ? '_l' : side === 'right' ? '_r' : null;
    for (const [name, { mesh }] of Object.entries(seg)) {
      const m = mesh.material as THREE.MeshStandardMaterial, on = tag !== null && name.endsWith(tag);
      if (m.transparent === on) continue;
      m.transparent = on; m.opacity = on ? 0.3 : 1; m.depthWrite = !on; m.needsUpdate = true;
    }
  }
  return { group, update, fade };
}
