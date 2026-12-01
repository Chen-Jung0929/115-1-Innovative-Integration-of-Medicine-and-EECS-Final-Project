# 第 32 輪：抬腿時被膝蓋擋住的髖點（ADR-104）

醫學組 11/29 矯正資料：正面「單腳抬高 90°」時，抬起那側的髖點被膝蓋擋住，骨盆線（髖線）往膝蓋偏、腿的骨架跑掉。

## 先確認：換 Heavy 模型能不能解決？

不能。用公開正面原地抬膝影片（Pexels 6326808「Man Exercising High Knees」，720 × 1280，21 秒，10 Hz 取 210 格；Pexels 授權，影片不放進 repo）以 Python MediaPipe 1.2.3（與 App 同版本、同 float16 模型）跑 Full 與 Heavy：抬膝那側的髖點都被拉到大腿上緣，比站立時的骨盆形狀高約 0.1–0.2 個肩寬，髖線傾斜約 15°；兩個模型差異很小。

## 改動

| 模組 | 內容 |
|---|---|
| `src/tracking/hipOcclusion.ts`（新） | `createHipOcclusionGuard`：站直時記住骨盆形狀（各髖點在肩線座標中的位置）；只在單腳抬起、抬起側髖點被往上拉時，用站立腳髖點 + 骨盆形狀估計，標 `estimated: 'hip-occlusion'`。比預期低（可能是真的骨盆下沉）、兩腳同時抬起、側面都不處理。 |
| `src/domain/analysis.ts`、`src/domain/measurement.ts` | `Landmark.estimated`；新無效原因 `estimated-landmark`。 |
| `src/biomechanics/knee.ts` | `sourcePoint(s)` 加 `allowEstimated`（預設否）：估計點預設無效，所以抬腳側膝角、髖角、側面指標自動變 N/A。 |
| `src/biomechanics/frontal.ts`、`posture.ts` | 正面框架、膝–腳尖線、小腿內傾可用估計髖點（只當比例尺／內外側方向）；骨盆傾斜、骨盆位移、軀幹側傾在有估計髖點時為 `estimated-landmark`。 |
| `src/motion/analyze.ts`、`live.ts`、`src/replay/replay.ts` | 上傳影片、即時鏡頭、QC 重播都經過同一個 guard；人物沒通過 QC 或身分重新開始時重設；原始點留在 `candidates`。`measure.ts` 的政策快照加 `hipOcclusion_*`。 |
| `src/visualization/FrontalOverlay.tsx`、`Overlay.tsx` | 估計髖點畫空心虛線圈 +「髖點被膝蓋擋住（估計）」；骨架連到估計點的線為虛線。 |
| `src/app/plain.ts` | `estimated-landmark` →「髖部被抬起的膝蓋擋住，暫不計算」。 |
| 測試 | `src/tracking/hipOcclusion.test.ts`（9 個）：站直前不動作；往上拉 → 估計位置正確且不改模型原始點；身體平移時跟著站立腳；往下（骨盆下沉）不修正；小幅移動不修正；放開門檻與放下腳；兩腳同時彎不動作；側面略過；估計點讓膝角與骨盆指標變 `estimated-landmark`、站立腳的膝–腳尖線仍有效。 |

## 檢查

- `npm run typecheck` 通過；`npm test`：47 個測試檔、371 個測試全部通過（原 362 + 9）。
- 離線比對（Python MediaPipe landmarks 餵給同一份 TypeScript guard）：原地抬膝 Full 86／210 格、Heavy 89／210 格換成估計髖點，全部落在抬膝期間；3 支正面深蹲（Multi-View Fitness 資料集 subject_001 good、002 bad、003 good）Full、Heavy 都是 0 格。
- 實際 App（本機開發伺服器、Heavy、上傳原地抬膝影片）截圖：修正前抬膝時髖線往抬腿側翹起；修正後髖線維持水平、估計髖點以空心圈標示。截圖不放進 repo。

## 限制

- 門檻（0.55、0.75、0.06／0.04 肩寬）只用一支公開影片調整，尚未用醫學組的實際影片或參考量測（IMU、OpenCap）驗證；估計位置假設骨盆形狀跟站立時一樣，所以抬腿期間**不提供**骨盆傾斜數字。
- 需要先站直約 3 個取樣（0.3 秒）才會啟動；一開始就抬腳的影片不會修正。
- 抬起側髖點被往下拉、或被往內外側拉的情況目前不處理（為了不蓋掉真的骨盆下沉）。
- 會議另外提到的側面腳往內飄、腳跟怪、肩屈時手肘上跳，本輪沒有處理。
