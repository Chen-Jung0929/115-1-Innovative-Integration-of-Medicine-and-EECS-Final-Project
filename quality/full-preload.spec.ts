import { expect, test, type Page } from '@playwright/test';
import { existsSync } from 'node:fs';
import { mockUnstagedFull, projectFull, video } from './browserFixtures';

const button = (page: Page, name: string) => page.getByRole('button', { name, exact:true });

test('@smoke a camera joins Full preparation and reload repairs only the damaged cache entry', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium' || !existsSync('dist/models/pose_landmarker_full.task'), 'Requires the staged Pages model and a fake camera');
  const downloads: string[] = [];
  let release!: () => void;
  const waiting = new Promise<void>(resolve => { release = resolve; });
  await page.route(/\/(models|enhancer|student)\//, async route => {
    const url = route.request().url();
    downloads.push(new URL(url).pathname.split('/').pop()!);
    if (projectFull.test(url)) await waiting;
    await route.continue();
  });
  await page.goto('./');
  await button(page, '準備量測').click();
  await expect.poll(() => downloads.length).toBe(5);
  await button(page, '即時鏡頭').click();
  await button(page, '開啟鏡頭').click();
  await expect(button(page, '取消準備')).toBeEnabled();
  release();
  await expect(button(page, '停止')).toBeEnabled({ timeout:25_000 });
  await button(page, '停止').click();
  await expect(page.locator('.full-ready')).toBeVisible();
  expect(downloads).toHaveLength(5);
  // The expected size and cache key are intact. Only a digest check detects this.
  await page.evaluate(async () => {
    const cache = await caches.open('joint-motion-full-v1');
    const key = (await cache.keys()).find(k => k.url.includes('pelvis-student-v5-full.json'))!;
    const old = (await cache.match(key))!;
    const bytes = new Uint8Array(await old.arrayBuffer());
    bytes[0] = bytes[0]! ^ 1;
    await cache.put(key, new Response(bytes, { headers: old.headers }));
  });
  await page.reload();
  await button(page, '準備量測').click();
  await expect(page.locator('.full-ready')).toBeVisible();
  expect(downloads.slice(5)).toEqual(['pelvis-student-v5-full.json']);
});

test('@smoke Full preload handles cancellation, retries after a bad model and stays usable without storage', async ({ page }) => {
  await page.setViewportSize({ width:320, height:740 });
  await mockUnstagedFull(page);
  await page.addInitScript(() => {
    Object.defineProperty(window, 'caches', { get() { throw new DOMException('storage blocked'); } });
  });
  let release!: () => void;
  const pending = new Promise<void>(resolve => { release = resolve; });
  let requests = 0;
  await page.route(projectFull, async route => {
    requests++;
    if (requests === 1) await pending;
    await route.fallback();
  });
  let fail = true;
  // Hold the student request as well so cancellation cannot warm it.
  await page.route('**/student/angles-student-v3-full.json*', async route => {
    await pending;
    if (fail) await route.fulfill({ body:'invalid weights' });
    else await route.continue();
  });
  await page.goto('./');
  await button(page, '準備量測').click();
  await expect.poll(() => requests).toBe(1);
  await expect(page.locator('.full-preload [role=status]')).toContainText('準備中');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  await button(page, '取消預載').click();
  await expect(button(page, '準備量測')).toBeEnabled();
  release();
  await button(page, '準備量測').click();
  await expect(button(page, '重試預載')).toBeEnabled();
  fail = false;
  await button(page, '重試預載').click();
  await expect(page.locator('.full-ready')).toContainText('已就緒（僅本分頁）');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  await button(page, '即時鏡頭').click();
  await expect(page.locator('.full-ready')).toContainText('僅本分頁');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  await expect(button(page, '開啟鏡頭')).toBeEnabled();
});

test('@smoke a custom file overrides preparation and never enters the public cache', async ({ page }) => {
  const calls: string[] = [];
  page.on('request', req => {
    if (/\.task|\/student\/|\/enhancer\/|storage\.googleapis\.com/.test(req.url())) calls.push(req.url());
  });
  await page.goto('./');
  await page.getByText('辨識模型設定', {exact:true}).click();
  await page.getByLabel('本機 .task 模型').setInputFiles({
    name:'chosen.task', mimeType:'application/octet-stream', buffer:Buffer.from('local invalid test bytes'),
  });
  await expect(button(page, '準備量測')).toHaveCount(0);
  await button(page, '即時鏡頭').click();
  await expect(button(page, '準備量測')).toHaveCount(0);
  await button(page, '上傳影片').click();
  await page.getByLabel('影片檔：').setInputFiles(video);
  await button(page, '開始分析').click();
  await expect(page.getByRole('alert')).toContainText('模型載入失敗');
  expect(calls).toEqual([]);
  expect(await page.evaluate(() => caches.keys())).toEqual([]);
  await button(page, '恢復預設模型').click();
  await expect(button(page, '準備量測')).toBeEnabled();
});
