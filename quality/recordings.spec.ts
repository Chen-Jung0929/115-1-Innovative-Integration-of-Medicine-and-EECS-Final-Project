import { expect, test } from '@playwright/test';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import type { Session } from '../src/domain/analysis';
import { csvRows, downloadText, mockInference, openFold, projectFull } from './browserFixtures';

test('@smoke slow Full download shows progress, cancels without camera access and retries cleanly', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'Uses the Chromium fake camera');
  await page.setViewportSize({ width: 320, height: 700 });
  await page.route(projectFull, route => route.fulfill({ body: 'synthetic-full-retry' }));
  await page.goto('./');
  await mockInference(page);
  const counts = await page.evaluateHandle(() => {
    const attempts = { downloads: 0, cancellations: 0, cameras: 0 };
    const originalFetch = window.fetch;
    window.fetch = (input, init) => {
      const url = input instanceof Request ? input.url : String(input);
      if (url.includes('/models/pose_landmarker_full.task') && ++attempts.downloads === 1) {
        return Promise.resolve(new Response(new ReadableStream<Uint8Array>({
          start(controller) { controller.enqueue(new Uint8Array(250_000)); },
          cancel() { attempts.cancellations++; },
        })));
      }
      return originalFetch(input, init);
    };
    const devices = navigator.mediaDevices;
    const open = devices.getUserMedia.bind(devices);
    devices.getUserMedia = constraints => { attempts.cameras++; return open(constraints); };
    return attempts;
  });
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await button('即時鏡頭').click();
  await button('開啟鏡頭').click();
  await expect(page.getByRole('status').filter({ hasText: '下載 Full 模型' })).toContainText('0.2 MB');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  await button('取消準備').click();
  await expect(button('開啟鏡頭')).toBeEnabled();
  expect(await counts.jsonValue()).toEqual({ downloads: 1, cancellations: 1, cameras: 0 });
  await button('開啟鏡頭').click();
  await expect(page.getByText('量測中', { exact: true })).toBeVisible({ timeout: 20_000 });
  expect(await counts.jsonValue()).toEqual({ downloads: 2, cancellations: 1, cameras: 1 });
  await expect(page.getByRole('alert')).toHaveCount(0);
  await button('停止').click();
});

test('@smoke camera hands off two original recordings, with no duplicate or automatic camera start', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'Uses the Chromium fake camera');
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const option = (name: string) => page.getByRole('switch', { name, exact: true });
  const source = (role: string) => page.getByLabel(role + '本頁錄影', { exact: true });
  const preview = (role: string) => page.getByLabel(role + '影片預覽', { exact: true });
  const guide = page.locator('details.usage-guide:visible');
  const camera = page.getByLabel('即時鏡頭畫面', { exact: true });
  const downloads: string[] = [];
  page.on('download', d => downloads.push(d.suggestedFilename()));
  await page.route(projectFull, route => route.fulfill({ body: 'synthetic-model' }));
  await page.goto('./');
  await mockInference(page);
  await expect(page.getByText(/進階（研究用）|研究診斷與人工檢查|實驗性功能（ROI/)).toHaveCount(0);
  await expect(page.getByLabel('分析管線', { exact: true })).toHaveCount(0);
  await expect(guide).toHaveCount(1);
  await expect(guide).not.toHaveAttribute('open');
  await button('前後測比較').click();
  await expect(source('前測')).toBeDisabled();
  await expect(button('分析並比較')).toBeDisabled();
  const ids: string[] = [];
  const hashes: string[] = [];
  for (const role of ['前測', '後測']) {
    await button('錄製' + role).click();
    await expect(page.getByRole('heading', { name: '即時鏡頭 · 錄製' + role })).toBeVisible();
    await expect(guide).toHaveCount(1);
    await expect(button('開啟鏡頭')).toBeEnabled();
    expect(await camera.evaluate((v: HTMLVideoElement) => v.srcObject)).toBeNull();
    await openFold(page, '更多設定');
    if (role === '前測') await option('畫面像照鏡子').uncheck();
    else {
      await expect(option('畫面像照鏡子')).not.toBeChecked();
      await expect(page.getByText('已設為前測', { exact: true })).toBeVisible();
      await expect(button('設為後測')).toHaveCount(0);
    }
    await button('開啟鏡頭').click();
    await expect(page.getByText('量測中', { exact: true })).toBeVisible({ timeout: 20_000 });
    await expect(page.locator('.recording-indicator')).toHaveText('錄影中');
    await button('停止').click();
    const latest = page.locator('.recording-row').first();
    const assign = latest.getByRole('button', { name: '設為' + role, exact: true });
    await expect(assign).toBeEnabled({ timeout: 10_000 });
    if (role === '後測') await expect(latest.getByRole('button', { name: '取代前測' })).toBeEnabled();
    await assign.click();
    await expect(guide).toHaveCount(1);
    await expect(source(role)).not.toHaveValue('');
    await expect(page.getByText(/原片用 Heavy 重算/)).toBeVisible();
    ids.push(await source(role).inputValue());
    const clip = preview(role);
    await expect.poll(() => clip.evaluate((v: HTMLVideoElement) => v.videoWidth)).toBeGreaterThan(0);
    hashes.push(await clip.evaluate(async (v: HTMLVideoElement) => {
      const bytes = await (await fetch(v.src)).arrayBuffer();
      return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), c => c.toString(16).padStart(2, '0')).join('');
    }));
    await expect(source('前測')).toHaveValue(ids[0]!);
    await expect(source(role === '前測' ? '後測' : '前測').locator('option[value="' + ids.at(-1) + '"]')).toBeDisabled();
    if (role === '前測') await expect(button('分析並比較')).toBeDisabled();
  }
  expect(downloads).toEqual([]);
  expect(ids[0]).not.toBe(ids[1]);
  expect(hashes[0]).not.toBe(hashes[1]);
  await expect(button('分析並比較')).toBeEnabled();
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  await button('即時鏡頭').click();
  // Only after both handoffs, prove the preview contains the original, without a rendered overlay.
  for (const [index, expected] of [hashes[1], hashes[0]].entries()) {
    const pending = page.waitForEvent('download');
    await button('下載原片').nth(index).click();
    const raw = await readFile(await (await pending).path());
    expect(raw.byteLength).toBeGreaterThan(1000);
    expect(createHash('sha256').update(raw).digest('hex')).toBe(expected);
  }
  await option('錄下整段影片').uncheck();
  await button('前後測比較').click();
  await button('清除前測影片').click();
  await expect(source('後測')).toHaveValue(ids[1]!);
  await expect(button('分析並比較')).toBeDisabled();
  await button('已有量測或研究 JSON').click();
  await button('即時鏡頭').click();
  await expect(option('錄下整段影片')).not.toBeChecked();
  await expect(page.getByText('本次只量測，沒有原片可供比較。')).toBeVisible();
  await button('設為前測').click();
  await expect(source('前測')).toHaveValue(ids[0]!);
  await expect(source('後測')).toHaveValue(ids[1]!);
  await expect(button('分析並比較')).toBeEnabled();
  await expect(page.getByLabel('前測本頁量測')).toHaveCount(0);
  await page.reload();
  await button('前後測比較').click();
  await expect(source('前測')).toBeDisabled();
  await expect(source('後測')).toBeDisabled();
});

test('@smoke @reopen-clock a reopened camera can measure before the previous stream clock catches up', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'Uses Chromium’s virtual camera');
  await page.route(projectFull, route => route.fulfill({ body: 'synthetic-model' }));
  await page.goto('./');
  await mockInference(page);
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await button('即時鏡頭').click();
  await page.getByRole('switch', { name: '錄下整段影片', exact: true }).uncheck();

  // Keep timestamps monotonic within each stream. Advance the first clock
  // to exercise a long take without making the test wait for 30 seconds.
  const camera = page.getByLabel('即時鏡頭畫面', { exact: true });
  await camera.evaluate((v: HTMLVideoElement) => {
    const request = v.requestVideoFrameCallback.bind(v);
    let first: HTMLVideoElement['srcObject'] = null;
    v.requestVideoFrameCallback = callback => {
      first ??= v.srcObject;
      const offset = v.srcObject === first ? 30 : 0;
      return request((now, meta) => callback(now, { ...meta, mediaTime: meta.mediaTime + offset }));
    };
  });
  const measuring = page.getByText('量測中', { exact: true }).first();
  for (let take = 0; take < 2; take++) {
    await button('開啟鏡頭').click();
    await expect(button('停止')).toBeVisible({ timeout: 15_000 });
    await expect(measuring).toBeVisible({ timeout: 9_000 });
    await button('停止').click();
    await expect(measuring).toBeHidden();
  }
  await expect(page.getByLabel('選擇量測段').locator('option')).toHaveCount(2);
});

test('@smoke @frame-gaps clears stale angles, resumes from a new frame and exports an unresolved stop', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'Uses the Chromium fake camera');
  await page.route(projectFull, route => route.fulfill({ body: 'synthetic-model' }));
  await page.goto('./');
  await mockInference(page);
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await button('即時鏡頭').click();
  const camera = page.getByLabel('即時鏡頭畫面', { exact: true });
  // Keep the stream open while withholding preview callbacks. The final pause has no next callback.
  await camera.evaluate((v: HTMLVideoElement) => {
    const request = v.requestVideoFrameCallback.bind(v);
    v.requestVideoFrameCallback = callback => {
      const deliver: VideoFrameRequestCallback = (now, meta) => {
        if (!v.srcObject) return;
        if (v.dataset.hold === 'yes') { request(deliver); return; }
        callback(now, meta);
      };
      return request(deliver);
    };
  });
  const hold = (value: boolean) => camera.evaluate((v, yes) => { v.dataset.hold = yes ? 'yes' : 'no'; }, value);
  const view = page.locator('section[aria-labelledby="live-view-title"]');
  const status = view.locator('.live-status');
  const knees = view.locator('.measurements').first().locator('.angle');
  const stall = async () => {
    await expect(status).toContainText('量測中', { timeout: 20_000 });
    await expect(knees).toHaveText([/°/, /°/]);
    await hold(true);
    await expect(status).toContainText('影格中斷，暫停量測');
    await expect(knees).toHaveText(['N/A', 'N/A']);
    await expect(view.locator('canvas, .chart, .start-cue')).toHaveCount(0);
  };
  await button('開啟鏡頭').click();
  await stall();
  await hold(false);
  await expect(status).toContainText('影格已接回');
  await stall();
  await button('停止').click();
  await expect(page.locator('.live-gap-summary')).toContainText('影格中斷 2 次，停止前未接回');
  await expect(page.locator('.recording-health')).toContainText('停止前未接回');
  const session: Session = JSON.parse(await downloadText(page, /^下載研究 JSON$/));
  const rows = csvRows(await downloadText(page, /^下載 CSV$/));
  await page.locator('.live-gap-times summary').click();
  const times = page.locator('.live-gap-times li');
  await expect(times).toHaveCount(2);
  const events = rows.filter(r => r.joint === 'camera_frame_gap');
  expect(rows.filter(r => r.joint === 'knee')).toHaveLength(2 * session.samples.length);
  expect(session.liveFrameGaps).toHaveLength(2);
  expect(events).toHaveLength(2);
  for (const [i, gap] of session.liveFrameGaps!.entries()) {
    expect(gap.valid).toBe(false);
    expect(gap.wallDurationMs).toBeGreaterThan(400);
    expect(gap.afterSourceTimeMs).toBe(session.samples[gap.afterSampleIndex]!.sourceTimeMs);
    expect(gap.resumeSourceTimeMs).toBe(i === 0 ? session.samples[gap.afterSampleIndex + 1]!.sourceTimeMs : null);
    await expect(times.nth(i)).toContainText((gap.afterSourceTimeMs / 1000).toFixed(3) + ' 秒取樣後');
    await expect(times.nth(i)).toContainText(gap.resumeSourceTimeMs === null ? '停止前未接回' : (gap.resumeSourceTimeMs / 1000).toFixed(3) + ' 秒接回');
    expect(events[i]).toMatchObject({ valid: 'false', auto_valid: 'false', invalid_reason: 'camera-frame-stall',
      source_time_ms: '', sample_index: '', raw_angle_deg: '', clinical_flexion_deg: '',
      gap_after_source_time_ms: String(gap.afterSourceTimeMs), gap_resume_source_time_ms: String(gap.resumeSourceTimeMs ?? ''),
      gap_wall_duration_ms: String(gap.wallDurationMs) });
  }
});
