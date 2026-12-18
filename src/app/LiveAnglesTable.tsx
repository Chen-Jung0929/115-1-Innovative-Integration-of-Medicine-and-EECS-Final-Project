import { OBLIQUE_NOTE } from './PelvicTilt';
import type { ReactNode } from 'react';
import type { LiveAngles, Sample } from '../domain/analysis';
import { plainReason, showDegrees, type TrackingNotice } from './plain';

const SIDE_NAME = { left: '左', right: '右' } as const;
type SideKey = keyof typeof SIDE_NAME;

/** Where the knee and hip numbers come from, above the table. */
export const liveAnglesTitle = (a: LiveAngles | undefined): string => !a ? '角度 · 站直約 0°'
  : a.source === 'model' ? '膝、髖是模型估計，站直為 0°'
  : a.source === '3d' ? '膝、髖是 3D 估計，站直時不一定是 0°'
  : a.view === 'side' ? '角度 · 站直約 0°'
  : a.view === null ? '看不出拍攝方向，膝、髖角度僅供參考' : '膝、髖彎曲：不是側面，誤差較大';

/**
 * Live numbers, big enough to read a few steps away: knee and hip with left and right next to each other, then the leans
 * that can be read from this camera angle. A row that does not suit the view is left out, not shown as N/A (ADR-169).
 */
export function LiveAnglesTable({ sample, side, notice, stalled, trunkHot = false, children }: { sample: Sample | undefined; side: 'left' | 'right' | 'both'; notice: TrackingNotice | null; stalled: boolean; /** The picture prompts about the trunk lean: its number is red too. */ trunkHot?: boolean; children?: ReactNode }) {
  const a = sample?.liveAngles, sides = (['left', 'right'] as const).filter(s => side === 'both' || side === s);
  const value = (v: number | null | undefined) => { const text = showDegrees(v); return <span className={text === 'N/A' ? 'angle na' : 'angle'}>{text}</span>; };
  const missing = (joint: 'knee' | 'hip', s: SideKey) => {
    const angle = joint === 'knee' ? sample?.[s] : sample?.posture?.final.hip[s];
    return !sample ? stalled ? '畫面卡住了' : '尚未量到' : angle?.valid ? '' : plainReason(angle, true, notice);
  };
  const note = (joint: 'knee' | 'hip') => {
    const why = sides.map(s => [s, missing(joint, s)] as const).filter(([, text]) => text);
    if (!why.length) return '';
    const same = why.length === sides.length && why.every(([, text]) => text === why[0]![1]);
    return same ? why[0]![1] : why.map(([s, text]) => `${SIDE_NAME[s]}：${text}`).join('；');
  };
  const joints = [['knee', '膝彎曲'], ['hip', '髖彎曲']] as const;
  return <div className="measurements live-angles">
    <table>
      {sides.length > 1 && <thead><tr><td />{sides.map(s => <th key={s} scope="col">{SIDE_NAME[s]}</th>)}</tr></thead>}
      <tbody>
        {joints.map(([joint, name]) => <tr key={joint}>
          <th scope="row">{sides.length > 1 ? name : `${SIDE_NAME[sides[0]!]}${name}`}{note(joint) && <span className="metric-note">{note(joint)}</span>}</th>
          {sides.map(s => <td key={s}>{value(a?.[joint][s])}</td>)}
        </tr>)}
        {a?.view === 'side' && <tr className={trunkHot && a.trunkLean !== null ? 'warn' : undefined}><th scope="row">上身前傾</th><td colSpan={sides.length}>{value(a.trunkLean)}</td></tr>}
        {(a?.view === 'side' || a?.view === 'oblique') && <tr className={a.view === 'oblique' && a.shankLean ? 'caution' : undefined}>
          <th scope="row">小腿前傾{a.shankLean && <span className="metric-note">{a.view === 'oblique' ? `${OBLIQUE_NOTE}（${SIDE_NAME[a.shankLean.side]}腳）` : `${SIDE_NAME[a.shankLean.side]}腳`}</span>}</th>
          <td colSpan={sides.length}>{value(a.shankLean?.deg)}</td></tr>}
      </tbody>
    </table>
    {children && <details className="explain"><summary>怎麼算？</summary><div>{children}</div></details>}
  </div>;
}
