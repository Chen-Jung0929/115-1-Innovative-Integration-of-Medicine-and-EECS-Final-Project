import type { ViewKind } from '../biomechanics/lateral';
import type { FlexionSource } from '../motion/primaryAngle';
import { showClinicalFlexion } from './plain';

type Flex = Parameters<typeof showClinicalFlexion>[0];

/** "+12°" / "−3°", rounded before choosing the sign so it never shows "−0°". */
export const signedDeg = (v: number) => { const r = Math.round(v); return `${r >= 0 ? '+' : '−'}${Math.abs(r)}°`; };
const plainDeg = (v: number) => { const r = Math.round(v); return `${r < 0 ? '−' : ''}${Math.abs(r)}°`; };

export const SOURCE_SUFFIX: Record<FlexionSource, string> = { '2d': '', '3d': '（3D 估計）', model: '（模型估計）' };
export const KNEE_NOTE: Record<FlexionSource, string> = {
  '2d': '畫面 2D · 站直約\u00a00°',
  '3d': '站直時可能高估',
  model: '相對站直的變化',
};
export const HIP_NOTE: Record<FlexionSource, string> = {
  '2d': '畫面 2D · 站直約\u00a00°',
  '3d': '近似值，僅供參考',
  model: '相對站直的變化',
};

/** Big number of a knee/hip card (ADR-113/114/115). */
export function cardValue(src: FlexionSource, f: Flex, model: number | null, w3d: number | null): string {
  if (src === 'model') return model === null ? 'N/A' : plainDeg(model);
  if (src === '3d' && w3d !== null) return `${Math.round(w3d)}°`;
  return showClinicalFlexion(f);
}

/** Small text under the big number: the other available estimates. */
export function cardAlt(src: FlexionSource, f: Flex, model: number | null, w3d: number | null): string | undefined {
  const m = model === null ? null : `模型（和站直比）${signedDeg(model)}`;
  const w = w3d === null ? null : `3D 骨架 ${w3d.toFixed(0)}°`;
  const d = `畫面 2D ${showClinicalFlexion(f)}`;
  const parts = src === '2d' ? [m, w] : src === 'model' ? [d, w] : [d, m];
  return parts.filter(Boolean).join(' · ') || undefined;
}

/** One line above the knee cards saying which number is big for this clip's camera view. */
export function ViewSourceNote({ view, model }: { view: ViewKind | null; model: boolean }) {
  if (view === 'side') return null;
  if (view !== 'frontal' && view !== 'oblique') {
    return model ? <p className="muted small">看不出是正側面拍攝 · 模型估計，站姿為 0°</p> : null;
  }
  const where = view === 'frontal' ? '正面' : '斜角';
  const text = model
    ? `${where}拍攝 · 模型估計，站姿為 0°`
    : `${where}拍攝 · 可用時顯示 3D 骨架估計`;
  return <p className="muted small">{text}</p>;
}
