import { test, expect, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { expectAlignedPicture, syntheticPose } from '../e2e/fixtures';
import { verifySite } from './site';

const official = 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_heavy/float16/1/pose_landmarker_heavy.task';
const officialLive = 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/1/pose_landmarker_full.task';
// Generated with makeSyntheticVideo in e2e/fixtures.ts. Contains only two colour bars.
const video = resolve('quality/fixtures/color-bars.mp4');

// Patch only the SDK factory in this browser context. All production application code,
// including asset resolution, HTTP, retry, hashing and exports, runs normally.
async function mockInference(page: Page) {
  const runtime = page.locator('link[rel=modulepreload][href*="/pose-runtime-"]');
  const url = await runtime.evaluate(node => (node as HTMLLinkElement).href);
  await page.evaluate(async ({ url, pose }) => {
    const sdk = await import(url);
    const landmarker = Object.values(sdk).find(value => typeof value === 'function' && 'POSE_CONNECTIONS' in value && 'createFromOptions' in value);
    if (!landmarker) throw new Error('PoseLandmarker export missing');
    Object.defineProperty(landmarker, 'createFromOptions', { value: async (files: { wasmBinaryPath: string }, options: { runningMode: string; baseOptions: { modelAssetBuffer: Uint8Array } }) => {
      if (options.runningMode !== 'VIDEO' || !options.baseOptions.modelAssetBuffer.byteLength ||
          !files.wasmBinaryPath.startsWith(new URL('mediapipe/wasm/', location.href).pathname)) {
        throw new Error('Unexpected production model initialization');
      }
      return { detectForVideo: () => ({ landmarks: [pose] }), close() {} };
    } });
  }, { url, pose: syntheticPose() });
}

async function downloadText(page: Page, name: RegExp) {
  const ready = page.waitForEvent('download');
  await page.getByRole('button', { name }).click();
  return readFile((await (await ready).path())!, 'utf8');
}

test('@smoke production HTML, bundles, local WASM and mode switch', async ({ page, baseURL }) => {
  await verifySite(page, baseURL!);
  await page.getByRole('button', { name: '即時鏡頭', exact: true }).click();
  await expect(page.getByRole('button', { name: '開啟鏡頭' })).toBeVisible();
  await page.getByRole('button', { name: '上傳影片', exact: true }).click();
  await expect(page.getByLabel('影片檔：')).toBeAttached();
});

test('@smoke synthetic video retries download, renders and exports (mock inference)', async ({ page }) => {
  let requests = 0;
  await page.route(official, route => ++requests === 1 ? route.abort() :
    route.fulfill({ contentType: 'application/octet-stream', body: 'synthetic-model' }));
  await page.goto('./');
  await mockInference(page);
  await page.getByLabel('影片檔：').setInputFiles(video);
  expect(requests).toBe(0);
  await page.getByRole('button', { name: '開始分析', exact: true }).click();
  await expect(page.getByRole('alert')).toHaveText('模型載入失敗，請確認網路後重試');
  await page.getByRole('button', { name: '重試分析' }).click();
  await expect(page.getByText('分析完成；', { exact: false })).toBeVisible({ timeout: 25_000 });
  expect(requests).toBe(2);
  await expect(page.locator('.measurements .angle').first()).toHaveText(/°$/);
  await expect(page.locator('.chart .recharts-line-curve')).toHaveCount(2);
  const stage = page.locator('.video-stage:visible');
  expect(await stage.locator('.overlay').evaluate((canvas: HTMLCanvasElement) =>
    canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data.some((v, i) => i % 4 === 3 && v > 0))).toBe(true);
  for (const [width, height] of [[390,844], [768,1024], [1440,900]] as const) {
    await page.setViewportSize({ width, height });
    await expectAlignedPicture(stage, 320 / 180);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
  }
  expect(await downloadText(page, /^下載 CSV$/)).toContain('"trunk_lean","midline"');
  const session = JSON.parse(await downloadText(page, /下載研究 JSON/));
  expect(session.samples).toHaveLength(10);
  expect(session.metadata.model.assetId).toBe(official);
  expect(session.samples[0].left.valid).toBe(true);
});

test('@smoke fake Chromium camera starts and releases its track (mock inference)', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'This test uses the Chromium fake camera');
  // Main now uses Full for camera and Heavy for uploaded files. Keep the mock camera test offline.
  await page.route(officialLive, route => route.fulfill({ body: 'synthetic-model' }));
  await page.goto('./');
  await mockInference(page);
  await page.getByRole('button', { name: '即時鏡頭', exact: true }).click();
  await page.getByRole('button', { name: '開啟鏡頭', exact: true }).click();
  await expect(page.getByText('量測中', { exact: true })).toBeVisible({ timeout: 20_000 });
  const track = await page.getByLabel('即時鏡頭畫面', { exact: true }).evaluateHandle((v: HTMLVideoElement) =>
    (v.srcObject as MediaStream).getVideoTracks()[0]);
  await page.getByRole('button', { name: '停止', exact: true }).click();
  await expect(page.getByRole('button', { name: '開啟鏡頭', exact: true })).toBeEnabled();
  expect(await track.evaluate(t => t?.readyState)).toBe('ended');
});

test('@smoke real SDK loads local WASM and rejects invalid model bytes', async ({ page, baseURL }) => {
  await page.route(official, route => route.fulfill({ body: 'invalid model' }));
  await page.goto('./');
  await page.getByLabel('影片檔：').setInputFiles(video);
  const wasm = page.waitForResponse(r =>
    r.url().startsWith(new URL('mediapipe/wasm/', baseURL).href) && r.url().endsWith('.wasm') && r.ok());
  await page.getByRole('button', { name: '開始分析', exact: true }).click();
  await wasm;
  await expect(page.getByRole('alert')).toHaveText('模型載入失敗，請確認網路後重試');
  await expect(page.getByRole('button', { name: '重試分析' })).toBeEnabled();
});

test('@official real Google Heavy download and MediaPipe inference on synthetic MP4', async ({ page }) => {
  await page.goto('./');
  await page.getByLabel('影片檔：').setInputFiles(video);
  const downloaded = page.waitForResponse(r => r.url() === official && r.ok());
  await page.getByRole('button', { name: '開始分析', exact: true }).click();
  await downloaded;
  await expect(page.getByText('分析完成；', { exact: false })).toBeVisible({ timeout: 40_000 });
  const session = JSON.parse(await downloadText(page, /下載研究 JSON/));
  expect(session.metadata.model.assetId).toBe(official);
  expect(session.metadata.model.assetSha256).toBe('64437af838a65d18e5ba7a0d39b465540069bc8aae8308de3e318aad31fcbc7b');
  expect(session.samples).toHaveLength(10);
});

test('@smoke enlarged review keeps the same frame and both overlays; other activities hide squat checks', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  let releaseModel: () => void = () => {};
  const waitForTest = new Promise<void>(resolve => { releaseModel = resolve; });
  await page.route(official, async route => {
    await waitForTest;
    await route.fulfill({ body: 'synthetic-model' });
  });
  await page.goto('./');
  await mockInference(page);
  const input = page.getByLabel('影片檔：');
  await input.setInputFiles({ name: 'unreadable.mp4', mimeType: 'video/mp4', buffer: Buffer.from('not a movie') });
  await expect(page.getByRole('alert')).toContainText('無法解碼影片');
  await expect(page.getByText('本機影片已載入')).toHaveCount(0);
  await input.setInputFiles(video);
  await expect(page.getByText('本機影片已載入')).toBeVisible();
  const activity = page.getByLabel('影片動作', { exact: true });
  await expect(activity).toHaveValue('unknown');
  await activity.selectOption('other');
  await page.getByRole('button', { name: '開始分析', exact: true }).click();
  try {
    await expect(page.getByRole('button', { name: '取消分析', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: '開始分析', exact: true })).toHaveCount(0);
  } finally { releaseModel(); }
  await expect(page.getByText('分析完成；', { exact: false })).toContainText('至少一側膝角有效');
  await expect(page.locator('.frontal-layer')).toHaveCount(0);
  await expect(page.getByRole('heading', { name: /深蹲姿勢/ })).toHaveCount(0);
  await expect(page.getByLabel('曲線指標')).not.toContainText('髖');
  await activity.selectOption('squat');
  await expect(page.getByRole('heading', { name: /深蹲姿勢/ })).toBeVisible();
  const stage = page.locator('.video-stage:visible');
  const pixels = (selector: string) => stage.locator(selector).evaluate((canvas: HTMLCanvasElement) =>
    canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data.some((v, i) => i % 4 === 3 && v > 0));
  await expect.poll(() => pixels('.overlay')).toBe(true);
  await expect.poll(() => pixels('.frontal-layer')).toBe(true);
  const media = await stage.locator('video').elementHandle();
  const t = await media!.evaluate((node: HTMLVideoElement) => node.currentTime);
  await page.getByRole('button', { name: '放大檢查（含疊圖）' }).click();
  const dialog = page.getByRole('dialog', { name: '放大影片檢查' });
  await expect(dialog).toBeVisible();
  expect(await dialog.locator('video').evaluate((node, original) => node === original, media)).toBe(true);
  expect(await media!.evaluate(node => (node as HTMLVideoElement).currentTime)).toBe(t);
  await expect.poll(() => pixels('.overlay')).toBe(true);
  await expect.poll(() => pixels('.frontal-layer')).toBe(true);
  await expectAlignedPicture(stage, 320 / 180);
  const scrub = dialog.getByRole('slider', { name: '已分析取樣' });
  await scrub.fill('5');
  await expect.poll(() => media!.evaluate(node => (node as HTMLVideoElement).currentTime)).toBeCloseTo(0.5, 2);
  await expect.poll(() => pixels('.overlay')).toBe(true);
  await expect.poll(() => pixels('.frontal-layer')).toBe(true);
  await scrub.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole('button', { name: '放大檢查（含疊圖）' })).toBeFocused();
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.getByRole('button', { name: '放大檢查（含疊圖）' }).click();
  await expectAlignedPicture(stage, 320 / 180);
  await expect.poll(() => pixels('.overlay')).toBe(true);
  await expect.poll(() => pixels('.frontal-layer')).toBe(true);
  await dialog.getByRole('button', { name: '退出放大檢查' }).click();
  await activity.selectOption('other');
  await expect(page.locator('.frontal-layer')).toHaveCount(0);
  await input.setInputFiles(video);
  await expect(activity).toHaveValue('unknown');
});
