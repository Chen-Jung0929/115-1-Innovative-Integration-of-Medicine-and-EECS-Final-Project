import { test, expect, type Locator } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { expectAlignedPicture, syntheticPose } from '../e2e/fixtures';
import { chooseActivity, csvRows, downloadText, mockInference, openFold, mockUnstagedFull, projectFull, video } from './browserFixtures';
import { verifyVideoStatus } from './videoStatus';
import { verifySite } from './site';
import { classifyView } from '../src/biomechanics/lateral';
import { wholeVideoView } from '../src/motion/frontalTimeline';
import type { Landmark, Session } from '../src/domain/analysis';

const officialLive = 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/1/pose_landmarker_full.task';
const official = 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_heavy/float16/1/pose_landmarker_heavy.task';
const projectHeavy = /\/models\/pose_landmarker_heavy\.task(?:\?v=64437af8)?$/;

test('@smoke production HTML, bundles, local WASM and mode switch', async ({ page, baseURL }) => {
  await verifySite(page, baseURL!);
  await page.getByRole('button', { name: '即時鏡頭', exact: true }).click();
  await expect(page.getByRole('button', { name: '開啟鏡頭' })).toBeVisible();
  await page.getByRole('button', { name: '上傳影片', exact: true }).click();
  await expect(page.getByLabel('影片檔：')).toBeAttached();
});

test('@smoke synthetic video retries download, renders and exports (mock inference)', async ({ page }) => {
  await page.route(projectHeavy, route => route.fulfill({ status:404 }));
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
  await page.getByRole('button', {name:'已有量測或研究 JSON'}).click();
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
  await mockUnstagedFull(page);
  const side = syntheticPose();
  side[12] = { ...side[12]!, x: .43 };
  side[29] = { ...side[29]!, x: .37, y: .93 };
  side[31] = { ...side[31]!, x: .52, y: .93 };
  const occluded = side.map((point, i) => i === 27 || i === 28 ? { ...point, visibility: 0 } : point);
  for (const [pose, expected] of [[side, '24°'], [syntheticPose(), null], [occluded, 'N/A']] as const) {
    await page.goto('./');
    await mockInference(page, pose);
    await page.getByLabel('影片檔：').setInputFiles(video);
    await chooseActivity(page, 'squat');
    await page.getByRole('button', { name: '開始分析', exact: true }).click();
    await expect(page.getByText('分析完成；', { exact: false })).toBeVisible({ timeout: 25_000 });
    const metric = page.locator('.metric').filter({ has: page.getByRole('heading', { name: '小腿前傾' }) });
    // From the front the row is left out, as on the live page (ADR-174).
    if (expected === null) await expect(metric).toHaveCount(0);
    else await expect(metric.locator('.angle')).toHaveText(expected);
    const csv = await downloadText(page, /^下載 CSV$/);
    expect(csv.split('\n')[0]).not.toMatch(/tibia|shank/i);
  }
});

for (const scenario of ['no-person', 'half-out-and-return', 'two-person'] as const) {
  test(`@smoke video result status: ${scenario}`, async ({ page, browserName }, testInfo) => {
    await verifyVideoStatus(page, browserName, testInfo, scenario);
  });
}

test('@smoke fast video analysis uses Full and saves its 5 Hz rate', async ({ page, browserName }) => {
  await mockUnstagedFull(page);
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
  const poses = JSON.parse(await readFile(resolve('src/test/fixtures/pelvisStudent.v5-full.synthetic.json'), 'utf8')) as { what: string; landmarks: Landmark[] }[];
  return poses.find(pose => pose.what.includes(`${view} standing`))!.landmarks;
}

async function cameraMarkerPose(view: 'Cam0' | 'Cam1') {
  // Centre the portrait pose inside the landscape virtual camera, preserving pixel geometry.
  const ratio = (720 / 1280) / (1280 / 720);
  const pose = (await modelMarkerPose(view)).map(point => ({ ...point, x: .5 + (point.x - .5) * ratio, z: point.z! * ratio }));
  expect(classifyView(pose, 1280, 720)).toBe(view === 'Cam0' ? 'side' : 'oblique');
  return pose;
}

async function expectPainted(canvas: Locator) {
  await expect.poll(() => canvas.evaluate((element: HTMLCanvasElement) =>
    element.getContext('2d')!.getImageData(0, 0, element.width, element.height).data.some((value, index) => index % 4 === 3 && value > 0))).toBe(true);
}

test('@smoke review without a majority view chooses the pelvis drawing per frame in both sizes', async ({ page }) => {
  await mockUnstagedFull(page);
  await page.goto('./');
  // Only change synthetic depth. Keep image-plane landmarks fixed so tracking and the
  // standing posture are identical while each half has a different view (ADR-140).
  const front = await modelMarkerPose('Cam1'), rear = structuredClone(front);
  front[11]!.world![2] = front[12]!.world![2];
  rear[0]!.world![2] = Math.max(rear[7]!.world![2], rear[8]!.world![2]) + .03;
  expect(classifyView(front, 180, 320)).toBe('frontal');
  expect(classifyView(rear, 180, 320)).toBe('oblique');
  await mockInference(page, front, [{ fromMs: 2000, untilMs: 4100, candidates: [rear] }]);
  await page.getByLabel('影片檔：').setInputFiles(resolve('quality/fixtures/compare-portrait-red.mp4'));
  const start = page.getByRole('button', { name: '開始分析', exact: true });
  await expect(start).toBeEnabled();
  await start.press('Enter');
  await expect(page.getByRole('complementary', { name: '分析完成摘要' })).toBeVisible();
  const activity = page.getByLabel('影片動作', { exact: true });
  const closed = page.locator('details:not([open])').filter({ has: activity });
  if (await closed.count()) await closed.locator('summary').first().click();
  await activity.selectOption('sit-to-stand');
  const session: Session = JSON.parse(await downloadText(page, /下載研究 JSON/));
  expect(wholeVideoView(session.samples, 180, 320)).toBeNull();
  const slider = page.getByRole('slider', { name: '已分析取樣', exact: true });
  const markers = page.locator('canvas.pelvis-layer[data-model-source="student"]:visible');
  const check = async (index: number, kind: RegExp) => {
    await slider.fill(String(index));
    await expect(markers).toHaveAttribute('aria-label', kind);
    await expectPainted(markers);
  };
  await check(10, /兩側 ASIS/);
  await page.getByRole('button', { name: '放大檢查（含疊圖）' }).click();
  await check(30, /骨盆前後/);
  await check(10, /兩側 ASIS/);
  await page.keyboard.press('Escape');
  await check(30, /骨盆前後/);
});

test('@smoke desktop video uses Full and draws team markers independently of pelvic angle weights', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await mockUnstagedFull(page);
  await page.route('**/enhancer/weights.bin*', route => route.abort());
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
  await chooseActivity(page, 'squat');
  await expect(marker).toBeVisible();
  await expectPainted(marker);
  // This clip is oblique: posture lines only when asked for (ADR-172).
  await openFold(page, '檢查設定');
  await page.getByRole('switch', { name: '斜角也判斷（僅供參考）' }).check();
  await expectPainted(page.locator('.video-stage:visible canvas.frontal-layer'));
  await page.getByRole('button', { name: '放大檢查（含疊圖）' }).click();
  const enlarged = page.getByRole('dialog', { name: '放大影片檢查' });
  await expectPainted(enlarged.locator('[data-model-source="student"]'));
  await page.keyboard.press('Escape');

  await select.selectOption('sit-to-stand');
  await expectPainted(marker);
  await expectPainted(basic);
  await select.selectOption('push-up');
  // Every movement gets the points, without a development note on the page (ADR-181).
  await expectPainted(marker);
  await expect(page.getByText('還沒驗證', { exact: false })).toHaveCount(0);
  await expectPainted(basic);
  await page.getByRole('switch', { name: '顯示標線', exact: true }).uncheck();
  await expect(marker).toHaveCount(0);
  await expect(basic).toHaveCount(0);

  const session: Session = JSON.parse(await downloadText(page, /下載研究 JSON/));
  expect(session.metadata.model.assetId).toMatch(projectFull);
  expect(session.samplingHz).toBe(10);
});

test('@smoke desktop oblique sit-to-stand draws team markers in both review sizes', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await mockUnstagedFull(page);
  await page.route('**/enhancer/weights.bin*', route => route.abort());
  await page.goto('./');
  await mockInference(page, await modelMarkerPose('Cam1'));
  await page.getByLabel('影片檔：').setInputFiles(resolve('quality/fixtures/compare-portrait-red.mp4'));
  await chooseActivity(page, 'sit-to-stand');
  await page.getByRole('button', { name: '開始分析', exact: true }).click();
  await expect(page.getByRole('complementary', { name: '分析完成摘要' })).toBeVisible();
  const marker = 'canvas.pelvis-layer[data-model-source="student"]';
  await expectPainted(page.locator(marker));
  await expect(page.getByRole('switch', { name: '更多參考線 Beta' })).toHaveCount(0);
  await page.getByRole('button', { name: '放大檢查（含疊圖）' }).click();
  await expectPainted(page.getByRole('dialog', { name: '放大影片檢查' }).locator(marker));
});

test('@smoke desktop live Full draws team markers with a mirrorable reference overlay', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'Uses Chromium’s virtual camera');
  await page.setViewportSize({ width: 1440, height: 900 });
  await mockUnstagedFull(page);
  await page.route('**/enhancer/weights.bin*', route => route.abort());
  await page.goto('./');
  await mockInference(page, await cameraMarkerPose('Cam0'));
  await page.getByRole('button', { name: '即時鏡頭', exact: true }).click();
  await page.getByRole('button', { name: '開啟鏡頭', exact: true }).click();
  await expect(page.getByText('量測中', { exact: true })).toBeVisible({ timeout: 20_000 });
  const stage = page.locator('.video-stage.mirrored:visible');
  await expectPainted(stage.locator('canvas.body-reference-layer'));
  await expectPainted(stage.locator('canvas.pelvis-layer[data-model-source="student"]'));
  // The blue reference lines have their own switch; the body lines stay.
  const standing = page.getByRole('switch', { name: '藍色參考線', exact: true });
  const blue = () => stage.locator('canvas.body-reference-layer').evaluate((c: HTMLCanvasElement) => {
    const d = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data; let n = 0;
    for (let i = 0; i < d.length; i += 4) if (d[i + 3]! > 200 && d[i + 2]! - d[i]! > 100) n++;
    return n;
  });
  await expect(standing).toBeChecked();
  await expect.poll(blue, { timeout: 10_000 }).toBeGreaterThan(200);
  await standing.uncheck();
  await expect.poll(blue).toBe(0);
  await expectPainted(stage.locator('canvas.body-reference-layer'));
  await openFold(page, '更多設定');
  await page.getByRole('switch', { name: '顯示標線', exact: true }).uncheck();
  await expect(stage.locator('canvas.reference-layer')).toHaveCount(0);
  await page.getByRole('button', { name: '停止', exact: true }).click();
  const session: Session = JSON.parse(await downloadText(page, /下載研究 JSON/));
  expect(session.metadata.model.assetId).toMatch(projectFull);
  expect(session.metadata.inputKind).toBe('camera');
});

test('@smoke oblique Full camera retries team markers and keeps them in the annotated recording only', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'Uses Chromium’s virtual camera and video encoder');
  await page.setViewportSize({ width: 1440, height: 900 });
  await mockUnstagedFull(page);
  const models: string[] = [];
  await page.route('**/student/pelvis-student-*.json*', route => {
    models.push(new URL(route.request().url()).pathname.split('/').pop()!);
    return models.length === 1 ? route.fulfill({ status: 503 }) : route.continue();
  });
  await page.goto('./');
  await mockInference(page, await cameraMarkerPose('Cam1'));
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await button('即時鏡頭').click();
  await button('開啟鏡頭').click();
  await expect(page.getByText('量測中', { exact: true })).toBeVisible({ timeout: 20_000 });
  const stage = page.locator('.video-stage.mirrored:visible');
  const markers = stage.locator('.pelvis-layer[data-model-source="student"]');
  const camera = stage.locator('video');
  const track = await camera.evaluateHandle((v: HTMLVideoElement) => (v.srcObject as MediaStream).getVideoTracks()[0]!);
  await expectPainted(stage.locator('canvas.body-reference-layer'));
  await expect(markers).toHaveCount(0);
  await button('重試標線').click();
  await expectPainted(markers);
  // ADR-140/142: Cam1 is a front-oblique view (face toward the camera), so only both ASIS are drawn, no PSIS or C7.
  await page.getByLabel('標線說明').click();
  await expect(page.getByText(/^兩側 ASIS：團隊模型估計的標記點/)).toBeVisible();
  const lines = page.getByRole('switch', { name: '顯示標線', exact: true });
  await openFold(page, '更多設定');
  await lines.uncheck();
  await expect(stage.locator('canvas.reference-layer')).toHaveCount(0);
  await lines.check();
  await expectPainted(markers);
  expect(models).toEqual(['pelvis-student-v5-full.json', 'pelvis-student-v5-full.json']);
  const seconds = () => camera.evaluate((v: HTMLVideoElement) => v.currentTime);
  const start = await seconds();
  await expect.poll(seconds).toBeGreaterThan(start + 1.5);
  expect(await track.evaluate(t => t.readyState)).toBe('live');
  await button('停止').click();
  await expect(button('下載含骨架')).toBeVisible();
  expect(await track.evaluate(t => t.readyState)).toBe('ended');

  // Decode a frame near the end of each actual recording. Chromium's
  // synthetic green camera has no lilac pixels of its own.
  const player = page.getByLabel('這一段的錄影', { exact: true });
  const lilacPixels = () => player.evaluate((v: HTMLVideoElement) => {
    if (v.seeking || v.readyState < 2 || !Number.isFinite(v.duration) || v.duration < 1) return null;
    const at = v.duration - .5;
    if (Math.abs(v.currentTime - at) > .1) { v.currentTime = at; return null; }
    const canvas = document.createElement('canvas');
    canvas.width = 640; canvas.height = 360;
    const context = canvas.getContext('2d')!;
    context.drawImage(v, 0, 0, 640, 360);
    const pixels = context.getImageData(0, 36, 640, 324).data;
    let n = 0;
    for (let i = 0; i < pixels.length; i += 4) {
      const r = pixels[i]!, g = pixels[i + 1]!, b = pixels[i + 2]!;
      if (r > 117 && b > 151 && b - r > 13 && r - g > 5 && b - g > 29) n++;
    }
    return n;
  });
  await expect(button('看含骨架')).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(lilacPixels).toBeGreaterThan(35);
  const annotatedUrl = await player.getAttribute('src');
  await button('看原始畫面').click();
  await expect(player).not.toHaveAttribute('src', annotatedUrl!);
  await expect.poll(lilacPixels).toBe(0);
});

test('@smoke a camera recording keeps team markers on review until an exercise is chosen', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'Uses the Chromium fake camera');
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const model = page.getByLabel('分析模式', { exact: true });
  const activity = page.getByLabel('影片動作', { exact: true });
  const summary = page.getByRole('complementary', { name: '分析完成摘要' });
  const markers = page.locator('.video-review:visible canvas.pelvis-layer[data-model-source="student"]');
  const cues = page.getByRole('heading', { name: /深蹲姿勢/ });
  let heavy = 0;
  await page.route(projectHeavy, route => { heavy++; return route.abort(); });
  await mockUnstagedFull(page);
  await page.goto('./');
  await mockInference(page, await cameraMarkerPose('Cam1'));
  await button('即時鏡頭').click();
  await button('開啟鏡頭').click();
  await expect(page.getByText('量測中', { exact: true })).toBeVisible({ timeout: 20_000 });
  await expectPainted(page.locator('.video-stage:visible canvas.pelvis-layer[data-model-source="student"]'));
  await button('停止').click();
  const review = button('單片分析');
  await expect(review).toBeEnabled({ timeout: 10_000 });
  await review.click();
  await expect(summary).toBeVisible({ timeout: 25_000 });
  await expect(activity).toHaveValue('markers');
  await expect(activity).toBeVisible();
  await expect(cues).toHaveCount(0);
  await expectPainted(markers);
  await expect(markers).toHaveAttribute('aria-label', /兩側 ASIS/);
  const stage = page.locator('.video-review:visible .video-stage');
  const aspect = await stage.locator('video').evaluate((v: HTMLVideoElement) => v.videoWidth / v.videoHeight);
  await expectAlignedPicture(stage, aspect, ['.pelvis-layer']);
  await button('放大檢查（含疊圖）').click();
  await expectPainted(page.getByRole('dialog').locator('canvas.pelvis-layer[data-model-source="student"]'));
  await expectAlignedPicture(stage, aspect, ['.pelvis-layer']);
  await page.keyboard.press('Escape');
  await activity.selectOption('auto');
  await expect(page.locator('#activity-scope')).toHaveText(/看起來是|沒有認出特定動作|段不同動作/);
  await activity.selectOption('squat');
  await expect(cues).toBeVisible();
  await activity.selectOption('sit-to-stand');
  await expect(cues).toHaveCount(0);
  await expectPainted(markers);
  await activity.selectOption('push-up');
  await expectPainted(markers); // Not tied to the exercise (ADR-180).
  await expect(page.getByText('還沒驗證', { exact: false })).toHaveCount(0);
  await expect(cues).toHaveCount(0);
  await activity.selectOption('markers');
  await expectPainted(markers);
  await expect(cues).toHaveCount(0);

  // The next handoff must not carry over a hidden overlay or a different upload's research profile.
  await page.getByRole('switch', { name: '顯示標線', exact: true }).uncheck();
  await expect(markers).toHaveCount(0);
  await model.selectOption('heavy');
  await button('即時鏡頭').click();
  await review.click();
  await expect(summary).toBeVisible({ timeout: 25_000 });
  await expect(model).toHaveValue('standard');
  await expect(activity).toHaveValue('markers');
  await expectPainted(markers);
  expect(heavy).toBe(0);
  // The same filename picked manually is an upload. Its default is still automatic.
  await page.getByLabel('影片檔：').setInputFiles({ name: 'video-live-demo.mp4', mimeType: 'video/mp4', buffer: await readFile(video) });
  await expect(page.getByText(/^video-live-demo\.mp4 · /)).toBeVisible();
  await expect(activity).toHaveValue('auto');
  await expect(activity.locator('option[value="markers"]')).toHaveCount(0);
  await expect(page.getByText('判斷不對？', { exact: true })).toBeVisible();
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
    await mockUnstagedFull(page);
    await page.goto('./');
    await mockInference(page, pose);
    const input = page.getByLabel('影片檔：');
    const selection = page.getByLabel('影片動作', { exact: true });
    const fixture = { name: `${label}-合成.mp4`, mimeType: 'video/mp4', buffer: await readFile(video) };
    await input.setInputFiles(fixture);
    // The exercise is recognised after analysis; 「判斷不對？」 can set it by hand.
    await expect(selection).toHaveValue('auto');
    const scope = page.locator('#activity-scope');
    await expect(scope).toHaveText('分析後會自動辨識動作。');
    if (activity !== 'squat') {
      await chooseActivity(page, activity);
      await expect(scope).toHaveText(activity === 'sit-to-stand' ? '已改為坐到站（整支影片）。顯示骨架、膝、髖角度與骨盆估計點。' : '已改為伏地挺身（整支影片）。顯示骨架、膝、髖角度與這個動作的角度。');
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
    // Offered for squats only, with the check lines.
    const lines = page.getByRole('switch', { name: '更多參考線 Beta' });
    const chart = page.getByLabel('曲線指標');
    const expectBasicReview = async (curve = 'knee') => {
      await expect(posture).toHaveCount(0);
      await expect(lines).toHaveCount(0);
      await expect(stage.locator('.frontal-layer')).toHaveCount(0);
      await expect(page.locator('.cue-lines')).toHaveCount(0);
      // The colour key names the body lines, so it stays while they are drawn (ADR-172).
      await expect(page.locator('.line-legend')).toBeVisible();
      await expect(chart.locator('option')).toHaveText(['膝彎曲', '膝彎曲（3D 估計）', '髖彎曲', '髖彎曲（3D 估計）', ...(activity === 'push-up' ? [] : ['膝對腳尖線'])]);
      await expect(chart).toHaveValue(curve);
    };
    await expectBasicReview();

    if (activity === 'squat') {
      // Enable the checks on the completed analysis, then ensure the old chart cannot leak into a basic review.
      await chooseActivity(page, 'squat');
      await expect(scope).toContainText('姿勢提示');
      await expect(posture).toBeVisible();
      await expect(lines).toBeChecked();
      await expect(stage.locator('.status-pill')).toBeVisible();
      await expect(stage.locator('.frontal-layer')).toBeVisible();
      await expect.poll(() => stage.locator('.frontal-layer').evaluate((canvas: HTMLCanvasElement) =>
        canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data.some((value, index) =>
          index % 4 === 3 && value > 0))).toBe(true);
      await chart.selectOption('hip');
      await expect(chart).toHaveValue('hip');
      await selection.selectOption('sit-to-stand');
      // The hip curve is offered for every movement, so the choice stays (ADR-180).
      await expectBasicReview('hip');
      await expect(page.getByRole('button', { name: '重新分析' })).toBeEnabled();
      await selection.selectOption('squat');
      await expect(posture).toBeVisible();
      await input.setInputFiles({ ...fixture, name: '換片-合成.mp4' });
      await expect(selection).toHaveValue('auto');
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
      await mockUnstagedFull(page);
      await page.goto('./');
      await mockInference(page);
      const open = page.getByRole('button', { name: '放大檢查（含疊圖）' });
      await expect(open).toHaveCount(0);
      await page.getByLabel('影片檔：').setInputFiles(video);
      await chooseActivity(page, 'squat');
      const start = page.getByRole('button', { name: '開始分析', exact: true });
      await expect(start).toBeEnabled();
      await start.press('Enter');
      await expect(page.getByText('分析完成；', { exact: false })).toBeVisible({ timeout: 25_000 });

      const stage = page.locator('.video-stage:visible');
      const picture = stage.locator('video');
      const media = (await picture.elementHandle())!;
      const currentTime = () => media.evaluate(node => (node as HTMLVideoElement).currentTime);
      const verifyLayers = async () => {
        await expectAlignedPicture(stage, 320 / 180, ['.frontal-layer']);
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
      await expect(picture).toHaveAttribute('playsinline', '');
      // Some desktop Firefox versions preserve the HTML attribute without exposing a JS property.
      if (await picture.evaluate(node => 'playsInline' in node)) {
        await expect(picture).toHaveJSProperty('playsInline', true);
      } else {
        expect(browserName).toBe('firefox');
      }
      await verifyLayers();
      expect(await dialog.evaluate(node => node.scrollWidth)).toBe(profile.viewport.width);

      const next = dialog.getByRole('button', { name: '下一格' });
      await activate(next);
      await expect(scrub).toHaveValue('5');
      await expect.poll(currentTime).toBeCloseTo(0.5, 2);
      await verifyLayers();
      await activate(dialog.getByRole('button', { name: '上一格' }));
      await expect.poll(currentTime).toBeCloseTo(0.4, 2);
      await scrub.fill('6');
      await expect.poll(currentTime).toBeCloseTo(0.6, 2);
      await verifyLayers();

      await dialog.getByRole('slider', { name: '影片時間（秒）' }).fill('0.1');
      await expect.poll(currentTime).toBeCloseTo(0.1, 2);
      await activate(dialog.getByRole('button', { name: '播放影片' }));
      const pause = dialog.getByRole('button', { name: '暫停影片' });
      await expect(pause).toBeVisible();
      expect(await picture.evaluate(node => node instanceof HTMLVideoElement && !node.paused && !document.fullscreenElement)).toBe(true);
      await verifyLayers();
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
  await mockUnstagedFull(page);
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
  await page.goto('./');
  // A corrupt public model is now rejected before entering the SDK. Exercise the SDK itself with a local file.
  await openFold(page, '辨識模型設定');
  await page.getByLabel('本機 .task 模型').setInputFiles({ name:'invalid.task', mimeType:'application/octet-stream', buffer:Buffer.from('invalid model') });
  await page.getByLabel('影片檔：').setInputFiles(video);
  const wasm = page.waitForResponse(r =>
    r.url().startsWith(new URL('mediapipe/wasm/', baseURL).href) && r.url().endsWith('.wasm') && r.ok());
  await page.getByRole('button', { name: '開始分析', exact: true }).click();
  await wasm;
  await expect(page.getByRole('alert')).toHaveText('模型載入失敗，請確認網路後重試');
  await expect(page.getByRole('button', { name: '重試分析' })).toBeEnabled();
});

test('@smoke single Heavy starts the runtime alongside the pending model and can cancel both', async ({ page }) => {
  let release: (() => void) | undefined;
  const pending = new Promise<void>(resolve => { release = resolve; });
  const requested: string[] = [];
  await page.route(/\/(?:models\/pose_landmarker_heavy\.task(?:\?v=64437af8)?|mediapipe\/wasm\/[^/]+\.wasm)$/, async route => {
    requested.push(projectHeavy.test(route.request().url()) ? 'model' : 'wasm');
    await pending;
    await route.abort();
  });
  try {
    await page.goto('./');
    test.skip(!await page.evaluate(() => 'VideoDecoder' in window && 'OffscreenCanvas' in window &&
      'VideoFrame' in window && 'Worker' in window &&
      ((navigator as Navigator & {deviceMemory?:number}).deviceMemory ?? 4) >= 4), 'Needs background decoding');
    await page.getByLabel('影片檔：').setInputFiles(video);
    await page.getByLabel('分析模式', { exact: true }).selectOption('heavy');
    const start = page.getByRole('button', { name:'開始分析', exact:true });
    await expect(start).toBeEnabled();
    expect(requested).toEqual([]);
    await start.click();
    await expect.poll(() => [...requested].sort()).toEqual(['model', 'wasm']);
    await page.getByRole('button', { name:'取消分析', exact:true }).click();
    await expect(start).toBeEnabled();
    await expect(page.getByText(/已取消分析/)).toBeVisible();
    await expect(page.getByRole('button', { name:/下載研究 JSON/ })).toHaveCount(0);
  } finally { release?.(); }
});

for (const pair of [true, false]) test(`@smoke opt-in Heavy preload survives switching to camera and joins ${pair ? 'comparison' : 'single analysis'}`, async ({ page }) => {
  let requests = 0, officialRequests = 0, release!: () => void;
  const pending = new Promise<void>(resolve => { release = resolve; });
  await page.route(projectHeavy, async route => {
    const attempt = ++requests;
    if (attempt === 2) return route.fulfill({status:403});
    await pending;
    if (attempt === 1) return route.abort();
    return route.fulfill({status:404});
  });
  await page.route(official, route => { officialRequests++; return route.fulfill({body:'synthetic-model'}); });
  const button = (name: string) => page.getByRole('button', {name, exact:true});
  try {
    await page.goto('./');
    await mockInference(page);
    await button('前後測比較').click();
    await expect(button('預載 Heavy')).toBeVisible();
    expect(requests).toBe(0);
    await button('預載 Heavy').click();
    await expect.poll(() => requests).toBe(1);
    await button('取消預載').click();
    await button('預載 Heavy').click();
    await expect(page.getByText('Heavy 預載失敗', {exact:true})).toBeVisible();
    expect(officialRequests).toBe(0);
    await button('重試預載').click();
    await expect.poll(() => requests).toBe(3);
    await button('錄製前測').click();
    await expect(button('開啟鏡頭')).toBeEnabled();
    await button('前後測比較').click();
    await expect(button('取消預載')).toBeEnabled();
    if (pair) {
      await page.getByLabel('前測影片',{exact:true}).setInputFiles(video);
      await page.getByLabel('後測影片',{exact:true}).setInputFiles(resolve('quality/fixtures/compare-blue.mp4'));
      await button('分析並比較').click();
    } else {
      await button('上傳影片').click();
      await page.getByLabel('影片檔：').setInputFiles(video);
      await page.getByLabel('分析模式', {exact:true}).selectOption('heavy');
      await button('開始分析').click();
    }
    await expect(page.getByRole('region',{name:'分析時間'})).toContainText('正在預載 Heavy');
    await expect(button('取消預載')).toHaveCount(0);
    release();
    if (pair) {
      await expect(button('重新分析')).toBeVisible({timeout:30_000});
      await expect(button('匯出比較 JSON')).toHaveCount(0); // Constant poses cannot form a squat.
      await expect(button('重錄後測')).toHaveCount(0);
      const previews = page.locator('.pair-stage video');
      const sources = await previews.evaluateAll(nodes => nodes.map(node => node.getAttribute('src')));
      await button('重錄前測').click();
      await expect(page.getByRole('heading', {name:/即時鏡頭.*錄製前測/})).toBeVisible();
      await expect(button('開啟鏡頭')).toBeEnabled();
      await button('前後測比較').click();
      await expect(button('重錄前測')).toBeVisible();
      expect(await previews.evaluateAll(nodes => nodes.map(node => node.getAttribute('src')))).toEqual(sources);
      await expect(button('匯出比較 JSON')).toHaveCount(0);
      await button('清除前測影片').click();
    } else {
      await expect(page.getByText('分析完成；', {exact:false})).toBeVisible({timeout:25_000});
      await button('前後測比較').click();
    }
    await expect(page.getByText('Heavy 已載入', {exact:true})).toBeVisible();
    expect(requests).toBe(3);
    expect(officialRequests).toBe(1);
  } finally { release(); }
});

test('@smoke Heavy with cache unavailable downloads once per page and works again after reload', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'caches', {
      configurable:true, get() { throw new DOMException('Storage unavailable', 'SecurityError'); },
    });
  });
  let requests = 0;
  await page.route(projectHeavy, route => route.fulfill({ status:404 }));
  await page.route(official, route => { requests++; return route.fulfill({body:'synthetic-model'}); });
  const button = (name: string) => page.getByRole('button', {name, exact:true});
  await page.goto('./');
  for (const run of [1, 2]) {
    if (run === 2) await page.reload();
    await mockInference(page);
    await button('前後測比較').click();
    await expect(button('預載 Heavy')).toBeEnabled();
    expect(requests).toBe(run - 1);
    await button('預載 Heavy').click();
    await expect(page.getByText('Heavy 已載入', {exact:true})).toBeVisible();
    await button('上傳影片').click();
    await page.getByLabel('影片檔：').setInputFiles(video);
    await page.getByLabel('分析模式', {exact:true}).selectOption('heavy');
    await button('開始分析').click();
    await expect(page.getByText('分析完成；', {exact:false})).toBeVisible({timeout:25_000});
    expect(requests).toBe(run);
  }
});

test('@official real Google Heavy download and MediaPipe inference on synthetic MP4', async ({ page }) => {
  test.setTimeout(240_000);
  await page.route(projectHeavy, route => route.fulfill({ status:404 }));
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
  await expect(page.getByRole('complementary', { name: '分析完成摘要' })).toContainText('沒有量到膝蓋角度（0／10 格）');
  const knees = csvRows(await downloadText(page, /^下載 CSV$/)).filter(row => row.joint === 'knee');
  expect(knees).toHaveLength(20);
  expect(knees.every(row => row.valid === 'false' && row.raw_angle_deg === '')).toBe(true);
  if (await page.evaluate(() => 'VideoDecoder' in window && 'OffscreenCanvas' in window &&
    ((navigator as Navigator & {deviceMemory?:number}).deviceMemory ?? 4) >= 4)) {
    expect(session.run?.samplingPolicy).toBe('nearest-pts-half-period-v1');
    expect(session.samples.every(s => s.decode.method === 'webcodecs' && s.decode.timeBasis === 'presentation')).toBe(true);
    expect(knees.every(row => row.decode_method === 'webcodecs')).toBe(true);
  }
  const cache = 'joint-motion-pose-heavy-' + session.metadata.model.assetSha256;
  await expect.poll(() => page.evaluate(async ({cache, official}) => {
    const entries = await (await caches.open(cache)).keys();
    return entries.length === 1 && entries[0]?.url === official;
  }, {cache, official})).toBe(true);
  let retries = 0;
  await page.route(official, route => { retries++; return route.abort(); });
  await page.reload();
  await page.getByLabel('影片檔：').setInputFiles(video);
  await page.getByLabel('分析模式', { exact: true }).selectOption('heavy');
  await page.getByRole('button', { name:'開始分析', exact:true }).click();
  await expect(page.getByText('分析完成；', {exact:false})).toBeVisible({ timeout:40_000 });
  const rerun: Session = JSON.parse(await downloadText(page, /下載研究 JSON/));
  expect(retries).toBe(0);
  expect(rerun.metadata.model).toEqual(session.metadata.model);
  expect(rerun.metadata.sessionId).not.toBe(session.metadata.sessionId);
  expect(rerun.samples).toHaveLength(10);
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
  await page.getByRole('button', {name:'已有量測或研究 JSON'}).click();
  await page.getByLabel('比較時間軸').selectOption('auto-squat');
  await page.getByLabel('前測研究 JSON').setInputFiles(file('pre',500,100,0));
  await page.getByLabel('後測研究 JSON').setInputFiles(file('post',2200,200,10));
  await expect(page.getByText('前測自動辨識：', {exact:false})).toBeVisible();
  await expect(page.getByLabel('前測起點（秒）')).toHaveCount(0);
  const result = JSON.parse(await downloadText(page, /^匯出比較 JSON$/));
  expect(result.alignment).toMatchObject({method:'auto-squat',detector:{version:'squat-knee-reps-v5'},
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
  await page.route(projectHeavy, route => route.fulfill({ status:404 }));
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
  await page.getByRole('button',{name:'蹲底對齊',exact:true}).click();
  await expect(scrub).toHaveValue('50');
  // The slider moves immediately. Compare the video times only once both
  // decoders confirm the requested frame, including on fast WebKit runs.
  const play = page.getByRole('button',{name:'播放對照',exact:true});
  await expect(play).toBeEnabled();
  await expect(page.getByText(/原片 .* 秒/)).toHaveCount(0);
  await page.getByLabel('標線說明').click();
  await expect(page.getByText('肩線、髖關節連線、身體中線',{exact:true})).toBeVisible();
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
  expect(atBottom.alignment.event.name).toBe('蹲底對齊');
  await expect(page.getByRole('img',{name:/前測與後測角度曲線/}).getByText('蹲底對齊',{exact:true})).toBeVisible();
  async function checkPausedSample(phase: number) {
    for (const [role, name] of [['before', '前測'], ['after', '後測']] as const) {
      const sample = atBottom[role].samples.find((s: { alignedTime: number }) => s.alignedTime === phase);
      const output = page.getByLabel(`${name}目前取樣角度`);
      await expect(output).toHaveText(`${Math.round(sample.valueDeg)}°`);
      await expect(output).toHaveAttribute('title', `來源取樣 ${(sample.sourceTimeMs / 1000).toFixed(3)} 秒`);
    }
  }
  await checkPausedSample(50);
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
  const lines = page.getByRole('switch',{name:'顯示標線'});
  await lines.uncheck();
  await expect(stage.locator('canvas.frontal-layer')).toHaveCount(0);
  await expect(stage.locator('canvas.overlay')).toBeVisible();
  await lines.check();
  // Reproduce a delayed presentation from the previous position on both videos.
  // currentTime is already at the new position when the stale callback arrives.
  await page.locator('.pair-stage video').evaluateAll(nodes => {
    for (const node of nodes) {
      const video = node as HTMLVideoElement;
      const previous = video.currentTime;
      const original = video.requestVideoFrameCallback.bind(video);
      video.requestVideoFrameCallback = callback => original((now, data) => {
        video.requestVideoFrameCallback = original;
        callback(now, { ...data, mediaTime: previous });
      });
    }
  });
  const reading = page.getByLabel('前測目前取樣角度');
  await reading.evaluate(node => {
    const observer = new MutationObserver(() => {
      if (node.hasAttribute('title')) return;
      node.dataset.pendingOverlays = String(document.querySelectorAll('.pair-stage canvas').length);
      observer.disconnect();
    });
    observer.observe(node, {attributes:true, attributeFilter:['title']});
  });
  await page.getByRole('button',{name:'開始下蹲',exact:true}).click();
  await expect(scrub).toHaveValue('0');
  await expect(reading).toHaveAttribute('data-pending-overlays','0');
  await checkPausedSample(0);
  await expect(play).toBeEnabled();
  await page.evaluate(() => {
    document.querySelectorAll<HTMLVideoElement>('.pair-stage video').forEach(v => {
      v.dataset.seekCount = '0';
      v.addEventListener('seeking',()=>{v.dataset.seekCount=String(Number(v.dataset.seekCount)+1);});
    });
  });
  const speeds = page.getByRole('combobox',{name:'播放速度'});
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
  await page.getByRole('button',{name:'已有量測或研究 JSON'}).click();
  await page.getByRole('button',{name:'返回影片比較'}).click();
  await expect(scrub).toBeVisible();
  await expect(play).toBeEnabled();
  const result = JSON.parse(await downloadText(page,/^匯出比較 JSON$/));
  expect(result.alignment.method).toBe('auto-squat');
  expect(result.squatSet.selected).toEqual({before:3,after:2});
  expect(result.squatSet.before.repetitions).toHaveLength(3);
  expect(result.squatSet.after.repetitions).toHaveLength(2);
  expect(result.flexionProxyChangeDeg).toBeGreaterThan(10);
  const original = await page.getByLabel('前測影片預覽', { exact: true }).getAttribute('src');
  await page.getByRole('button', { name: '清除後測影片' }).click();
  await expect(page.getByLabel('前測影片預覽', { exact: true })).toHaveAttribute('src', original!);
  await expect(analyse).toBeDisabled();
  await expect(scrub).toHaveCount(0);
  await expect(page.getByRole('button', { name: /匯出比較/ })).toHaveCount(0);
  await expect(page.getByRole('region', { name: '這兩次差在哪裡' })).toHaveCount(0);
  await after.setInputFiles({name:'bad.mp4',mimeType:'video/mp4',buffer:Buffer.from('cannot decode')});
  await expect(scrub).toHaveCount(0);
  await expect(page.getByRole('button',{name:'匯出比較 JSON'})).toHaveCount(0);
  await analyse.click();
  await expect(page.getByRole('alert')).toContainText('後測：');
  if (!portrait) {
    // An invalid replacement must not discard the unchanged baseline or expose a stale report.
    await after.setInputFiles(fixture('blue'));
    await analyse.click();
    await expect(scrub).toBeVisible({timeout:30_000});
    await expect(page.getByText(/沿用前測量測/)).toBeVisible();
    const replaced = JSON.parse(await downloadText(page,/^匯出比較 JSON$/));
    expect(replaced.before.source.sessionId).toBe(result.before.source.sessionId);
    expect(replaced.after.source.sessionId).not.toBe(result.after.source.sessionId);
    await page.getByRole('button',{name:'重新分析',exact:true}).click();
    await expect(scrub).toBeVisible({timeout:30_000});
    await expect(page.getByText(/沿用前測量測/)).toHaveCount(0);
    const fresh = JSON.parse(await downloadText(page,/^匯出比較 JSON$/));
    for (const role of ['before','after']) expect(fresh[role].source.sessionId).not.toBe(replaced[role].source.sessionId);
  }
});

test('file buttons stay on one line on phones @smoke', async ({ page }) => {
  await page.goto('');
  await page.getByRole('button', { name: '前後測比較', exact: true }).click();
  // A loaded clip adds 清除 to the row, which squeezed the button most.
  await page.getByLabel('前測影片', { exact: true }).setInputFiles(video);
  await expect(page.getByRole('button', { name: '清除前測影片' })).toBeVisible();
  for (const width of [320, 344, 360, 375, 390, 430]) {
    await page.setViewportSize({ width, height: 800 });
    for (const button of await page.locator('.pair-sources .file-btn').all()) {
      expect((await button.boundingBox())!.height, `${width}px`).toBeLessThan(50);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${width}px`).toBe(true);
  }
});
