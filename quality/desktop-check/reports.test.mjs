import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { blank, check, csv, med, streak, validated } from './results.ts';
import { allowed, reporter, site } from './runner.mjs';

const rev='a'.repeat(40);
function good(index=1) {
  const record=index%2===1;
  return {...blank(index),record,confirmed:true,indicator:record,lamp:'off',light:310,
    requests:1,camera:1,request:100,grant:300,picture:345,moving:378,
    start:2400,ready:2000,stop:6900,measured:4900,action:4500,released:0,enabled:76,detached:76,
    canvas:record?1:0,canvasReleased:record?1:null,recorders:record?2:0,saved:record?2:0,
    finalized:record?99:null,samples:47,valid:45,during:39};
}

test('12 contiguous alternating rounds, a failed take is never removed',()=>{
  const rows=Array.from({length:12},(_,i)=>good(i+1));
  assert.equal(streak(rows),12);
  const waiting={...good(),lamp:'pending',light:null,confirmed:false};
  assert.deepEqual(check(waiting,{review:true}),[]);
  assert.deepEqual(check(waiting),['指示燈待確認','動作未人工確認']);
  assert(check({...waiting,lamp:'off'},{review:true}).includes('指示燈待確認'));
  rows[5].interruptions=1;
  assert.equal(streak(rows),6);
  assert(check(rows[5]).includes('影格中斷'));
  assert.deepEqual(check({...good(),lamp:'none',light:null}),[]);
  assert.equal(med([4,null,1,2,3]),2.5);
  assert.equal(med([null]),null);
});
test('an unrelated sample, interrupted stream or failure to release cannot pass',()=>{
  for (const diff of [{ready:null},{moving:null},{during:1},{action:null},{start:1900},{confirmed:false},
    {lamp:'pending'},{lamp:'off',light:null},{lamp:'on'},{lamp:'unsure'},{cause:'virtual'},{cause:'stale'},
    {restarts:1},{stalls:1},{enabled:null},{detached:null},{released:null},{cameraLive:1},{canvasLive:1},
    {canvasReleased:null},{saved:1},{finalized:null},{indicator:false},{record:false}]) {
    assert(check({...good(),...diff}).length>0,JSON.stringify(diff));
  }
  assert(check({...good(2),recorders:1}).length>0);
});
test('only the approved numeric fields and enumerated status values are serialized',()=>{
  const data=csv([{...good(),deviceName:'secret',pixels:[1],angle:45,frames:'filePath',extra:'=HYPERLINK(x)'}],rev,'159.0',true);
  assert.doesNotMatch(data,/secret|pixels|angle|filePath|HYPERLINK/);
  assert(data.startsWith('\ufeff'));
  assert(data.includes('合成測試'));
  assert(data.includes('模擬按鍵')&&!data.includes('目視已熄'));
  for(const extra of [{index:13},{indicator:1},{camera:-2},{requests:NaN},{lamp:'=cmd'},{cause:'toString'},{ready:'<script>'}])
    assert.throws(()=>validated({...good(),...extra}));
  assert.throws(()=>csv([good()],rev,'=cmd',true));
});
test('unfinished take survives interruption, no overwrite, unique local reports',t=>{
  const dir=mkdtempSync(join(tmpdir(),'joint-check-fixture-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const a=reporter(dir,rev,'159.0',true);
  assert.equal(a.folder,null);
  assert(!a.save('accept',good(2)));
  assert(a.save('checkpoint',{...good(),confirmed:false,cause:'unload'}));
  const contents=()=>readFileSync(join(a.folder,'逐輪紀錄.csv'),'utf8');
  assert.match(contents(),/分頁關閉中斷/);
  assert(a.save('accept',good(1)));
  assert(!a.save('accept',good(1)));
  assert(!a.save('checkpoint',{...good(),confirmed:false}));
  assert(a.save('accept',good(2)));
  assert.doesNotMatch(contents(),/分頁關閉中斷/);
  assert.equal(contents().trim().split('\r\n').length,3);
  assert.deepEqual(readdirSync(a.folder).sort(),['逐輪紀錄.csv','驗收摘要.md'].sort());
  const b=reporter(dir,rev,'159',true);
  assert(b.save('accept',good(1)));
  assert.notEqual(a.folder,b.folder);
});
test('limit requests to the project and public assets, no arbitrary uploads',()=>{
  for(const url of [site,site+'assets/index-stuff.js',site+'models/pose_landmarker_full.task?v=5134a3aa']) assert(allowed(url,'GET',site));
  for(const url of [site+'?name=bad',site+'../assets/a.js',site+'uploads/x.mp4',site+'assets/id.js?user=secret','https://example.com/']) assert(!allowed(url,'GET',site));
  assert(!allowed(site,'POST',site));
});
