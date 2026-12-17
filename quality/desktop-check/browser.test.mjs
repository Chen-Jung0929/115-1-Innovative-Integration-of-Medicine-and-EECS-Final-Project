// Run after a production build with the pinned Full model staged, as in CI.
// Synthetic Chromium camera only. Never capture a trace, a screenshot or media.
import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { chromium, expect } from '@playwright/test';
import { preview } from 'vite';
import { syntheticPose } from '../../e2e/fixtures.ts';
import { attach, panelCode, site } from './runner.mjs';

test('operator controls, permission, missing pose, cancellation and alternation', {timeout:100_000}, async t=>{
  const root=mkdtempSync(join(tmpdir(),'camera-guide-fake-'));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const base=new URL(site).pathname;
  const server=await preview({base,preview:{host:'127.0.0.1',port:0,open:false}});
  t.after(()=>server.close());
  const url='http://127.0.0.1:'+server.httpServer.address().port+base;
  const browser=await chromium.launch({headless:true,args:['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream']});
  t.after(()=>browser.close());
  const code=await panelCode();
  async function exercise(closeDuringReview) {
    const ctx=await browser.newContext({serviceWorkers:'block',acceptDownloads:false,viewport:{width:1280,height:720}});
    const page=await ctx.newPage();
    const errors=[];
    page.on('pageerror',err=>errors.push(err.name));
    await page.addInitScript(()=>{
      const media=navigator.mediaDevices, original=media.getUserMedia.bind(media);
      const tracks=[], canvas=HTMLCanvasElement.prototype.captureStream;
      let calls=0;
      window.qaState=()=>({calls,active:tracks.filter(t=>t.readyState==='live').length});
      window.qaMode='deny';
      media.getUserMedia=async opts=>{
        calls++;
        if(window.qaMode==='deny') throw new DOMException('denied','NotAllowedError');
        if(window.qaMode==='busy' && calls===3) throw new DOMException('busy','NotReadableError');
        const stream=await original(opts); tracks.push(...stream.getTracks());return stream;
      };
      HTMLCanvasElement.prototype.captureStream=function(fps){
        const stream=canvas.call(this,fps);tracks.push(...stream.getTracks());return stream;
      };
    });
    const {report}=await attach(page,code,{base:url,rehearsal:true,root,browser:browser.version()});
    const sdk=await page.locator('link[rel=modulepreload][href*="pose-runtime-"]').evaluate(l=>l.href);
    await page.evaluate(async({sdk,pose})=>{
      const lib=await import(sdk);
      const type=Object.values(lib).find(c=>typeof c==='function'&&'POSE_CONNECTIONS'in c&&'createFromOptions'in c);
      Object.defineProperty(type,'createFromOptions',{value:async()=>({
        detectForVideo(){return {landmarks:window.qaMode==='empty'?[]:[pose],worldLandmarks:[]};},close(){},
      })});
    },{sdk,pose:syntheticPose()});
    const panel=page.locator('#desktop-camera-check aside');
    const button=name=>panel.getByRole('button',{name});
    const step=name=>expect(panel).toHaveAttribute('data-phase',name,{timeout:9500});
    const state=()=>page.evaluate(()=>window.qaState());
    const mode=which=>page.evaluate(m=>{window.qaMode=m;},which);
    const data=()=>readFileSync(join(report.folder,'逐輪紀錄.csv'),'utf8').trim().split('\r\n');
    const reject=async reason=>{
      await step('review');
      await expect(panel).toContainText(reason);
      assert.equal((await state()).active,0);
      await button(/保留紀錄，標記重測/).click();
      await step('ready');
      assert(data().at(-1).includes('需覆核'));
    };

    await expect(button(/開啟鏡頭錄影/)).toBeDisabled();
    await page.locator('.camera-setup').getByRole('button',{name:'開啟鏡頭'}).click();
    assert.deepEqual(await state(),{calls:0,active:0});
    await button('準備模型').click();
    await expect(panel.getByText(/模型已就緒/)).toBeVisible({timeout:14000});
    assert.equal(report.folder,null);
    await expect(button(/開啟鏡頭錄影/)).toBeDisabled();
    await panel.getByRole('checkbox').check();
    assert.deepEqual(await state(),{calls:0,active:0});
    await button(/開啟鏡頭錄影/).click();
    await reject('鏡頭權限未允許');
    assert.equal((await state()).calls,1);

    if(!closeDuringReview) {
      await button(/先結束/).click();
      await step('end');
      assert.deepEqual(errors,[]);
      await ctx.close();
      return;
    }

    await mode('empty');
    await button(/開啟鏡頭，只量測/).click();
    await expect(page.locator('.live-status')).toBeVisible();
    await expect(button(/開始深蹲/)).toBeDisabled();
    await page.keyboard.press('Space');
    await page.keyboard.press('Escape');
    await reject('未起測');

    await mode('busy');
    await button(/開啟鏡頭錄影/).click();
    await expect(button(/開始深蹲/)).toBeEnabled({timeout:12000});
    assert.deepEqual(await state(),{calls:4,active:2});
    await page.keyboard.press('Space');
    await expect(button(/站回並停止/)).toBeVisible();
    await page.keyboard.press('Escape');
    await reject('手動取消');

    await mode('pose');
    await button(/開啟鏡頭，只量測/).click();
    await expect(page.locator('.live-status')).toBeVisible();
    await page.evaluate(()=>{
      Object.defineProperty(document,'hidden',{configurable:true,value:true});
      Object.defineProperty(document,'visibilityState',{configurable:true,value:'hidden'});
      document.dispatchEvent(new Event('visibilitychange'));
      delete document.hidden;
      delete document.visibilityState;
    });
    await reject('切到背景');

    for(const record of [true,false]){
      await button(record?/開啟鏡頭錄影/:/開啟鏡頭，只量測/).click();
      await expect(button(/開始深蹲/)).toBeEnabled({timeout:11000});
      await page.keyboard.press('Space');
      await expect(panel.locator('dd').nth(2)).not.toHaveText(/^[01]$/);
      await page.keyboard.press('Space');
      await step('review');
      const issues=await panel.locator('.issue').allTextContents();
      assert.deepEqual(issues,[],issues.join(' '));
      await expect(button(/確認合成測試並儲存/)).toBeDisabled();
      if(record) await page.keyboard.press('l');
      else await button('無指示燈').click();
      await button(/確認合成測試並儲存/).click();
      await step('ready');
      assert.equal((await state()).active,0);
    }
    assert.equal(data().length,7);
    assert.equal(data().filter(s=>s.includes('"完成"')).length,2);
    assert(data().at(-1).includes('無指示燈'));
    await expect(panel).toContainText('02 / 12');
    // An operator may close the window immediately on seeing the light stay on.
    // Save the observation before final confirmation, but never count it as a pass.
    await button(/開啟鏡頭錄影/).click();
    await expect(button(/開始深蹲/)).toBeEnabled({timeout:11000});
    await page.keyboard.press('Space');
    await expect(panel.locator('dd').nth(2)).not.toHaveText(/^[01]$/);
    await page.keyboard.press('Space');
    await step('review');
    await button('仍亮').click();
    await expect(panel).toContainText('指示燈仍亮');
    await expect.poll(()=>data().at(-1),{timeout:2000}).toContain('"仍亮"');
    assert.equal((await state()).active,0);
    await page.close();
    assert(data().at(-1).includes('"需覆核"'));
    assert(data().at(-1).includes('指示燈仍亮'));
    assert.equal(data().filter(s=>s.includes('"完成"')).length,2);
    assert.deepEqual(errors,[]);
    await ctx.close();
  }
  await t.test('keep a denied attempt when ending early',()=>exercise(false));
  await t.test('check attempts and save the lamp observation before closing',()=>exercise(true));
});
