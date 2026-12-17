// Local, opt-in test runner. Never import this from the deployed app.
import { chromium } from '@playwright/test';
import { build } from 'vite';
import { lstatSync, mkdirSync, mkdtempSync, renameSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { check, csv, goal, med, streak, validated } from './results.ts';

const here=fileURLToPath(new URL('.', import.meta.url));
export const site='https://chen-jung0929.github.io/115-1-Innovative-Integration-of-Medicine-and-EECS-Final-Project/';

export async function panelCode() {
  const result=await build({
    configFile:false, root:here, publicDir:false, envFile:false, logLevel:'error',
    esbuild:{jsx:'automatic'}, define:{'process.env.NODE_ENV':'"production"'},
    build:{write:false, lib:{entry:join(here,'panel.tsx'),formats:['iife'],name:'LocalCheck'}},
  });
  return (Array.isArray(result)?result[0]:result).output.find(f=>f.type==='chunk').code;
}

function summary(rows,version,browser,rehearsal) {
  const passed=rows.filter(r=>!check(r).length);
  const median=key=>med(passed.map(r=>r[key]))??'—';
  const unconfirmed=rows.filter(r=>r.lamp!=='off').map(r=>r.index);
  const streakCount=streak(rows);
  return [
    rehearsal?'# 合成演練 · 不列入實機驗收':'# 桌機實體鏡頭 · 操作員驗收',
    '', '正式站版本 `'+version+'` · Chrome '+browser,
    '', '共 '+rows.length+' 輪，完成 '+passed.length+' 輪。連續完成 '+streakCount+' / '+goal+' 輪。'+
      (streakCount<goal?'尚未達成連續驗收。':'已達成連續操作驗收。'),
    '錄影 '+rows.filter(r=>r.record).length+' 輪，只量測 '+rows.filter(r=>!r.record).length+' 輪。',
    '', '## 完成輪次的中位數（毫秒）','',
    ...[['開鏡到首幀','picture'],['開鏡到有效膝角','ready'],['下蹲到站回（人工）','action'],
      ['停止到鏡頭軌道結束','released'],['停止到可再開鏡','enabled'],[rehearsal?'停止到模擬按鍵':'停止到目視燈滅按鍵','light']]
      .map(([name,key])=>'- '+name+'　'+median(key)),
    '', '## 待核對', '',
    ...rows.filter(r=>check(r).length).map(r=>'- 第 '+r.index+' 輪　'+check(r).join('、')),
    rehearsal?'本批只演練按鍵，未確認任何硬體燈號。':unconfirmed.length?'未確認燈滅的輪次　'+unconfirmed.join('、'):'所有輪次均有燈滅按鍵紀錄。',
    '', '時間從網頁收到開鏡或停止操作起算。目視燈滅包含操作反應，與瀏覽器軌道結束分開記錄。空白代表未測得。沒有指示燈的裝置只能確認軟體釋放。',
    rehearsal?'演練用合成輸入，不列入真人驗收。':'是否完成深蹲由操作員確認。動作區間依手動按鍵標記，本工具不判斷身分、姿勢正確性或臨床角度。',
    '逐輪數據見同目錄的「逐輪紀錄.csv」。', '',
  ].join('\n');
}

export function reporter(root,version,browser,rehearsal) {
  const entries=[];
  let dir=null, locked=0;
  function write(name,text) {
    const file=join(dir,name);
    const temp=file+'.new';
    writeFileSync(temp,text,{encoding:'utf8',mode:0o600,flag:'wx'});
    renameSync(temp,file);
  }
  return {
    get folder() {return dir;},
    save(action,value) {
      if (!['checkpoint','accept'].includes(action)) return false;
      const row=validated(value);
      if(row.index!==locked+1 || (action==='checkpoint' && row.confirmed)) return false;
      if(action==='checkpoint' && row.cause==='none') row.cause='unload';
      entries[locked]=row;
      const data=csv(entries,version,browser,rehearsal);
      if(!dir) {
        mkdirSync(root,{recursive:true,mode:0o700});
        if(lstatSync(root).isSymbolicLink()) throw Error('Invalid report folder');
        const stamp=new Date().toISOString().slice(0,19).replace(/[:T]/g,'-');
        dir=mkdtempSync(join(root,(rehearsal?'合成演練-':'桌機驗收-')+stamp+'-UTC-'));
        console.log('本機紀錄存放於 '+dir);
      }
      write('逐輪紀錄.csv',data);
      write('驗收摘要.md',summary(entries,version,browser,rehearsal));
      if(action==='accept') {
        locked++;
        console.log('已儲存第 '+row.index+' 輪，連續完成 '+streak(entries)+' / '+goal+' 輪。');
      }
      return true;
    },
  };
}

export function allowed(url,method,base) {
  const u=new URL(url), root=new URL(base);
  if(u.origin!==root.origin || method!=='GET' || !u.pathname.startsWith(root.pathname)) return false;
  const path=u.pathname.slice(root.pathname.length);
  return (!u.search||/^\?v=[a-f0-9]{8}$/.test(u.search)) && (!path ||
    /^(?:assets|models|mediapipe\/wasm|student|enhancer|bones)\/[\w.-]+\.(js|css|wasm|task|bin|json)$/.test(path));
}

// Used by the synthetic test suite too. No permission is ever pre-granted here.
export async function attach(page,code,{base=site,rehearsal=false,root,browser}) {
  if(!rehearsal && base!==site) throw Error('Unexpected site');
  const context=page.context();
  await context.route('**/*',route=>{
    const q=route.request();
    return allowed(q.url(),q.method(),base)?route.continue():route.abort();
  });
  await context.routeWebSocket('**/*',socket=>socket.close());
  context.on('page',other=>{ if(other!==page) void other.close(); });
  const res=await page.goto(base,{waitUntil:'domcontentloaded',timeout:60000});
  if(!res?.ok()||page.url()!==base) throw Error('Unexpected site response');
  await page.getByRole('button',{name:'即時鏡頭',exact:true}).waitFor({timeout:45000});
  const revision=await page.locator('meta[name="build-revision"]').getAttribute('content');
  if(!revision || !/^[a-f0-9]{40}$/.test(revision)) throw Error('Missing version');
  const report=reporter(root,revision,browser,rehearsal);
  await page.exposeBinding('writeCameraCheck',({frame},action,value)=>{
    if(frame!==page.mainFrame()||frame.url()!==base) return false;
    if(action==='close') {setImmediate(()=>page.close().catch(()=>{}));return true;}
    try {return report.save(action,value);} catch {return false;}
  });
  page.on('framenavigated',frame=>{
    if(frame===page.mainFrame()) void page.close().catch(()=>{});
  });
  await page.evaluate(config=>{window.localCameraQA=config;},{rehearsal,revision});
  await page.addScriptTag({content:code});
  await page.locator('#desktop-camera-check aside').waitFor({timeout:10000});
  return {report,revision};
}

async function main() {
  const code=await panelCode();
  if(process.argv[2]==='--check') { console.log('驗收工具已準備完成。沒有開啟 Chrome 或鏡頭。');return; }
  if(process.argv.length!==2) throw Error('Unknown mode');
  const chrome=await chromium.launch({channel:'chrome',headless:false,chromiumSandbox:true,
    args:['--window-size=1440,940','--disable-background-networking']});
  try {
    const context=await chrome.newContext({viewport:null,acceptDownloads:false,serviceWorkers:'block'});
    const page=await context.newPage();
    const closed=new Promise(resolve=>page.once('close',resolve));
    const output=resolve(here,basename(here)==='程式'?'../驗收紀錄':'../../outputs/驗收紀錄');
    const {revision}=await attach(page,code,{root:output,browser:chrome.version()});
    console.log('已開啟正式站 '+revision.slice(0,7)+'。請在 Chrome 右側依序操作，過程中請保留此視窗。');
    await closed;
  } finally {await chrome.close();}
}

if(resolve(process.argv[1]??'.')===fileURLToPath(import.meta.url)) {
  main().catch(()=>{console.error('驗收未啟動或已中斷。請檢查網路、Google Chrome、網站版本與專案相依套件。');process.exitCode=1;});
}
