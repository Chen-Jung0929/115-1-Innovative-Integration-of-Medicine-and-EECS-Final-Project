import { useEffect, useState } from 'react';
import type { EnhancerWeights } from '../biomechanics/pelvisEnhancer';
import { clampBody, PELVIC_TILT_POLICY, type BodySize, type PelvicPoint } from '../motion/pelvicTilt';
import { loadEnhancerWeights } from './enhancerAsset';
import { Metric } from './Metric';

/** Loads the ≈2 MB model weights the first time a side view needs them (ADR-101). */
export function usePelvicWeights(enabled: boolean): EnhancerWeights | 'error' | null {
  const [w, setW] = useState<EnhancerWeights | 'error' | null>(null);
  useEffect(() => {
    if (!enabled || w) return;
    let alive = true;
    loadEnhancerWeights().then(v => { if (alive) setW(v); }, () => { if (alive) setW('error'); });
    return () => { alive = false; };
  }, [enabled, w]);
  return w;
}

/** "+5°" more anterior than standing, "−3°" more posterior, "0°" never "-0°". */
export const showTiltChange = (v: number | null | undefined): string => {
  if (v === null || v === undefined || !Number.isFinite(v)) return 'N/A';
  const r = Math.round(v);
  return r === 0 ? '0°' : r > 0 ? `+${r}°` : `−${-r}°`;
};

const REASON: Record<NonNullable<PelvicPoint['reason']> | 'loading' | 'error', string> = {
  'not-side': '只在正側面拍攝時顯示',
  'not-tracked': '這一格沒有追到個案',
  'missing-landmark': '這一格身體點看不清楚',
  'baseline-pending': '還沒有站直的畫面當基準：請先站直約 1 秒再蹲',
  loading: '準備中…',
  error: '無法載入這個試驗功能（檔案讀取失敗）',
};

export const PELVIC_TIP = '先站直約 1 秒再開始動作；數字是和站直時比較的變化，不是骨盆本身的角度。';

/** Experimental card: pelvic tilt change relative to standing (side view, squat). */
export function PelvicMetric({ point, state, body, onBody, source = 'enhancer' }: { point: PelvicPoint | undefined; state: 'ready' | 'loading' | 'error'; body: BodySize; onBody: (b: BodySize) => void; source?: 'points' | 'enhancer' }) {
  const value = state === 'ready' ? showTiltChange(point?.changeDeg) : 'N/A';
  const note = state !== 'ready' ? REASON[state] : point?.changeDeg !== null && point?.changeDeg !== undefined ? '+ = 比站直時更往前傾，− = 往後捲（試驗，僅供參考）' : REASON[point?.reason ?? 'missing-landmark'];
  return <Metric name="骨盆前傾變化（相對站直，試驗）" value={value} note={note}>
    <p>{PELVIC_TIP}</p>
    {source === 'points' ? <>
    <p>怎麼算：用影片上畫的骨盆前方（ASIS，髂前上棘）與後方（PSIS，髂後上棘）兩點（團隊用動捕資料訓練的小模型估計），量這條連線和畫面水平線的夾角，再減去這段影片中站直時（靠鏡頭側膝彎曲 ≤ 20°）的中位數。所以數字和畫面上那條線的轉動一致。只在正側面、鏡頭擺平時適用。</p>
    <p>準確度（研究用動作捕捉比對，4 人輪流留一人驗證、深蹲、側面鏡頭）：相對站直的變化平均誤差約 6°（各人 3–11°）。角度是相對地面，不是相對上身；骨盆本身的角度因人偏差大，所以只顯示變化。</p>
    </> : <>
    <p>怎麼算：由身體的肩、髖、膝、踝、腳點推估骨盆前方（髂前上棘）與後方（髂後上棘）的位置，算出骨盆前後傾的角度，再減去這段影片中站直時（靠鏡頭側膝彎曲 ≤ 20°）的中位數。只在正側面拍攝時顯示。</p>
    <p>準確度（研究用動作捕捉比對，3 人、深蹲與坐到站、側面鏡頭）：相對站直的變化平均誤差約 4.6°，曲線形狀相關約 0.9；骨盆本身的角度因人偏差可到十幾度，所以只顯示變化。幾度以內的小變化（例如蹲到底的骨盆後捲）分不出來。左右骨盆高低無法可靠估計，不顯示。</p>
    <div className="body-size">
      <label className="compact">身高（cm，選填）<input type="number" inputMode="decimal" min={PELVIC_TILT_POLICY.minHeightCm} max={PELVIC_TILT_POLICY.maxHeightCm} step={1} key={`h${body.heightCm}`} defaultValue={body.heightCm} onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); }} onBlur={e => { const b = clampBody({ ...body, heightCm: e.target.value === '' ? NaN : Number(e.target.value) }); e.target.value = String(b.heightCm); onBody(b); }} /></label>
      <label className="compact">體重（kg，選填）<input type="number" inputMode="decimal" min={PELVIC_TILT_POLICY.minMassKg} max={PELVIC_TILT_POLICY.maxMassKg} step={1} key={`m${body.massKg}`} defaultValue={body.massKg} onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); }} onBlur={e => { const b = clampBody({ ...body, massKg: e.target.value === '' ? NaN : Number(e.target.value) }); e.target.value = String(b.massKg); onBody(b); }} /></label>
    </div>
    <p className="muted small">預設 {PELVIC_TILT_POLICY.defaultHeightCm} cm／{PELVIC_TILT_POLICY.defaultMassKg} kg。身高體重對結果影響很小（比對資料中換成 155–196 cm、50–93 kg 只差 0.3° 以內）。</p>
    </>}
  </Metric>;
}
