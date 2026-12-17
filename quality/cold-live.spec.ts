import { createHash } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { revision } from './site';
import { downloadText, video } from './browserFixtures';
import type { Session } from '../src/domain/analysis';

// With nobody in view, the second text replaces the first after about half a second.
const WAITING = /全身入鏡，站好不動 1\.5 秒後自動開始。|請站進畫面/;
const fullHash = '5134a3aad27a58b93da0088d431f366da362b44e3ccfbe3462b3827a839011b1';

test('a fresh browser opens the camera with the packaged Full model while Google is blocked', async ({ page, baseURL, browserName }) => {
  test.skip(browserName !== 'chromium', 'Uses Chromium’s empty virtual camera');
  test.setTimeout(240_000);
  const googleRequests: string[] = [];
  // Interception also disables the browser cache. The model and WASM requests go to the tested site.
  await page.route('https://storage.googleapis.com/**', route => {
    googleRequests.push(route.request().url());
    return route.abort();
  });

  const home = new URL(baseURL!);
  home.searchParams.set('verify', revision);
  const modelUrl = new URL(`models/pose_landmarker_full.task?v=${fullHash.slice(0, 8)}`, home);
  await expect(async () => {
    const response = await page.goto(home.href, { waitUntil: 'domcontentloaded' });
    expect(response?.ok()).toBe(true);
    await expect(page.locator('meta[name="build-revision"]')).toHaveAttribute('content', revision, { timeout: 3_000 });
  }).toPass({ timeout: process.env.DEPLOYED_URL ? 120_000 : 10_000, intervals: [1_000, 3_000, 8_000] });

  await page.getByRole('button', { name: '即時鏡頭', exact: true }).click();
  const model = page.waitForResponse(response => response.url() === modelUrl.href, { timeout: 70_000 });
  const runtime = page.waitForResponse(response =>
    response.url().startsWith(new URL('mediapipe/wasm/', home).href) && response.url().endsWith('.wasm') && response.ok(), { timeout: 90_000 });
  await page.getByRole('button', { name: '開啟鏡頭', exact: true }).click();
  const [modelResponse] = await Promise.all([model, runtime]);
  expect(modelResponse.status()).toBe(200);
  expect(createHash('sha256').update(await modelResponse.body()).digest('hex')).toBe(fullHash);
  await expect(page.getByRole('status').filter({ hasText: WAITING })).toBeVisible({ timeout: 30_000 });
  const camera = page.getByLabel('即時鏡頭畫面', { exact: true });
  const track = await camera.evaluateHandle((video: HTMLVideoElement) => (video.srcObject as MediaStream).getVideoTracks()[0]);
  expect(await track.evaluate(value => value?.readyState)).toBe('live');
  await page.getByRole('button', { name: '停止', exact: true }).click();
  expect(await track.evaluate(value => value?.readyState)).toBe('ended');
  // A take ends its own graph and device. Reopening in the same document
  // should not depend on any second SDK or model transfer.
  await page.context().setOffline(true);
  try {
    await page.getByRole('button', { name: '開啟鏡頭', exact: true }).click();
    await expect(page.getByRole('status').filter({ hasText: WAITING })).toBeVisible({ timeout: 30_000 });
    const second = await camera.evaluateHandle((video: HTMLVideoElement) => (video.srcObject as MediaStream).getVideoTracks()[0]);
    expect(await second.evaluate((value, first) => value !== first && value?.readyState === 'live', track)).toBe(true);
    await page.getByRole('button', { name: '停止', exact: true }).click();
    expect(await second.evaluate(value => value?.readyState)).toBe('ended');
  } finally { await page.context().setOffline(false); }
  expect(googleRequests).toEqual([]);
});

test('one click prepares the public Full set, persists across reload and never starts a camera or Heavy', async ({ page, baseURL, browserName }) => {
  test.skip(browserName !== 'chromium', 'Tests Chromium persistent Cache Storage with HTTP caching disabled');
  test.setTimeout(240_000);
  const home = new URL(baseURL!);
  home.searchParams.set('verify', revision);
  const button = (name: string) => page.getByRole('button', { name, exact:true });
  const done = page.getByText('Full 與團隊模型已就緒', { exact:true });
  const expected = ['models/pose_landmarker_full.task', 'student/pelvis-student-v5-full.json',
    'student/angles-student-v2-full.json', 'enhancer/meta.json', 'enhancer/weights.bin'].sort();
  const calls: string[] = [], other: string[] = [];
  let blocked = false;
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = async () => {
      document.documentElement.dataset.cameraAsked = 'yes';
      throw new Error('preload asked for a camera');
    };
  });
  // Playwright routing disables HTTP caching, so the second run cannot pass
  // by relying on the browser's normal network cache.
  await page.route('**/*', route => {
    const req = route.request(), url = new URL(req.url());
    if (!/^https?:$/.test(url.protocol)) return route.continue();
    const path = url.pathname.slice(home.pathname.length);
    if (url.origin !== home.origin || req.method() !== 'GET' || /heavy/i.test(path)) {
      other.push(req.method() + ' ' + url.pathname);
      return route.abort();
    }
    if (/^(models|student|enhancer)\//.test(path)) {
      calls.push(path);
      if (blocked) return route.abort();
    }
    return route.continue();
  });
  await expect(async () => {
    await page.goto(home.href, { waitUntil:'domcontentloaded' });
    await expect(page.locator('meta[name="build-revision"]')).toHaveAttribute('content', revision, { timeout:3000 });
  }).toPass({ timeout:process.env.DEPLOYED_URL ? 120_000 : 10_000, intervals:[1000, 3000, 8000] });
  await button('前後測比較').click();
  await expect(button('預載 Heavy')).toBeEnabled();
  await button('上傳影片').click();
  await page.getByLabel('影片檔：').setInputFiles(video);
  const profile = page.getByLabel('分析模式', { exact:true });
  await profile.selectOption('heavy');
  await expect(button('準備量測')).toHaveCount(0);
  await profile.selectOption('standard');
  expect(calls).toEqual([]);
  await button('準備量測').click();
  await button('即時鏡頭').click();
  await expect(done).toBeVisible({ timeout:100_000 });
  await expect(button('開啟鏡頭')).toBeEnabled();
  await expect(page.locator('html')).not.toHaveAttribute('data-camera-asked', 'yes');
  expect(calls.slice().sort()).toEqual(expected);
  const snapshot = () => page.evaluate(async prefix => {
    const rows: string[] = [];
    for (const name of await caches.keys()) {
      for (const request of await (await caches.open(name)).keys()) {
        const url = new URL(request.url);
        rows.push(url.origin === location.origin && name === 'joint-motion-full-v1'
          ? url.pathname.slice(prefix.length) : 'unexpected cache entry');
      }
    }
    return rows.sort();
  }, home.pathname);
  expect(await snapshot()).toEqual(expected);
  blocked = true;
  await page.reload();
  await button('準備量測').click();
  await expect(done).toBeVisible({ timeout:60_000 });
  await page.context().setOffline(true);
  try {
    await page.getByLabel('影片檔：').setInputFiles(video);
    await button('開始分析').click();
    await expect(page.getByText('分析完成；', { exact:false })).toBeVisible({ timeout:30_000 });
    const session: Session = JSON.parse(await downloadText(page, /下載研究 JSON/));
    expect(session.metadata.model.assetSha256).toBe(fullHash);
    expect(session.samples).toHaveLength(10);
    expect(session.samples.every(s => !s.left.valid && !s.right.valid)).toBe(true);
    await expect(page.locator('html')).not.toHaveAttribute('data-camera-asked', 'yes');
    expect(await snapshot()).toEqual(expected);
    expect(calls.slice().sort()).toEqual(expected);
    expect(other).toEqual([]);
  } finally { await page.context().setOffline(false); }
});
