import { afterEach, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { createBones, headTurn } from './bones';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

afterEach(() => vi.unstubAllGlobals());

function files(path: string) {
  const body = new ArrayBuffer(48);
  new Float32Array(body, 0, 9).set([0,0,0, 1,0,0, 0,1,0]);
  new Uint32Array(body, 36).set([0,1,2]);
  return Promise.resolve(path.endsWith('.bin') ? new Response(body) :
    Response.json({ pelvis:{ L:1, v:[0,3], f:[36,1] } }));
}

it('shares public mesh downloads without carrying a scene or any vertex edits to the next take', async () => {
  const fetcher = vi.fn(files);
  vi.stubGlobal('fetch', fetcher);
  const [a,b] = await Promise.all([createBones(new THREE.Scene(), '/one/'), createBones(new THREE.Scene(), '/one/')]);
  expect(fetcher).toHaveBeenCalledTimes(2);
  expect(a.group).not.toBe(b.group);
  const vertices = (g: THREE.Group) => (g.children[0] as THREE.Mesh).geometry.getAttribute('position');
  vertices(a.group).setX(0, 2);
  expect(vertices(b.group).getX(0)).toBe(0);
  const c = await createBones(new THREE.Scene(), '/one/');
  expect(vertices(c.group).getX(0)).toBe(0);
  expect(fetcher).toHaveBeenCalledTimes(2);
  await createBones(new THREE.Scene(), '/other/');
  expect(fetcher).toHaveBeenCalledTimes(4);
});

it('retries after a missing asset or a truncated mesh instead of retaining a broken download', async () => {
  const fetcher = vi.fn(files).mockResolvedValueOnce(new Response('', {status:404}));
  vi.stubGlobal('fetch', fetcher);
  const load = () => createBones(new THREE.Scene(), '/retry/');
  await expect(load()).rejects.toThrow('bones.json');
  fetcher.mockImplementationOnce(files).mockResolvedValueOnce(new Response(new ArrayBuffer(4)));
  await expect(load()).rejects.toThrow();
  expect((await load()).group.children).toHaveLength(1);
  expect(fetcher).toHaveBeenCalledTimes(6);
});

it('the shipped torso mesh gives one skull, split off from the trunk, and no extra ball over it (ADR-155)', async () => {
  const dir = resolve(__dirname, '../../public/bones');
  vi.stubGlobal('fetch', (path: string) => {
    const body = readFileSync(resolve(dir, path.split('/').pop()!));
    return Promise.resolve(new Response(new Uint8Array(body)));
  });
  const { group } = await createBones(new THREE.Scene(), '/shipped/');
  expect(group.children).toHaveLength(13); // 12 segments + the skull
  const heights = group.children.map(c => {
    const g = (c as THREE.Mesh).geometry, pos = g.getAttribute('position'), index = g.getIndex()!;
    let top = -Infinity; for (let i = 0; i < index.count; i++) top = Math.max(top, pos.getY(index.getX(i)));
    return { faces: index.count / 3, top };
  });
  const skull = heights.find(h => h.faces === 9533)!, trunk = heights.find(h => h.faces === 29951 - 9533)!;
  expect(skull.top).toBeGreaterThan(0.1);
  expect(trunk.top).toBeLessThan(0.12); // only the neck is left on the trunk
});

it('the skull looks where the face points, at most 60° from the trunk, and follows the trunk without ears', () => {
  const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z), trunk = new THREE.Quaternion();
  const facing = (q: THREE.Quaternion) => v(1, 0, 0).applyQuaternion(q);
  const drop = Math.tan(12 * Math.PI / 180) * .1;
  expect(facing(headTurn(trunk, v(.1, -drop, 0), v(0, 0, -.07), v(0, 0, .07))).distanceTo(v(1, 0, 0))).toBeLessThan(1e-6);
  expect(trunk.angleTo(headTurn(trunk, v(-.1, 0, 0), v(0, 0, .07), v(0, 0, -.07)))).toBeCloseTo(Math.PI / 3, 5);
  expect(headTurn(trunk, v(.1, 0, 0), null, v(0, 0, .07)).angleTo(trunk)).toBe(0);
});
