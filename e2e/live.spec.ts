import { syntheticPose } from './fixtures';
import { test, expect } from '@playwright/test';
import { statSync } from 'node:fs';
// Chromium's built-in fake camera (synthetic test pattern, no person or face). Pose output is a
// synthetic adapter, so this checks wiring only, not MediaPipe accuracy on real people.
test.use({ permissions: ['camera'], launchOptions: { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'], ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}) } });
test('live camera starts hands-free, ends a segment on a second person, restarts by itself, and exports', async ({ page }) => {
  await page.route('**/src/pose/mediapipe.ts', route => route.fulfill({ contentType: 'application/javascript', body: `
    export const MODEL_URL='https://example.invalid/synthetic';
    export const LIVE_MODEL_URL='https://example.invalid/synthetic-live';
    export const MODEL_VERSION='synthetic-adapter-test';
    export const MODEL_LOAD_ERROR='模型載入失敗，請確認網路後重試';
    export const hasBuiltInHeavy=()=>false;
    export async function modelBytes(){return {bytes:new Uint8Array(),hash:'synthetic',id:'synthetic'};}
    export async function createPoseEngine(){let previous=-1;return {close(){},detect(canvas,time){
      if(time<=previous)throw new Error('non-monotonic timestamp');previous=time;
      const pose=${JSON.stringify(syntheticPose())};
      const crowd=window.__crowd===true;return crowd?[pose,pose.map(p=>({...p,x:p.x-.3}))]:[pose];
    }};}` }));
  await page.goto('/');
  await page.getByRole('button', { name: '即時鏡頭', exact: true }).click();
  await page.getByRole('button', { name: '開啟鏡頭', exact: true }).click();
  await expect(page.getByText(/站好不動|保持不動/)).toBeVisible({ timeout: 15000 });
  await expect(page.getByText('量測中', { exact: true })).toBeVisible({ timeout: 15000 });
  await expect(page.locator('.measurements .angle').first()).toHaveText(/°$/);
  // The skeleton canvas must lie exactly on the camera picture (no letterboxing), or it drifts off the person.
  const boxes = await page.locator('.video-stage:visible').evaluate(stage => [stage.querySelector('video')!, stage.querySelector('canvas.overlay')!].map(e => { const r = e.getBoundingClientRect(); return [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)]; }));
  expect(boxes[1]).toEqual(boxes[0]);
  expect(await page.locator('.video-stage:visible video').evaluate((v: HTMLVideoElement) => { const r = v.getBoundingClientRect(); return Math.abs(r.width / r.height - v.videoWidth / v.videoHeight) < 0.01; })).toBe(true);
  await page.evaluate(() => { (window as unknown as { __crowd: boolean }).__crowd = true; });
  await expect(page.getByText('畫面有其他人，這一段已結束並保存在下方。站回畫面中不動，會自動開始新的一段。')).toBeVisible();
  await expect(page.getByText('畫面中不只一人，請只留下受測者，才會開始量測。')).toBeVisible();
  await expect(page.getByText(/這一段共 \d+ 個取樣/)).toBeVisible(); // locked segment saved, never unlocked
  await page.evaluate(() => { (window as unknown as { __crowd: boolean }).__crowd = false; });
  await expect(page.getByText('量測中', { exact: true })).toBeVisible({ timeout: 10000 }); // new segment starts hands-free
  await page.waitForTimeout(1500); // let this segment record at least a second of video
  await page.getByRole('button', { name: '停止', exact: true }).click();
  await expect(page.getByLabel('選擇量測段')).toBeVisible();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: '下載 CSV', exact: true }).click();
  expect((await download).suggestedFilename()).toMatch(/^knee-live-.*\.csv$/);
  // One recording from opening to closing the camera, on this device only: raw picture and a skeleton copy.
  await expect(page.getByText(/開始 · \d+ 秒/)).toBeVisible({ timeout: 10000 });
  for (const [name, pattern] of [['下載原片', /^video-live-[0-9T-]+Z\.(webm|mp4)$/], ['下載含骨架', /^video-live-.*-skeleton\.(webm|mp4)$/]] as const) {
    const button = page.getByRole('button', { name, exact: true });
    await expect(button).toBeVisible({ timeout: 10000 });
    const video = page.waitForEvent('download');
    await button.click();
    const file = await video;
    expect(file.suggestedFilename()).toMatch(pattern);
    const size = statSync(await file.path()).size;
    if (process.env.SAVE_VIDEOS) await file.saveAs(process.env.SAVE_VIDEOS + '/' + file.suggestedFilename());
    expect(size).toBeGreaterThan(1000);
  }
  // In-page playback of the recording, then the same full analysis view as an uploaded video.
  await expect(page.getByLabel('這一段的錄影')).toBeVisible();
  // Both segments live in the same camera recording; the later one starts later in it.
  const offset = async () => Number((await page.getByText(/已跳到這一段開始的位置/).textContent())!.match(/第 ([\d.]+) 秒/)![1]);
  const latestOffset = await offset();
  expect(latestOffset).toBeGreaterThan(0.5);
  const at = () => page.getByLabel('這一段的錄影').evaluate((v: HTMLVideoElement) => v.currentTime);
  await expect.poll(at).toBeCloseTo(latestOffset, 0);
  await page.getByLabel('選擇量測段').selectOption({ index: 1 });
  const earlierOffset = await offset();
  expect(earlierOffset).toBeLessThan(latestOffset);
  await expect.poll(at).toBeCloseTo(earlierOffset, 0); // the shared video really moved, not only the caption
  await page.getByLabel('選擇量測段').selectOption({ index: 0 });
  await page.getByRole('button', { name: '看原始畫面', exact: true }).click();
  await expect(page.getByRole('button', { name: '看原始畫面', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: '單片分析', exact: true }).click();
  await expect(page.getByText('影片檔：MP4、MOV、M4V、WebM，10 分鐘、500 MB 以內')).toBeVisible();
  await expect(page.getByText(/^video-live-.*\.mp4 · /)).toBeVisible({ timeout: 15000 });
  await expect(page.getByRole('status').filter({ hasText: /分析完成/ })).toBeVisible({ timeout: 60000 });
  await expect(page.getByRole('complementary', { name: '分析完成摘要' })).toBeVisible();
  await expect(page.getByLabel('影片動作', { exact: true })).toHaveValue('markers');
  await expect(page.getByRole('switch', { name: '參考線', exact: true })).toBeChecked();
  await expect(page.getByRole('heading', { name: /深蹲姿勢/ })).toHaveCount(0);
  // Saved live segments survive the trip to the upload view.
  await page.getByRole('button', { name: '即時鏡頭', exact: true }).click();
  await expect(page.getByLabel('選擇量測段')).toBeVisible();
  await expect(page.getByRole('button', { name: '下載原片', exact: true })).toBeVisible();
  // Leaving the camera page in the middle of a segment saves that segment instead of dropping it.
  const before = await page.getByLabel('選擇量測段').locator('option').count();
  const beforeVideo = page.getByLabel('前測本頁錄影');
  const afterVideo = page.getByLabel('後測本頁錄影');
  await page.getByRole('button', { name: '前後測比較' }).click();
  await expect(beforeVideo.locator('option[value]:not([value=""])')).toHaveCount(1);
  const firstRecording = (await beforeVideo.locator('option').last().getAttribute('value'))!;
  await beforeVideo.selectOption(firstRecording);
  await expect(page.getByRole('button', { name: '分析並比較' })).toBeDisabled();
  await page.getByRole('button', { name: '即時鏡頭', exact: true }).click();
  await page.getByRole('button', { name: '開啟鏡頭', exact: true }).click();
  await expect(page.getByText('量測中', { exact: true })).toBeVisible({ timeout: 15000 });
  await page.waitForTimeout(1500);
  await page.getByRole('button', { name: '前後測比較' }).click();
  // The first selection survives the second trip to the camera. The second video can finish writing after navigation.
  await expect(beforeVideo).toHaveValue(firstRecording);
  await expect(afterVideo.locator('option[value]:not([value=""])')).toHaveCount(2, { timeout: 10000 });
  await expect(afterVideo.locator('option').last()).toBeDisabled();
  await afterVideo.selectOption({ index: 1 });
  for (const role of ['前測', '後測']) {
    const preview = page.getByLabel(`${role}影片預覽`);
    await expect(preview).toHaveAttribute('src', /^blob:/);
    await expect.poll(() => preview.evaluate((v: HTMLVideoElement) => v.videoWidth)).toBeGreaterThan(0);
  }
  await page.getByRole('button', { name: '分析並比較' }).click();
  // The fake camera's stub returns a standing pose, so no squat is expected. Both recordings must decode and analyze before this result.
  await expect(page.getByRole('alert')).toContainText('無法自動比較', { timeout: 60000 });
  await expect(page.getByText(/本次處理兩支影片共用時/)).toBeVisible();
  await page.getByRole('button', { name: '即時鏡頭', exact: true }).click();
  await expect(page.getByLabel('選擇量測段').locator('option')).toHaveCount(before + 1);
  await expect(page.getByRole('button', { name: '下載含骨架', exact: true })).toHaveCount(2, { timeout: 10000 }); // a second recording, finished after the remount
  await page.getByRole('button', { name: '前後測比較' }).click();
  await page.getByRole('button', {name:'已有量測或研究 JSON'}).click();
  const beforeSource = page.getByLabel('前測本頁量測');
  const cameras = beforeSource.locator('option').filter({ hasText: '鏡頭片段' });
  expect(await cameras.count()).toBeGreaterThanOrEqual(2);
  await beforeSource.selectOption((await cameras.nth(0).getAttribute('value'))!);
  await page.getByLabel('後測本頁量測').selectOption((await cameras.nth(1).getAttribute('value'))!);
  await expect(page.getByRole('heading', { name: '區間統計' })).toBeVisible();
  await page.getByLabel('比較角度').selectOption('hip');
  await expect(page.getByRole('alert')).toContainText('兩份資料都必須有選定關節');
});

test('camera downloads only on start and retries a failed model request', async ({ page }) => {
  let requests = 0;
  await page.route('https://storage.googleapis.com/**', route => { requests++; return route.abort(); });
  await page.goto('/');
  await page.getByRole('button', { name: '即時鏡頭', exact: true }).click();
  expect(requests).toBe(0);
  await page.getByRole('button', { name: '開啟鏡頭' }).click();
  await expect(page.getByRole('alert')).toHaveText('模型載入失敗，請確認網路後重試');
  await page.getByRole('button', { name: '重試開啟鏡頭' }).click();
  await expect(page.getByRole('alert')).toHaveText('模型載入失敗，請確認網路後重試');
  expect(requests).toBe(2);
});

test('cancelling engine startup keeps the camera off and a late engine cannot replace a retry', async ({ page }) => {
  let release!: () => void;
  const pending = new Promise<void>(resolve => { release = resolve; });
  let wasmRequests = 0;
  await page.route('**/mediapipe/wasm/*.wasm', async route => {
    if (++wasmRequests === 1) await pending;
    await route.continue();
  });
  await page.route('**/src/pose/mediapipe.ts', route => route.fulfill({ contentType: 'application/javascript', body: `
    export const MODEL_URL='https://example.invalid/synthetic', LIVE_MODEL_URL=MODEL_URL;
    export const MODEL_VERSION='synthetic', MODEL_LOAD_ERROR='模型載入失敗，請確認網路後重試';
    export const hasBuiltInHeavy=()=>false;
    export async function modelBytes(){return {bytes:new Uint8Array([1]),hash:'synthetic',id:'synthetic'};}
    let attempts=0;
    export async function createPoseEngine(){
      const n=++attempts;
      if(n===1)await new Promise(resolve=>window.addEventListener('release-engine',resolve,{once:true}));
      return {close(){document.body.dataset.closedEngine=String(n);},detect(){return [];}};
    }` }));
  await page.goto('/');
  const opens = await page.evaluateHandle(() => {
    const counter = { calls: 0 };
    const devices = navigator.mediaDevices;
    const open = devices.getUserMedia.bind(devices);
    devices.getUserMedia = constraints => { counter.calls++; return open(constraints); };
    return counter;
  });
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await button('即時鏡頭').click();
  // First cancel before the SDK arrives. This must not consume a graph or open a device.
  try {
    await button('開啟鏡頭').click();
    await expect(page.getByText('準備辨識程式…', { exact:true })).toBeVisible();
    await expect.poll(() => wasmRequests).toBe(1);
    await expect(page.getByText('啟動姿態辨識…', { exact:true })).toHaveCount(0);
    await button('取消準備').click();
    expect(await opens.jsonValue()).toEqual({ calls:0 });
  } finally { release(); }
  // Now cancel after construction of the first graph has actually started.
  await button('開啟鏡頭').click();
  await expect(page.getByText('啟動姿態辨識…', { exact: true })).toBeVisible();
  expect(wasmRequests).toBe(2);
  await button('取消準備').click();
  expect(await opens.jsonValue()).toEqual({ calls: 0 });
  await button('開啟鏡頭').click();
  await expect(button('停止')).toBeVisible();
  const track = await page.getByLabel('即時鏡頭畫面').evaluateHandle((v: HTMLVideoElement) =>
    (v.srcObject as MediaStream).getVideoTracks()[0]);
  await page.evaluate(() => window.dispatchEvent(new Event('release-engine')));
  await expect(page.locator('body')).toHaveAttribute('data-closed-engine', '1');
  expect(await track.evaluate(t => t.readyState)).toBe('live');
  expect(await opens.jsonValue()).toEqual({ calls: 1 });
  await button('停止').click();
  expect(await track.evaluate(t => t.readyState)).toBe('ended');
  await expect(page.locator('body')).toHaveAttribute('data-closed-engine', '2');
  expect(wasmRequests).toBe(2);
});

// iPadOS reports itself as a Mac, and some tablets ignore an ideal facingMode and always return the front camera.
// The switch must depend only on the number of cameras, never on phone detection.
test.describe('tablet with front and rear cameras', () => {
  test.use({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15', viewport: { width: 1024, height: 1366 } });
  test('opens the rear camera even when facingMode is ignored, and switches front/rear while live', async ({ page }) => {
    await page.addInitScript(() => {
      const md = navigator.mediaDevices, real = md.getUserMedia.bind(md);
      const log: MediaStreamConstraints[] = []; (window as unknown as { __constraints: MediaStreamConstraints[] }).__constraints = log;
      md.enumerateDevices = async () => [{ deviceId: 'front', kind: 'videoinput', label: 'Front Camera', groupId: '1' }, { deviceId: 'back', kind: 'videoinput', label: 'Back Camera', groupId: '2' }] as MediaDeviceInfo[];
      md.getUserMedia = async (c?: MediaStreamConstraints) => {
        log.push(c!);
        const v = c?.video as MediaTrackConstraints, id = (v.deviceId as ConstrainDOMStringParameters | undefined)?.exact === 'back' ? 'back' : 'front';
        const stream = await real({ video: true });
        const track = stream.getVideoTracks()[0]!, settings = track.getSettings.bind(track);
        track.getSettings = () => ({ ...settings(), deviceId: id, facingMode: id === 'back' ? 'environment' : 'user' });
        return stream;
      };
    });
    await page.route('**/src/pose/mediapipe.ts', route => route.fulfill({ contentType: 'application/javascript', body: `
      export const MODEL_URL='https://example.invalid/synthetic';
      export const LIVE_MODEL_URL='https://example.invalid/synthetic-live';
      export const MODEL_VERSION='synthetic-adapter-test';
      export const MODEL_LOAD_ERROR='模型載入失敗，請確認網路後重試';
      export const hasBuiltInHeavy=()=>false;
      export async function modelBytes(){return {bytes:new Uint8Array(),hash:'synthetic',id:'synthetic'};}
      export async function createPoseEngine(){let previous=-1;return {close(){},detect(canvas,time){
        if(time<=previous)throw new Error('non-monotonic timestamp');previous=time;
        const pose=Array.from({length:33},()=>({x:.5,y:.4,visibility:1}));
        for(const [i,x,y] of [[11,.4,.2],[12,.6,.2],[23,.4,.5],[24,.6,.5],[25,.45,.7],[26,.6,.7],[27,.4,.9],[28,.6,.9]])pose[i]={x,y,visibility:1};
        const crowd=window.__crowd===true;return crowd?[pose,pose.map(p=>({...p,x:p.x-.3}))]:[pose];
      }};}` }));
    await page.goto('/');
    await page.getByRole('button', { name: '即時鏡頭', exact: true }).click();
    await page.getByLabel('鏡頭方向').selectOption('environment');
    await page.getByRole('button', { name: '開啟鏡頭', exact: true }).click();
    const toFront = page.getByRole('button', { name: '切換到前鏡頭', exact: true });
    await expect(toFront).toBeVisible({ timeout: 15000 });
    const last = () => page.evaluate(() => { const l = (window as unknown as { __constraints: MediaStreamConstraints[] }).__constraints; return l[l.length - 1]!.video as MediaTrackConstraints; });
    expect((await last()).deviceId).toEqual({ exact: 'back' }); // retried with the rear camera's id
    await expect(page.locator('.video-stage:visible')).not.toHaveClass(/mirrored/); // rear camera is not mirrored
    await toFront.click();
    await expect(page.getByText('已切換到前鏡頭。前一段（如果有）已保存在下方。')).toBeVisible({ timeout: 15000 });
    await expect(page.locator('.video-stage:visible')).toHaveClass(/mirrored/);
    expect((await last()).facingMode).toEqual({ ideal: 'user' });
    await page.getByRole('button', { name: '切換到後鏡頭', exact: true }).click();
    await expect(page.getByText('已切換到後鏡頭。前一段（如果有）已保存在下方。')).toBeVisible({ timeout: 15000 });
    expect((await last()).deviceId).toEqual({ exact: 'back' });
  });
  test('two cameras that do not say which way they face: switching keeps the same camera and hides the button', async ({ page }) => {
    await page.addInitScript(() => {
      const md = navigator.mediaDevices, real = md.getUserMedia.bind(md);
      md.enumerateDevices = async () => [{ deviceId: 'cam', kind: 'videoinput', label: 'Integrated Camera', groupId: '1' }, { deviceId: 'virt', kind: 'videoinput', label: 'OBS Virtual Camera', groupId: '2' }] as MediaDeviceInfo[];
      md.getUserMedia = async () => {
        const stream = await real({ video: true });
        const track = stream.getVideoTracks()[0]!, settings = track.getSettings.bind(track);
        track.getSettings = () => { const s = settings(); delete s.facingMode; return { ...s, deviceId: 'cam' }; };
        return stream;
      };
    });
    await page.route('**/src/pose/mediapipe.ts', route => route.fulfill({ contentType: 'application/javascript', body: `
      export const MODEL_URL='https://example.invalid/synthetic';
      export const LIVE_MODEL_URL='https://example.invalid/synthetic-live';
      export const MODEL_VERSION='synthetic-adapter-test';
      export const MODEL_LOAD_ERROR='模型載入失敗，請確認網路後重試';
      export const hasBuiltInHeavy=()=>false;
      export async function modelBytes(){return {bytes:new Uint8Array(),hash:'synthetic',id:'synthetic'};}
      export async function createPoseEngine(){let previous=-1;return {close(){},detect(canvas,time){
        if(time<=previous)throw new Error('non-monotonic timestamp');previous=time;
        const pose=Array.from({length:33},()=>({x:.5,y:.4,visibility:1}));
        for(const [i,x,y] of [[11,.4,.2],[12,.6,.2],[23,.4,.5],[24,.6,.5],[25,.45,.7],[26,.6,.7],[27,.4,.9],[28,.6,.9]])pose[i]={x,y,visibility:1};
        const crowd=window.__crowd===true;return crowd?[pose,pose.map(p=>({...p,x:p.x-.3}))]:[pose];
      }};}` }));
    await page.goto('/');
    await page.getByRole('button', { name: '即時鏡頭', exact: true }).click();
    await page.getByRole('button', { name: '開啟鏡頭', exact: true }).click();
    await page.getByRole('button', { name: '切換到後鏡頭', exact: true }).click({ timeout: 15000 });
    await expect(page.getByText('這台裝置分不出前後鏡頭，仍是同一顆鏡頭。前一段（如果有）已保存在下方。')).toBeVisible({ timeout: 15000 });
    await expect(page.locator('.video-stage:visible')).toHaveClass(/mirrored/); // still the front-style mirror
    await expect(page.getByRole('button', { name: /切換到/ })).toHaveCount(0);
  });
});
