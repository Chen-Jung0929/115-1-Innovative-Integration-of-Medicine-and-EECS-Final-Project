import { Attempt, button, cameraVideo, observeDevice, openButton, option, setup, stopButton } from './probe';
import { check, goal, streak, type Trial } from './results';

declare global {
  interface Window {
    localCameraQA: {
      rehearsal:boolean;
      revision:string;
    };
    writeCameraCheck:(action:'checkpoint'|'accept'|'close', row?: Trial)=>Promise<boolean>;
  }
}

type Phase='setup'|'ready'|'running'|'stopping'|'review'|'end';
const tick=()=>new Promise<void>(resolve=>requestAnimationFrame(()=>resolve()));
const round=(ms:number)=>Math.round(ms*10)/10;
export const mode=(on:boolean)=>on?'錄影＋量測':'只量測';

export class Guide {
  phase:Phase='setup';
  rows:Trial[]=[];
  run:Attempt|null=null;
  consent=false;
  preload:number|null=null;
  loadingAt:number|null=null;
  busy=false;
  message='';
  notify:()=>void=()=>{};
  private lastStop:number|null=null;
  private expectedControl:HTMLButtonElement|null=null;
  private openingAt=0;
  private accepting=false;
  private warningAt:number|null=null;
  private endedAt:number|null=null;
  private firstReadingSaved=false;

  get next() {return this.rows.length+1;}
  get count() {return streak(this.rows);}
  get ready() {return !!setup()?.querySelector('.full-ready');}
  get state() {
    const area=this.run?.view;
    return area?.querySelector('.live-status')?.firstElementChild?.textContent ||
      setup()?.querySelector('.actions [role="status"]')?.textContent || '';
  }
  get flags() {
    if(!this.run) return [];
    return check(this.run.row,{review:true});
  }
  get current() {return this.phase==='running' || this.phase==='stopping';}

  constructor() {
    if(!cameraVideo() || !setup() || !openButton() || !option('錄下整段影片') ||
      !navigator.mediaDevices?.getUserMedia || !window.MediaRecorder || !HTMLVideoElement.prototype.requestVideoFrameCallback)
      throw Error('Camera interface missing');
    observeDevice(()=>this.current?this.run:null,window.localCameraQA.rehearsal);
    // Keep native stop buttons usable. During a timed test we allow no file
    // uploads, downloads, camera switches or accidental second starts.
    document.addEventListener('click',e=>{
      if(!(e.target instanceof Element)||!e.target.closest('#root')) return;
      const control=e.target.closest('button');
      const stop=control && (control===stopButton()||control.classList.contains('live-stop'));
      if(stop && this.run && this.phase==='running') {
        this.run.stopClick(this.run.row.cause==='abort' || this.run.row.cause==='safety' || control.textContent?.includes('取消')===true || this.run.row.start===null || control!==this.expectedControl);
        this.phase='stopping'; this.notify();
        return;
      }
      if(this.accepting && !e.isTrusted) return;
      if(control||e.target.closest('input,select,label,a,summary')) {
        e.preventDefault();e.stopImmediatePropagation();
        this.message='請用右側驗收面板操作。'; this.notify();
      }
    },true);
    document.addEventListener('visibilitychange',()=>{
      if(document.hidden && this.run && this.phase==='running') {
        this.run.flag('hidden');
        this.stop(true);
      }
    });
    window.addEventListener('pagehide',()=>{if(this.current) this.run?.emergency();});
    window.addEventListener('keydown',e=>{
      if(!e.isTrusted || e.repeat || e.altKey||e.ctrlKey||e.metaKey) return;
      if(e.key==='Escape'&&this.phase==='running') { e.preventDefault(); this.stop(true); }
      if(e.code==='KeyL' && this.run?.stopped!=null && this.run.row.lamp==='pending') this.light('off');
      if(e.code==='Space' && this.phase==='running') {
        e.preventDefault();
        if (this.run?.row.start!=null) this.stop(false);
        else this.mark();
      }
    },true);
    setInterval(()=>this.update(),150);
  }
  private click(control?:HTMLElement|null) {
    if(!control) throw Error('Missing button');
    this.accepting=true;
    try {control.click();} finally {this.accepting=false;}
  }
  private async setOption(name:string,on:boolean) {
    const toggle=option(name);
    if(!toggle||toggle.disabled) throw Error('Missing option');
    if(toggle.checked!==on) {this.click(toggle);await tick();}
    if(option(name)?.checked!==on) throw Error('Setting failed');
  }
  private async configure() {
    await this.setOption('錄下整段影片',this.next%2===1);
    if(this.next%2===1) await this.setOption('同時錄含骨架影片',true);
    await this.setOption('參考線',true);
    if(window.localCameraQA.rehearsal) await this.setOption('開始時提示音',false);
    if(!cameraVideo()?.paused || cameraVideo()?.srcObject) throw Error('Previous preview still playing');
  }
  prepare() {
    if(this.current||!setup()||this.ready||this.loadingAt!==null) return;
    const start=button(setup(),'準備量測')??button(setup(),'重試預載');
    if(!start) {this.message='找不到預載按鈕，請重新啟動。';return;}
    this.message='';this.loadingAt=performance.now();this.click(start);this.notify();
  }
  async open(trusted:boolean) {
    if(!trusted||this.busy||!this.consent||!this.ready||this.run||!['setup','ready'].includes(this.phase)) return;
    this.busy=true; this.message='';
    try {
      await this.configure();
      const open=openButton();
      if(!open||open.disabled||document.hidden||!this.consent||!this.ready) throw Error('Not ready');
      this.run=new Attempt(this.next,this.preload,this.lastStop);
      this.firstReadingSaved=false;
      this.openingAt=performance.now();this.warningAt=null;this.endedAt=null;
      this.phase='running';
      this.click(open);
      this.checkpoint('unload');
    } catch {
      if(this.run) {
        this.run.flag('settings');this.stop(true);
      }
      this.message='網站設定未就緒，請確認畫面或重新啟動。';
    } finally {this.busy=false;this.notify();}
  }
  mark() {
    const run=this.run;
    if(!run||this.phase!=='running'||run.row.start!==null||run.row.ready===null||!run.isValid) return;
    run.row.start=run.time;this.message='';this.checkpoint('unload');this.notify();
  }
  stop(cancel:boolean) {
    const run=this.run;
    if(!run||this.phase!=='running') return;
    if(cancel) run.flag('abort');
    const target=stopButton();
    if(target) {
      this.expectedControl=target;
      try { this.click(target); } finally {this.expectedControl=null;}
    }
    if(run.stopped===null) {
      run.flag('ended');
      run.stopClick(true);
      this.phase='stopping';
    }
    this.notify();
  }
  light(choice:Trial['lamp']) {
    const run=this.run;
    if(!run||!run.row.camera||run.stopped===null||this.busy) return;
    if(choice!==run.row.lamp) {
      run.row.lamp=choice;
      run.row.light=choice==='off' ? run.after : null;
      // An operator may need to close the window before confirming this round.
      this.checkpoint('save');
      this.notify();
    }
  }
  private checkpoint(reason:'unload'|'save') {
    const run=this.run;
    if(!run) return;
    const snapshot={...run.row,confirmed:false};
    if(snapshot.cause==='none') snapshot.cause=reason;
    void window.writeCameraCheck('checkpoint',snapshot).then(ok=>{
      if(!ok) this.message='暫存失敗，請留在此頁並檢查資料夾權限。';
    }).catch(()=>{this.message='紀錄程式已中斷，請停止並關閉視窗。';});
  }
  private update() {
    if(this.loadingAt!==null && setup()) {
      if(this.ready) {this.preload=round(performance.now()-this.loadingAt);this.loadingAt=null;}
      else if(button(setup(),'重試預載')) {this.loadingAt=null;this.message='預載未完成，請確認網路後重試。';}
    }
    const run=this.run;
    if(!run||!this.current) {if(this.phase==='setup'||this.message) this.notify();return;}
    run.observe();
    if(this.phase==='running') {
      if(!this.firstReadingSaved && run.row.ready!==null) {
        this.firstReadingSaved=true;this.checkpoint('unload');
      }
      if(openButton() && performance.now()-this.openingAt>500) {
        // No stop click is manufactured for a denial, a failed preview or an auto-stop.
        run.flag('ended');
        this.endedAt=performance.now();
        this.phase='stopping';
      } else if(run.time>90_000 || run.row.cause==='settings'||run.row.cause==='virtual') {
        run.flag('safety');this.stop(true);
      }
    }
    if(this.phase==='stopping') {
      this.warningAt??=performance.now();
      const wait=performance.now()-this.warningAt;
      if((run.row.cameraLive||run.row.canvasLive)&&wait>1500) run.emergency();
      if(run.complete || (this.endedAt!==null&&!run.row.cameraLive&&!run.row.canvasLive) || wait>=6500) {
        if(!run.complete && this.endedAt===null) run.flag('timeout');
        this.phase='review';
        this.checkpoint('save');
      }
    }
    this.notify();
  }
  async save(confirmed:boolean) {
    const run=this.run;
    if(!run||this.phase!=='review'||this.busy) return;
    const r=run.row;
    if(confirmed && (this.flags.length || r.lamp==='pending')) return;
    const snapshot={...r,confirmed};
    if(!confirmed && snapshot.cause==='none'&&!this.flags.length) snapshot.cause='repeat';
    this.busy=true;this.notify();
    try {
      if(!await window.writeCameraCheck('accept',snapshot)) throw Error('Write failed');
      this.rows.push(snapshot);
      this.lastStop=run.stopped; this.run=null; this.message='';
      if(this.rows.length>=goal || snapshot.cause==='safety'||snapshot.cause==='virtual'||snapshot.lamp==='on') {
        this.phase='end';
      } else {
        this.phase='ready';
        await this.configure();
        setup().scrollIntoView({block:'start'});
      }
    } catch {
      this.message=this.run?'寫入失敗，請重試儲存。':'已保留紀錄。請關閉視窗並重新啟動。';
      if(!this.run) this.phase='end';
    } finally {this.busy=false;this.notify();}
  }
  end() {
    if(!this.run && !this.busy) {this.phase='end';this.notify();}
  }
}
