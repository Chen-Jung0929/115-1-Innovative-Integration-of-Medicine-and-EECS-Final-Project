import { test, expect, type Locator, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { expectAlignedPicture, syntheticPose } from '../e2e/fixtures';
import { verifySite } from './site';
import type { Landmark, Session } from '../src/domain/analysis';

const officialLive = 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/1/pose_landmarker_full.task';
const projectFull = /\/models\/pose_landmarker_full\.task\?v=5134a3aa$/;
const official = 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_heavy/float16/1/pose_landmarker_heavy.task';
// Generated with makeSyntheticVideo in e2e/fixtures.ts. Contains only two colour bars.
const video = resolve('quality/fixtures/color-bars.mp4');

// Patch only the SDK factory in this browser context. All production application code,
// including asset resolution, HTTP, retry, hashing and exports, runs normally.
type PoseWindow = { fromMs: number; untilMs: number; candidates: Landmark[][] };
async function mockInference(page: Page, pose: Landmark[] = syntheticPose(), windows: PoseWindow[] = []) {
  const runtime = page.locator('link[rel=modulepreload][href*="/pose-runtime-"]');
  const url = await runtime.evaluate(node => (node as HTMLLinkElement).href);
  await page.evaluate(async ({ url, pose, windows }) => {
    const sdk = await import(url);
    const landmarker = Object.values(sdk).find(value => typeof value === 'function' && 'POSE_CONNECTIONS' in value && 'createFromOptions' in value);
    if (!landmarker) throw new Error('PoseLandmarker export missing');
    Object.defineProperty(landmarker, 'createFromOptions', { value: async (files: { wasmBinaryPath: string }, options: { runningMode: string; baseOptions: { modelAssetBuffer: Uint8Array } }) => {
      if (options.runningMode !== 'VIDEO' || !options.baseOptions.modelAssetBuffer.byteLength ||
          !files.wasmBinaryPath.startsWith(new URL('mediapipe/wasm/', location.href).pathname)) {
        throw new Error('Unexpected production model initialization');
      }
      return { detectForVideo: (_frame: unknown, timeMs: number) => {
        const landmarks = windows.find(window => timeMs >= window.fromMs && timeMs < window.untilMs)?.candidates ?? [pose];
        return { landmarks, worldLandmarks: landmarks.map(person => person.map(point => point.world && ({
          x: point.world[0], y: point.world[1], z: point.world[2],
        }))) };
      }, close() {} };
    } });
  }, { url, pose, windows });
}

async function downloadText(page: Page, name: RegExp, keyboard = false) {
  const ready = page.waitForEvent('download');
  const button = page.getByRole('button', { name });
  if (keyboard) await button.press('Enter');
  else await button.click();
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
  await page.getByLabel('分析模式', { exact: true }).selectOption('heavy');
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
  // Use the in-page result and its actual research export on the Pages build.
  await page.getByRole('button', { name: '前後測比較' }).click();
  await page.getByRole('button', {name:'進階：已有量測或研究 JSON'}).click();
  await page.getByLabel('前測本頁量測').selectOption(session.metadata.sessionId);
  await page.getByLabel('後測研究 JSON').setInputFiles({ name: 'synthetic.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(session)) });
  await page.getByLabel('比較時間軸').selectOption('cycle');
  const comparison = JSON.parse(await downloadText(page, /^匯出比較 JSON$/));
  expect(comparison.change).toEqual({ peakDeg: 0, minDeg: 0, romDeg: 0 });
  expect(comparison.alignment).toMatchObject({method:'cycle',unit:'percent'});
  expect(comparison.before.samples[0].alignedTime).toBe(0);
  expect(comparison.before.samples.at(-1).alignedTime).toBe(100);
  expect(comparison.before.stats.total).toBe(session.samples.length);
});

test('@smoke shank lean uses reliable side-view landmarks only', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.route(projectFull, route => route.fulfill({ body: 'synthetic-model' }));
  const side = syntheticPose();
  side[12] = { ...side[12]!, x: .43 };
  side[29] = { ...side[29]!, x: .37, y: .93 };
  side[31] = { ...side[31]!, x: .52, y: .93 };
  const occluded = side.map((point, i) => i === 27 || i === 28 ? { ...point, visibility: 0 } : point);
  for (const [pose, expected] of [[side, '24.0°'], [syntheticPose(), 'N/A'], [occluded, 'N/A']] as const) {
    await page.goto('./');
    await mockInference(page, pose);
    await page.getByLabel('影片檔：').setInputFiles(video);
    await page.getByLabel('影片動作').selectOption('squat');
    await page.getByRole('button', { name: '開始分析', exact: true }).click();
    await expect(page.getByText('分析完成；', { exact: false })).toBeVisible({ timeout: 25_000 });
    const metric = page.locator('.metric').filter({ has: page.getByRole('heading', { name: '小腿前傾（側面估計）' }) });
    await expect(metric.locator('.angle')).toHaveText(expected);
    const csv = await downloadText(page, /^下載 CSV$/);
    expect(csv.split('\n')[0]).not.toMatch(/tibia|shank/i);
  }
});

function csvRows(text: string) {
  const lines = text.trim().split('\r\n').map(line =>
    Array.from(line.matchAll(/"((?:[^"]|"")*)"(?:,|$)/g), match => match[1]!.replaceAll('""', '"')));
  const [header, ...rows] = lines;
  return rows.map(row => Object.fromEntries(header!.map((key, index) => [key, row[index]!])));
}

for (const scenario of ['no-person', 'half-out-and-return', 'two-person'] as const) {
  test(`@smoke video result status: ${scenario}`, async ({ page, browserName }, testInfo) => {
    const longFile = scenario === 'two-person' ? process.env.P0_03_LONG_VIDEO : undefined;
    if (longFile) test.setTimeout(300_000);
    const firstTwoMs = longFile ? 33_300 : 1_200;
    const lastTwoMs = longFile ? 90_000 : 2_800;
    const standing = syntheticPose();
    standing[25] = { ...standing[25]!, x: standing[23]!.x };
    const clipped = standing.map((point, index) => index <= 12 ? { ...point, y: -.05 } : point);
    const returned = standing.map(point => ({ ...point, x: point.x + .12 }));
    const personCloseBy = standing.map(point => ({ ...point, x: point.x + .018 }));
    const windows: Record<typeof scenario, PoseWindow[]> = {
      'no-person': [{ fromMs: 0, untilMs: Infinity, candidates: [] }],
      'half-out-and-return': [
        { fromMs: 800, untilMs: 1_900, candidates: [clipped] },
        { fromMs: 1_900, untilMs: Infinity, candidates: [returned] },
      ],
      'two-person': [{ fromMs: firstTwoMs, untilMs: lastTwoMs, candidates: [standing, personCloseBy] }],
    };
    const activate = (control: Locator) => browserName === 'webkit' ? control.press('Enter') : control.click();
    await page.route(projectFull, route => route.fulfill({ body: 'synthetic-model' }));
    await page.goto('./');
    await mockInference(page, standing, windows[scenario]);
    await page.getByLabel('影片檔：').setInputFiles(scenario === 'no-person' ? video : longFile ?? resolve('quality/fixtures/compare-red.mp4'));
    const start = page.getByRole('button', { name: '開始分析', exact: true });
    await expect(start).toBeEnabled();
    if (scenario === 'two-person') {
      await page.getByText('實驗性功能（ROI／多人／A/B/C 比較）', { exact: true }).press('Enter');
      const pipeline = page.getByLabel('分析管線', { exact: true });
      await pipeline.selectOption('full-frame-multi');
      await expect(pipeline).toHaveValue('full-frame-multi');
    }
    await start.press('Enter');
    const complete = page.getByText('分析完成；', { exact: false });
    const error = page.locator('.setup').getByRole('alert');
    await expect(complete.or(error)).toBeVisible({ timeout: longFile ? 240_000 : 35_000 });
    expect(await error.allTextContents()).toEqual([]);

    const session: Session = JSON.parse(await downloadText(page, /下載研究 JSON/, browserName === 'webkit'));
    const rows = csvRows(await downloadText(page, /^下載 CSV$/, browserName === 'webkit'));
    const knees = rows.filter(row => row.joint === 'knee');
    const samples = session.samples;
    expect(session.run?.pipeline.id).toBe(scenario === 'two-person' ? 'full-frame-multi' : 'full-frame-single');
    if (longFile) {
      expect(session.durationMs).toBeCloseTo(129_100, 0);
      expect(session.samplingHz).toBe(10);
      expect(session.run?.requestedSamples).toBe(1291);
      expect(samples).toHaveLength(1291);
      expect(samples.at(-1)?.requestedTimeMs).toBe(129_000);
      expect(Math.abs(samples.at(-1)!.sourceTimeMs - 129_000)).toBeLessThanOrEqual(50.001);
      expect(samples.every((sample, index) => index === 0 || sample.sourceTimeMs > samples[index - 1]!.sourceTimeMs)).toBe(true);
    }
    expect(knees.map(row => [
      row.sample_index, row.side, row.source_time_ms, row.requested_time_ms, row.timestamp_basis, row.decode_method,
      row.tracking_state, row.tracking_reasons,
      row.subject_tracking_accepted, row.valid, row.auto_valid, row.raw_angle_deg, row.invalid_reason,
    ])).toEqual(samples.flatMap(sample => (['left', 'right'] as const).map(side => [
      String(sample.sampleIndex), side, String(sample.sourceTimeMs), String(sample.requestedTimeMs), sample.decode.timeBasis, sample.decode.method, sample.tracking.state,
      sample.tracking.reasons.join('|'), String(sample.tracking.accepted),
      String(sample[side].valid), String(sample.automaticAngles[side].valid),
      sample[side].rawAngleDeg === null ? '' : String(sample[side].rawAngleDeg), sample[side].invalidReasons.join('|'),
    ])));
    expect(knees.filter(row => row.valid === 'false').every(row => row.clinical_flexion_deg === '')).toBe(true);
    expect(rows.filter(row => row.tracking_state === 'MANUAL_REVIEW_REQUIRED').every(row => row.valid === 'false')).toBe(true);

    const valid = samples.filter(sample => sample.left.valid || sample.right.valid).length;
    const locked = samples.filter(sample => sample.tracking.state === 'MANUAL_REVIEW_REQUIRED');
    const summary = page.getByRole('complementary', { name: '分析完成摘要' });
    await expect(summary).toContainText(valid ? `至少一側膝角有效 ${valid}／${samples.length} 筆` : `沒有可用膝角（0／${samples.length} 筆）`);
    await expect(summary).toContainText(`左膝有效 ${samples.filter(s => s.left.valid).length}／${samples.length} 筆`);
    await expect(summary).toContainText(`右膝有效 ${samples.filter(s => s.right.valid).length}／${samples.length} 筆`);
    await expect(summary).toContainText(`人物停判 ${locked.length} 筆`);
    const seconds = (ms: number) => (ms / 1000).toFixed(3);
    await summary.getByText(/查看停判與無有效膝角的區間/).press('Enter');
    const status = page.getByRole('status', { name: '目前取樣的追蹤狀態' });
    const inspect = async (sample: Session['samples'][number]) => {
      await page.getByRole('slider', { name: '已分析取樣' }).fill(String(sample.sampleIndex));
      await expect(page.getByText(new RegExp(`對應取樣 #${sample.sampleIndex}(?!\\d)|顯示最近的分析影格（取樣 #${sample.sampleIndex}(?!\\d)`))).toBeVisible();
      for (const side of ['left', 'right'] as const) {
        const metric = page.locator('.metric').filter({ has: page.getByRole('heading', { name: side === 'left' ? '左膝彎曲' : '右膝彎曲' }) });
        await expect(metric.locator('.angle')).toHaveText(sample[side].valid ? /°$/ : 'N/A');
      }
    };
    if (scenario === 'no-person') {
      expect(samples).toHaveLength(10);
      expect(valid).toBe(0);
      expect(locked).toHaveLength(0);
      expect(samples.every(sample => sample.candidates.length === 0)).toBe(true);
      await expect(summary).toContainText('左右膝角皆無效');
      await inspect(samples[5]!);
      await expect(status).toContainText('偵測不到人');
    } else {
      expect(valid).toBeGreaterThan(0);
      expect(locked.length).toBeGreaterThan(0);
      await expect(summary).toContainText(`${seconds(locked[0]!.sourceTimeMs)}–${seconds(locked.at(-1)!.sourceTimeMs)} 秒`);
      await inspect(locked[0]!);
      await expect(status).toContainText(`從 ${seconds(locked[0]!.sourceTimeMs)} 秒起暫停人物判斷`);
      if (scenario === 'half-out-and-return') {
        await expect(status).toContainText('頭沒有完整入鏡');
        const pending = locked.find(s => s.tracking.reasons.some(reason => reason.startsWith('restart-pending')));
        expect(pending).toBeDefined();
        await inspect(pending!);
        await expect(status).toContainText('正在確認新追蹤段，這筆仍暫停判斷');
        const restarted = samples.find(s => s.tracking.reasons.some(reason => reason.startsWith('restart-after')));
        expect(restarted).toBeDefined();
        await inspect(restarted!);
        await expect(status).toContainText(`已從 ${seconds(restarted!.sourceTimeMs)} 秒開始新追蹤段`);
        const restored = samples.find(s => s.sampleIndex >= restarted!.sampleIndex && (s.left.valid || s.right.valid));
        expect(restored).toBeDefined();
        await inspect(restored!);
        await expect(status).toContainText('中斷前後的身分仍待核對');
        await testInfo.attach('tracking-result', { body: JSON.stringify({ valid, total: samples.length, lock: locked[0]!.sourceTimeMs, resumed: restarted!.sourceTimeMs, usableAgain: restored!.sourceTimeMs }), contentType: 'application/json' });
      } else {
        expect(locked[0]!.candidates).toHaveLength(2);
        await expect(status).toContainText('畫面有其他人');
        const last = samples.at(-1)!;
        if (longFile) {
          const regressionFrame = samples.find(sample => Math.abs(sample.requestedTimeMs - 128_200) < .001)!;
          expect(regressionFrame).toBeDefined();
          // The 20 fps fixture may present the frame just before the requested time.
          expect(Math.abs(regressionFrame.sourceTimeMs - 128_200)).toBeLessThanOrEqual(50.001);
          expect(regressionFrame.tracking.state).toBe('MANUAL_REVIEW_REQUIRED');
          await inspect(regressionFrame);
          await expect(status).toContainText('這筆仍在停判');
        }
        expect(last.candidates).toHaveLength(1);
        expect(last.tracking.state).toBe('MANUAL_REVIEW_REQUIRED');
        expect(samples.some(sample => sample.tracking.reasons.some(reason => reason.startsWith('restart-after')))).toBe(false);
        await inspect(last);
        await expect(status).toContainText('這筆仍在停判');
        await expect(status).not.toContainText('畫面有其他人');
        await testInfo.attach('tracking-result', { body: JSON.stringify({ valid, total: samples.length, lock: locked[0]!.sourceTimeMs, last: last.sourceTimeMs, paused: locked.length, analysisDurationMs: session.run?.analysisDurationMs, timingMs: session.run?.timingMs }), contentType: 'application/json' });
      }
    }
    await activate(page.getByRole('button', { name: '放大檢查（含疊圖）' }));
    const enlarged = page.getByRole('dialog', { name: '放大影片檢查' });
    await expect(enlarged.getByRole('status', { name: '目前取樣的追蹤狀態' })).toBeVisible();
  });
}

test('@smoke fast video analysis uses Full and saves its 5 Hz rate', async ({ page, browserName }) => {
  await page.route(projectFull, route => route.fulfill({ body: 'synthetic-full-model' }));
  await page.route(officialLive, route => route.abort());
  await page.route(official, route => route.abort());
  await page.goto('./');
  await mockInference(page);
  await page.getByLabel('影片檔：').setInputFiles(video);
  const profile = page.getByLabel('分析模式', { exact: true });
  await expect(profile).toHaveValue('standard');
  await profile.selectOption('fast');
  await page.getByRole('button', { name: '開始分析', exact: true }).press('Enter');
  await expect(page.getByText('分析完成；', { exact: false })).toBeVisible();
  const session: Session = JSON.parse(await downloadText(page, /下載研究 JSON/, browserName === 'webkit'));
  expect(session.samples).toHaveLength(5);
  expect(session.samplingHz).toBe(5);
  expect(new URL(session.metadata.model.assetId, page.url()).pathname).toMatch(/\/models\/pose_landmarker_full\.task$/);
  expect(new URL(session.metadata.model.assetId, page.url()).origin).toBe(new URL(page.url()).origin);
  expect(session.run?.timingMs?.decode).toBeGreaterThan(0);
  const rows = csvRows(await downloadText(page, /^下載 CSV$/, browserName === 'webkit'));
  expect(rows.every(row => row.sampling_hz === '5' && row.model_asset_sha256 === session.metadata.model.assetSha256)).toBe(true);
});

async function modelMarkerPose(view: 'Cam0' | 'Cam1' = 'Cam0'): Promise<Landmark[]> {
  const poses = JSON.parse(await readFile(resolve('src/test/fixtures/pelvisStudent.synthetic.json'), 'utf8')) as { what: string; landmarks: Landmark[] }[];
  return poses.find(pose => pose.what.includes(`${view} standing`))!.landmarks;
}

async function expectPainted(canvas: Locator) {
  await expect.poll(() => canvas.evaluate((element: HTMLCanvasElement) =>
    element.getContext('2d')!.getImageData(0, 0, element.width, element.height).data.some((value, index) => index % 4 === 3 && value > 0))).toBe(true);
}

test('@smoke desktop video uses Full and draws team markers independently of pelvic angle weights', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.route(projectFull, route => route.fulfill({ body: 'synthetic-full-model' }));
  await page.route('**/enhancer/weights.bin', route => route.abort());
  await page.goto('./');
  await mockInference(page, await modelMarkerPose());
  await page.getByLabel('影片檔：').setInputFiles(resolve('quality/fixtures/compare-portrait-red.mp4'));
  await expect(page.getByLabel('分析模式', { exact: true }).locator('option:checked')).toHaveText(/標準（Full，每秒 10 次）/);
  await page.getByRole('button', { name: '開始分析', exact: true }).press('Enter');
  await expect(page.getByRole('complementary', { name: '分析完成摘要' })).toBeVisible();
  const basic = page.locator('.video-stage:visible canvas.body-reference-layer');
  await expectPainted(basic);

  const select = page.getByLabel('影片動作', { exact: true });
  const marker = page.locator('canvas.pelvis-layer[data-model-source="student"]');
  await select.selectOption('squat');
  await expect(marker).toBeVisible();
  await expectPainted(marker);
  await expectPainted(page.locator('.video-stage:visible canvas.frontal-layer'));
  await page.getByRole('button', { name: '放大檢查（含疊圖）' }).click();
  const enlarged = page.getByRole('dialog', { name: '放大影片檢查' });
  await expectPainted(enlarged.locator('[data-model-source="student"]'));
  await page.keyboard.press('Escape');

  await select.selectOption('sit-to-stand');
  await expectPainted(marker);
  await expectPainted(basic);
  await expect(page.locator('.cue-panel')).toHaveCount(0);
  await select.selectOption('push-up');
  await expect(marker).toHaveCount(0);
  await expectPainted(basic);
  await expect(page.locator('.cue-panel')).toHaveCount(0);
  await page.getByRole('switch', { name: '參考線', exact: true }).uncheck();
  await expect(basic).toHaveCount(0);

  const session: Session = JSON.parse(await downloadText(page, /下載研究 JSON/));
  expect(session.metadata.model.assetId).toMatch(projectFull);
  expect(session.samplingHz).toBe(10);
});

test('@smoke desktop oblique sit-to-stand draws team markers in both review sizes', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.route(projectFull, route => route.fulfill({ body: 'synthetic-full-model' }));
  await page.route('**/enhancer/weights.bin', route => route.abort());
  await page.goto('./');
  await mockInference(page, await modelMarkerPose('Cam1'));
  await page.getByLabel('影片檔：').setInputFiles(resolve('quality/fixtures/compare-portrait-red.mp4'));
  await page.getByLabel('影片動作', { exact: true }).selectOption('sit-to-stand');
  await page.getByRole('button', { name: '開始分析', exact: true }).click();
  await expect(page.getByRole('complementary', { name: '分析完成摘要' })).toBeVisible();
  const marker = 'canvas.pelvis-layer[data-model-source="student"]';
  await expectPainted(page.locator(marker));
  await expect(page.getByRole('switch', { name: '姿勢檢查線' })).toHaveCount(0);
  await page.getByRole('button', { name: '放大檢查（含疊圖）' }).click();
  await expectPainted(page.getByRole('dialog', { name: '放大影片檢查' }).locator(marker));
});

test('@smoke desktop live Full draws team markers with a mirrorable reference overlay', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'Uses Chromium’s virtual camera');
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.route(projectFull, route => route.fulfill({ body: 'synthetic-full-model' }));
  await page.route('**/enhancer/weights.bin', route => route.abort());
  await page.goto('./');
  const ratio = (720 / 1280) / (1280 / 720);
  const pose = (await modelMarkerPose()).map(point => ({ ...point, x: .5 + (point.x - .5) * ratio, z: point.z! * ratio }));
  await mockInference(page, pose);
  await page.getByRole('button', { name: '即時鏡頭', exact: true }).click();
  await page.getByRole('button', { name: '開啟鏡頭', exact: true }).click();
  await expect(page.getByText('量測中', { exact: true })).toBeVisible({ timeout: 20_000 });
  const stage = page.locator('.video-stage.mirrored:visible');
  await expectPainted(stage.locator('canvas.body-reference-layer'));
  await expectPainted(stage.locator('canvas.pelvis-layer[data-model-source="student"]'));
  await page.getByRole('switch', { name: '參考線', exact: true }).uncheck();
  await expect(stage.locator('canvas.reference-layer')).toHaveCount(0);
  await page.getByRole('button', { name: '停止', exact: true }).click();
  const session: Session = JSON.parse(await downloadText(page, /下載研究 JSON/));
  expect(session.metadata.model.assetId).toMatch(projectFull);
  expect(session.metadata.inputKind).toBe('camera');
});

const seatedPose = syntheticPose();
seatedPose[23] = { ...seatedPose[23]!, y: .63 };
seatedPose[24] = { ...seatedPose[24]!, y: .63 };
const pronePose = syntheticPose().map(point => ({
  ...point, x: .5 + (point.y - .5) * 180 / 320, y: .54 - (point.x - .5) * 320 / 180,
}));

for (const { activity, label, pose } of [
  { activity: 'squat', label: '深蹲', pose: syntheticPose() },
  { activity: 'sit-to-stand', label: '坐到站', pose: seatedPose },
  { activity: 'push-up', label: '伏地挺身', pose: pronePose },
]) {
  test(`@smoke video activity scope: ${activity}`, async ({ page }) => {
    await page.route(projectFull, route => route.fulfill({ body: 'synthetic-model' }));
    await page.goto('./');
    await mockInference(page, pose);
    const input = page.getByLabel('影片檔：');
    const selection = page.getByLabel('影片動作', { exact: true });
    const fixture = { name: `${label}-合成.mp4`, mimeType: 'video/mp4', buffer: await readFile(video) };
    await input.setInputFiles(fixture);
    await expect(selection).toHaveValue('unspecified');
    const scope = page.locator('#activity-scope');
    await expect(scope).toHaveText('骨架與基本膝角。');
    if (activity !== 'squat') {
      await selection.selectOption(activity);
      await expect(scope).toHaveText(activity === 'sit-to-stand' ? '骨架、膝角與骨盆估計點。' : '骨架與基本膝角。');
    }
    const start = page.getByRole('button', { name: '開始分析', exact: true });
    await expect(start).toBeEnabled();
    await start.press('Enter');
    await expect(page.getByText('分析完成；', { exact: false })).toBeVisible({ timeout: 25_000 });

    const knee = page.locator('.metric').filter({ has: page.getByRole('heading', { name: '左膝彎曲' }) });
    await expect(knee.locator('.angle')).toHaveText(/°$/);
    const stage = page.locator('.video-stage:visible');
    await expect.poll(() => stage.locator('canvas.overlay').evaluate((canvas: HTMLCanvasElement) =>
      canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data.some((value, index) =>
        index % 4 === 3 && value > 0))).toBe(true);
    const posture = page.getByRole('heading', { name: /深蹲姿勢/ });
    const lines = page.getByRole('switch', { name: '姿勢檢查線' });
    const chart = page.getByLabel('曲線指標');
    const expectBasicReview = async () => {
      await expect(posture).toHaveCount(0);
      await expect(lines).toHaveCount(0);
      await expect(stage.locator('.frontal-layer')).toHaveCount(0);
      await expect(page.locator('.cue-panel, .cue-ok, .frontal-legend')).toHaveCount(0);
      await expect(chart.locator('option')).toHaveText(['膝彎曲', '膝彎曲（3D 骨架，試驗）']);
      await expect(chart).toHaveValue('knee');
    };
    await expectBasicReview();

    if (activity === 'squat') {
      // Enable the checks on the completed analysis, then ensure the old chart cannot leak into a basic review.
      await selection.selectOption('squat');
      await expect(scope).toContainText('深蹲姿勢提示');
      await expect(posture).toBeVisible();
      await expect(lines).toBeChecked();
      await expect(page.locator('.cue-panel')).toBeVisible();
      await expect(stage.locator('.frontal-layer')).toBeVisible();
      await expect.poll(() => stage.locator('.frontal-layer').evaluate((canvas: HTMLCanvasElement) =>
        canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data.some((value, index) =>
          index % 4 === 3 && value > 0))).toBe(true);
      await chart.selectOption('hip');
      await expect(chart).toHaveValue('hip');
      await selection.selectOption('sit-to-stand');
      await expectBasicReview();
      await expect(page.getByRole('button', { name: '重新分析' })).toBeEnabled();
      await selection.selectOption('squat');
      await expect(posture).toBeVisible();
      await input.setInputFiles({ ...fixture, name: '換片-合成.mp4' });
      await expect(selection).toHaveValue('unspecified');
      await expect(posture).toHaveCount(0);
    } else {
      await expect(page.getByRole('button', { name: '下載 CSV', exact: true })).toBeVisible();
      await expect(page.getByRole('button', { name: /下載研究 JSON/ })).toBeVisible();
      await page.getByRole('slider', { name: '已分析取樣' }).fill('5');
      await expect.poll(() => stage.locator('video').evaluate(media => (media as HTMLVideoElement).currentTime)).toBeCloseTo(0.5, 2);
      await expectBasicReview();
      await page.getByRole('button', { name: '放大檢查（含疊圖）' }).press('Enter');
      const enlarged = page.getByRole('dialog', { name: '放大影片檢查' });
      await expect(enlarged).toBeVisible();
      await expect(enlarged.locator('canvas.overlay')).toBeVisible();
      await expect(enlarged.locator('.frontal-layer')).toHaveCount(0);
      await expect(enlarged.getByRole('slider', { name: '已分析取樣' })).toHaveValue('5');
    }
  });
}

for (const profile of [
  { name: 'phone', viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true },
  { name: 'desktop', viewport: { width: 1440, height: 900 }, isMobile: false, hasTouch: false },
]) {
  test.describe(`single-video review on ${profile.name}`, () => {
    test.use({ viewport: profile.viewport, isMobile: profile.isMobile, hasTouch: profile.hasTouch });
    test.skip(({ browserName }) => profile.isMobile && browserName === 'firefox', 'Firefox does not emulate mobile contexts');

    test('@smoke enlarged review preserves the frame, overlays and sample controls', async ({ page, browserName }) => {
      const activate = (control: Locator) => {
        if (profile.hasTouch) return control.tap();
        // Cover desktop keyboard activation in WebKit and mouse activation in Chromium.
        return browserName === 'webkit' ? control.press('Enter') : control.click();
      };
      await page.route(projectFull, route => route.fulfill({ body: 'synthetic-model' }));
      await page.goto('./');
      await mockInference(page);
      const open = page.getByRole('button', { name: '放大檢查（含疊圖）' });
      await expect(open).toHaveCount(0);
      await page.getByLabel('影片檔：').setInputFiles(video);
      await page.getByLabel('影片動作').selectOption('squat');
      const start = page.getByRole('button', { name: '開始分析', exact: true });
      await expect(start).toBeEnabled();
      await start.press('Enter');
      await expect(page.getByText('分析完成；', { exact: false })).toBeVisible({ timeout: 25_000 });

      const stage = page.locator('.video-stage:visible');
      const picture = stage.locator('video');
      const media = (await picture.elementHandle())!;
      const currentTime = () => media.evaluate(node => (node as HTMLVideoElement).currentTime);
      const verifyLayers = async () => {
        await expectAlignedPicture(stage, 320 / 180);
        const layerBox = await stage.locator('.frontal-layer').boundingBox();
        const pictureBox = await picture.boundingBox();
        expect(layerBox).not.toBeNull();
        expect(pictureBox).not.toBeNull();
        for (const key of ['x', 'y', 'width', 'height'] as const) {
          expect(Math.abs(layerBox![key] - pictureBox![key])).toBeLessThan(1);
        }
        for (const layer of ['.overlay', '.frontal-layer']) {
          await expect.poll(() => stage.locator(layer).evaluate((canvas: HTMLCanvasElement) =>
            canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data.some((value, i) =>
              i % 4 === 3 && value > 0))).toBe(true);
        }
      };

      const scrub = page.getByRole('slider', { name: '已分析取樣' });
      await scrub.fill('4');
      await expect.poll(currentTime).toBeCloseTo(0.4, 2);
      await verifyLayers();
      const original = (await picture.boundingBox())!;
      await activate(open);

      const dialog = page.getByRole('dialog', { name: '放大影片檢查' });
      await expect(dialog).toBeVisible();
      expect(await dialog.locator('video').evaluate((node, first) => node === first, media)).toBe(true);
      expect(await currentTime()).toBeCloseTo(0.4, 2);
      expect((await picture.boundingBox())!.width).toBeGreaterThan(original.width);
      await expect(picture).toHaveJSProperty('controls', false);
      await expect(picture).toHaveJSProperty('playsInline', true);
      await verifyLayers();
      expect(await dialog.evaluate(node => node.scrollWidth)).toBe(profile.viewport.width);

      const next = dialog.getByRole('button', { name: '下一筆取樣' });
      await activate(next);
      await expect(scrub).toHaveValue('5');
      await expect.poll(currentTime).toBeCloseTo(0.5, 2);
      await verifyLayers();
      await activate(dialog.getByRole('button', { name: '上一筆取樣' }));
      await expect.poll(currentTime).toBeCloseTo(0.4, 2);
      await scrub.fill('6');
      await expect.poll(currentTime).toBeCloseTo(0.6, 2);
      await verifyLayers();

      await dialog.getByRole('slider', { name: '影片時間（秒）' }).fill('0.1');
      await expect.poll(currentTime).toBeCloseTo(0.1, 2);
      await activate(dialog.getByRole('button', { name: '播放影片' }));
      const pause = dialog.getByRole('button', { name: '暫停影片' });
      await expect(pause).toBeVisible();
      await activate(pause);
      await expect(picture).toHaveJSProperty('paused', true);
      await scrub.fill('5');
      await expect.poll(currentTime).toBeCloseTo(0.5, 2);

      if (profile.hasTouch) {
        await activate(dialog.getByRole('button', { name: '退出放大檢查' }));
      } else {
        const close = dialog.getByRole('button', { name: '退出放大檢查' });
        await close.focus();
        await close.press('Shift+Tab');
        await expect(next).toBeFocused();
        await next.press('Tab');
        await expect(close).toBeFocused();
        await close.press('Escape');
        await expect(open).toBeFocused();
      }
      await expect(dialog).toHaveCount(0);
      await expect(picture).toHaveJSProperty('controls', true);
      expect(await currentTime()).toBeCloseTo(0.5, 2);
      await verifyLayers();
    });
  });
}

test('@smoke fake Chromium camera starts and releases its track (mock inference)', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'This test uses the Chromium fake camera');
  await page.route(projectFull, route => route.fulfill({ body: 'synthetic-model' }));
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
  await page.route(projectFull, route => route.fulfill({ body: 'invalid model' }));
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
  await page.getByLabel('分析模式', { exact: true }).selectOption('heavy');
  const downloaded = page.waitForResponse(r => r.url() === official && r.ok());
  await page.getByRole('button', { name: '開始分析', exact: true }).click();
  await downloaded;
  await expect(page.getByText('分析完成；', { exact: false })).toBeVisible({ timeout: 40_000 });
  const session: Session = JSON.parse(await downloadText(page, /下載研究 JSON/));
  expect(session.metadata.model.assetId).toBe(official);
  expect(session.metadata.model.assetSha256).toBe('64437af838a65d18e5ba7a0d39b465540069bc8aae8308de3e318aad31fcbc7b');
  expect(session.samples).toHaveLength(10);
  expect(session.samples.every(sample => !sample.left.valid && !sample.right.valid)).toBe(true);
  await expect(page.getByRole('complementary', { name: '分析完成摘要' })).toContainText('沒有可用膝角（0／10 筆）');
  const knees = csvRows(await downloadText(page, /^下載 CSV$/)).filter(row => row.joint === 'knee');
  expect(knees).toHaveLength(20);
  expect(knees.every(row => row.valid === 'false' && row.raw_angle_deg === '')).toBe(true);
});

test('@smoke pre/post squats align without manual marks and invalid clips cannot export', async ({ page }) => {
  const wave = [5,5,5,5,12,24,42,62,75,75,62,42,24,12,5,5,5,5];
  const file = (id: string, offset: number, interval: number, extra: number, partial = false) => {
    const readings = partial ? wave.slice(0,9) : wave;
    return {name:id+'.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify({
      sourceFilename:id+'.mp4', samplingHz:1000/interval, durationMs:offset+readings.length*interval,
      metadata:{schemaVersion:'10', sessionId:id, inputKind:'video', angleDefinitionVersion:'knee-image-interior-v1',
        qcPolicyVersion:'synthesis-v1', view:'side', protocol:'single-squat', model:{assetSha256:'model-1',packageVersion:'1'}},
      run:{pipeline:{id:'full-frame-single',numPoses:1},inputSpace:'original',sourceSha256:'fixture-'+id},
      samples:readings.map((v,i)=>{
        const time = offset+i*interval;
        return {sourceTimeMs:time,requestedTimeMs:time,left:{valid:true,rawAngleDeg:180-v-(v>12?extra:0),invalidReasons:[]}};
      }),
    }))};
  };
  await page.goto('./');
  await page.getByRole('button', {name:'前後測比較'}).click();
  await page.getByRole('button', {name:'進階：已有量測或研究 JSON'}).click();
  await page.getByLabel('比較時間軸').selectOption('auto-squat');
  await page.getByLabel('前測研究 JSON').setInputFiles(file('pre',500,100,0));
  await page.getByLabel('後測研究 JSON').setInputFiles(file('post',2200,200,10));
  await expect(page.getByText('前測自動辨識：', {exact:false})).toBeVisible();
  await expect(page.getByLabel('前測起點（秒）')).toHaveCount(0);
  const result = JSON.parse(await downloadText(page, /^匯出比較 JSON$/));
  expect(result.alignment).toMatchObject({method:'auto-squat',detector:{version:'squat-knee-reps-v3'},
    event:{before:{sourceTimeMs:1300},after:{sourceTimeMs:3800}}});
  expect(result.change.romDeg).toBe(10);
  expect(result.flexionProxyChangeDeg).toBe(10);
  await page.getByLabel('後測研究 JSON').setInputFiles(file('partial',2200,200,10,true));
  await expect(page.getByRole('alert')).toContainText('後測：');
  await expect(page.getByRole('button',{name:'匯出比較 JSON'})).toHaveCount(0);
});

for (const portrait of [false,true]) test(`@smoke two local ${portrait?'portrait':'landscape'} videos compare and replay with aligned overlays`, async ({ page }) => {
  const fixture = (color: string) => resolve(`quality/fixtures/compare-${portrait?'portrait-':''}${color}.mp4`);
  const aspect = portrait ? 180/320 : 320/180;
  await page.setViewportSize({ width:1440,height:950 });
  let releaseModel: () => void = () => {};
  const waitForClock = new Promise<void>(resolve => { releaseModel = resolve; });
  await page.route(official, async route => { await waitForClock; await route.fulfill({ body:'synthetic-model' }); });
  await page.goto('./');
  const url = await page.locator('link[rel=modulepreload][href*="/pose-runtime-"]').evaluate(node => (node as HTMLLinkElement).href);
  await page.evaluate(async ({ url, pose, portrait }) => {
    const sdk = await import(url);
    const landmarker = Object.values(sdk).find(value => typeof value === 'function' && 'POSE_CONNECTIONS' in value && 'createFromOptions' in value);
    if (!landmarker) throw new Error('PoseLandmarker export missing');
    Object.defineProperty(landmarker,'createFromOptions',{value:async () => ({
      detectForVideo(frameSource:HTMLCanvasElement | HTMLVideoElement,timeMs:number) {
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = 1;
        const context = canvas.getContext('2d')!;
        context.drawImage(frameSource, 0, 0, 1, 1, 0, 0, 1, 1);
        const pixel = context.getImageData(0,0,1,1).data;
        const after = pixel[2]! > pixel[0]!;
        const relative = timeMs - (after ? 500 : 350);
        const t = (relative % (after ? 1450 : 1100)) / (after ? 540 : 400);
        const inSet = relative >= 0 && relative < (after ? 2900 : 3300);
        const bend = (inSet ? Math.max(0,Math.min(t,1,2.15-t)) : 0) * (after ? .10 : .075);
        const frame = pose.map(p=>({...p}));
        frame[25]!.x = .4 + bend;
        frame[26]!.x = .6 + (portrait ? 0 : bend);
        if (portrait) for (const p of frame) p.x = Math.max(.03,Math.min(.97,.5+(p.x-.5)*(320/180)**2));
        return {landmarks:[frame]};
      }, close() {},
    })});
  },{url,pose:syntheticPose(),portrait});
  await page.getByRole('button',{name:'前後測比較',exact:true}).click();
  const before = page.getByLabel('前測影片',{exact:true}), after = page.getByLabel('後測影片',{exact:true});
  const analyse = page.getByRole('button',{name:'分析並比較',exact:true});
  const side = page.getByLabel('比較哪一側膝蓋');
  if (portrait) await side.selectOption('right');
  await expect(analyse).toBeDisabled();
  await expect(page.getByLabel('比較時間軸')).toHaveCount(0);
  await before.setInputFiles(fixture('red'));
  await after.setInputFiles(fixture('red'));
  await analyse.click();
  await expect(page.getByRole('alert')).toContainText('同一支影片');
  await after.setInputFiles(fixture('blue'));
  await analyse.click();
  try {
    const timing = page.getByRole('region',{name:'分析時間'});
    await expect(timing).toContainText('正在準備姿態模型');
    await expect(timing).toContainText('已用');
    await expect(timing).toContainText('準備完成並累積足夠取樣後才顯示預估時間');
    await expect(page.getByRole('button',{name:'取消分析'})).toBeVisible();
    await expect(timing.getByRole('progressbar')).not.toHaveAttribute('value');
  } finally { releaseModel(); }

  if (portrait) {
    await expect(page.getByRole('alert')).toContainText('右膝無法自動比較', { timeout: 30_000 });
    await expect(page.getByRole('button',{name:'匯出比較 JSON'})).toHaveCount(0);
    await expect(side).toHaveValue('right');
    await page.getByRole('button',{name:'切換比較左膝',exact:true}).click();
    await expect(side).toHaveValue('left');
    await expect(page.getByRole('group',{name:'共同播放控制'})).toBeFocused();
  }
  const scrub = page.getByRole('slider',{name:'共同動作進度'});
  await expect(scrub).toBeVisible({timeout:30_000});
  await expect(page.getByText('前測 3 次 · 後測 2 次可比較')).toBeVisible();
  await expect(page.getByText('前後測次數不同。', {exact:false})).toBeVisible();
  await page.getByLabel('前測查看哪一次').selectOption('3');
  await page.getByLabel('後測查看哪一次').selectOption('2');
  await page.getByRole('button',{name:'膝彎最深',exact:true}).click();
  await expect(scrub).toHaveValue('50');
  await expect(page.getByText(/原片 .* 秒/)).toHaveCount(0);
  await expect(page.getByText('肩線／髖關節連線',{exact:true})).toBeVisible();
  await expect(page.getByLabel('前測查看哪一次').locator('option:checked')).toHaveText('第 3 次');
  for (const role of ['before','after']) {
    const slot = page.locator('.pair-slot.'+role);
    await expectAlignedPicture(slot.locator('.pair-stage'),aspect);
    await expect.poll(()=>slot.locator('canvas.frontal-layer').evaluate((node:HTMLCanvasElement)=>
      node.getContext('2d')!.getImageData(0,0,node.width,node.height).data.some((v,i)=>i%4===3 && !!v))).toBe(true);
  }
  const stage = page.locator('.pair-slot.before .pair-stage');
  const originalMedia = await stage.locator('video').elementHandle();
  const originalTime = await originalMedia!.evaluate(node => (node as HTMLVideoElement).currentTime);
  const originalBox = (await stage.boundingBox())!;
  const originalWidth = originalBox.width;
  if (portrait) {
    expect(originalBox.height).toBeGreaterThan(600);
    expect(await stage.evaluate(video=>!!(document.querySelector('.pair-scrub')!.compareDocumentPosition(video) & Node.DOCUMENT_POSITION_FOLLOWING))).toBe(true);
    expect((await scrub.boundingBox())!.y).toBeGreaterThanOrEqual(0);
  }
  const atBottom = JSON.parse(await downloadText(page, /^匯出比較 JSON$/));
  for (const [role, name] of [['before', '前測'], ['after', '後測']] as const) {
    const sample = atBottom[role].samples.find((s: { alignedTime: number }) => s.alignedTime === 50);
    await expect(page.getByLabel(`${name}目前取樣角度`)).toHaveText(`${sample.valueDeg.toFixed(1)}°`);
  }
  await page.getByRole('button',{name:'放大對照',exact:true}).click();
  const enlarged = page.getByRole('dialog',{name:'放大對照'});
  await expect(enlarged).toBeVisible();
  await expect(enlarged.getByLabel('前測目前取樣角度')).toBeVisible();
  expect(await enlarged.locator('.pair-slot.before video').evaluate((node, original)=>node===original,originalMedia)).toBe(true);
  expect(await originalMedia!.evaluate(node => (node as HTMLVideoElement).currentTime)).toBe(originalTime);
  expect((await stage.boundingBox())!.width).toBeGreaterThan(originalWidth);
  if (portrait) expect((await stage.boundingBox())!.height).toBeGreaterThan(700);
  await expectAlignedPicture(stage,aspect);
  expect(await stage.locator('canvas.frontal-layer').evaluate((node:HTMLCanvasElement)=>
    node.getContext('2d')!.getImageData(0,0,node.width,node.height).data.some((v,i)=>i%4===3 && !!v))).toBe(true);
  await page.setViewportSize({width:390,height:844});
  await expectAlignedPicture(stage,aspect);
  expect(await page.evaluate(()=>document.querySelector('.pair-review-expanded')!.scrollWidth)).toBe(390);
  await enlarged.getByRole('slider',{name:'共同動作進度'}).press('Escape');
  await expect(enlarged).toHaveCount(0);
  await expect(page.getByRole('button',{name:'放大對照',exact:true})).toBeFocused();
  await page.setViewportSize({width:1440,height:950});
  await expect(page.getByRole('region',{name:'這兩次差在哪裡'})).toContainText('後測多');
  if (process.env.UI_PREVIEW_PATH) await page.screenshot({path:process.env.UI_PREVIEW_PATH,fullPage:true});
  const lines = page.getByRole('checkbox',{name:'顯示姿勢標線'});
  await lines.uncheck();
  await expect(stage.locator('canvas.frontal-layer')).toHaveCount(0);
  await expect(stage.locator('canvas.overlay')).toBeVisible();
  await lines.check();
  await page.getByRole('button',{name:'開始下蹲',exact:true}).click();
  await expect(scrub).toHaveValue('0');
  const play = page.getByRole('button',{name:'播放對照',exact:true});
  await expect(play).toBeEnabled();
  await page.evaluate(() => {
    document.querySelectorAll<HTMLVideoElement>('.pair-stage video').forEach(v => {
      v.dataset.seekCount = '0';
      v.addEventListener('seeking',()=>{v.dataset.seekCount=String(Number(v.dataset.seekCount)+1);});
    });
  });
  const speeds = page.getByRole('combobox',{name:'對照速度'});
  await expect(speeds).toHaveValue('0.5');
  const started = Date.now();
  await play.click();
  await expect.poll(()=>page.locator('.pair-stage video').evaluateAll(videos=>videos.every(v=>!(v as HTMLVideoElement).paused)),{intervals:[25]}).toBe(true);
  const first = page.locator('.pair-slot.before video');
  const rate = () => first.evaluate(v=>(v as HTMLVideoElement).playbackRate);
  const defaultRate = await rate();
  expect(defaultRate).toBeLessThanOrEqual(.5);
  if (portrait) {
    await speeds.selectOption('0.25');
    await expect.poll(rate,{intervals:[15]}).toBeCloseTo(defaultRate/2,2);
    await speeds.selectOption('0.5');
  }
  await expect(scrub).toHaveValue('100',{timeout:10000});
  expect(Date.now()-started).toBeGreaterThanOrEqual(2700);
  await expect(play).toBeEnabled();
  for (const video of await page.locator('.pair-stage video').all()) {
    expect(Number(await video.getAttribute('data-seek-count'))).toBeLessThanOrEqual(2);
    expect(await video.evaluate(v=>(v as HTMLVideoElement).paused)).toBe(true);
  }
  await page.getByRole('button',{name:'進階：已有量測或研究 JSON'}).click();
  await page.getByRole('button',{name:'返回影片比較'}).click();
  await expect(scrub).toBeVisible();
  await expect(play).toBeEnabled();
  const result = JSON.parse(await downloadText(page,/^匯出比較 JSON$/));
  expect(result.alignment.method).toBe('auto-squat');
  expect(result.squatSet.selected).toEqual({before:3,after:2});
  expect(result.squatSet.before.repetitions).toHaveLength(3);
  expect(result.squatSet.after.repetitions).toHaveLength(2);
  expect(result.flexionProxyChangeDeg).toBeGreaterThan(10);
  await after.setInputFiles({name:'bad.mp4',mimeType:'video/mp4',buffer:Buffer.from('cannot decode')});
  await expect(scrub).toHaveCount(0);
  await expect(page.getByRole('button',{name:'匯出比較 JSON'})).toHaveCount(0);
  await analyse.click();
  await expect(page.getByRole('alert')).toContainText('後測：');
});
