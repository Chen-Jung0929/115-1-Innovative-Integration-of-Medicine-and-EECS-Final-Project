import type { Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { syntheticPose } from '../e2e/fixtures';
import type { Landmark } from '../src/domain/analysis';

export const projectFull = /\/models\/pose_landmarker_full\.task\?v=5134a3aa$/;
// Pages checks use the real, SHA-verified Full file staged by CI, even when
// inference is synthetic. Keep plain, self-hosted smoke builds network-free.
export async function mockUnstagedFull(page: Page) {
  if (!existsSync(resolve('dist/models/pose_landmarker_full.task'))) {
    await page.route(projectFull, route => route.fulfill({ body: 'synthetic-full-model' }));
  }
}
// Generated with makeSyntheticVideo in e2e/fixtures.ts. Contains only two colour bars.
export const video = resolve('quality/fixtures/color-bars.mp4');

// Patch only the SDK factory in this browser context. All production application code,
// including asset resolution, HTTP, retry, hashing and exports, runs normally.
export type PoseWindow = { fromMs: number; untilMs: number; candidates: Landmark[][] };
export async function mockInference(page: Page, pose: Landmark[] = syntheticPose(), windows: PoseWindow[] = []) {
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

export async function downloadText(page: Page, name: RegExp, keyboard = false) {
  const ready = page.waitForEvent('download');
  const button = page.getByRole('button', { name });
  if (keyboard) await button.press('Enter');
  else await button.click();
  return readFile((await (await ready).path())!, 'utf8');
}

export function csvRows(text: string) {
  const lines = text.trim().split('\r\n').map(line =>
    Array.from(line.matchAll(/"((?:[^"]|"")*)"(?:,|$)/g), match => match[1]!.replaceAll('""', '"')));
  const [header, ...rows] = lines;
  return rows.map(row => Object.fromEntries(header!.map((key, index) => [key, row[index]!])));
}

/** Open a folded section (<details>) by its summary text, if it is closed. */
export async function openFold(page: Page, summary: string) {
  const fold = page.locator('details').filter({ has: page.locator('summary', { hasText: summary }) }).first();
  if (!(await fold.evaluate((d: HTMLDetailsElement) => d.open))) await fold.locator('summary').first().click();
}

/** The exercise is recognised automatically; tests that need a specific one use the 「判斷不對？」 correction. */
export async function chooseActivity(page: Page, value: string) {
  await openFold(page, '判斷不對？');
  await page.getByLabel('影片動作', { exact: true }).selectOption(value);
}
