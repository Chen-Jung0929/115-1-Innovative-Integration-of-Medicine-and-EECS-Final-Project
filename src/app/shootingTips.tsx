/**
 * How to film for the most accurate numbers, shared by the upload and live-camera pages (ADR-098).
 * Plain Traditional Chinese for therapists and patients; the sources behind each tip are recorded in
 * docs/DECISIONS.md and docs/angle-definitions.md, never in the UI text.
 */
export const SHOOTING_TIPS: readonly { id: string; text: string }[] = [
  { id: 'side', text: '觀察畫面上的 2D 膝角、髖角與上身前傾，請從正側面拍。鏡頭放在髖部高度，與身體正面方向成直角。' },
  { id: 'oblique', text: '想查看斜前方的骨盆估計標線，可從約 45° 拍深蹲或坐到站。斜拍會改變畫面上的 2D 角度。' },
  { id: 'front', text: '看膝蓋往內夾、左右髖高低（髖關節連線）：從正面拍，鏡頭正對身體。' },
  { id: 'toes', text: '量測請依指定站姿。沒有特別要求時，腳尖可自然朝前，不必勉強；若不是要比較腳尖方向，請讓前後兩段的站姿一致。' },
  { id: 'clothing', text: '請穿貼身長褲或短褲，避免寬褲遮住膝蓋。' },
  { id: 'frame', text: '鏡頭固定不動、頭到腳完整入鏡、畫面中只有一人。' },
];

/** One-line reminder for places with no room for the full list (oblique-view prompts). */
export const OBLIQUE_TIP = '膝、髖角度請改從正側面拍';

/** The tips as a short list (same wording on both pages). */
export function ShootingTips({ title = '怎麼拍最準', ids }: { title?: string; ids?: readonly string[] }) {
  const tips = ids ? SHOOTING_TIPS.filter(t => ids.includes(t.id)) : SHOOTING_TIPS;
  return <div className="shooting-tips">{title && <p className="shooting-tips-title">{title}</p>}<ul>{tips.map(t => <li key={t.id}>{t.text}</li>)}</ul></div>;
}

/** The live camera only measures knee angles (no frontal checks), so it shows the side-view tips only. */
export const LIVE_TIP_IDS = ['side', 'toes', 'clothing', 'frame'] as const;
