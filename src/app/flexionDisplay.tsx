import type { ViewKind } from '../biomechanics/lateral';
import type { FlexionSource } from '../motion/primaryAngle';
import { showClinicalFlexion } from './plain';

type Flex = Parameters<typeof showClinicalFlexion>[0];

/** "+12°" / "−3°", rounded before choosing the sign so it never shows "−0°". */
export const signedDeg = (v: number) => { const r = Math.round(v); return `${r >= 0 ? '+' : '−'}${Math.abs(r)}°`; };
const plainDeg = (v: number) => { const r = Math.round(v); return `${r < 0 ? '−' : ''}${Math.abs(r)}°`; };

export const SOURCE_SUFFIX: Record<FlexionSource, string> = { '2d': '', '3d': '（3D 估計）', model: '（模型估計）' };
export const KNEE_NOTE: Record<FlexionSource, string> = {
  '2d': '伸直約 0°，彎曲越多數字通常越大',
  '3d': '站直約 0°（3D 估計站直時常多算），蹲越低數字越大',
  model: '和站直時比：站直約 0°，蹲越低數字越大',
};
export const HIP_NOTE: Record<FlexionSource, string> = {
  '2d': '站直約 0°，身體越往前折數字越大',
  '3d': '站直約 0°，身體越往前折數字越大（3D 估計仍可能差約 10°）',
  model: '和站直時比：站直約 0°，身體越往前折數字越大',
};

/** Big number of a knee/hip card (ADR-111/112). */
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
  if (view !== 'frontal' && view !== 'oblique') return null;
  const where = view === 'frontal' ? '正面' : '斜角';
  const text = model
    ? `${where}拍攝時，畫面上的 2D 角度會少算很多：膝、髖的大數字改用模型估計（和站直時比，站直約 0°）。小字是其他估計。要最準請從正側面拍。`
    : `${where}拍攝時，畫面上的 2D 角度會少算很多，所以大數字改用 3D 骨架估計（小字是畫面 2D）。3D 估計在站直時常多算約 10–30°；要最準請從正側面拍。`;
  return <p className="muted small">{text}</p>;
}

/** "大數字用哪一個" paragraph inside 怎麼算？ */
export const BIG_NUMBER_HELP = {
  knee: '大數字用哪一個（ADR-111／112，自訂）：側面用畫面 2D；正面／斜角在選「深蹲」時用模型估計（和站直時比），其他動作或找不到站直畫格時用 3D 骨架。依據：同一批 9 人深蹲畫格（每秒 10 格，動捕對照，兩隻腳）：本 App 判為正面的影片中，膝誤差模型約 5.5°、3D 骨架約 6.8°；只看正前方鏡頭時兩者相同（約 7.9°）。匯出的 CSV 仍是 2D。',
  hip: '大數字用哪一個（ADR-111／112，自訂）：側面用畫面 2D；正面／斜角在選「深蹲」時用模型估計（和站直時比），其他動作或找不到站直畫格時用 3D 骨架。依據：同一批 9 人深蹲畫格（每秒 10 格，動捕對照，兩隻腳）：本 App 判為正面的影片中，髖誤差模型約 4.3°、3D 骨架約 10.4°。匯出的 CSV 仍是 2D。',
} as const;
