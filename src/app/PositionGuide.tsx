import { useEffect, useRef, type CSSProperties } from 'react';
import type { PositionHint, PositionKind } from '../motion/livePosition';

/** One short thing to do, then why. Nothing about how the app works. */
/** `left` / `right` here are directions on the screen, so the words always match the arrows, mirrored or not. */
const TEXT: Record<PositionKind, readonly [string, string?]> = {
  people: ['畫面裡只留一個人'], none: ['請站進畫面', '頭到腳都要入鏡'], back: ['往後退一步', '頭到腳都要入鏡'],
  left: ['往畫面左邊站一點'], right: ['往畫面右邊站一點'], head: ['往後退一點', '頭要入鏡'], 'feet-cut': ['往後退一點', '腳要入鏡'],
  'feet-hidden': ['兩腳要看得清楚', '腳不要被擋住，光線要夠亮'], body: ['看不清楚全身', '頭到腳都要入鏡'],
  closer: ['往前靠近一點', '太遠會看不清楚'], stand: ['請先站直', '先不要蹲'], hold: ['站好不動'],
};
/** Camera picture → screen: a mirrored picture swaps left and right. */
const onScreen = (hint: PositionHint, mirrored: boolean): PositionKind =>
  mirrored && hint.kind === 'left' ? 'right' : mirrored && hint.kind === 'right' ? 'left' : hint.kind;
export const positionText = (hint: PositionHint, mirrored: boolean) => TEXT[onScreen(hint, mirrored)];

/** ADR-168: one big instruction at a time over the live picture, before measuring. The words are also in the status line above it. */
export function PositionGuide({ hint, held, width, height, mirrored }: { hint: PositionHint; /** 0–1 of the standing-still time. */ held: number; width: number; height: number; mirrored: boolean }) {
  const kind = onScreen(hint, mirrored), [text, detail] = TEXT[kind];
  const u = Math.min(width, height) / 100, size = wordSize(width, height), flip = (x: number) => mirrored ? 1 - x : x;
  const b = hint.box, x0 = b ? Math.min(flip(b.x0), flip(b.x1)) * width : 0, x1 = b ? Math.max(flip(b.x0), flip(b.x1)) * width : 0;
  const cx = b ? (x0 + x1) / 2 : width / 2, cy = height / 2;
  const sideways = kind === 'left' || kind === 'right', away = kind === 'back' || kind === 'head' || kind === 'feet-cut', depth = away || kind === 'closer';
  const dir = kind === 'left' ? -1 : 1;
  return <div className="position-guide" aria-hidden="true">
    <svg viewBox={`0 0 ${width} ${height}`} fill="none" strokeLinecap="round" strokeLinejoin="round">
      <defs><linearGradient id="pg-edge" x1="0" y1={kind === 'head' ? 0 : 1} x2="0" y2={kind === 'head' ? 1 : 0}><stop offset="0" stopColor="#ffb340" stopOpacity=".85" /><stop offset="1" stopColor="#ffb340" stopOpacity="0" /></linearGradient></defs>
      {/* Like arrows painted on a road: they travel away (small, high) or towards the camera (large, low), or sideways. CSS moves them. */}
      {(depth || sideways) && <g style={{ '--u': `${u}px` } as CSSProperties}>{[0, 1, 2].map(i => { const w = depth ? 24 * u : 12 * u, h = w * .5 * (away ? -1 : 1), x = depth ? cx : width / 2;
        return <Arrow key={i} className={`pg-move pg-${away ? 'back' : kind} pg-step${i}`} d={depth ? `M${x - w} ${cy - h / 2}L${x} ${cy + h / 2}L${x + w} ${cy - h / 2}` : `M${x - dir * w / 2} ${cy - w}L${x + dir * w / 2} ${cy}L${x - dir * w / 2} ${cy + w}`} w={6.5 * u} />; })}</g>}
      {(kind === 'head' || kind === 'feet-cut') && <rect className="pg-pulse" x="0" y={kind === 'head' ? 0 : height * .86} width={width} height={height * .14} fill="url(#pg-edge)" />}
      {kind === 'feet-hidden' && b && <rect className="pg-pulse" x={x0 - 6 * u} y={b.y0 * height - 6 * u} width={x1 - x0 + 12 * u} height={Math.min(height - 1.5 * u - (b.y0 * height - 6 * u), (b.y1 - b.y0) * height + 12 * u)} rx={4 * u} stroke="#ffb340" strokeWidth={1.8 * u} strokeDasharray={`${5 * u} ${4 * u}`} />}
      {kind === 'hold' && <Ring width={width} height={height} held={held} />}
      {kind === 'hold' ? <RingWords width={width} height={height}>{text}</RingWords> : <Words width={width} y={size * 1.5} size={size} detail={detail}>{text}</Words>}
    </svg>
  </div>;
}
/** White like the ring. The soft edge is drawn with strokes, not a filter, because these move on every frame. */
const SOFT = [[1.6, .06], [1.48, .08], [1.36, .1], [1.24, .14], [1.12, .2]] as const;
const Arrow = ({ d, w, className }: { d: string; w: number; className: string }) => <g className={className}>
  {SOFT.map(([k, o]) => <path key={k} d={d} stroke={`rgba(0,0,0,${o})`} strokeWidth={w * k} />)}<path d={d} stroke="#fff" strokeWidth={w} /></g>;

/** In the middle of the picture: see-through white thin lines with a soft shadow, so they show on a white wall and the body stays visible. `held` 0–1 fills the ring; `tick` then draws the check inside the same ring. */
function Ring({ width, height, held, tick }: { width: number; height: number; held: number; tick?: boolean }) {
  const cx = width / 2, cy = height / 2, r = ringRadius(width, height), round = 2 * Math.PI * r, w = r * .12;
  const check = `M${cx - r * .42} ${cy + r * .02}L${cx - r * .1} ${cy + r * .34}L${cx + r * .46} ${cy - r * .32}`;
  const fill = { strokeDasharray: round, strokeDashoffset: round * (1 - Math.min(1, Math.max(0, held))), transform: `rotate(-90 ${cx} ${cy})` };
  return <g className="pg-hold" fill="none" strokeLinecap="round" strokeLinejoin="round">
    <circle cx={cx} cy={cy} r={r} fill="rgba(0,0,0,.14)" stroke="rgba(255,255,255,.4)" strokeWidth={w} />
    <circle className="pg-ring" cx={cx} cy={cy} r={r} stroke="#fff" strokeWidth={w} {...fill} />
    {tick && <path className="start-tick" d={check} pathLength={1} stroke="#fff" strokeWidth={w * 1.15} />}
  </g>;
}
/** The one look for the instructions and the start words: see-through white with a soft shadow, no box. The second part keeps them readable when a wide picture is shown small on a phone. */
const wordSize = (width: number, height: number) => Math.max(Math.min(width, height) * .085, width * .065);
const Words = ({ width, y, size, detail, children }: { width: number; y: number; size: number; detail?: string | undefined; children: string }) =>
  <text className="live-words" x={width / 2} y={y} fontSize={size}>{children}{detail && <tspan x={width / 2} dy={size * 1.1} fontSize={size * .68}>{detail}</tspan>}</text>;
/** Under the ring, so the words stay in place when the tick appears. */
const RingWords = ({ width, height, children }: { width: number; height: number; children: string }) =>
  <Words width={width} y={height / 2 + ringRadius(width, height) + wordSize(width, height) * 1.5} size={wordSize(width, height)}>{children}</Words>;
const ringRadius = (width: number, height: number) => Math.min(width, height) * .17;

/** Measuring starts by itself: the full ring gets a tick for about a second. No tick when something was still not right. */
export function StartCue({ squat, good, width, height, onDone }: { squat: boolean; good: boolean; width: number; height: number; onDone: () => void }) {
  const done = useRef(onDone); done.current = onDone;
  useEffect(() => { const t = setTimeout(() => done.current(), START_CUE_MS); return () => clearTimeout(t); }, []);
  return <div className="start-cue" role="status"><svg viewBox={`0 0 ${width} ${height}`}>
    {good && <Ring width={width} height={height} held={1} tick />}
    <RingWords width={width} height={height}>{!good ? '已開始量測' : squat ? '好，開始蹲' : '好，開始'}</RingWords>
  </svg></div>;
}
const START_CUE_MS = 1500;
