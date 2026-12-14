import { afterEach, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { createBones } from './bones';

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
  expect((await load()).group.children.length).toBeGreaterThan(1);
  expect(fetcher).toHaveBeenCalledTimes(6);
});
