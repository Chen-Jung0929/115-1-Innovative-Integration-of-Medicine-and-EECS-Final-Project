import { createHash } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { revision } from './site';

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
  await expect(page.getByRole('status').filter({ hasText: '全身入鏡，站好不動 1.5 秒後自動開始。' })).toBeVisible({ timeout: 30_000 });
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
    await expect(page.getByRole('status').filter({ hasText: '全身入鏡，站好不動 1.5 秒後自動開始。' })).toBeVisible({ timeout: 30_000 });
    const second = await camera.evaluateHandle((video: HTMLVideoElement) => (video.srcObject as MediaStream).getVideoTracks()[0]);
    expect(await second.evaluate((value, first) => value !== first && value?.readyState === 'live', track)).toBe(true);
    await page.getByRole('button', { name: '停止', exact: true }).click();
    expect(await second.evaluate(value => value?.readyState)).toBe('ended');
  } finally { await page.context().setOffline(false); }
  expect(googleRequests).toEqual([]);
});
