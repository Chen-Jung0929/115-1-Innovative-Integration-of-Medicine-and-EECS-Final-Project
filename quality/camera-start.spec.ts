import { expect, test } from '@playwright/test';
import { downloadText, mockInference, mockUnstagedFull } from './browserFixtures';

test('@smoke alternate recording, recover a busy reopen and release both kinds of tracks on each stop', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'Uses the Chromium fake camera');
  await mockUnstagedFull(page);
  await page.goto('./');
  await mockInference(page);
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const recording = page.getByRole('switch', { name:'錄下整段影片', exact:true });
  const camera = page.getByLabel('即時鏡頭畫面', { exact:true });
  const streams = await page.evaluateHandle(() => {
    const log = { calls:0, camera:[] as MediaStreamTrack[], overlay:[] as MediaStreamTrack[] };
    const devices = navigator.mediaDevices, get = devices.getUserMedia.bind(devices);
    devices.getUserMedia = async constraints => {
      // The driver is still busy after the first short pause.
      log.calls++;
      if (log.calls === 3 || log.calls === 4) throw new DOMException('device busy', 'NotReadableError');
      const stream = await get(constraints);
      log.camera.push(...stream.getTracks());
      return stream;
    };
    const capture = HTMLCanvasElement.prototype.captureStream;
    HTMLCanvasElement.prototype.captureStream = function(fps) {
      const stream = capture.call(this, fps);
      log.overlay.push(...stream.getTracks());
      return stream;
    };
    return log;
  });
  await button('即時鏡頭').click();
  let recorded = 0;
  for (let i = 1; i <= 4; i++) {
    const enabled = i % 2 === 1;
    await recording.setChecked(enabled);
    await button('開啟鏡頭').click();
    await expect(page.getByText('量測中', { exact:true }).first()).toBeVisible({ timeout:10_000 });
    await expect(page.locator('.recording-indicator')).toHaveCount(enabled ? 1 : 0);
    await expect(page.locator('.readout[data-sample-index] .angle').first()).toHaveText(/°$/);
    expect(await camera.evaluate((v: HTMLVideoElement) =>
      (v.srcObject as MediaStream).getVideoTracks()[0]?.readyState)).toBe('live');
    await button('停止').click();
    await expect(button('開啟鏡頭')).toBeEnabled();
    await expect(camera).toHaveJSProperty('srcObject', null);
    if (enabled) recorded++;
    await expect(page.locator('.recording-row')).toHaveCount(recorded);
    const state = await streams.evaluate(log => ({
      calls: log.calls, camera: log.camera.length, overlay: log.overlay.length,
      live: [...log.camera, ...log.overlay].filter(t => t.readyState === 'live').length,
    }));
    expect(state).toEqual({ calls: i + (i >= 3 ? 2 : 0), camera:i, overlay:recorded, live:0 });
  }
  await expect(button('下載原片')).toHaveCount(2);
  await expect(button('下載含骨架')).toHaveCount(2);
  await expect(page.locator('.camera-setup [role=alert]')).toHaveCount(0);
});

test('@smoke a playing preview needs advancing frames, and a lost first recording callback can recover', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'Uses the Chromium fake camera');
  await mockUnstagedFull(page);
  await page.goto('./');
  await mockInference(page);
  const button = (name: string) => page.getByRole('button', { name, exact:true });
  await button('即時鏡頭').click();
  await page.getByRole('switch', { name:'錄下整段影片', exact:true }).check();
  const camera = page.getByLabel('即時鏡頭畫面', { exact:true });
  const state = await camera.evaluateHandle((v: HTMLVideoElement) => {
    const log = { tracks:[] as MediaStreamTrack[], encoders:0, lost:0, blocked:false };
    const devices = navigator.mediaDevices, get = devices.getUserMedia.bind(devices);
    devices.getUserMedia = async constraints => {
      const stream = await get(constraints);
      log.tracks.push(...stream.getVideoTracks());
      return stream;
    };
    const start = MediaRecorder.prototype.start;
    MediaRecorder.prototype.start = function(timeslice) {
      start.call(this, timeslice);
      log.encoders++;
    };
    const request = v.requestVideoFrameCallback.bind(v);
    v.requestVideoFrameCallback = callback => {
      // Stream 1 plays, but never delivers a callback. Stream 2 loses a
      // callback when recording starts. Stream 3 stalls after recording starts.
      if (log.tracks.length === 1) return request(() => {});
      if (log.encoders && !log.lost) { log.lost++; return request(() => {}); }
      if (log.blocked && log.encoders > 2) return request(() => {});
      return request(callback);
    };
    return log;
  });
  await button('開啟鏡頭').click();
  await expect.poll(() => camera.evaluate((v: HTMLVideoElement) => !v.paused && v.readyState >= 2)).toBe(true);
  await expect(button('取消準備')).toBeVisible();
  expect(await state.evaluate(log => log.encoders)).toBe(0);
  await expect(page.locator('.live-status')).toContainText('量測中', { timeout:18_000 });
  await expect(page.locator('.readout[data-sample-index] .angle').first()).toHaveText(/°$/);
  expect(await state.evaluate(log => [log.encoders, log.lost, ...log.tracks.map(t => t.readyState)]))
    .toEqual([2, 1, 'ended', 'live']);
  await button('停止').click();
  await expect(button('下載原片')).toBeEnabled();
  const previous = await downloadText(page, /^下載研究 JSON$/);
  await state.evaluate(log => { log.blocked = true; });
  await button('開啟鏡頭').click();
  await expect(page.locator('.recording-indicator')).toBeVisible();
  await expect(page.locator('.live-status')).toContainText('影格中斷');
  await expect(page.getByText(/開鏡後沒有收到連續影格/)).toBeVisible({ timeout:8000 });
  await expect(button('開啟鏡頭')).toBeEnabled();
  await expect(camera).toHaveJSProperty('srcObject', null);
  expect(await state.evaluate(log => log.tracks.map(t => t.readyState))).toEqual(['ended', 'ended', 'ended']);
  await expect(page.getByLabel('選擇量測段')).toHaveCount(0);
  expect(await downloadText(page, /^下載研究 JSON$/)).toBe(previous);
});
