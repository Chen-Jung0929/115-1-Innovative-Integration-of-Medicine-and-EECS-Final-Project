import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';

// Hand-checkable synthetic measurements. No source footage or participant landmarks.
function research(after: boolean, singleCycle = false) {
  const angles = singleCycle ? (after ? [166,144,118,92,75,120,166] : [170,130,90,114,138,158,170]) : after ? [150,136,119,102,98,106,124,146,163,171,163,149] : [148,135,117,100,92,98,null,143,158,166,158,146];
  const hz = after ? 4 : 2;
  const start = singleCycle ? (after ? 3 : 1) : 0;
  const duration = start + angles.length / hz;
  const angle = (n: number | null) => ({ valid: n !== null, rawAngleDeg: n, invalidReasons: n === null ? ['low-confidence'] : [] });
  const id = after ? 'synthetic-after' : 'synthetic-before';
  const file = { metadata: { schemaVersion:'10', sessionId:id, sourceId:id, inputKind:'video', applicationVersion:'test',
    view:'side',protocol:'synthetic-squat', model:{assetId:'synthetic',packageVersion:'test',assetSha256:'synthetic'}, qcPolicyVersion:'synthetic',
    angleDefinitionVersion:'knee-image-interior-v1' }, run:{pipeline:{id:'full-frame-single',numPoses:1},inputSpace:'full-frame',requestedSamples:duration*hz},
    sourceFilename:id,durationMs:duration*1000,samplingHz:hz,samples:angles.map((n,i) => ({sourceTimeMs:(start+i/hz)*1000, requestedTimeMs:(start+i/hz)*1000, left:angle(n),right:angle(130+i),
      posture:{final:{hip:{left:angle(100+i),right:angle(80+i)},trunkLean:angle(5+i)}}})) };
  return { name: (after ? '合成後測' : '合成前測') + '.json', mimeType:'application/json', buffer:Buffer.from(JSON.stringify(file)) };
}

test('compare imports, manual intervals, signed exports, swap and responsive layout', async ({ page }, info) => {
  await page.goto('/');
  await page.getByRole('button',{name:'前後測比較',exact:true}).click();
  await page.getByRole('button', {name:'進階：已有量測或研究 JSON'}).click();
  await page.getByLabel('前測研究 JSON').setInputFiles(research(false));
  await page.getByLabel('後測研究 JSON').setInputFiles(research(true));
  const max = page.getByRole('row',{name:/最大角度/});
  await expect(max).toHaveText(/166.0°171.0°\+5.0°/);
  await expect(page.getByRole('row',{name:/最小角度/})).toHaveText(/92.0°98.0°\+6.0°/);
  await expect(page.getByLabel('前測本頁量測')).toHaveValue('__imported__');
  await expect(page.getByLabel('前測本頁量測').locator('option:checked')).toHaveText(/合成前測\.json/);
  const chart = page.getByRole('img',{name:/前測與後測角度曲線/});
  const paths = chart.locator('.recharts-line-curve');
  await expect(paths).toHaveCount(2);
  // One invalid sample breaks the before line into two real segments.
  expect((await paths.nth(0).getAttribute('d'))!.match(/M/g)).toHaveLength(2);
  expect((await paths.nth(1).getAttribute('d'))!.match(/M/g)).toHaveLength(1);
  // Shift the after interval later in its recording: both curves must still start at x = 0.
  await page.getByLabel('後測起點（秒）').fill('0.5');
  const starts = await paths.evaluateAll(lines => lines.map(line => (line as SVGPathElement).getPointAtLength(0).x));
  expect(Math.abs(starts[0]! - starts[1]!)).toBeLessThan(1);
  await page.getByLabel('後測起點（秒）').fill('0');
  const endpoints = await paths.evaluateAll(lines => lines.map(line => {
    const path = line as SVGPathElement;
    return path.getPointAtLength(path.getTotalLength()).x - path.getPointAtLength(0).x;
  }));
  expect(endpoints[0]! / endpoints[1]!).toBeCloseTo(2, 1); // 5.5s vs 2.75s on the same original time axis
  for (const [width,height] of [[1440,960],[390,844]]) {
    await page.setViewportSize({width,height});
    await expect(max).toBeVisible();
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    await page.screenshot({path:info.outputPath('compare-' + width + '.png'),fullPage:true});
  }
  await page.getByLabel('比較角度').selectOption('hip');
  await page.locator('.pre-post').getByLabel('側別').selectOption('right');
  await expect(max).toHaveText(/91.0°91.0°0.0°/);
  await page.getByLabel('比較角度').selectOption('trunkLean');
  await expect(page.locator('.pre-post').getByLabel('側別')).toHaveValue('midline');
  await page.getByLabel('比較角度').selectOption('knee');
  await page.locator('.pre-post').getByLabel('側別').selectOption('left');
  await page.getByLabel('前測起點（秒）').fill('');
  await expect(page.getByRole('alert')).toContainText('輸入起點與終點');
  await expect(page.getByRole('button',{name:'匯出比較 JSON'})).toHaveCount(0);
  await page.getByLabel('前測起點（秒）').fill('1');
  await page.getByLabel('前測終點（秒）').fill('2.5');
  await expect(max).toHaveText(/117.0°171.0°\+54.0°/);
  await page.getByRole('button',{name:'交換前後測'}).click();
  await expect(max).toHaveText(/171.0°117.0°-54.0°/);
  await expect(page.getByLabel('後測起點（秒）')).toHaveValue('1');
  for (const format of ['JSON','CSV']) {
    const downloaded = page.waitForEvent('download');
    await page.getByRole('button',{name:'匯出比較 ' + format}).click();
    const file = await readFile((await (await downloaded).path())!,'utf8');
    if (format === 'JSON') {
      const report = JSON.parse(file);
      expect(report.after.interval).toEqual({startMs:1000,endMs:2500});
      expect(report.change).toEqual({peakDeg:-54,minDeg:-6,romDeg:-48});
    } else expect(file).toContain('"after-minus-before","-54","-48","-6"');
  }
  await page.getByRole('button',{name:'清除前測'}).click();
  await expect(max).toHaveCount(0);
  await page.getByLabel('前測研究 JSON').setInputFiles({name:'broken.json',mimeType:'application/json',buffer:Buffer.from('{')});
  await expect(page.getByRole('alert')).toHaveText(/確認檔案完整/);
  await expect(page.getByRole('button',{name:'匯出比較 JSON'})).toHaveCount(0);
});

test('aligns confirmed events in two synthetic squats and exports their original observations', async ({page}, info) => {
  await page.goto('/');
  await page.getByRole('button',{name:'前後測比較',exact:true}).click();
  await page.getByRole('button', {name:'進階：已有量測或研究 JSON'}).click();
  await page.getByLabel('前測研究 JSON').setInputFiles(research(false,true));
  await page.getByLabel('後測研究 JSON').setInputFiles(research(true,true));
  const axis = page.getByLabel('比較時間軸');
  const stat = page.getByRole('row',{name:/活動範圍 ROM/});
  await axis.selectOption('source');
  await expect(stat).toContainText('+11.0°');
  await axis.selectOption('cycle');
  await expect(page.getByRole('img',{name:/前測與後測角度曲線/}).getByText('100%',{exact:true})).toBeVisible();
  await axis.selectOption('event');
  await expect(page.getByRole('button',{name:'匯出比較 JSON'})).toHaveCount(0);
  await page.getByRole('button',{name:/確認前測候選/}).click();
  await page.getByLabel('後測事件影格').selectOption('4000');
  await expect(page.getByRole('button',{name:'匯出比較 JSON'})).toBeVisible();
  await expect(page.getByRole('img',{name:/前測與後測角度曲線/}).getByText('深蹲最低點',{exact:true})).toBeVisible();
  await expect(stat).toContainText('+11.0°');
  for (const [width,height] of [[1440,960],[390,844]]) {
    await page.setViewportSize({width,height});
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    const chart = page.getByRole('img',{name:/前測與後測角度曲線/});
    await chart.scrollIntoViewIfNeeded();
    await expect(chart.locator('.recharts-line-curve')).toHaveCount(2);
    await expect(chart.getByText('深蹲最低點',{exact:true})).toBeVisible();
    await page.screenshot({path:info.outputPath('event-' + width + '.png'),fullPage:true});
  }
  await page.getByRole('button',{name:'交換前後測'}).click();
  await expect(page.getByLabel('前測事件影格')).toHaveValue('4000');
  const download = page.waitForEvent('download');
  await page.getByRole('button',{name:'匯出比較 JSON'}).click();
  const r = JSON.parse(await readFile((await (await download).path())!,'utf8'));
  expect(r.alignment).toMatchObject({method:'event',version:'temporal-alignment-v1',unit:'percent',
    event:{ before:{sourceTimeMs:4000,confirmedBy:'manual'},after:{sourceTimeMs:2000,confirmedBy:'user-confirmed-candidate'} }});
  expect(r.before.samples[4]).toMatchObject({sourceTimeMs:4000,valueDeg:75,alignedTime:50});
  expect(r.after.samples[2]).toMatchObject({sourceTimeMs:2000,valueDeg:90,alignedTime:50});
  expect(r.change.romDeg).toBe(-11);
  await page.getByLabel('前測終點（秒）').fill('3.75');
  await expect(page.getByLabel('前測事件影格')).toHaveValue('');
  await expect(page.getByRole('button',{name:'匯出比較 JSON'})).toHaveCount(0);
});
