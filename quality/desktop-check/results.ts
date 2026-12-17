// Only these scalar fields cross from the local test panel to the report.
// No images, device labels, landmarks, model output, DOM text or permission tokens.
export const goal = 12;
export const lamp = { pending:'未確認', off:'目視已熄', none:'無指示燈', on:'仍亮', unsure:'未看清' };
export const cause = {
  none:'', abort:'手動取消', hidden:'切到背景', timeout:'啟動逾時', permission:'鏡頭權限未允許',
  unavailable:'鏡頭無法使用', unload:'尚在進行或分頁關閉中斷', startup:'沒有成功開鏡', stale:'起測前出現舊讀值',
  safety:'保護性停止', ended:'非手動停止', settings:'設定變更', error:'網站回報錯誤',
  repeat:'操作員要求重測', virtual:'疑似虛擬鏡頭', save:'尚未確認本輪',
};
export const labels = {
  preload:'本次預載', sinceStop:'上次停止到本次開鏡', request:'開鏡到首次要求裝置', grant:'開鏡到取得預覽串流',
  picture:'開鏡到首個可用影格', moving:'開鏡到影格時間前進', ready:'開鏡到首筆有效膝角',
  start:'開鏡到操作員標記下蹲', stop:'開鏡到按停止', action:'下蹲到站回並停止（人工）', measured:'首筆有效到按停止',
  released:'停止到鏡頭軌道結束', detached:'停止到預覽解除', enabled:'停止到可再開鏡',
  canvasReleased:'停止到骨架軌道結束', finalized:'停止到錄影完成', light:'停止到目視按鍵（含反應時間）',
} as const;
export const counts = {
  requests:'裝置要求數', camera:'鏡頭軌道數', cameraLive:'剩餘鏡頭軌道數', canvas:'骨架軌道數',
  canvasLive:'剩餘骨架軌道數', recorders:'錄影器數', saved:'有資料且結束的錄影器數',
  samples:'畫面取樣數', valid:'至少一膝有效取樣數', during:'動作區間有效取樣數', interruptions:'影格中斷次數',
  restarts:'起測後重新分段次數', stalls:'動作區間雙膝皆無效取樣數', retries:'自動重試提示次數',
  width:'影像寬', height:'影像高',
} as const;
export type Timer = keyof typeof labels;
export type Trial = Record<Timer,number|null> & Record<keyof typeof counts, number> & {
  index:number; record:boolean; indicator:boolean; confirmed:boolean; lamp:keyof typeof lamp; cause:keyof typeof cause;
};
export function blank(index:number): Trial {
  return {
    ...Object.fromEntries(Object.keys(labels).map(k=>[k,null])) as Record<Timer,null>,
    ...Object.fromEntries(Object.keys(counts).map(k=>[k,0])) as Record<keyof typeof counts,number>,
    index, record:index%2===1, indicator:false, confirmed:false, lamp:'pending', cause:'none',
  };
}

export function check(row:Trial, {review=false}={}): string[] {
  const issues:string[]=[];
  if (row.cause!=='none') issues.push(cause[row.cause]);
  if (row.record!==(row.index%2===1)) issues.push('錄影開關順序錯誤');
  if (!row.requests || !row.camera || row.request===null || row.grant===null || row.picture===null || row.moving===null ||
      row.request>row.grant || row.grant>row.picture || row.picture>row.moving) issues.push('沒有連續預覽');
  if (row.ready===null || !row.valid) issues.push('未起測');
  if (row.start===null || row.ready===null || row.start<row.ready || row.stop===null || row.stop<row.start ||
    row.action===null || row.action<=0 || row.during<2 || row.during>row.valid || row.valid>row.samples) issues.push('缺少動作區間或有效讀值');
  if (row.interruptions) issues.push('影格中斷');
  if (row.restarts) issues.push('量測分段');
  if (row.stalls) issues.push('動作時雙膝皆停判');
  if (row.stop===null || row.enabled===null || row.detached===null) issues.push('未確認正常停止');
  if (row.released===null || row.cameraLive || row.canvasLive || (row.canvas && row.canvasReleased===null)) issues.push('未確認軌道釋放');
  if (row.record ? (!row.indicator || row.recorders!==2 || row.saved!==2 || row.canvas!==1 || row.finalized===null)
    : (row.indicator || row.recorders!==0 || row.canvas!==0)) issues.push('錄影狀態不符');
  if (row.lamp==='on') issues.push('指示燈仍亮');
  if (row.lamp==='unsure' || (!review&&row.lamp==='pending') || (row.lamp==='off'&&row.light===null)) issues.push('指示燈待確認');
  if (!review && !row.confirmed) issues.push('動作未人工確認');
  return issues;
}

// A failed attempt stays in the sequence. Never substitute a retry for an earlier failure.
export function streak(rows:Trial[]) {
  let n=0;
  for (const r of rows) n=check(r).length ? 0 : n+1;
  return n;
}
export function med(values:(number|null)[]) {
  const a=values.filter((x):x is number=>x!==null).sort((a,b)=>a-b);
  return a.length ? Math.round((a[Math.floor((a.length-1)/2)]! + a[Math.floor(a.length/2)]!)*50)/100 : null;
}
export function validated(value:unknown):Trial {
  if (!value || typeof value!=='object') throw Error('Invalid row');
  const o=value as Record<string,unknown>;
  const index=Number(o.index);
  if (!Number.isInteger(index)||index<1||index>goal||typeof o.index!=='number') throw Error('Invalid trial');
  const r=blank(index);
  for (const key of Object.keys(labels) as Timer[]) {
    const ms=o[key];
    if (ms===null) continue;
    if (typeof ms!=='number'||!Number.isFinite(ms)||ms<0||ms>86400_000) throw Error('Invalid timing');
    r[key]=Math.round(ms*10)/10;
  }
  for (const key of Object.keys(counts) as (keyof typeof counts)[]) {
    const n=o[key];
    if (typeof n!=='number'||!Number.isSafeInteger(n)||n<0||n>1_000_000) throw Error('Invalid count');
    r[key]=n;
  }
  for (const k of ['record','indicator','confirmed'] as const) {
    if (typeof o[k]!=='boolean') throw Error('Invalid flag');
    r[k]=o[k];
  }
  if (typeof o.cause!=='string'||!Object.hasOwn(cause,o.cause)||typeof o.lamp!=='string'||!Object.hasOwn(lamp,o.lamp)) throw Error('Invalid state');
  r.cause=o.cause as Trial['cause']; r.lamp=o.lamp as Trial['lamp'];
  return r;
}
export function csv(rows:Trial[], version:string, browser:string, rehearsal:boolean) {
  if (!/^[a-f0-9]{40}$/.test(version) || !/^\d+(?:\.\d+){0,3}$/.test(browser)) throw Error('Invalid metadata');
  const header=['類別','輪次','錄影','結果','待查原因',rehearsal?'模擬動作確認':'人工確認完成深蹲','指示燈','看見錄影中',
    ...Object.values(labels).map(x=>x+'_ms'),...Object.values(counts),'正式站版本','Chrome'];
  const data=rows.map(input=>{
    const r=validated(input), notes=check(r);
    return [rehearsal?'合成測試':'桌機手動驗收',r.index,r.record?'開':'關',notes.length?'需覆核':'完成',notes.join('、'),
      r.confirmed?'是':'否',rehearsal&&r.lamp==='off'?'模擬按鍵':lamp[r.lamp],r.indicator?'是':'否',
      ...(Object.keys(labels) as Timer[]).map(k=>r[k]),...(Object.keys(counts) as (keyof typeof counts)[]).map(k=>r[k]),version,browser];
  });
  return '\ufeff'+[header,...data].map(row=>row.map(x=>'"'+String(x??'').replaceAll('"','""')+'"').join(',')).join('\r\n')+'\r\n';
}
