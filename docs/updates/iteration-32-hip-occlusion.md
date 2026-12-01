# 第 32 輪：抬腿時被膝蓋擋住的髖點（ADR-104）

醫學組 11/29 矯正資料：正面「單腳抬高 90°」時，抬起那側的髖點被膝蓋擋住，骨盆線（髖線）往膝蓋偏、腿的骨架跑掉。

## 先確認：換 Heavy 模型能不能解決？

不能。用公開正面原地抬膝影片（Pexels 6326808「Man Exercising High Knees」，720 × 1280，21 秒，10 Hz 取 210 格；Pexels 授權，影片不放進 repo）以 Python MediaPipe 1.2.3（與 App 同版本、同 float16 模型）跑 Full 與 Heavy：抬膝那側的髖點都被拉到大腿上緣，比站立時的骨盆形狀高約 0.1–0.2 個肩寬，髖線傾斜約 15°；兩個模型差異很小。

## 改動

| 模組 | 內容 |
|---|---|
| `src/tracking/hipOcclusion.ts`（新） | `createHipOcclusionGuard`：在兩膝都垂在髖下方、左右髖高低差沒有跳動的畫面持續更新骨盆形狀（各髖點在肩線座標中的位置；替換期間不更新；連續 10 個取樣（10 Hz 約 1 秒；重播 5 Hz 舊分析約 2 秒）站姿都跟舊形狀不同時，從新的站姿重新學）；只在單腳抬起（膝到髖的垂直距離小於站立時的 55%）、抬起側髖點被往上拉時，用站立腳髖點 + 骨盆形狀估計，標 `estimated: 'hip-occlusion'`。比預期低（可能是真的骨盆下沉）、兩腳同時抬起、側面都不處理。`release()`（某格沒過 QC：停止替換、保留形狀）、`reset()`（換人：全部清掉）。 |
| `src/domain/analysis.ts`、`src/domain/measurement.ts` | `Landmark.estimated`；新無效原因 `estimated-landmark`。 |
| `src/biomechanics/knee.ts` | `sourcePoint(s)` 加 `allowEstimated`（預設否）：估計點預設無效，所以抬腳側膝角、髖角、上身前傾、側面指標自動變 N/A。 |
| `src/biomechanics/frontal.ts`、`posture.ts` | 正面框架、膝–腳尖線、小腿內傾可用估計髖點（只當比例尺／內外側方向）；骨盆傾斜、骨盆位移、軀幹側傾在有估計髖點時為 `estimated-landmark`。 |
| `src/motion/analyze.ts`、`live.ts`、`src/replay/replay.ts`、`read.ts` | 上傳影片、即時鏡頭經過同一個 guard；某格沒過 QC 時 `release()`，身分重新開始時新建；原始點留在 `candidates`。`measure.ts` 的政策快照加 `hipOcclusion_*`。QC 重播只對快照裡 `hipOcclusion_version` 與目前版本相同的分析重跑 guard（ADR-104 以前的分析重播不變，人工標記不會因此失效）；讀檔檢查 `estimated` 只能是 `hip-occlusion`。 |
| `src/motion/world3d.ts`、`series.ts` | 有估計點的格子不做 3D 骨架（不會在 3D 上顯示用估計點算的膝角）；播放時兩格之間的內插，只要任一格是估計點就畫成估計。 |
| `src/visualization/FrontalOverlay.tsx`、`Overlay.tsx` | 估計髖點畫空心虛線圈 +「髖點被膝蓋擋住（估計）」；骨架連到估計點的線為虛線。 |
| `src/app/plain.ts` | `estimated-landmark` →「髖部被抬起的膝蓋擋住，暫不計算（要看抬腿角度請從側面拍）」。 |
| 測試 | `src/tracking/hipOcclusion.test.ts`（14 個）：站直前不動作；右腳、左腳抬起 → 估計位置正確且不改模型原始點；鏡像／背對鏡頭結果相同；身體平移時跟著站立腳；往下（骨盆下沉）不修正；小幅移動不修正；放開門檻與放下腳；髖點已跳動的「站姿」不寫入骨盆形狀；`release()`／`reset()`；站姿真的改變 1 秒後重新學；兩腳同時彎不動作；側面略過；估計點讓膝角與骨盆指標變 `estimated-landmark`、站立腳的膝–腳尖線仍有效。`world3d.test.ts`（+1：有估計點的格子不做 3D）、`replay.test.ts`（+1：只對記錄同版本 guard 的分析重跑、沒有抬腿時 landmarks 不變）。 |

## 檢查

- `npm run typecheck` 通過；`npm test`：47 個測試檔、378 個測試全部通過（原 362 + 16）；`npm run build` 通過。
- 離線比對（Python MediaPipe landmarks 餵給同一份 TypeScript guard）：原地抬膝 Full 78／210 格（左 23、右 55）、Heavy 83／210 格（左 29、右 54）換成估計髖點，全部落在抬膝期間（有一兩次抬得較低的左腳沒有觸發）；3 支正面深蹲（Multi-View Fitness 資料集 subject_001 good、002 bad、003 good）Full、Heavy 都是 0 格。
- 實際 App（本機開發伺服器、Heavy、上傳原地抬膝影片）截圖，左右腳抬膝各看過：修正前抬膝時髖線往抬腿側翹起；修正後髖線維持水平、估計髖點以空心圈標示；抬腳側膝、髖彎曲與上身前傾顯示 N/A 和原因。截圖不放進 repo。
- 副作用：修正前，被往上拉的髖點會讓抬腿的格子看起來像「站直」，正面基準線可能在抬腿時就鎖定；修正後抬腳側膝角是 N/A，這些格子不再算站直，基準線要等真的站直才鎖定（例如這支影片開頭幾秒沒有基準線）。

## 限制

- 門檻（0.55、0.75、0.06／0.04 肩寬）只用一支公開影片調整，尚未用醫學組的實際影片或參考量測（IMU、OpenCap）驗證；估計位置假設骨盆形狀跟站立時一樣，所以抬腿期間**不提供**骨盆傾斜數字。
- 需要先站直約 3 個取樣（0.3 秒）才會啟動；一開始就抬腳的影片不會修正。
- 正面抬腿時，抬腳側的膝、髖彎曲在髖點被擋住的格子是 N/A，曲線上會出現缺口（缺口前常有一小段上升）；要量抬腿角度請從側面拍。
- 抬起側髖點被往下拉、或被往內外側拉的情況目前不處理（為了不蓋掉真的骨盆下沉）。
- 重播測試的合成資料沒有抬腿動作，只證明不會誤改；有抬腿的重播一致性沒有自動測試。
- 會議另外提到的側面腳往內飄、腳跟怪、肩屈時手肘上跳，本輪沒有處理。
