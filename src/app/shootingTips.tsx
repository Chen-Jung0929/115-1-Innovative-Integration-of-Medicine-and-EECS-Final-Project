/**
 * How to film for the most accurate numbers, shared by the upload and live-camera pages (ADR-098).
 * Plain Traditional Chinese for therapists and patients; the sources behind each tip are recorded in
 * docs/DECISIONS.md and docs/angle-definitions.md, never in the UI text.
 */
export const SHOOTING_TIPS: readonly { id: string; text: string }[] = [
  { id: 'side', text: '觀察畫面上的 2D 膝角、髖角與上身前傾，請從正側面拍。鏡頭放在髖部高度，與身體正面方向成直角。' },
  { id: 'oblique', text: '想查看斜前方的骨盆估計標線，可從約 45° 拍深蹲或坐到站。斜拍會改變畫面上的 2D 角度。' },
  { id: 'front', text: '看膝蓋往內夾、左右髖高低（髖關節連線）：從正面拍，鏡頭正對身體。' },
  { id: 'symmetry', text: '看左右是否對稱，從正面或斜前方拍都可以。要比較的前後兩段，請用同一個角度拍。' },
  { id: 'toes', text: '量測請依指定站姿。沒有特別要求時，腳尖可自然朝前，不必勉強；若不是要比較腳尖方向，請讓前後兩段的站姿一致。' },
  { id: 'clothing', text: '請穿貼身長褲或短褲，避免寬褲遮住膝蓋。' },
  { id: 'frame', text: '鏡頭固定不動、頭到腳完整入鏡、畫面中只有一人。' },
];

/** The tips as a short list (same wording on both pages). */
export function ShootingTips({ title = '怎麼拍最準', ids }: { title?: string; ids?: readonly string[] }) {
  const tips = ids ? SHOOTING_TIPS.filter(t => ids.includes(t.id)) : SHOOTING_TIPS;
  return <div className="shooting-tips">{title && <p className="shooting-tips-title">{title}</p>}<ul>{tips.map(t => <li key={t.id}>{t.text}</li>)}</ul></div>;
}

/** The live camera takes any angle: side-on for bending, the front for knees inward, the front or diagonal for symmetry. */
export const LIVE_TIP_IDS = ['side', 'front', 'symmetry', 'toes', 'clothing', 'frame'] as const;
