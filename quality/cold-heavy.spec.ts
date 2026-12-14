import { expect, test as base, webkit, type Page } from '@playwright/test';
import { downloadText, video } from './browserFixtures';
import { revision } from './site';
import type { Session } from '../src/domain/analysis';

const heavyHash = '64437af838a65d18e5ba7a0d39b465540069bc8aae8308de3e318aad31fcbc7b';

// Playwright WebKit's ephemeral profile discards even a 3-byte Cache entry on
// reload. Use an empty, temporary profile for the cross-reload persistence test.
// The cache-unavailable smoke test still runs in the normal isolated context.
const test = base.extend<{ cachePage: Page }>({
  cachePage: async ({ page, browserName }, use) => {
    if (browserName !== 'webkit') return use(page);
    const context = await webkit.launchPersistentContext('');
    try { await use(context.pages()[0] ?? await context.newPage()); }
    finally { await context.close(); }
  },
});

test('a fresh browser runs packaged Heavy without Google, then reuses verified bytes after reload', async ({ cachePage: page, baseURL }) => {
  test.setTimeout(240_000);
  const home = new URL(baseURL!);
  home.searchParams.set('verify', revision);
  const model = new URL('models/pose_landmarker_heavy.task?v=' + heavyHash.slice(0, 8), home);
  const google: string[] = [];
  let loads = 0;
  // Routing disables the HTTP cache. The second run must use the verified application cache.
  await page.route('https://storage.googleapis.com/**', route => {
    google.push(route.request().url());
    return route.abort();
  });
  await page.route(model.href, route => ++loads === 1 ? route.continue() : route.abort());
  await expect(async () => {
    const response = await page.goto(home.href, { waitUntil:'domcontentloaded' });
    expect(response?.ok()).toBe(true);
    await expect(page.locator('meta[name="build-revision"]')).toHaveAttribute('content', revision, { timeout:3_000 });
  }).toPass({ timeout:process.env.DEPLOYED_URL ? 120_000 : 10_000, intervals:[1_000, 3_000, 8_000] });

  const analyze = async (expectedLoads: number) => {
    await page.getByLabel('影片檔：').setInputFiles(video);
    await page.getByLabel('分析模式', { exact:true }).selectOption('heavy');
    expect(loads).toBe(expectedLoads);
    await page.getByRole('button', { name:'開始分析', exact:true }).click();
    await expect(page.getByText('分析完成；', { exact:false })).toBeVisible({ timeout:120_000 });
    const session: Session = JSON.parse(await downloadText(page, /下載研究 JSON/));
    expect(new URL(session.metadata.model.assetId, home).href).toBe(model.href);
    expect(session.metadata.model.assetSha256).toBe(heavyHash);
    expect(session.samples).toHaveLength(10);
    expect(session.samples.every(s => !s.left.valid && !s.right.valid)).toBe(true);
    return session.metadata.sessionId;
  };
  const bytes = page.waitForResponse(model.href, { timeout:90_000 });
  const [first, response] = await Promise.all([analyze(0), bytes]);
  expect(response.status()).toBe(200);
  expect(await response.finished()).toBeNull();
  // Chromium may discard the 30 MB DevTools response body. Hash the actual
  // persisted bytes independently before blocking re-download on reload.
  await expect.poll(() => page.evaluate(async hash => {
    const cache = await caches.open('joint-motion-pose-heavy-' + hash);
    return (await cache.keys()).map(key => key.url);
  }, heavyHash)).toEqual([model.href]);
  const saved = await page.evaluate(async ({hash, url}) => {
    const cache = await caches.open('joint-motion-pose-heavy-' + hash);
    const body = await (await cache.match(url))?.arrayBuffer();
    if (!body) return null;
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', body));
    return { size:body.byteLength, sha:Array.from(digest, b => b.toString(16).padStart(2, '0')).join('') };
  }, { hash:heavyHash, url:model.href });
  expect(saved).toEqual({ size:30_664_242, sha:heavyHash });
  await page.reload();
  expect(await analyze(1)).not.toBe(first);
  const compare = page.getByRole('button', {name:'前後測比較', exact:true});
  const ready = page.getByText('Heavy 已載入', {exact:true});
  await compare.click();
  await expect(ready).toBeVisible();
  // Memory is gone after a reload. Explicit preparation must also work from
  // the verified application cache with both download sources still blocked.
  await page.reload();
  await compare.click();
  await page.getByRole('button', {name:'預載 Heavy', exact:true}).click();
  await expect(ready).toBeVisible({timeout:45_000});
  await expect(page.getByRole('button', {name:'錄製前測', exact:true})).toBeEnabled();
  if (await page.evaluate(() => 'VideoDecoder' in window && 'OffscreenCanvas' in window &&
    'VideoFrame' in window && 'Worker' in window && ((navigator as Navigator & {deviceMemory?:number}).deviceMemory ?? 4) >= 4)) {
    let started = 0;
    page.on('worker', () => started++);
    await page.context().setOffline(true);
    try {
      await page.getByRole('button', {name:'上傳影片', exact:true}).click();
      expect(await analyze(1)).not.toBe(first);
      expect(started).toBe(1);
    } finally { await page.context().setOffline(false); }
  }
  expect(loads).toBe(1);
  expect(google).toEqual([]);
});
