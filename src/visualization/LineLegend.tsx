import type { ViewKind } from '../biomechanics/lateral';
import { ALERT, BODY, EST, LEFT, REF, REF_OLD, RIGHT, TRUNK } from './overlayStyle';

type Item = [text: string, color: string, dashed: boolean];

/**
 * Colour key under the video: four meanings always in sight, each line's name one tap away.
 * `checks`: the squat check lines are drawn; `standing`: the same lines on the live page, without prompts; `guides`: the Beta lines are drawn; `alerts`: the live page draws what to correct in red; `pelvis`: which estimated pelvis points.
 */
export function LineLegend({ view, checks = true, standing = false, guides = false, alerts = false, live = false, oldBaseline = false, baseline = true, legs = false, pelvis, names = false, onNames, onStanding }: {
  view: ViewKind | null | undefined; checks?: boolean; standing?: boolean; guides?: boolean; alerts?: boolean; live?: boolean; oldBaseline?: boolean; /** The clip has a standing second, so the lines that start from it are drawn. */ baseline?: boolean; /** The legs are drawn from the front too (a clip that is not checked as a squat). */ legs?: boolean; pelvis?: 'side' | 'frontal' | undefined;
  /** Line names written on the picture, and the switch for it (left out where the overlay cannot show them). */ names?: boolean; onNames?: (on: boolean) => void;
  /** Switch for the blue lines (live page; left out where the view has none). */ onStanding?: ((on: boolean) => void) | undefined;
}) {
  const side = view === 'side', oblique = view === 'oblique', items: Item[] = [];
  if (side) items.push([checks || live || standing ? '上身（髖到肩）和小腿' : '上身（髖到肩）', BODY, false]);
  else items.push([oblique || legs ? '肩線、髖關節連線、身體中線、大腿、小腿' : '肩線、髖關節連線、身體中線', BODY, false]);
  if (checks || standing) {
    if (baseline) items.push(side ? ['基準線：站直時過腳踝的垂直線', REF, false] : ['基準線：站直時的身體中線', REF, false]);
    if (oldBaseline) items.push(['淡色基準線：腳已移動，暫不判斷', REF_OLD, true]);
    items.push(['腳尖線：看膝蓋的位置', REF, true], ...(oblique || (!side && !baseline) ? [] : [side ? ['過髖的垂直線：看上身前傾', REF, true] as Item : ['站直時的肩線和髖線：看有沒有歪', REF, true] as Item]));
  }
  if (guides) {
    items.push(['手腳對齊線：舉手時才出現', REF, true]);
    if (side) items.push(['小腿方向：蹲得夠低時，和上身比較', REF, true]); else items.push([checks ? '色塊：膝蓋偏離腳尖線多少，紅色是偏太多' : '色塊：膝蓋偏離腳尖線多少', BODY, false]);
    items.push([side ? '十字準星（中間實心）：身體重心的大概位置，實際通常再後面一點' : '十字準星（中間實心）：身體重心', EST, true]);
  }
  if (pelvis) items.push([pelvis === 'side' ? 'C7、PSIS、ASIS：團隊模型估計的標記點，看骨盆前後；手舉高擋住後頸時不顯示 C7' : '兩側 ASIS：團隊模型估計的標記點，看骨盆左右高低', EST, true]);
  items.push(['右腿的角度', RIGHT, false], ['左腿的角度', LEFT, false], ...(side || oblique ? [['上身前傾的角度', TRUNK, false] as Item] : []));
  const key: [string, string][] = [['身體', BODY], ...(checks || standing || guides ? [['參考線', REF] as [string, string]] : []), ...(guides || pelvis ? [['估計位置', EST] as [string, string]] : []), ...(checks || alerts ? [['要注意', ALERT] as [string, string]] : [])];
  return <div className="line-legend-row"><details className="line-legend">
    <summary aria-label="標線說明"><span className="line-key">{key.map(([t, c]) => <span key={t}><i style={{ background: c }} />{t}</span>)}</span></summary>
    <ul>{items.map(([t, c, dashed]) => <li key={t}><span className="swatch"><i style={{ borderTopColor: c, borderTopStyle: dashed ? 'dashed' : 'solid' }} /></span>{t}</li>)}</ul>
    <p>字的顏色和它說的線相同。{checks ? '骨架變紅的地方和紅底白字：超過門檻；' : alerts && '骨架變紅的地方和左上角的紅色標籤：要注意的地方；'}有框的字：值得留意的觀察或狀態；沒有框的字：線的名稱或正常數值。</p>
    {oblique && standing && <p>斜角只畫線，不判斷姿勢：從斜的方向看，膝蓋和腳尖線本來就會錯開。</p>}
    {side && (checks || standing) && <p>「%」是和小腿長度相比。</p>}
    {onNames && <p>覺得字太多，可以關掉「顯示全部文字」，{checks ? '只留角度和偏掉的地方' : alerts || guides ? '只留角度和提醒' : '只留角度'}。</p>}
  </details>
    {onNames && <label className="switch"><input type="checkbox" role="switch" checked={names} onChange={e => onNames(e.target.checked)} /><span>顯示全部文字</span></label>}
    {onStanding && <label className="switch standing-switch"><input type="checkbox" role="switch" checked={standing} onChange={e => onStanding(e.target.checked)} /><span>藍色參考線</span></label>}
    {guides && <p className="small muted">Beta 參考線是畫面估計，僅供參考。{live && '光線不足或腿和背景分不開時會跳動。'}</p>}
  </div>;
}
