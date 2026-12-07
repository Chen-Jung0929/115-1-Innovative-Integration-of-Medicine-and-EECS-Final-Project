# 第 31 輪：骨盆前傾變化（相對站直，試驗）；正面「骨盆線」改稱「髖線」（ADR-101）

使用者核准、協調者交辦。前一輪離線驗證（OpenCap LabValidation 動捕資料，不放進 repo）顯示：單支手機的身體關鍵點經 marker-enhancer 推估骨盆前後兩側（ASIS／PSIS）後，**骨盆前傾「相對站直的變化」**在深蹲、坐到站時有參考價值，絕對角度與左右骨盆傾斜則不行。本輪只把可信的部分放進 App。

## 改動

| 模組 | 內容 |
|---|---|
| `src/visualization/FrontalOverlay.tsx`、`src/motion/frontalCues.ts`、`src/app/shootingTips.tsx`、`src/app/App.tsx` | 正面畫面標籤、圖例、提示（「髖線往右傾（兩側髖關節不等高）」）、拍攝建議、說明文字：「骨盆線」→「髖線」。內部名稱與門檻不變。 |
| `src/biomechanics/pelvisEnhancer.ts`（新） | marker-enhancer LSTM（4×128＋105）TypeScript 版：權重解析、逐步 LSTM、輸入（MediaPipe world → y 朝上、肩–踝縮放、標準化）、骨盆點、矢狀面骨盆前後傾。純函式，不依賴 React／MediaPipe。 |
| `public/enhancer/`（新） | `weights.bin`（float32 原值重新打包，1,993,636 bytes）、`meta.json`（排列、mean／std）、`NOTICE.md`、`LICENSE-marker-enhancer.txt`（Apache-2.0）。只有側面拍攝出現時才下載。 |
| `src/motion/pelvicTilt.ts`（新） | 逐取樣追蹤器（相鄰取樣之間內插、以 60 Hz 執行模型；間隔 > 0.5 秒、未追到、人工判為非目標、缺點時重新開始，重新開始時先暖機 60 步）、站直基準（靠鏡頭側膝 ≤ 20°，不足 3 筆放寬 ≤ 35°）、整段計算（每約 8 ms 讓出畫面）、即時基準。 |
| `src/app/PelvicTilt.tsx`、`src/app/enhancerAsset.ts`（新） | 卡片「骨盆前傾變化（相對站直，試驗）」：數值（「+5°」「−3°」）、一句提示「先站直約 1 秒再開始動作…」、「怎麼算？」寫出準確度與不顯示的項目、選填身高體重（預設 170 cm／65 kg）。 |
| `src/app/App.tsx` | 只在該格判為側面時顯示卡片；曲線多「骨盆前傾變化（相對站直，試驗）」；CSV 多 `pelvic_tilt_change` 列。身高體重與即時鏡頭共用。 |
| `src/app/LivePanel.tsx` | 即時鏡頭：側面（新角度持續 600 ms 才採用）時在膝蓋卡片下方顯示同一張卡片（本段目前為止的站直取樣當基準；改身高體重立即重新開始）；已保存段落（≥ 60% 取樣為側面）的 CSV 也有這一列，只在鏡頭停止後計算，不影響即時量測。 |
| `src/visualization/AngleChart.tsx`、`src/export/csv.ts` | 新曲線指標與 CSV 列（`metric_unit = deg-change-from-standing`，定義欄附身高體重）。 |
| 測試 | `pelvisEnhancer.test.ts`（合成序列對 Python 版 < 0.1 mm、權重排列、縮放、追蹤器、缺點）、`pelvicTilt.test.ts`（站直基準、10 Hz 內插接近 60 Hz、只在側面、未追到／缺點／沒有站直的原因、即時基準、身高體重範圍）、`PelvicTilt.test.tsx`（顯示格式、試驗標示、不出現模型名稱）、`csv.test.ts`（+1）。合成測試資料 `src/test/fixtures/pelvisEnhancer.synthetic.json` 是程式產生的深蹲樣子點位，不是受試者資料。 |
| 文件 | ADR-101、`docs/angle-definitions.md`、README。 |

## 驗證數字（離線分析，資料與 RESULTS.md 不放進 repo）

- 資料：OpenCap LabValidation 動捕（r/L.ASIS、r/L.PSIS，100 Hz），3 位受試者（subject2／10／11），深蹲、坐到站，各取最側面的鏡頭（約 65–77°）；影片用資料集已同步版本，另補正每支鏡頭 3–12 格的殘餘時差。
- 骨盆前傾**相對站直的變化**：平均絕對誤差 **4.6°**（深蹲 4.2°、坐到站 4.9°），相關約 0.9；一律猜「沒變」為 14.9°。
- 骨盆前傾**絕對值**：MAE 6.8°、偏差 **+5.9°**，因人 −1° 到 +12°，相機俯角校正只改 1–2° → 不顯示。
- OpenCap 雙鏡頭關鍵點＋同一模型（同樣的動作）：變化 MAE 6.1°，沒有比單鏡頭好。
- **左右骨盆傾斜**：每段真實變動只有約 1–2.6°（標準差），所有方法都不比「一律猜沒變」好 → **無法驗證**，不做。
- ASIS 寬度：單鏡頭 0.32–0.39 m、動捕 0.26 m（高估）→ 不顯示。
- 移植正確性：TypeScript 與 Python 版在同一段真實序列（772 格）上最大差 5.2 × 10⁻¹³ mm；合成測試序列 < 0.1 mm（單元測試）。
- 10 Hz 取樣內插到 60 Hz、站直改用 App 的膝 ≤ 20° 規則：變化 MAE 改變 ≤ 0.4°；身高體重從真值換成 155–196 cm、50–93 kg：≤ 0.3°。
- 效能：每步約 0.32 ms（桌機 Node；手機估計慢 3–5 倍，未實測）；即時鏡頭每個 10 Hz 取樣約 6 步（桌機約 2 ms）。
- 10 Hz 內插與身高體重的數字來自離線腳本 `check10hz.py`、`checkheight.py`（`Desktop/asis-validation/`，不在 repo）。

## 檢查

- `npm run typecheck` 通過；`npm test` 49 個測試檔、378 個測試全部通過；`npm run build` 通過（既有 bundle 大小提示）。
- `npx playwright test`（本機 Chrome）：5 個失敗、34 個未執行；同一指令在 base 分支 `feat/heavy-model-signed-angles` 上結果完全相同（本機沒有 Playwright 內建 Chromium、ffmpeg，假鏡頭開不起來），屬環境問題，e2e 未在本機驗證。
- 真實畫面（截圖不放進 repo，`Desktop\pelvic-tilt-screens\`）：側面深蹲（多視角健身資料集 subject_002 side，Heavy 模型）卡片顯示 +2°（站直附近）、+5°（第 34 個取樣，膝最彎；這一下的骨盆前傾高點約晚 0.3 秒），曲線範圍約 −8° 到 +20°，CSV 309 列 `pelvic_tilt_change` 全部有值；正面影片顯示「髖線」標籤與「肩線／髖線」圖例，沒有骨盆前傾卡片。

## 追加（同日，ADR-102、ADR-103）

- **ADR-102** 腳離開已鎖定的基準線時（側面：腳踝離線 > 0.08 小腿長；正面：腳跟離開鎖定位置等待重新鎖定），紅線改畫淡色虛線，標「舊位置，等重新站直」（側面整段影片的線標「腳不在這條線上（整段影片的站姿位置）」），圖例多一項；文字超出畫面時改放線的左邊。例：subject_006 side（手持拍攝：鏡頭 8.5–9.5 秒晃動約 80–120 px，人約 9 秒往前約 0.3 小腿長；整段沒有站直 1 秒，用整段影片的線），12 秒時畫成淡色虛線。
- **ADR-103** 側面拍攝時在影片上畫估計的 ASIS／PSIS 與連線（原為預設開；12/05 起依 ADR-105 預設不畫、可勾選打開，只是圖，不產生數字）；投影見 ADR-103。新增 `src/biomechanics/pelvisProjection.ts`、`src/visualization/PelvisOverlay.tsx`，`pelvisAtTime` 讓點在播放時跟著骨架移動。即時鏡頭未畫。
- 新增測試：投影（正確仿射可還原、只有近側點時仍準、點太少不畫）、追蹤器輸出的骨盆點在髖附近、播放內插規則、腳離線旗標（側面／正面）。
- 檢查（追加後）：`npm run typecheck` 通過；`npm test` 50 個測試檔、384 個測試全部通過；`npm run build` 通過。獨立審核第 1 輪指出兩個標籤問題（PSIS 標籤蓋住「上身前傾」數值、舊基準線文字可能超出左邊緣）及投影在只有近側點時對深度雜訊太敏感等，已修正（標籤改放點下方並限制在畫面內、深度係數加 ridge、新增深度雜訊測試）。
- 截圖：`pelvis-points-standing.png`、`pelvis-points-bottom.png`、`old-baseline-subject006-12s.png`、`baseline-in-use-subject006-18s.png`。

## 限制

- 只有 3 位實驗室受試者；marker-enhancer 用動捕資料訓練，未逐一確認訓練資料是否包含這些受試者。
- 幾度以內的變化（例如蹲到底的骨盆後捲）分不出來；只適用側面拍攝；沒有坐到站模式，只在深蹲時顯示。
- 即時鏡頭的基準來自本段目前為止的站直取樣，剛開始幾秒可能顯示「還沒有站直的畫面」。
- 定義與是否保留這個試驗指標待物理治療師確認。

## 下一步

- 下載完整 LabValidation 後用更多受試者重跑驗證。
- 請物理治療師決定是否需要、以及要看哪個時間點（例如蹲到底時的變化）。
