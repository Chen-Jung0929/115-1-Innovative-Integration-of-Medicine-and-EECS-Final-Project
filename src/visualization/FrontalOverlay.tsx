import { useEffect, useRef, type ReactNode } from 'react';
import type { Sample } from '../domain/analysis';
import { FRONTAL_LANDMARKS as L, frontalFrame, headPoint } from '../biomechanics/frontal';
import { sourcePoint, type Point } from '../biomechanics/knee';
import { FEET_HINT, feetInView, footInView } from '../biomechanics/feet';
import { LATERAL_INDICES, SIDE_PLUMB_INDICES } from '../biomechanics/lateral';
import { deepEnough, type BodyPart } from '../motion/frontalCues';
import { OBLIQUE_MIN_SHOULDER_RATIO, type FrontalFrame } from '../motion/frontalTimeline';
import type { TrackingNotice } from '../app/plain';
import { OBLIQUE_TIP } from '../app/shootingTips';
import { PELVIS_COLOR, PELVIS_LEGEND, PELVIS_LEGEND_FRONTAL } from './PelvisOverlay';

const BASE = '#ff5a36', LINE = '#ffd166', ALERT = '#ff2d55', TRUNK = '#5ab0ff', TOE = '#7cf0c0';
/** Locked baseline the feet have left (ADR-102): kept only as a faded old position until a new standing lock. */
const OLD_BASE = 'rgba(255,90,54,.45)', OLD_LABEL = '舊位置，等重新站直', WHOLE_VIDEO_AWAY = '腳不在這條線上（整段影片的站姿位置）';

/**
 * Draws the handout p.5 landmarks, the locked heel-midpoint baseline and the frontal check lines on
 * top of the video. Drawing only: every number comes from motion/frontalTimeline.ts.
 */
/**
 * `shoulderLabelForward` (ADR-107): when the point model draws C7, it sits just above and behind the shoulder, where the
 * centred 「肩在線前／後」 value would go, so the value starts at the shoulder and runs toward the front instead.
 */
export function FrontalOverlay({ sample, frame, width, height, shoulderLabelForward = false }: { sample: Sample | undefined; frame: FrontalFrame | undefined; width: number; height: number; shoulderLabelForward?: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const ctx = ref.current?.getContext('2d'); if (!ctx) return;
    ctx.clearRect(0, 0, width, height);
    if (!sample || !frame || !sample.tracking.accepted || (sample.review && sample.review.label !== 'correct-target')) return;
    const unit = Math.max(2.5, width / 170);
    const hot = new Set<BodyPart>(frame.cues.flatMap(c => c.parts));
    const pt = (i: number): Point | null => { const p = sourcePoint(sample.landmarks, i, width, height); return typeof p === 'string' ? null : p; };
    const line = (a: Point, b: Point, color: string, w = unit, dash: number[] = []) => {
      ctx.setLineDash(dash); ctx.lineCap = 'round';
      // Dark halo so lines stay visible on any background.
      ctx.strokeStyle = 'rgba(0,0,0,.55)'; ctx.lineWidth = w + unit * 1.2; ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
      ctx.strokeStyle = color; ctx.lineWidth = w; ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke(); ctx.setLineDash([]);
    };
    const dot = (p: Point, color: string, r = unit * 1.6) => { ctx.fillStyle = color; ctx.strokeStyle = '#101b1e'; ctx.lineWidth = unit * 0.5; ctx.beginPath(); ctx.arc(p.x, p.y, r, 0, 2 * Math.PI); ctx.fill(); ctx.stroke(); };
    const label = (text: string, at: Point, color: string, align: CanvasTextAlign = 'left') => {
      ctx.font = `700 ${Math.round(unit * 5)}px system-ui, sans-serif`; ctx.textAlign = align; ctx.textBaseline = 'middle';
      ctx.lineWidth = unit * 1.4; ctx.strokeStyle = 'rgba(0,0,0,.75)'; ctx.strokeText(text, at.x, at.y); ctx.fillStyle = color; ctx.fillText(text, at.x, at.y);
    };
    /** Label beside a vertical line at x: to its right, or to its left when it would run off the frame. */
    const besideLine = (text: string, x: number, y: number, color: string) => {
      ctx.font = `700 ${Math.round(unit * 5)}px system-ui, sans-serif`;
      const w = ctx.measureText(text).width;
      // Right of the line if it fits, else left of it; either way clamped inside the frame.
      const left = x + unit * 3 + w <= width ? x + unit * 3 : x - unit * 3 - w;
      label(text, { x: Math.max(unit, Math.min(width - w - unit, left)), y }, color);
    };
    /** Line through `c` at `tiltDeg` (+ = person's left side lower), half-length `half`. */
    const tilted = (c: Point, tiltDeg: number, half: number, leftDir: number): [Point, Point] => {
      const r = tiltDeg * Math.PI / 180, dx = Math.cos(r) * half * leftDir, dy = Math.sin(r) * half;
      return [{ x: c.x + dx, y: c.y + dy }, { x: c.x - dx, y: c.y - dy }];
    };
    const n = frame.neutral;
    /** Field report 2026-12-14: a toe hidden by a desk was still drawn. Hide its line and ask for the feet instead. */
    const feetHint = () => {
      ctx.font = `700 ${Math.round(unit * 5)}px system-ui, sans-serif`;
      // Above the video's own control bar, which covers roughly the bottom 8 % while it is shown.
      const w = ctx.measureText(FEET_HINT).width, y = height * 0.87;
      ctx.fillStyle = 'rgba(0,0,0,.6)'; ctx.fillRect((width - w) / 2 - unit * 2, y - unit * 4, w + unit * 4, unit * 8);
      label(FEET_HINT, { x: width / 2, y }, '#fff', 'center');
    };

    // Side view (handout p.12): toe plumb line, trunk vs vertical, values next to the body.
    if (frame.view === 'side' && frame.lateral) {
      const lat = frame.lateral;
      const [S, H, K, A, E, toePoint] = LATERAL_INDICES[lat.side].map(i => pt(i));
      const toeClear = footInView(sample.landmarks, lat.side);
      const T = toeClear ? toePoint : null;
      const kc = hot.has('side-knee') ? ALERT : TOE, tc = hot.has('side-trunk') ? ALERT : TRUNK;
      // Value labels go on the side the person faces (heel → toe), so they never run back across the hip (ADR-105).
      const front = T && E ? (Math.sign(T.x - E.x) || 1) : 1;
      // Side baseline: locked vertical through the near MediaPipe ankle point, a stand-in for the lateral malleolus (~2 cm anterior in a true side view), drawn first so the body lines sit on top.
      const sb = frame.sideBaseline;
      if (sb.state === 'locked' && frame.sideFootAway) {
        line({ x: sb.x, y: 0 }, { x: sb.x, y: Math.min(height, sb.heelY + unit * 8) }, OLD_BASE, unit * 0.9, [unit * 3, unit * 2.5]);
        besideLine(frame.sideCalibration === 'whole-video' ? WHOLE_VIDEO_AWAY : OLD_LABEL, sb.x, unit * 6, 'rgba(255,255,255,.75)');
      } else if (sb.state === 'locked') {
        const bc = hot.has('side-plumb') ? ALERT : BASE;
        // Prompted: thicker, so the alert reads even though the alert red is close to the line red.
        line({ x: sb.x, y: 0 }, { x: sb.x, y: Math.min(height, sb.heelY + unit * 8) }, bc, hot.has('side-plumb') ? unit * 2 : unit * 1.1);
        label('基準線（腳踝）', { x: sb.x + unit * 3, y: unit * 6 }, bc);
        const ear = pt(SIDE_PLUMB_INDICES[lat.side].ear);
        if (ear) dot(ear, '#fff', unit * 1.6);
        const sh = frame.sidePlumb?.shoulder;
        if (S && sh?.valid) {
          line({ x: sb.x, y: S.y }, S, bc, unit * 0.7, [unit * 1.5, unit * 1.5]);
          const shText = `肩${sh.value >= 0 ? '在線前' : '在線後'} ${Math.round(Math.abs(sh.value) * 100)}%小腿長`;
          if (shoulderLabelForward) {
            // Start a little in front of the shoulder (clear of the C7 circle), kept inside the frame.
            ctx.font = `700 ${Math.round(unit * 5)}px system-ui, sans-serif`;
            const w = ctx.measureText(shText).width;
            const x = front > 0 ? Math.min(S.x + unit * 4, width - w - unit) : Math.max(S.x - unit * 4, w + unit);
            label(shText, { x, y: S.y - unit * 7 }, bc, front > 0 ? 'left' : 'right');
          } else label(shText, { x: S.x, y: S.y - unit * 7 }, bc, 'center');
        }
      }
      if (T && K) {
        line({ x: T.x, y: T.y }, { x: T.x, y: K.y - unit * 14 }, kc, unit, [unit * 2.5, unit * 1.8]);
        label('腳尖線', { x: T.x + unit * 3, y: T.y - unit * 6 }, kc);
      }
      if (H && S) {
        const len = Math.hypot(S.x - H.x, S.y - H.y);
        line(H, { x: H.x, y: H.y - len }, 'rgba(255,255,255,.9)', unit * 0.7, [unit * 2.5, unit * 2]);
        line(H, S, tc, unit * 1.2);
        if (lat.trunkLean.valid) label(`上身前傾 ${Math.round(lat.trunkLean.value)}°`, { x: front > 0 ? Math.max(H.x, S.x) + unit * 4 : Math.min(H.x, S.x) - unit * 4, y: (H.y + S.y) / 2 }, tc, front > 0 ? 'left' : 'right');
      }
      if (A && K) line(A, K, 'rgba(255,255,255,.75)', unit * 0.8);
      if (K && lat.kneeForward.valid && toeClear) {
        const v = lat.kneeForward.value;
        label(v > 0 ? `膝超過腳尖 ${Math.round(v * 100)}%小腿長` : '膝在腳尖後方', { x: K.x + front * unit * 5, y: K.y }, kc, front > 0 ? 'left' : 'right');
      }
      for (const q of [S, H, A, E]) if (q) dot(q, '#fff', unit * 1.6);
      if (K) dot(K, hot.has('side-knee') ? ALERT : '#fff', unit * 2.2);
      if (T) dot(T, TOE);
      if (!toeClear) feetHint();
      return;
    }
    const f = frame.approximate ? frontalFrame(sample.landmarks, width, height, OBLIQUE_MIN_SHOULDER_RATIO) : frontalFrame(sample.landmarks, width, height);
    // Every remaining line is a FRONTAL check: in an oblique view draw nothing (the prompt box asks for a frontal/side recording).
    if (frame.view !== 'frontal' || typeof f === 'string') return;
    // Vertical baseline, locked at the standing calibration.
    const b = frame.baseline;
    if (b.state === 'locked' && frame.footAway) { line({ x: b.x, y: 0 }, { x: b.x, y: Math.min(height, b.heelY + unit * 4) }, OLD_BASE, unit * 1, [unit * 3, unit * 2.5]); besideLine(OLD_LABEL, b.x, unit * 8, 'rgba(255,255,255,.75)'); }
    else if (b.state === 'locked') { line({ x: b.x, y: 0 }, { x: b.x, y: Math.min(height, b.heelY + unit * 4) }, BASE, unit * 1.3); label('基準線', { x: b.x + unit * 3, y: unit * 8 }, BASE); }

    if (typeof f !== 'string') {
      const half = (a: Point, c: Point) => Math.hypot(a.x - c.x, a.y - c.y) / 2 * 1.6;
      const sideX = (a: Point, c: Point) => Math.max(a.x, c.x) + unit * 4;
      // Standing reference (white dashed): how the line looked while standing, moved with the body.
      if (n) {
        const [r1, r2] = tilted(f.shoulderMid, n.shoulderTilt, half(f.ls, f.rs), f.leftDir); line(r1, r2, 'rgba(255,255,255,.9)', unit * 0.7, [unit * 2.5, unit * 2]);
        const [q1, q2] = tilted(f.hipMid, n.pelvisTilt, half(f.lh, f.rh), f.leftDir); line(q1, q2, 'rgba(255,255,255,.9)', unit * 0.7, [unit * 2.5, unit * 2]);
      }
      const [s1, s2] = tilted(f.shoulderMid, Math.atan2(f.ls.y - f.rs.y, Math.abs(f.ls.x - f.rs.x)) * 180 / Math.PI, half(f.ls, f.rs), f.leftDir);
      const sc = hot.has('shoulder') ? ALERT : LINE; line(s1, s2, sc, unit); label('肩線', { x: sideX(s1, s2), y: f.shoulderMid.y }, sc);
      const [p1, p2] = tilted(f.hipMid, Math.atan2(f.lh.y - f.rh.y, Math.abs(f.lh.x - f.rh.x)) * 180 / Math.PI, half(f.lh, f.rh), f.leftDir);
      const pc = hot.has('pelvis') ? ALERT : LINE; line(p1, p2, pc, unit); label('髖關節連線', { x: sideX(p1, p2), y: f.hipMid.y }, pc);
      const tc = hot.has('trunk') ? ALERT : TRUNK; line(f.hipMid, f.shoulderMid, tc, unit, [unit * 3, unit * 2]);
      dot(f.shoulderMid, LINE); // left–right stand-in for 胸骨上緣 (height not verified; ~1–4 cm below sternum markers in mocap)
      dot(f.hipMid, LINE); // left–right stand-in for 恥骨聯合 (height not verified)
    }
    // Toe plumb lines (handout p.11): vertical through each toe up to above the knee.
    const clear = { left: footInView(sample.landmarks, 'left'), right: footInView(sample.landmarks, 'right') };
    // Same rule as the live start: an oblique view (drawn here as approximate frontal) needs only the near foot.
    const feetOk = feetInView(sample.landmarks, width, height).ok;
    for (const [toe, knee, part, foot] of [[L.leftToe, L.leftKnee, 'knee-left', 'left'], [L.rightToe, L.rightKnee, 'knee-right', 'right']] as const) {
      const t = clear[foot] ? pt(toe) : null, k = pt(knee);
      const c = hot.has(part) ? ALERT : TOE;
      if (t && k) line({ x: t.x, y: t.y }, { x: t.x, y: k.y - unit * 10 }, c, unit * 0.8, [unit * 2, unit * 1.6]);
      if (k) dot(k, hot.has(part) ? ALERT : '#fff', unit * 2);
      if (t) dot(t, TOE);
    }
    const lt = clear.left ? pt(L.leftToe) : null, rt = clear.right ? pt(L.rightToe) : null, lk = pt(L.leftKnee), rk = pt(L.rightKnee);
    if (!feetOk) feetHint();
    if (lt && rt && lk && rk) label('腳尖線', { x: Math.max(lt.x, rt.x) + unit * 3, y: (Math.min(lk.y, rk.y) + Math.max(lt.y, rt.y)) / 2 }, hot.has('knee-left') || hot.has('knee-right') ? ALERT : TOE);
    for (const i of [L.leftShoulder, L.rightShoulder]) { const p = pt(i); if (p) dot(p, hot.has('shoulder') ? ALERT : '#fff', unit * 2); }
    for (const i of [L.leftHip, L.rightHip]) { const p = pt(i); if (p) dot(p, hot.has('pelvis') ? ALERT : '#fff', unit * 2); }
    for (const i of [L.leftHeel, L.rightHeel]) { const p = pt(i); if (p) dot(p, BASE, unit * 1.3); }
    for (const i of [L.leftEar, L.rightEar, L.nose]) { const p = pt(i); if (p) dot(p, '#fff', unit * 1.1); }
    const h = headPoint(sample.landmarks, width, height);
    if (typeof h !== 'string') dot(h, hot.has('head') ? ALERT : '#fff', unit * 2.2);
  }, [sample, frame, width, height, shoulderLabelForward]);
  return <canvas ref={ref} width={width} height={height} className="frontal-layer" aria-label="姿勢檢查疊圖：點位、基準線與檢查線" />;
}

/** Plain-language prompt box shown under the video (it used to cover the head and the baseline label). */
export function FrontalCuePanel({ frame, hasSample, notice }: { frame: FrontalFrame | undefined; hasSample: boolean; notice?: TrackingNotice | null }) {
  const cueList = (cues: FrontalFrame['cues']) => <ul>{cues.map(c => <li key={c.id}>⚠ {c.text}</li>)}</ul>;
  let body: ReactNode;
  let hintUsed = false;
  const OK = <p className="cue-ok">✓ 姿勢在基準線附近</p>, SIDE_OK = <p className="cue-ok">✓ 側面：膝蓋與上身在範圍內</p>;
  // Side baseline not drawn yet: say so, the knee and trunk checks still apply without it.
  const sideMoved = frame?.view === 'side' && frame.tracked && frame.sideBaseline.state === 'locked' && !!frame.sidePlumb && !frame.sidePlumb.shoulder.valid && frame.sidePlumb.shoulder.invalidReasons.some(r => r === 'baseline-pending');
  const sidePending = frame?.view === 'side' && frame.tracked && frame.sideBaseline.state !== 'locked' ? <p className="cue-muted">側面基準線：等個案站直、不動約 1 秒</p>
    : sideMoved ? <p className="cue-muted">腳不在基準線的位置：等個案重新站直、不動約 1 秒</p> : null;
  // Manual check type (ADR-098): say so, and that it is reference only when the picture does not look like that view.
  const viewName = frame?.view === 'side' ? '側面' : '正面';
  const manualLine = frame?.manual ? <p className="cue-muted">{`已手動指定用${viewName}檢查`}{frame.approximate && <span className="cue-sub">畫面看起來不是{viewName}，僅供參考</span>}</p> : null;
  const frontalImpossible = frame?.manual && frame.view === 'frontal' && !frame.metrics.trunkSide.valid && frame.metrics.trunkSide.invalidReasons.some(r => r === 'unsupported-view' || r === 'degenerate-geometry');
  if (!hasSample || !frame) body = <p className="cue-muted">此影格沒有分析結果</p>;
  // Why the person is not tracked, held ≥ 0.5 s so it cannot flicker (src/app/plain.ts trackingNotices).
  else if (notice?.blocking) { body = <p className="cue-muted">{notice.text}</p>; hintUsed = true; }
  else if (!frame.tracked) body = <p className="cue-muted">這一格看不清楚個案，暫不判斷</p>;
  else if (frontalImpossible) body = <p className="cue-muted">已手動指定用正面檢查，但身體太側面，無法用正面檢查<span className="cue-sub">請改選「側面」或「自動判斷」</span></p>;
  else if (frame.view === 'oblique') body = <p className="cue-muted">{frame.clipView === 'oblique' ? '斜角拍攝：已關閉斜角判斷' : '身體轉得太斜，已關閉斜角判斷'}<span className="cue-sub">{OBLIQUE_TIP}</span></p>;
  else if (frame.view === 'side' && frame.approximate) body = <>{manualLine ?? <p className="cue-muted">斜角拍攝，用側面檢查，僅供參考</p>}{sidePending}{frame.cues.length ? cueList(frame.cues) : <p className="cue-ok">✓ 膝蓋與上身在範圍內</p>}</>;
  else if (frame.view === 'side' && sidePending) body = <>{manualLine}{sidePending}{frame.cues.length ? cueList(frame.cues) : <p className="cue-ok">✓ 膝蓋與上身在範圍內</p>}</>;
  else if (frame.view === 'side') body = manualLine ? <>{manualLine}{frame.cues.length ? cueList(frame.cues) : SIDE_OK}</> : frame.cues.length ? cueList(frame.cues) : SIDE_OK;
  else if (frame.view !== 'frontal') body = <p className="cue-muted">看不清楚軀幹點位，暫不判斷</p>;
  else if (frame.approximate && frame.baseline.state === 'locked') body = <>{manualLine ?? <p className="cue-muted">斜角拍攝，用正面檢查，僅供參考</p>}{frame.cues.length ? cueList(frame.cues) : <p className="cue-ok">✓ 姿勢在基準線附近</p>}</>;
  // Cut-off feet keep the baseline from locking: say that instead of asking to stand still.
  else if (frame.baseline.state !== 'locked' && notice && notice.cause !== 'head-cut') { body = <p className="cue-muted">{notice.text}</p>; hintUsed = true; }
  else if (frame.baseline.state !== 'locked') body = <p className="cue-muted">{frame.relocking ? '重新畫基準線：等個案站直不動約 1 秒' : '還找不到站直的畫面：請個案先站直、不動約 1 秒，才能畫基準線'}</p>;
  else if (frame.cues.length === 0) body = manualLine ? <>{manualLine}{OK}</> : OK;
  else body = <>{manualLine}{cueList(frame.cues)}</>;
  // Framing hint (head or feet cut off) on a tracked frame: shown above the prompts, which still apply.
  // A green tick next to a framing warning reads as a contradiction: show one combined status instead.
  // Side view: say when the squat reached full depth (hip lower than the knee). Information, not a warning.
  const depth = frame?.tracked && frame.view === 'side' && !notice?.blocking && deepEnough(frame.lateral) ? <p className="cue-ok">✓ 蹲得夠深（髖部低於膝蓋）</p> : null;
  if (notice && !notice.blocking && !hintUsed && frame?.tracked && (body === OK || body === SIDE_OK)) return <div className="cue-panel" role="status" aria-live="polite"><p className="cue-hint">{notice.text}<span className="cue-sub">其他部位在範圍內</span></p>{depth}</div>;
  const hint = notice && !notice.blocking && !hintUsed && frame?.tracked ? <p className="cue-hint">{notice.text}</p> : null;
  return <div className="cue-panel" role="status" aria-live="polite">{hint}{body}{depth}</div>;
}

/** True when the overlay draws check lines for this frame (frontal or side view of a tracked person). */
export function linesDrawn(frame: FrontalFrame | undefined): boolean {
  return !!frame && frame.tracked && (frame.view === 'frontal' || (frame.view === 'side' && !!frame.lateral));
}

/** Colour key for the frontal overlay. */
export function FrontalLegend({ view, oldBaseline = false, pelvis }: { view: FrontalFrame['view'] | undefined; oldBaseline?: boolean; pelvis?: 'side' | 'frontal' | undefined }) {
  const items: [string, string, boolean][] = view === 'side' ? [
    ['基準線（過腳踝點，約在外踝前方；站直時鎖定）', BASE, false], ['腳尖鉛垂線（看膝蓋有沒有超過）', TOE, true], ['軀幹（髖→肩）', TRUNK, false], ['垂直參考線／小腿', '#ffffff', true], ['超過門檻（看提示）', ALERT, false],
  ] : [
    ['基準線（站直時的身體中線）', BASE, false], ['肩線／髖關節連線', LINE, false], ['站直時的肩線／髖關節連線', '#ffffff', true],
    ['軀幹', TRUNK, true], ['腳尖鉛垂線', TOE, true], ['偏離（看提示）', ALERT, false],
  ];
  if (pelvis) items.push([pelvis === 'frontal' ? PELVIS_LEGEND_FRONTAL : PELVIS_LEGEND, PELVIS_COLOR, true]);
  if (oldBaseline) items.splice(1, 0, ['淡色虛線：腳不在這條基準線上，暫不判斷', OLD_BASE, true]);
  return <ul className="frontal-legend" aria-label="疊圖顏色說明">{items.map(([t, c, dashed]) =>
    <li key={t}><span className="swatch" style={{ borderTopColor: c, borderTopStyle: dashed ? 'dashed' : 'solid' }} />{t}</li>)}</ul>;
}
