import { blank, type Trial } from './results';

export function button(scope:ParentNode, name:string) {
  return Array.from(scope.querySelectorAll('button')).find(b=>b.textContent?.trim()===name);
}
export function option(name:string) {
  return Array.from(document.querySelectorAll<HTMLInputElement>('.camera-setup input[role="switch"]'))
    .find(el=>el.closest('label')?.textContent?.trim().startsWith(name));
}
const clock=()=>performance.now();
const ms=(start:number)=>Math.round((clock()-start)*10)/10;
const ended=(list:MediaStreamTrack[])=>list.filter(t=>t.readyState!=='ended').length;
const viewSelector='section[aria-labelledby="live-view-title"]';
export const cameraVideo=()=>document.querySelector<HTMLVideoElement>(viewSelector+' video[aria-label="即時鏡頭畫面"]');
export const setup=()=>document.querySelector<HTMLElement>('.camera-setup')!;
export const openButton=()=>button(setup(),'開啟鏡頭')??button(setup(),'重試開啟鏡頭');
export const stopButton=()=>button(setup(),'停止')??button(setup(),'取消準備');

// Observe the existing production controls. Never call getUserMedia ourselves,
// synthesize measurements, keep frame data, or use an earlier take's values.
export class Attempt {
  row:Trial;
  opened=clock();
  stopped:number|null=null;
  video=cameraVideo()!;
  view=document.querySelector<HTMLElement>(viewSelector)!;
  cameras:MediaStreamTrack[]=[];
  canvas:MediaStreamTrack[]=[];
  bound:MediaStream|null=null;
  lastIndex=-1;
  lastSource=-1;
  lastMedia=-1;
  stalled=false;
  isValid=false;
  lastRetry='';
  safeStop=false;
  private frame:number|null=null;
  private previous=document.querySelector('.recording-row');
  constructor(index:number, preload:number|null, lastStop:number|null) {
    this.row=blank(index);
    this.row.record=!!option('錄下整段影片')?.checked;
    this.row.preload=index===1 ? preload : null;
    this.row.sinceStop=lastStop===null ? null : ms(lastStop);
  }
  flag(reason: Trial['cause']) {
    if (this.row.cause==='none') this.row.cause=reason;
  }
  get time() {return ms(this.opened);}
  get after() {return this.stopped===null?null:ms(this.stopped);}
  stopClick(cancel:boolean) {
    if (this.stopped!==null) return;
    const r=this.row;
    this.stopped=clock();
    r.stop=this.time;
    if (r.start!==null && !cancel) r.action=Math.round((r.stop-r.start)*10)/10;
    if (r.ready!==null) r.measured=Math.round((r.stop-r.ready)*10)/10;
    if (cancel) this.flag('abort');
    if (this.frame!==null) this.video.cancelVideoFrameCallback(this.frame);
  }
  receive(tracks: MediaStreamTrack[], canvas=false) {
    const r=this.row;
    const all=canvas?this.canvas:this.cameras;
    for(const t of tracks) {
      all.push(t);
      if(!canvas && /fake|virtual|obs camera|synthetic|虛擬/i.test(t.label)) this.flag('virtual');
      t.addEventListener('ended',()=>this.updateTracks(),{once:true});
    }
    if(!canvas) {
      r.grant=this.time;
      r.picture=null; r.moving=null; this.lastMedia=-1;
    }
    this.updateTracks();
  }
  updateTracks() {
    const r=this.row;
    r.camera=this.cameras.length; r.cameraLive=ended(this.cameras);
    r.canvas=this.canvas.length; r.canvasLive=ended(this.canvas);
    if(this.stopped===null || this.safeStop) return;
    if(r.camera && !r.cameraLive) r.released??=this.after;
    if(r.canvas && !r.canvasLive) r.canvasReleased??=this.after;
  }
  recorder(m:MediaRecorder) {
    this.row.recorders++;
    let seen=false;
    m.addEventListener('dataavailable',event=>{ if(event.data.size>0) seen=true; });
    m.addEventListener('stop',()=>{if(seen) this.row.saved++;},{once:true});
    m.addEventListener('error',()=>this.flag('error'),{once:true});
  }
  // Use a separate frame callback, without replacing the app's own sampler.
  follow() {
    const v=this.video, src=v.srcObject;
    if(!(src instanceof MediaStream) || src===this.bound || this.stopped!==null) return;
    if(this.frame!==null) v.cancelVideoFrameCallback(this.frame);
    this.bound=src;
    const sample:VideoFrameRequestCallback=(_,frame)=>{
      this.frame=null;
      if(src!==v.srcObject||this.stopped!==null||src!==this.bound) return;
      if(v.videoWidth>=32&&v.videoHeight>=32&&v.readyState>=2&&Number.isFinite(frame.mediaTime)&&
        src.getVideoTracks().some(t=>this.cameras.includes(t)&&t.readyState==='live')) {
        const r=this.row;
        if(this.lastMedia>=0 && frame.mediaTime>this.lastMedia) r.moving??=this.time;
        this.lastMedia=frame.mediaTime;
        r.width=v.videoWidth; r.height=v.videoHeight; r.picture??=this.time;
      }
      if(this.row.moving===null) this.frame=v.requestVideoFrameCallback(sample);
    };
    this.frame=v.requestVideoFrameCallback(sample);
  }
  observe() {
    const r=this.row, v=this.video;
    if(!v.isConnected||!setup()) {this.flag('settings');return;}
    const state=setup().querySelector('.actions')?.textContent??'';
    if(this.stopped!==null) {
      this.updateTracks();
      if(openButton()&&!openButton()?.disabled) r.enabled??=this.after;
      if(!v.srcObject&&v.paused) r.detached??=this.after;
      if(r.record && r.saved>=2 && r.finalized===null) {
        const current=document.querySelector('.recording-row');
        if(current && current!==this.previous && button(current,'下載原片') && button(current,'下載含骨架')) r.finalized=this.after;
      }
      return;
    }
    const problem=setup().querySelector('[role="alert"]')?.textContent;
    if(problem && openButton()) {
      this.flag(/逾時|沒有回傳/.test(problem)?'timeout':/權限被拒絕/.test(problem)?'permission':
        /使用|找不到/.test(problem)?'unavailable':'startup');
    }
    if(state.includes('重試…')&&state!==this.lastRetry) {r.retries++;this.lastRetry=state;}
    this.follow();
    const status=this.view.querySelector('.live-status');
    const readout=this.view.querySelector<HTMLElement>('.readout');
    const active=!!status && !this.view.hidden && !!v.srcObject;
    const gap=!!status?.textContent?.includes('影格中斷');
    if(gap&&!this.stalled) r.interruptions++;
    this.stalled=gap;
    if(status?.querySelector('.recording-indicator')) r.indicator=true;
    const index=readout?.dataset.sampleIndex, source=readout?.dataset.sourceTimeMs;
    const numeric=Array.from(readout?.querySelector('.measurements')?.querySelectorAll('.angle')??[])
      .some(p=>/^[−-]?\d+(?:\.\d+)?°$/.test(p.textContent?.trim()??''));
    if(active && numeric && (gap || index===undefined || source===undefined)) this.flag('stale');
    this.isValid=active&&!gap&&index!==undefined&&source!==undefined&&numeric&&
      status?.firstElementChild?.textContent==='量測中';
    if(!active||index===undefined||source===undefined || gap) return;
    const i=Number(index), t=Number(source);
    if(!Number.isSafeInteger(i)||!Number.isFinite(t)||i<0||t<0) return;
    if(this.lastIndex===i&&this.lastSource===t) return;
    if(i<=this.lastIndex||t<=this.lastSource) r.restarts++;
    if(this.lastIndex<0 && i!==0) this.flag('stale');
    this.lastIndex=i; this.lastSource=t;
    r.samples++;
    if(numeric) r.valid++;
    if(this.isValid) r.ready??=this.time;
    if(r.start!==null) {
      if(numeric && this.isValid) r.during++;
      if(!numeric) r.stalls++;
    }
  }
  get complete() {
    const r=this.row;
    return this.stopped!==null && r.enabled!==null && r.detached!==null &&
      !r.cameraLive && !r.canvasLive && (!r.record || !r.recorders || r.finalized!==null);
  }
  emergency() {
    // Always fail this attempt if the harness has to intervene.
    this.row.cause='safety'; this.safeStop=true;
    for(const t of [...this.cameras,...this.canvas]) if(t.readyState==='live') t.stop();
    this.updateTracks();
  }
}

// Observe only the test document. The camera stays locked until a manual start.
// Never give the document access to the microphone.
export function observeDevice(current:()=>Attempt|null, rehearsal:boolean) {
  const media=navigator.mediaDevices;
  const gum=media.getUserMedia.bind(media);
  const owner=new WeakMap<MediaStreamTrack,Attempt>();
  const add=(run:Attempt,stream:MediaStream,canvas:boolean)=>{
    for(const track of stream.getVideoTracks()) owner.set(track,run);
    run.receive(stream.getVideoTracks(),canvas);
    if(rehearsal && run.row.cause==='virtual') run.row.cause='none';
  };
  media.getUserMedia=async options=>{
    const run=current();
    if(!run||document.hidden||run.stopped!==null||!options?.video||options.audio) throw new DOMException('Not armed','NotAllowedError');
    run.row.requests++; run.row.request??=run.time;
    const stream=await gum(options);
    if(run!==current()||document.hidden||run.stopped!==null) {
      stream.getTracks().forEach(t=>t.stop());
      throw new DOMException('Closed','AbortError');
    }
    add(run,stream,false);
    return stream;
  };
  const capture=HTMLCanvasElement.prototype.captureStream;
  if(capture) HTMLCanvasElement.prototype.captureStream=function(fps) {
    const stream=capture.call(this,fps), run=current();
    if(run && run.stopped===null) add(run,stream,true);
    return stream;
  };
  const stop=MediaStreamTrack.prototype.stop;
  MediaStreamTrack.prototype.stop=function() {
    stop.call(this);
    owner.get(this)?.updateTracks();
  };
  const start=MediaRecorder.prototype.start;
  MediaRecorder.prototype.start=function(timeslice) {
    start.call(this,timeslice);
    const run=current();
    if(run && run.stopped===null) run.recorder(this);
  };
  const watch=()=>current()?.observe();
  const observer=new MutationObserver(watch);
  // Recording rows do not exist until the first take. Keep this observer
  // outside the guide's own shadow tree so that its clock cannot feed back.
  observer.observe(document.querySelector('main')!,{subtree:true,childList:true,characterData:true,attributes:true,
    attributeFilter:['data-sample-index','hidden','disabled']});
  cameraVideo()!.addEventListener('loadstart',watch);
  cameraVideo()!.addEventListener('loadeddata',watch);
}
