import { useEffect, useRef } from 'react';
import type { Sample } from '../domain/analysis';
import { FRONTAL_LANDMARKS as L, frontalFrame, headPoint } from '../biomechanics/frontal';
import { sourcePoint, type Point } from '../biomechanics/knee';
import { feetInView, footInView } from '../biomechanics/feet';
import { LATERAL_INDICES, SIDE_PLUMB_INDICES } from '../biomechanics/lateral';
import { type BodyPart } from '../motion/frontalCues';
import { OBLIQUE_MIN_SHOULDER_RATIO, type FrontalFrame } from '../motion/frontalTimeline';
import { showDegrees } from '../app/plain';
import { ALERT, BODY, REF, REF_OLD, kneeWedge, overlayUnit } from './overlayStyle';
import type { Word, WordBoard } from './OverlayWords';

/** Locked baseline the feet have left (ADR-102): kept only as a faded old position until a new standing lock. */
const OLD_LABEL = '舊基準線，腳已移動', WHOLE_VIDEO_AWAY = '腳不在基準線上';

/**
 * Draws the handout p.5 landmarks, the locked heel-midpoint baseline and the frontal check lines on
 * top of the video. Drawing only: every number comes from motion/frontalTimeline.ts.
 */
export function FrontalOverlay({ sample, frame, width, height, board, names = false }: { sample: Sample | undefined; frame: FrontalFrame | undefined; width: number; height: number; board: WordBoard; /** Also write what is fine: every line's name and value. Off: only what is past a limit, or needs the person to act. */ names?: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const ctx = ref.current?.getContext('2d'); if (!ctx) return;
    ctx.clearRect(0, 0, width, height);
    const clearBoard = () => { board.delete('checks'); };
    if (!sample || !frame || !sample.tracking.accepted || (sample.review && sample.review.label !== 'correct-target')) return;
    const unit = overlayUnit(width), words: Word[] = [], marks: Point[] = [];
    board.set('checks', { words, marks });
    const hot = new Set<BodyPart>(frame.cues.flatMap(c => c.parts));
    const pt = (i: number): Point | null => { const p = sourcePoint(sample.landmarks, i, width, height); return typeof p === 'string' ? null : p; };
    const line = (a: Point, b: Point, color: string, w = unit, dash: number[] = []) => {
      ctx.setLineDash(dash); ctx.lineCap = 'round';
      // Dark halo so lines stay visible on any background.
      ctx.strokeStyle = 'rgba(0,0,0,.55)'; ctx.lineWidth = w + unit * 1.2; ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
      ctx.strokeStyle = color; ctx.lineWidth = w; ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke(); ctx.setLineDash([]);
    };
    const dot = (p: Point, color: string, r = unit * 1.6) => { marks.push(p); ctx.fillStyle = color; ctx.strokeStyle = '#101b1e'; ctx.lineWidth = unit * 0.5; ctx.beginPath(); ctx.arc(p.x, p.y, r, 0, 2 * Math.PI); ctx.fill(); ctx.stroke(); };
    const label = (text: string, at: Point, align: Word['align'] = 'left', level: Word['level'] = 'name', color: string = BODY, more: Pick<Word, 'slope' | 'run' | 'part' | 'value'> = {}) => { words.push({ text, at, align, level, color, ...more }); };
    /** The name of a vertical line from the top of the picture. */
    const topLabel = (text: string, x: number, level: Word['level'] = 'name', color: string = REF) => { words.push({ text, at: { x: x + unit * 2, y: unit * 6 }, align: 'left', level, color, slides: true }); };
    const past = (alert: boolean) => alert ? 'alert' as const : 'name' as const;
    /** Line through `c` at `tiltDeg` (+ = person's left side lower), half-length `half`. */
    const tilted = (c: Point, tiltDeg: number, half: number, leftDir: number): [Point, Point] => {
      const r = tiltDeg * Math.PI / 180, dx = Math.cos(r) * half * leftDir, dy = Math.sin(r) * half;
      return [{ x: c.x + dx, y: c.y + dy }, { x: c.x - dx, y: c.y - dy }];
    };
    const n = frame.neutral;
    /** Prompted lines are wider as well as red, so a warning does not rest on colour alone. */
    const wide = (part: BodyPart, base = 1) => unit * base * (hot.has(part) ? 2 : 1);
    /** Field report 2026-12-14: a toe hidden by a desk was still drawn. Hide its line and say so instead. */
    // Above the video's own control bar, which covers roughly the bottom 8 % while it is shown.
    const feetHint = () => label('這一格看不清楚腳尖', { x: width / 2, y: height * 0.87 }, 'center', 'hint');

    // Side view (handout p.12): toe plumb line, trunk vs vertical, values next to the body.
    if (frame.view === 'side' && frame.lateral) {
      const lat = frame.lateral;
      const [S, H, K, A, E, toePoint] = LATERAL_INDICES[lat.side].map(i => pt(i));
      const toeClear = footInView(sample.landmarks, lat.side);
      const T = toeClear ? toePoint : null;
      const kneeHot = hot.has('side-knee'), trunkHot = hot.has('side-trunk'), plumbHot = hot.has('side-plumb');
      // Knee and shoulder values go on the side the person faces (heel → toe), so they never run back across the hip (ADR-105).
      const front = T && E ? (Math.sign(T.x - E.x) || 1) : 1;
      // Side baseline: locked vertical through the near MediaPipe ankle point, a stand-in for the lateral malleolus (~2 cm anterior in a true side view), drawn first so the body lines sit on top.
      const sb = frame.sideBaseline;
      if (sb.state === 'locked' && frame.sideFootAway) {
        line({ x: sb.x, y: 0 }, { x: sb.x, y: Math.min(height, sb.heelY + unit * 8) }, REF_OLD, unit * 0.9, [unit * 3, unit * 2.5]);
        topLabel(frame.sideCalibration === 'whole-video' ? WHOLE_VIDEO_AWAY : OLD_LABEL, sb.x, 'note');
      } else if (sb.state === 'locked') {
        const bc = plumbHot ? ALERT : REF;
        // Prompted: thicker as well as red, so it does not rest on colour alone.
        line({ x: sb.x, y: 0 }, { x: sb.x, y: Math.min(height, sb.heelY + unit * 8) }, bc, plumbHot ? unit * 2 : unit * 1.1);
        if (names) topLabel('基準線', sb.x, 'name', bc);
        const ear = pt(SIDE_PLUMB_INDICES[lat.side].ear);
        if (ear) dot(ear, '#fff', unit * 1.6);
        const sh = frame.sidePlumb?.shoulder;
        if (S && sh?.valid) {
          line({ x: sb.x, y: S.y }, S, bc, unit * 0.7, [unit * 1.5, unit * 1.5]);
          const shText = `肩${sh.value >= 0 ? '在線前' : '在線後'} ${Math.round(Math.abs(sh.value) * 100)}%`;
          if (names || plumbHot) label(shText, { x: S.x + front * unit * 4, y: S.y - unit * 7 }, front > 0 ? 'left' : 'right', past(plumbHot), REF, { part: S, value: true });
        }
      }
      if (T && K) line({ x: T.x, y: T.y }, { x: T.x, y: K.y - unit * 14 }, kneeHot ? ALERT : REF, unit, [unit * 2.5, unit * 1.8]);
      if (H && S) {
        const len = Math.hypot(S.x - H.x, S.y - H.y);
        line(H, { x: H.x, y: H.y - len }, REF, unit * 0.7, [unit * 2.5, unit * 2]);
        line(H, S, trunkHot ? ALERT : BODY, unit * 1.2);
        // ADR-165: pinned on the middle of the trunk line it measures; if that spot is taken it slides along the line.
        const M = { x: (H.x + S.x) / 2, y: (H.y + S.y) / 2 };
        // The same number as the card, the curve and the live page (hip middle to shoulder middle), not the near-side line the prompt is judged by.
        const lean = sample.posture?.final.trunkLean;
        if (lat.trunkLean.valid && (names || trunkHot)) label(`上身前傾 ${showDegrees(lean?.valid ? lean.rawAngleDeg : lat.trunkLean.value)}`, M, 'center', past(trunkHot), BODY, { part: M, value: true, run: Math.abs(H.y - S.y) / 2, slope: Math.max(-2, Math.min(2, Math.abs(H.y - S.y) < 1 ? 2 * Math.sign(H.x - S.x) : (H.x - S.x) / (H.y - S.y))) });
      }
      if (A && K) line(A, K, BODY, unit * 0.9);
      if (names) {
        const back = front > 0 ? 'right' as const : 'left' as const, ahead = front > 0 ? 'left' as const : 'right' as const;
        if (H && S) { const len = Math.hypot(S.x - H.x, S.y - H.y), y = H.y - len * 0.75; marks.push({ x: H.x, y: H.y - len }); label('垂直線', { x: H.x - front * unit * 3, y }, back, 'name', REF, { part: { x: H.x, y }, slope: 0, run: len * 0.25 }); }
        if (A && K) label('小腿', { x: (A.x + K.x) / 2 - front * unit * 5, y: (A.y + K.y) / 2 }, back, 'name', BODY, { part: { x: (A.x + K.x) / 2, y: (A.y + K.y) / 2 }, slope: Math.abs(A.y - K.y) < 1 ? 0 : Math.max(-2, Math.min(2, (K.x - A.x) / (K.y - A.y))), run: Math.abs(A.y - K.y) * 0.35 });
        if (T) label('腳尖線', { x: T.x + front * unit * 4, y: T.y - unit * 10 }, ahead, 'name', REF, { part: { x: T.x, y: T.y - unit * 10 } });
      }
      if (K && lat.kneeForward.valid && toeClear && (names || kneeHot)) {
        const v = lat.kneeForward.value;
        label(v > 0 ? `膝超過腳尖 ${Math.round(v * 100)}%` : '膝在腳尖後方', { x: K.x + front * unit * 5, y: K.y }, front > 0 ? 'left' : 'right', past(kneeHot), REF, { part: K, value: true });
      }
      for (const q of [S, H, A, E]) if (q) dot(q, '#fff', unit * 1.6);
      if (K) dot(K, kneeHot ? ALERT : BODY, unit * 2.2);
      if (T) dot(T, BODY);
      if (!toeClear) feetHint();
      return clearBoard;
    }
    const f = frame.approximate ? frontalFrame(sample.landmarks, width, height, OBLIQUE_MIN_SHOULDER_RATIO) : frontalFrame(sample.landmarks, width, height);
    // Every remaining line is a FRONTAL check: in an oblique view draw nothing (the prompt box asks for a frontal/side recording).
    if (frame.view !== 'frontal' || typeof f === 'string') return clearBoard;
    // Vertical baseline, locked at the standing calibration.
    const b = frame.baseline;
    if (b.state === 'locked' && frame.footAway) { line({ x: b.x, y: 0 }, { x: b.x, y: Math.min(height, b.heelY + unit * 4) }, REF_OLD, unit * 1, [unit * 3, unit * 2.5]); topLabel(OLD_LABEL, b.x, 'note'); }
    else if (b.state === 'locked') { line({ x: b.x, y: 0 }, { x: b.x, y: Math.min(height, b.heelY + unit * 4) }, REF, unit * 1.2); if (names) topLabel('基準線', b.x); }

    /** Beside its line: what is off (red) when prompted, else the line's name when asked for. */
    const say = (cue: string | undefined, name: string, at: Point, align: 'left' | 'right', part: Point, along: Pick<Word, 'slope' | 'run' | 'ends'> = {}) => { const text = cue ?? (names ? name : null); if (text) label(text, at, align, past(!!cue), BODY, { part, ...along }); };
    const cue = (id: string) => frame.cues.some(c => c.id === id);
    if (typeof f !== 'string') {
      const half = (a: Point, c: Point) => Math.hypot(a.x - c.x, a.y - c.y) / 2 * 1.6;
      // Standing reference (dashed): how the line looked while standing, moved with the body.
      if (n) {
        const [r1, r2] = tilted(f.shoulderMid, n.shoulderTilt, half(f.ls, f.rs), f.leftDir); line(r1, r2, REF, unit * 0.7, [unit * 2.5, unit * 2]);
        const [q1, q2] = tilted(f.hipMid, n.pelvisTilt, half(f.lh, f.rh), f.leftDir); line(q1, q2, REF, unit * 0.7, [unit * 2.5, unit * 2]);
      }
      const [s1, s2] = tilted(f.shoulderMid, Math.atan2(f.ls.y - f.rs.y, Math.abs(f.ls.x - f.rs.x)) * 180 / Math.PI, half(f.ls, f.rs), f.leftDir);
      line(s1, s2, hot.has('shoulder') ? ALERT : BODY, wide('shoulder'));
      const [p1, p2] = tilted(f.hipMid, Math.atan2(f.lh.y - f.rh.y, Math.abs(f.lh.x - f.rh.x)) * 180 / Math.PI, half(f.lh, f.rh), f.leftDir);
      line(p1, p2, hot.has('pelvis') ? ALERT : BODY, wide('pelvis'));
      line(f.hipMid, f.shoulderMid, hot.has('trunk') ? ALERT : BODY, wide('trunk'));
      const rightEnd = (a: Point, c: Point) => a.x > c.x ? a : c, sEnd = rightEnd(s1, s2), hEnd = rightEnd(p1, p2);
      say(hot.has('shoulder') ? frame.cues.find(c => c.id === 'shoulder')?.text.replace(/（.*）$/, '') ?? '兩肩不平' : undefined, '肩線', { x: sEnd.x + unit * 2, y: sEnd.y }, 'left', sEnd, { ends: [s1, s2] });
      say(cue('pelvis') ? '兩邊髖部不一樣高' : undefined, '髖關節連線', { x: hEnd.x + unit * 2, y: hEnd.y }, 'left', hEnd);
      const middle = { x: f.shoulderMid.x + (f.hipMid.x - f.shoulderMid.x) * 0.4, y: f.shoulderMid.y + (f.hipMid.y - f.shoulderMid.y) * 0.4 };
      say(frame.cues.find(c => c.id === 'trunk' || c.id === 'shift')?.text.replace(/（.*）$/, ''), '身體中線', { x: middle.x - unit * 4, y: middle.y }, 'right', middle, { slope: Math.abs(f.hipMid.y - f.shoulderMid.y) < 1 ? 0 : Math.max(-2, Math.min(2, (f.hipMid.x - f.shoulderMid.x) / (f.hipMid.y - f.shoulderMid.y))), run: Math.abs(f.hipMid.y - f.shoulderMid.y) * 0.35 });
      dot(f.shoulderMid, BODY); // left–right stand-in for 胸骨上緣 (height not verified; ~1–4 cm below sternum markers in mocap)
      dot(f.hipMid, BODY); // left–right stand-in for 恥骨聯合 (height not verified)
    }
    // Toe plumb lines (handout p.11): vertical through each toe up to above the knee.
    const clear = { left: footInView(sample.landmarks, 'left'), right: footInView(sample.landmarks, 'right') };
    // Same rule as the live start: an oblique view (drawn here as approximate frontal) needs only the near foot.
    const feetOk = feetInView(sample.landmarks, width, height).ok;
    for (const [toe, knee, part, foot] of [[L.leftToe, L.leftKnee, 'knee-left', 'left'], [L.rightToe, L.rightKnee, 'knee-right', 'right']] as const) {
      const t = clear[foot] ? pt(toe) : null, k = pt(knee);
      // The knee prompt has two causes (ADR-098): knee inside the toe line, or only the shin leaning in. Mark the one that fired.
      const kneeCue = frame.cues.find(q => q.id === part), shinOnly = !!kneeCue?.source, offLine = !!kneeCue && !shinOnly;
      const c = offLine ? ALERT : REF, name = foot === 'left' ? '左' : '右';
      const out = Math.sign((pt(foot === 'left' ? L.leftHip : L.rightHip)?.x ?? 0) - (pt(foot === 'left' ? L.rightHip : L.leftHip)?.x ?? 0)) || 1, align = out > 0 ? 'left' as const : 'right' as const;
      const ankle = pt(foot === 'left' ? 27 : 28);
      if (k && shinOnly && ankle) {
        line(ankle, { x: ankle.x, y: k.y }, REF, unit * 0.7, [unit * 2.5, unit * 2]);
        line(ankle, k, ALERT, unit * 2);
        label(`${name}小腿往內斜`, { x: Math[out > 0 ? 'max' : 'min'](ankle.x, k.x) + out * unit * 5, y: (ankle.y + k.y) / 2 }, align, 'alert');
      }
      if (t && k) {
        if (offLine) { kneeWedge(ctx, t, k, unit, ALERT); label(`${name}膝往內`, { x: Math[out > 0 ? 'max' : 'min'](t.x, k.x) + out * unit * 5, y: k.y }, align, 'alert'); }
        // One name is enough for the pair of toe lines.
        if (names && (out > 0 || !clear[foot === 'left' ? 'right' : 'left'])) label('腳尖線', { x: t.x + out * unit * 3, y: t.y - unit * 10 }, align, 'name', REF, { part: { x: t.x, y: t.y - unit * 10 } });
      }
      if (t && k) line({ x: t.x, y: t.y }, { x: t.x, y: k.y - unit * 10 }, c, unit * (offLine ? 1.6 : 0.8), [unit * 2.5, unit * 2.5]);
      if (k) dot(k, hot.has(part) ? ALERT : '#fff', unit * 2);
      if (t) dot(t, BODY);
    }
    if (!feetOk) feetHint();
    for (const i of [L.leftShoulder, L.rightShoulder]) { const p = pt(i); if (p) dot(p, hot.has('shoulder') ? ALERT : '#fff', unit * 2); }
    for (const i of [L.leftHip, L.rightHip]) { const p = pt(i); if (p) dot(p, hot.has('pelvis') ? ALERT : '#fff', unit * 2); }
    for (const i of [L.leftHeel, L.rightHeel]) { const p = pt(i); if (p) dot(p, BODY, unit * 1.3); }
    for (const i of [L.leftEar, L.rightEar, L.nose]) { const p = pt(i); if (p) dot(p, '#fff', unit * 1.1); }
    const h = headPoint(sample.landmarks, width, height);
    if (typeof h !== 'string') dot(h, hot.has('head') ? ALERT : '#fff', unit * 2.2);
    if (cue('head') && typeof h !== 'string') label('頭偏離中線', { x: h.x + unit * 5, y: h.y }, 'left', 'alert');
    return clearBoard;
  }, [sample, frame, width, height, board, names]);
  return <canvas ref={ref} width={width} height={height} className="frontal-layer" aria-label="姿勢檢查疊圖：點位、基準線與檢查線" />;
}

/** True when the overlay draws check lines for this frame (frontal or side view of a tracked person). */
export function linesDrawn(frame: FrontalFrame | undefined): boolean {
  return !!frame && frame.tracked && (frame.view === 'frontal' || (frame.view === 'side' && !!frame.lateral));
}
