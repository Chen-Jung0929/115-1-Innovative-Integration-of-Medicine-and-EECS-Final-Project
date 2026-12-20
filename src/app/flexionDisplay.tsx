import type { ViewKind } from '../biomechanics/lateral';
import type { FlexionSource } from '../motion/primaryAngle';
import { showClinicalFlexion } from './plain';

type Flex = Parameters<typeof showClinicalFlexion>[0];

/** "+12°" / "−3°", rounded before choosing the sign so it never shows "−0°". */
export const signedDeg = (v: number) => { const r = Math.round(v); return `${r > 0 ? '+' : r < 0 ? '−' : ''}${Math.abs(r)}°`; };
const plainDeg = (v: number) => { const r = Math.round(v); return `${r < 0 ? '−' : ''}${Math.abs(r)}°`; };

export const SOURCE_SUFFIX: Record<FlexionSource, string> = { '2d': '', '3d': '（3D 估計）', model: '（模型估計）' };
const NOTE: Record<FlexionSource, string> = {
  '2d': '畫面 2D · 站直約\u00a00°',
  '3d': '站直時不一定是\u00a00°',
  model: '和站直比彎了多少',
};
/** One line under a knee or hip number, the same for both joints and as on the live page. 2D away from the side view is only a fallback. */
export const sourceNote = (src: FlexionSource, view: ViewKind | null): string =>
  src !== '2d' || view === 'side' ? NOTE[src] : view ? '畫面 2D · 不是側面，誤差較大' : '畫面 2D · 僅供參考';

/** Big number of a knee/hip card (ADR-113/114/115). */
export function cardValue(src: FlexionSource, f: Flex, model: number | null, w3d: number | null): string {
  if (src === 'model') return model === null ? 'N/A' : plainDeg(model);
  if (src === '3d' && w3d !== null) return `${Math.round(w3d)}°`;
  return showClinicalFlexion(f);
}

/** Small text under the big number: the other available estimates. */
export function cardAlt(src: FlexionSource, f: Flex, model: number | null, w3d: number | null): string | undefined {
  const m = model === null ? null : `模型（和站直比）${signedDeg(model)}`;
  const w = w3d === null ? null : `3D 估計 ${w3d.toFixed(0)}°`;
  const d = `畫面 2D ${showClinicalFlexion(f)}`;
  const parts = src === '2d' ? [m, w] : src === 'model' ? [d, w] : [d, m];
  return parts.filter(Boolean).join(' · ') || undefined;
}

/** One line above the knee cards saying which number is big for this clip's camera view. */
export function ViewSourceNote({ view, model, has3d }: { view: ViewKind | null; model: boolean; has3d: boolean }) {
  if (view === 'side') return null;
  const where = view === 'frontal' ? '正面拍攝' : view === 'oblique' ? '斜角拍攝' : '看不出拍攝方向';
  const text = model
    ? `${where} · 模型估計，站直為 0°`
    : has3d ? `${where} · 3D 估計，站直時不一定是 0°` : `${where} · 2D，誤差較大`;
  return <p className="muted small">{text}</p>;
}
