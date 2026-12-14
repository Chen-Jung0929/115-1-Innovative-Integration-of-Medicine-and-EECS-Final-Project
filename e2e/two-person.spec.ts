import { test } from '@playwright/test';
import { verifyVideoStatus } from '../quality/videoStatus';

test('multi-pose regression stays locked after two people overlap and a single reliable pose returns', async ({ page, browserName }, testInfo) => {
  await verifyVideoStatus(page, browserName, testInfo, 'two-person', async (standing, overlap) => {
    await page.route('**/src/pose/mediapipe.ts', route => route.fulfill({
      contentType: 'application/javascript', body: `
        export const MODEL_URL='https://example.invalid/synthetic', LIVE_MODEL_URL=MODEL_URL;
        export const MODEL_VERSION='synthetic', MODEL_LOAD_ERROR='synthetic model failure';
        export const hasBuiltInHeavy=()=>false;
        export async function modelBytes(){return {bytes:new Uint8Array(),hash:'synthetic',id:'synthetic'}}
        export async function createPoseEngine(_,numPoses){
          if(numPoses!==2)throw new Error('Expected the two-pose pipeline');
          return {close(){},detect(_,ms){return ms>=${overlap.fromMs} && ms<${overlap.untilMs}
            ? ${JSON.stringify(overlap.candidates)} : ${JSON.stringify([standing])}}};
        }`,
    }));
  });
});
