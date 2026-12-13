import { test, expect, type Locator, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { expectAlignedPicture, syntheticPose } from '../e2e/fixtures';
import { verifySite } from './site';

const officialLive = 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/1/pose_landmarker_full.task';
const official = 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_heavy/float16/1/pose_landmarker_heavy.task';
// Generated with makeSyntheticVideo in e2e/fixtures.ts. Contains only two colour bars.
const video = resolve('quality/fixtures/color-bars.mp4');

// Patch only the SDK factory in this browser context. All production application code,
// including asset resolution, HTTP, retry, hashing and exports, runs normally.
async function mockInference(page: Page, pose = syntheticPose()) {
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
  }, { url, pose });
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
  await page.route(official, route => route.fulfill({ body: 'synthetic-model' }));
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
    await page.route(official, route => route.fulfill({ body: 'synthetic-model' }));
    await page.goto('./');
    await mockInference(page, pose);
    const input = page.getByLabel('影片檔：');
    const selection = page.getByLabel('影片動作', { exact: true });
    const fixture = { name: `${label}-合成.mp4`, mimeType: 'video/mp4', buffer: await readFile(video) };
    await input.setInputFiles(fixture);
    await expect(selection).toHaveValue('unspecified');
    const scope = page.locator('#activity-scope');
    await expect(scope).toContainText('目前提供骨架與基本膝角供觀察');
    if (activity !== 'squat') {
      await selection.selectOption(activity);
      await expect(scope).toContainText(`「${label}」目前提供骨架與基本膝角供觀察，尚無專用姿勢評估`);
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
      await expect(scope).toContainText('深蹲支援姿勢指標');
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
      await page.route(official, route => route.fulfill({ body: 'synthetic-model' }));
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
  expect(result.alignment).toMatchObject({method:'auto-squat',detector:{version:'squat-knee-reps-v2'},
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
      detectForVideo(canvas:HTMLCanvasElement,timeMs:number) {
        const pixel = canvas.getContext('2d')!.getImageData(0,0,1,1).data;
        const after = pixel[2]! > pixel[0]!;
        const relative = timeMs - (after ? 500 : 350);
        const t = (relative % (after ? 1450 : 1100)) / (after ? 540 : 400);
        const inSet = relative >= 0 && relative < (after ? 2900 : 3300);
        const bend = (inSet ? Math.max(0,Math.min(t,1,2.15-t)) : 0) * (after ? .10 : .075);
        const frame = pose.map(p=>({...p}));
        frame[25]!.x = .4 + bend;
        frame[26]!.x = .6 + bend;
        if (portrait) for (const p of frame) p.x = Math.max(.03,Math.min(.97,.5+(p.x-.5)*(320/180)**2));
        return {landmarks:[frame]};
      }, close() {},
    })});
  },{url,pose:syntheticPose(),portrait});
  await page.getByRole('button',{name:'前後測比較',exact:true}).click();
  const before = page.getByLabel('前測影片',{exact:true}), after = page.getByLabel('後測影片',{exact:true});
  const analyse = page.getByRole('button',{name:'分析並比較',exact:true});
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
  await page.getByRole('button',{name:'放大對照',exact:true}).click();
  const enlarged = page.getByRole('dialog',{name:'放大對照'});
  await expect(enlarged).toBeVisible();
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
