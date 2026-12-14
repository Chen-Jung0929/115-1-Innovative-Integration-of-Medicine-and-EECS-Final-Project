import { useEffect, useRef, useState, type ReactNode } from 'react';

export function PairReviewWindow({ ready, visible, children }: {ready:boolean;visible:boolean;children:ReactNode}) {
  const [expanded,setExpanded] = useState(false);
  const shell = useRef<HTMLDivElement>(null), toggle = useRef<HTMLButtonElement>(null);
  const active = ready && visible && expanded;
  useEffect(()=>{
    if (!ready || !visible) setExpanded(false);
  },[ready,visible]);

  return <div ref={shell} className={'pair-review-window'+(active?' pair-review-expanded':'')}
    role={active ? 'dialog' : undefined} aria-label={active?'放大對照':undefined} aria-modal={active||undefined}
    onKeyDown={e=>{
      if (!active) return;
      if (e.key==='Escape') { e.preventDefault();setExpanded(false);toggle.current?.focus(); }
      if (e.key==='Tab') {
        const controls = Array.from(shell.current?.querySelectorAll<HTMLElement>('button:not([disabled]), input:not([disabled]), select:not([disabled])') ?? [])
          .filter(el=>el.getClientRects().length>0);
        if (e.shiftKey && document.activeElement===controls[0]) {e.preventDefault();controls.at(-1)?.focus();}
        else if (!e.shiftKey && document.activeElement===controls.at(-1)) {e.preventDefault();controls[0]?.focus();}
      }
    }}>
    {ready && <div className="pair-window-toolbar">
      <button ref={toggle} className="secondary" onClick={()=>setExpanded(v=>!v)} aria-expanded={active}>{active?'退出放大':'放大對照'}</button>
      {active && <span className="small muted">Esc 退出</span>}
    </div>}
    {children}
  </div>;
}
