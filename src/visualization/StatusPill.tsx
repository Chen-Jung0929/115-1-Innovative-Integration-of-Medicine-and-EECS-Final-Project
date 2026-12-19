import type { ViewKind } from '../biomechanics/lateral';
import { deepEnough, type Cue } from '../motion/frontalCues';
import { checksRan, type FrontalFrame } from '../motion/frontalTimeline';
import type { FlexionSource } from '../motion/primaryAngle';
import { TRACKING_TEXT, type TrackingNotice } from '../app/plain';

export const VIEW_HOLD_MS = 600;
const DEEP = '蹲得夠深';
const NAMES: Record<ViewKind, string> = { side: '側面拍攝', oblique: '斜角拍攝', frontal: '正面拍攝' };
/** Shorter wording for the two prompts that name body lines instead of what is wrong. */
const PLAIN_CUE: Record<string, string> = { pelvis: '兩邊髖部不一樣高', 'trunk-tibia': '上身太往前倒' };
/** What the short wording leaves out: the side, or the other places drawn in red. */
const rest = ({ id, text }: Pick<Cue, 'id' | 'text'>) => {
  const inside = text.match(/（(.*)）$/)?.[1];
  if (id === 'pelvis') return text.match(/往([左右])傾/)?.[1]?.concat('邊比較低');
  if (id === 'head') return inside?.concat('偏');
  return id === 'trunk' || inside?.startsWith('肩膀也') ? inside : undefined;
};
export interface Pill { tone: 'ok' | 'warn' | 'bad' | 'wait'; text: string; detail?: string }

/** Where the big knee and hip numbers of an oblique or unclear clip come from. In the lab, from cameras placed at ±45°, the angle model is about as good as from the side (ADR-114, 115). The 3D fallback says what it is, in the words of the live page (ADR-170). */
const SOURCE: Record<FlexionSource, string> = { model: '膝、髖由模型估計', '3d': '膝、髖是 3D 估計', '2d': '膝、髖角度僅供參考' };

/**
 * Live camera: only some checks run there (ADR-168), so red names what they found and nothing is ever green. Otherwise
 * it only names the camera angle: which one to use depends on what the therapist wants to look at.
 */
export function livePill(view: ViewKind | null, cues: readonly Pick<Cue, 'id' | 'text'>[] = [], notice?: Pick<TrackingNotice, 'cause' | 'blocking'> | null, flexion?: FlexionSource, deep = false): Pill | null {
  const why = notice && TRACKING_TEXT[notice.cause];
  if (why && notice.blocking) return { tone: 'wait', text: why.problem, detail: why.live };
  if (why && (view === 'oblique' || !cues.length)) return { tone: 'warn', text: `⚠ ${why.problem}`, detail: why.live };
  if (!view) return null;
  const low = view === 'side' && deep && DEEP;
  if (cues.length && view !== 'oblique') return badPill(NAMES[view], cues, why?.problem, low);
  const detail = view === 'oblique' ? flexion && SOURCE[flexion] : low;
  return { tone: 'wait', text: NAMES[view], ...(detail && { detail }) };
}

const plainCue = ({ id, text }: Pick<Cue, 'id' | 'text'>) => PLAIN_CUE[id] ?? text.replace(/（.*）$/, '');
/** The first problem in large text, everything else on the second line. */
const badPill = (name: string, cues: readonly Pick<Cue, 'id' | 'text'>[], ...more: (string | null | undefined | false)[]): Pill =>
  ({ tone: 'bad', text: `⚠ ${plainCue(cues[0]!)}`, detail: [name, rest(cues[0]!), cues.length > 1 && `還有：${cues.slice(1).map(c => [plainCue(c), rest(c)].filter(Boolean).join('，')).join('、')}`, ...more].filter(Boolean).join('・') });

/**
 * ADR-167, 168: the one line a patient or therapist reads, for the frame on screen; there is no second line under the video.
 * `view` = detected angle of the whole clip. Green only when the checks could run on this frame and found nothing.
 */
export function uploadPill({ view, frame, notice, checks, flexion, exercise = [] }: { view: ViewKind | null; frame: FrontalFrame | undefined; notice: TrackingNotice | null | undefined; checks: boolean; flexion: FlexionSource; /** Prompts of an exercise other than the squat (ADR-181). */ exercise?: readonly Cue[] }): Pill | null {
  if (!frame) return { tone: 'wait', text: '這一格沒有分析結果' };
  if (notice?.blocking) return { tone: 'wait', text: TRACKING_TEXT[notice.cause].problem, detail: '這一格暫不判斷' };
  if (!frame.tracked) return { tone: 'wait', text: '這一格看不清楚', detail: '暫不判斷' };
  if (exercise.length && view) return badPill(NAMES[view], exercise, notice && TRACKING_TEXT[notice.cause].problem);
  // Neutral: the angles can be read, but the posture limits were not made for this view.
  if (view !== 'side' && view !== 'frontal') return { tone: 'wait', text: view ? NAMES[view] : '看不出拍攝方向', detail: SOURCE[flexion] };
  const name = `${NAMES[view]}${checks && frame.manual ? '（手動）' : ''}`;
  if (!checks) return { tone: 'wait', text: name };
  if (frame.manual && frame.approximate) return { tone: 'warn', text: `⚠ ${NAMES[view]}・檢查方式不符`, detail: '請把「檢查方式」改成自動判斷' };
  const side = frame.view === 'side', deep = side && deepEnough(frame.lateral) && DEEP;
  // The shoulder check needs the standing line; the knee and trunk checks run without it.
  const line = side && (frame.sideBaseline.state !== 'locked' ? '肩膀位置還沒判斷' : frame.sideFootAway && '腳移動了，肩膀位置暫不判斷');
  if (frame.cues.length) return badPill(name, frame.cues, notice && TRACKING_TEXT[notice.cause].problem, deep, line);
  if (notice) return { tone: 'warn', text: `⚠ ${TRACKING_TEXT[notice.cause].problem}`, detail: TRACKING_TEXT[notice.cause].video };
  if (!side && frame.baseline.state !== 'locked') return { tone: 'wait', text: name, detail: frame.relocking ? '這一段沒有站直約 1 秒，暫不判斷' : '找不到站直的畫面，暫不判斷' };
  if (!checksRan(frame)) return { tone: 'wait', text: name, detail: '有部位看不清楚，暫不判斷' };
  const detail = [name, deep, line].filter(Boolean).join('・');
  return { tone: 'ok', text: '✓ 姿勢沒有超出範圍', detail };
}

/** Only this small disc is coloured. Its shape differs too, so it does not rely on colour alone. */
const Icon = ({ tone }: { tone: Pill['tone'] }) => tone === 'wait' ? null : <svg className="pill-icon" viewBox="0 0 24 24" role="img" aria-label={tone === 'ok' ? '正常' : '注意'}>
  <circle cx="12" cy="12" r="12" /><path d={tone === 'ok' ? 'M6.8 12.6l3.5 3.5 7-7.6' : 'M12 6.2v7M12 17.4v.1'} /></svg>;

export function StatusPill({ pill }: { pill: Pill | null }) {
  return pill && <p className={`status-pill ${pill.tone}`} role="status"><Icon tone={pill.tone} />
    <span className="pill-text">{pill.text.replace(/^[✓⚠] /, '')}{pill.detail && <span className="pill-detail">{pill.detail}</span>}</span></p>;
}

/** Live camera: show or switch a view only after it holds, so a wrong first frame or a value near a limit does not flash. */
export function createViewHold<T = ViewKind>(holdMs = VIEW_HOLD_MS) {
  let shown: T | null = null, pending: { view: T | null; since: number } | null = null;
  return {
    update(timeMs: number, view: T | null): T | null {
      if (view === shown) pending = null;
      else if (!pending || pending.view !== view) pending = { view, since: timeMs };
      else if (timeMs - pending.since >= holdMs) { shown = view; pending = null; }
      return shown;
    },
    reset() { shown = null; pending = null; },
  };
}
