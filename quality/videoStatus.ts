import { expect, test, type Locator, type Page, type TestInfo } from '@playwright/test';
import { resolve } from 'node:path';
import { syntheticPose } from '../e2e/fixtures';
import type { Landmark, Session } from '../src/domain/analysis';
import { csvRows, downloadText, mockInference, projectFull, video, type PoseWindow } from './browserFixtures';

/** Apply the same playback, export and tracking assertions to Pages and the local multi-pose regression. */
export async function verifyVideoStatus(
  page: Page, browserName: string, testInfo: TestInfo,
  scenario: 'no-person' | 'half-out-and-return' | 'two-person',
  setupMulti?: (standing: Landmark[], overlap: PoseWindow) => Promise<void>,
) {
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
  if (setupMulti) {
    await setupMulti(standing, windows['two-person'][0]!);
    await page.goto('./');
  } else {
    // Exercise the production single-subject guard against unexpected extra candidates.
    // After the overlap the torso remains occluded, so a new segment cannot start.
    windows['two-person'].push({ fromMs: lastTwoMs, untilMs: Infinity, candidates: [clipped] });
    await page.goto('./');
    await mockInference(page, standing, windows[scenario]);
    await expect(page.getByLabel('分析管線', { exact: true })).toHaveCount(0);
  }
  await page.getByLabel('影片檔：').setInputFiles(scenario === 'no-person' ? video : longFile ?? resolve('quality/fixtures/compare-red.mp4'));
  const start = page.getByRole('button', { name: '開始分析', exact: true });
  await expect(start).toBeEnabled();
  if (setupMulti) {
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
  expect(session.run?.pipeline.id).toBe(setupMulti ? 'full-frame-multi' : 'full-frame-single');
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
}
