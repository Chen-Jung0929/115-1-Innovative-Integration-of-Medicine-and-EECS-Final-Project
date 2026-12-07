# 第 32 輪：側面估計點改用團隊訓練的小模型，多畫 C7（ADR-107）

使用者看過離線比較後同意：**點的位置**改用團隊以動捕標記訓練的小模型（比 enhancer 投影準），**骨盆前傾的數字**繼續用 enhancer（數字上 enhancer 略好）。本輪只換畫面上的點，不改任何數字、CSV 或 session 格式。

## 改動

| 模組 | 內容 |
|---|---|
| `src/biomechanics/pelvisStudent.ts`（新） | 小模型 TypeScript 版：檔案格式檢查（輸出名稱、層形狀、激活函數）、特徵（與訓練時 `common_d.features("full")` 相同：以兩髖中點為原點、身體尺度標準化的影像 x／y、visibility、z、world 點）、前向計算。缺 z／world／點時回傳 null。純函式。 |
| `public/student/`（新） | `pelvis-student-v4.json`（權重與標準化常數，6 位有效數字，162 kB）、`NOTICE.md`（來源、訓練資料、學術用途說明）。只有畫估計點時才下載。 |
| `src/app/studentAsset.ts`（新） | 同源載入一次；失敗時不重試到死，保留 enhancer 畫法。 |
| `src/visualization/PelvisOverlay.tsx` | 優先用小模型放靠鏡頭側的 ASIS、PSIS，並畫 C7（同樣的淡紫色虛線空心圓、「C7（估計）」標籤用 ADR-105 的同一套找位置規則，另外加上：比起 C7 更靠近白色肩膀點或耳朵點的位置不採用，以免被看成在標那兩個點；畫 C7 時「肩在線前／後」數值改成從肩膀往身體前方寫，不被 C7 圓圈蓋住）；模型還沒載好、載入失敗或該格沒有 z／world 時，退回 ADR-103 的 enhancer 投影點（不畫 C7）。 |
| `src/app/App.tsx` | 出現骨盆前傾卡片時就先載入模型（勾選框預設不勾，ADR-105；先載好，未勾選時的文字才會正確）；勾選框文字依這一格實際用的點而變：小模型時寫明包含 C7、誤差中位數約 2–3 公分（個別點可到 4–5 公分）、骨盆前傾數字不是用這些點算的；備用時寫明是較粗略的估計（約 5 公分、不畫 C7）。 |
| `src/visualization/FrontalOverlay.tsx` | 新增 `shoulderLabelForward`：畫 C7 時，「肩在線前／後」數值從肩膀前方往身體前方寫（不超出畫面），不被 C7 圓圈蓋住。只改畫圖位置。 |
| `src/motion/series.ts` | 播放時相鄰取樣之間的平滑畫面也內插 z（原本只內插 x／y、z 沿用前一格），小模型的輸入因此一致。 |
| 測試 | `pelvisStudent.test.ts`：6 個合成平均姿勢（4 人許多格的平均，不是任何一個人的點）對 Python 前向計算差 < 0.01 px；C7 在骨盆上方；缺 z／world／點時回傳 null；壞掉的模型檔會被拒絕。 |
| 文件 | ADR-107、README、`public/student/NOTICE.md`（訓練資料與教師模型來源、授權、僅供非商業使用）。 |

## 驗證數字（離線分析，不放進 repo；`Desktop/body-model-try/distill2/`）

- 方法：OpenCap LabValidation 4 位受試者（subject2／10／11／3），**留一人在外**（測哪個人，訓練就完全不含那個人）；把動捕標記用相機參數投影到影片上，算模型點到標記的 2D 距離（px × 深度 / 焦距 → mm），取中位數。
- 深蹲側面（Cam0）：C7／PSIS 中點／ASIS 中點平均 **28 mm**（enhancer 投影法 50 mm、App 原本用肩／髖代替 139 mm）；正面（Cam2）**26 mm**（enhancer 47 mm）。（`results_v2.md`、`compare_enhancer.md`）
- 斜角鏡頭（Cam1／3／4）與坐到站：約 **23–30 mm**（enhancer 38–46 mm）。不是每段都贏：38 段中比 enhancer 近的段數 C7 32、PSIS 34、ASIS 28；subject3 的 ASIS 一直較差。斜角與坐到站的參考答案和訓練標籤來自同一套光度對位，可能對小模型有利。（`eval_views.md`，經獨立審核）
- 骨盆前傾**變化**（側面深蹲）：enhancer 5.2°、小模型 6.2° → 數字維持 enhancer（ADR-101）。
- 部署的檔案是同一配方用全部 4 人訓練的版本，上面的數字是「留一人在外」、3 個訓練種子平均的估計；部署的是種子 0，沒有它自己的留一人分數。只有 4 個人、同一間實驗室；手機、居家場地、不同光線還沒測。

## 檢查

- `npm run typecheck` 通過；`npm test` 51 個測試檔、393 個測試全部通過（新增 9 個）；`npm run build` 通過（既有 bundle 大小提示）。
- 真實畫面（截圖不放進 repo，`Desktop\pelvis-student-screens\`）：LabValidation subject3 側面深蹲（轉成 WebM 上傳，Heavy 模型，117 個取樣）：站直、下蹲中、蹲到底各格都畫出 C7、PSIS、ASIS，位置在上背、臀後、髖前；C7 標籤第一版與「肩在線前 x% 小腿長」重疊；第二版放在點下方，審核指出會被看成在標 MediaPipe 的白色肩膀點，最後改成放在背後上方、用細引線連到 C7 圓圈。併入 heavy 分支（ADR-105 的標籤找位置）後，審核又指出標籤被擠到耳朵白點旁、C7 圓圈蓋住「肩在線前」的百分比，因此加上上述「不可比 C7 更靠近肩／耳點」與數值改往前寫兩項修正。注意：這位受試者也在部署模型的訓練資料裡，所以這張截圖只證明「接上了、畫得出來」，不是準確度驗證。
- e2e（Playwright）未在本機跑：同第 31 輪，本機沒有內建 Chromium 與 ffmpeg。

## 限制與下一步

- **授權**：LabValidation 下載頁標示 Apache 2.0 Use Agreement（全文未能開啟）、健身影片資料集為 CC BY 4.0、HSMR 為 MIT；教師標籤用到的 SKEL／OSSO 只限非商業研究與教育，條款禁止散布其本身，沒有明寫衍生權重。使用者決定以「僅供非商業研究與教育」公開，NOTICE 已註明。
- **合併前要用團隊自己拍的手機深蹲影片看過一次**（側面、全身入鏡）。
- ROI 裁切模式（實驗功能）下 z 可能沒有換算回原畫面尺度，小模型在那個模式下未驗證。
- 圖例仍是「骨盆前後連線（估計，看變化用）」，沒有另列 C7（勾選框文字有寫）。

- 只畫靠鏡頭側的 ASIS／PSIS 與 C7，只在側面且有骨盆卡片時畫；即時鏡頭還沒畫。
