import type { ViewKind } from '../biomechanics/lateral';
import { checksRan, type FrontalFrame } from '../motion/frontalTimeline';
import { TRACKING_TEXT, type TrackingNotice } from '../app/plain';

export const VIEW_HOLD_MS = 600;
const NAMES: Record<ViewKind, string> = { side: '側面拍攝', oblique: '斜角拍攝', frontal: '正面拍攝' };
/** Shorter wording for the two prompts that name body lines instead of what is wrong. */
const PLAIN_CUE: Record<string, string> = { pelvis: '兩邊髖部不一樣高', 'trunk-tibia': '上身太往前倒' };
export interface Pill { tone: 'ok' | 'warn' | 'bad' | 'wait'; text: string; detail?: string }

/** Which camera angle it is, when that alone already decides the pill (oblique or unclear). */
function viewPill(view: ViewKind | null): Pill | null {
  if (view === 'side' || view === 'frontal') return null;
  return { tone: 'warn', text: `⚠ ${view ? NAMES[view] : '看不出拍攝角度'}・數字僅供參考`, detail: '請轉成正側面或正面再拍' };
}

/** Live camera: there are no posture checks there, so green only says that the camera angle is fine. */
export const livePill = (view: ViewKind): Pill => viewPill(view) ?? { tone: 'ok', text: `✓ ${NAMES[view]}・角度可以` };

/**
 * ADR-167: the one line a patient or therapist reads first, for the frame on screen. Same facts as FrontalCuePanel under the
 * video. `view` = detected angle of the whole clip. Green only when the checks could run on this frame and found nothing.
 */
export function uploadPill({ view, frame, notice, checks }: { view: ViewKind | null; frame: FrontalFrame | undefined; notice: TrackingNotice | null | undefined; checks: boolean }): Pill | null {
  if (!frame) return null;
  const angle = viewPill(view);
  if (notice?.blocking) return { tone: 'wait', text: TRACKING_TEXT[notice.cause].problem, detail: '這一格暫不判斷' };
  if (!frame.tracked) return { tone: 'wait', text: '這一格看不清楚', detail: '暫不判斷' };
  if (angle) return angle;
  const name = NAMES[view!];
  if (!checks) return { tone: 'wait', text: name };
  if (frame.manual && frame.approximate) return { tone: 'warn', text: `⚠ ${name}・檢查方式不符`, detail: '請把「檢查方式」改成自動判斷' };
  if (frame.cues.length) {
    const { id, text } = frame.cues[0]!, first = PLAIN_CUE[id] ?? text.replace(/（.*）$/, '');
    return { tone: 'bad', text: `⚠ ${first}${frame.cues.length > 1 ? `，等 ${frame.cues.length} 項` : ''}`, detail: name };
  }
  if (notice) return { tone: 'warn', text: `⚠ ${TRACKING_TEXT[notice.cause].problem}`, detail: TRACKING_TEXT[notice.cause].video };
  if (frame.view !== 'side' && frame.baseline.state !== 'locked') return { tone: 'wait', text: name, detail: '找不到站直的畫面，暫不判斷' };
  if (!checksRan(frame)) return { tone: 'wait', text: name, detail: '有部位看不清楚，暫不判斷' };
  return { tone: 'ok', text: `✓ ${name}・姿勢沒有超出範圍` };
}

export function StatusPill({ pill }: { pill: Pill | null }) {
  return pill && <p className={`status-pill ${pill.tone}`}>{pill.text}{pill.detail && <span>{pill.detail}</span>}</p>;
}

/** Live camera: show or switch a view only after it holds, so a wrong first frame or a value near a limit does not flash. */
export function createViewHold(holdMs = VIEW_HOLD_MS) {
  let shown: ViewKind | null = null, pending: { view: ViewKind | null; since: number } | null = null;
  return {
    update(timeMs: number, view: ViewKind | null): ViewKind | null {
      if (view === shown) pending = null;
      else if (!pending || pending.view !== view) pending = { view, since: timeMs };
      else if (timeMs - pending.since >= holdMs) { shown = view; pending = null; }
      return shown;
    },
    reset() { shown = null; pending = null; },
  };
}
