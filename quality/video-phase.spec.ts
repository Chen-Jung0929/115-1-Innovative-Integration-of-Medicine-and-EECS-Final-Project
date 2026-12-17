import { expect, test } from '@playwright/test';
import { resolve } from 'node:path';

// Existing synthetic bars have no people, pose, or source measurement.
const video = resolve('quality/fixtures/color-bars.mp4');

test('@smoke phase review plays local video and maps different event timestamps', async ({ page }) => {
  const external: string[] = [];
  const errors: string[] = [];
  page.on('request', request => { if (request.url().startsWith('https://')) external.push(request.url()); });
  page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('./squat-video-align.html');
  await expect(page.getByRole('heading', { name: '同一個動作階段，兩個視角' })).toBeVisible();
  const bar = page.getByRole('slider', { name: '共同動作進度' });
  await expect(bar).toBeDisabled();

  for (const [i, times] of [[0, [0.1, 0.35, 0.8]], [1, [0.15, 0.65, 0.9]]] as const) {
    await page.locator('#file' + i).setInputFiles(video);
    const media = page.locator('#video' + i);
    const markers = page.locator('#marks' + i).getByRole('button');
    await expect(markers.first()).toBeEnabled();
    for (const [j, time] of times.entries()) {
      await media.evaluate((node, t) => {
        const clip = node as HTMLVideoElement;
        if (Math.abs(clip.currentTime - t) < 0.004 && !clip.seeking) return;
        return new Promise<void>(done => {
          clip.addEventListener('seeked', () => done(), { once: true });
          clip.currentTime = t;
        });
      }, time);
      await markers.nth(j).click();
    }
  }

  await page.getByRole('button', { name: '50% 最低點' }).click();
  await expect.poll(() => page.locator('video').evaluateAll(nodes => nodes.map(node =>
    Math.round((node as HTMLVideoElement).currentTime * 100)))).toEqual([35, 65]);

  await page.getByRole('button', { name: '100% 站回' }).click();
  await expect.poll(() => page.locator('video').evaluateAll(nodes => nodes.map(node =>
    Math.round((node as HTMLVideoElement).currentTime * 100)))).toEqual([80, 90]);

  await page.locator('#file0').setInputFiles(video);
  await expect(bar).toBeDisabled();
  expect(external).toEqual([]);
  expect(errors).toEqual([]);
});

// One second of generated PCM silence. Decodable media with a duration, but no video frames.
function audioOnlyWav(): Buffer {
  const samples = 8000;
  const buffer = Buffer.alloc(44 + samples, 128);
  buffer.write('RIFF', 0);
  buffer.writeUInt32LE(buffer.length - 8, 4);
  buffer.write('WAVEfmt ', 8);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(samples, 24);
  buffer.writeUInt32LE(samples, 28);
  buffer.writeUInt16LE(1, 32);
  buffer.writeUInt16LE(8, 34);
  buffer.write('data', 36);
  buffer.writeUInt32LE(samples, 40);
  return buffer;
}

test('@smoke phase review blocks audio-only media and recovers on replacing it', async ({ page }) => {
  await page.goto('./squat-video-align.html');
  const input = page.locator('#file0');
  const media = page.locator('#video0');
  const status = page.locator('#fileStatus0');
  const marker = page.locator('#marks0').getByRole('button', { name: '開始下蹲' });
  const progress = page.getByRole('slider', { name: '共同動作進度' });
  await input.setInputFiles({ name: 'audio-only.wav', mimeType: 'audio/wav', buffer: audioOnlyWav() });

  await expect.poll(() => media.evaluate(node => {
    const clip = node as HTMLVideoElement;
    return [clip.duration, clip.videoWidth, clip.videoHeight];
  })).toEqual([1, 0, 0]);
  await expect(marker).toBeDisabled();
  await expect(progress).toBeDisabled();
  await expect(status).toContainText('H.264');

  await input.setInputFiles(video);
  await expect(marker).toBeEnabled();
  await expect(status).toContainText('可標記');
  await expect(progress).toBeDisabled();
});
