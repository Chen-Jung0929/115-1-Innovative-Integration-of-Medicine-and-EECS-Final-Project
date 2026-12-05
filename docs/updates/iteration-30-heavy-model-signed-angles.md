# 第 30 輪：上傳影片用 Heavy、即時鏡頭用 Full；膝、髖改為臨床有號屈曲角（ADR-100）

協調者交辦兩件事：(1) 換更準的姿態模型；(2) 膝、髖角度改成臨床習慣（站直 0°、伸直超過 0° 為負），讓過伸不再顯示成正值。

## 改動

| 模組 | 內容 |
|---|---|
| `src/pose/mediapipe.ts` | `ModelVariant`（lite／full／heavy）、`MODEL_URLS`、`PROJECT_MODEL_URLS`；`modelBytes(file, signal, allowOfficialDownload, variant)` 每種模型各自快取，預設 Heavy；本機 .task 仍優先。官方下載逾時 30 → 60 秒（Heavy 約 29 MB）。 |
| `src/app/LivePanel.tsx` | 即時鏡頭要求 `'full'`。 |
| `src/motion/analyze.ts`、`src/motion/compare.ts` | 沿用預設（Heavy），加註解。 |
| `index.html` | CSP connect-src 加 Heavy、Full 的固定官方網址（保留 Lite）。少了這步，瀏覽器會擋下新模型下載。 |
| `src/biomechanics/clinicalFlexion.ts`（新） | `signedFlexionDeg`（純幾何）、`facingDirection`（側面時的前方）、`clinicalFlexion`（顯示／匯出用，無效時 null）。 |
| `src/app/App.tsx`、`src/app/plain.ts` | 膝、髖大數字改為有號值（「−5°」，不會出現「-0°」）；「怎麼算？」寫出定義 ID、是否分正負與內角；膝蓋區一行說明：這一格分正負時寫「接近 0° 的小負值在模型誤差內，持續出現才視為真的過伸」，不分正負（正面、斜角）時改寫「不是正側面拍攝：彎曲不分正負，過伸也顯示為正值」（正面不會出現負值，所以不顯示負值說明）；即時鏡頭頁只有膝，說明只寫膝；模型說明改寫為 Heavy／Full。 |
| `src/visualization/AngleChart.tsx` | 膝、髖曲線用有號值（縱軸標「彎曲（°，過伸為負）」／「伸展為負」）；縱軸只有出現負值時才延伸到負數（10° 一格），並畫 0° 虛線；曲線資料用 `useMemo`，播放時不重算。新增必填 `size`（來源畫面寬高）。 |
| `src/export/csv.ts` | 每列最後加 `clinical_flexion_deg`、`clinical_flexion_signed`、`clinical_flexion_definition_version`；原有欄位與內角不變。 |
| 測試 | `clinicalFlexion.test.ts`（18 個：接近 180° 不會繞成負值、深屈時面向判反仍為正、斜角不分正負，以及直腿 0°、屈 90°、過伸 5° → −5°、面向左右鏡像、遠側腿、大小 = 180° − 內角、髖伸展 −10°、深蹲髖 135°、正面／腳太短／鼻子方向相反 → 不分正負、鼻子看不清時只用腳、無效 → null）；`mediapipe.test.ts`（+3：預設 Heavy／即時 Full 網址、各自快取、本機檔仍優先）；`csv.test.ts`（+2）；共用側面姿勢 `sideViewPose`（`src/test/fixtures.ts`）。`quality/pages.spec.ts` 的官方下載測試改成 Heavy 網址與 SHA-256；e2e 模擬模組加 `LIVE_MODEL_URL`。 |
| 文件 | ADR-100、`docs/angle-definitions.md`（正負號一節）、`docs/MODEL_SETUP.md`、`public/models/README.md`、README、模組 README。 |

## 檢查

- `npm run typecheck` 通過。
- `npm test`：46 個測試檔、362 個測試全部通過。
- `npm run build` 通過（既有 bundle 大小提示）。
- `npx playwright test e2e/live.spec.ts`：本機沒有 Playwright 內建 Chromium，改用本機 Chrome／Edge 時假鏡頭開不起來（`videoWidth` 0），4 個測試失敗；在 origin/main 上跑同一測試也一樣失敗，屬環境問題，未在本機驗證 e2e。
- 真實影片（資料集影片、影格、landmarks 都沒有放進 repo）：subject_002 squat good side 用 Heavy 分析，左膝、左髖 308 個有效取樣**全部**判為側面、看得出面向而分正負；膝 9.3°–114.1°、髖 7.9°–146.4°，沒有負值。subject_001 good side：316 個全部分正負，膝 9.7°–132.9°、髖 5.0°–118.7°，沒有負值。（兩支影片的人朝同一方向；反方向由單元測試的鏡像姿勢涵蓋。）
- 經獨立 agent 審核：第 1 輪判「不通過」，唯一必改是本文件沒寫測試數字；另建議的改動（曲線縱軸文字、正面時不顯示負值說明、即時頁只寫膝、曲線 useMemo、斜角／深屈／180° 測試、文件數字更正、註解）已修正，逐格面向與手動檢查方式列入限制；第 2 輪通過，無必改項。
- 截圖（不放進 repo）：桌面 `heavy-angles-screens\`：上傳頁站直與最深兩格的數字卡、膝／髖曲線、模型說明（Heavy／Full 與上次分析的 SHA-256）、即時鏡頭頁（鏡頭未開啟）。

## 速度實測（本機筆電，Chrome 158，CPU delegate，16 個邏輯核心）

影片：subject_002_squat_good_side.mp4（810 × 1440，31.1 秒）。

**純推論**（每秒 10 個時間點，取 150 格，扣掉前 5 格暖機；同一頁連跑兩輪）：

| 模型 | 第 1 輪 平均／中位數／p95（ms） | 第 2 輪 平均／中位數／p95（ms） |
|---|---|---|
| Lite | 39.7 ／ 39.7 ／ 48.0 | 22.4 ／ 18.7 ／ 35.1 |
| Full | 55.4 ／ 53.9 ／ 67.9 | 36.3 ／ 38.3 ／ 53.9 |
| Heavy | 87.7 ／ 84.1 ／ 111.2 | 110.5 ／ 96.0 ／ 156.8 |

**整段上傳分析**（實際 App，本機 .task 選取，10 Hz，309 取樣；含跳轉與解碼）：

| 模型 | 分析時間 | 每取樣 | 通過人物 QC | 左膝有效 |
|---|---|---|---|---|
| Lite | 49.6 秒 | 161 ms | 286 | 278 |
| Full | 51.0 秒 | 165 ms | 303 | 300 |
| Heavy | 67.3 秒 | 218 ms | 309 | 308 |

Heavy 用同站模型（預設路徑）：subject_002 另跑兩次 88.7 秒（第一次）、69.0 秒（另一次截圖時 68.7 秒）；subject_001 good side（317 取樣）69.8 秒。可用率較高不等於角度較準。

**即時鏡頭 FPS（Full）**：沒有量到。筆電的兩顆鏡頭（ASUS FHD webcam、ASUS IR camera）在 Windows 裝置管理員中狀態為「Unknown」，瀏覽器回報 `NotFoundError`（可能是鏡頭隱私開關或停用）。只能參考上表 Full 純推論 36–55 ms／格，低於即時鏡頭每秒 10 次的 100 ms 間隔。


## 限制

- Heavy 是否真的比較準，沒有對照參考量測（OpenCap 等）驗證；上表只有速度與可用率。
- 有號角度只在側面成立；正面、斜角、看不出面向時仍不分正負。面向靠腳跟→腳尖方向，模型若把腳點畫反而鼻子又看不清，正負號會錯。
- 2D 影像平面幾何、手機需擺正。兩支側面測試影片站直時膝最小也讀 9.3°、9.7°（不是 0°），所以真實過伸的人也不一定會讀成負值；小的負值多半是點位誤差。
- 拍攝角度與面向是逐格判斷：真的過伸時，看不出面向的那幾格會顯示正值、相鄰格是負值，曲線上沒有標出哪幾格不分正負（研究資料看 CSV `clinical_flexion_signed`）。「檢查方式」選單手動指定側面／正面不影響是否分正負。之後可改成整段影片判一次面向。
- 舊的 Lite 分析結果不會自動重算；要比較請用研究 JSON 的模型 SHA-256 區分，或用本機 .task 選回 Lite 重跑。
- 交辦文字寫「小腿在延長線後方為負（過伸）」，與解剖相反（膝彎曲時踝在後方）；本實作依解剖定義，見 ADR-100。

## 下一步

- 請物理治療師確認有號定義與「面向」判斷方式。
- 找有過伸的側面影片與參考量測，確認負值的可信範圍。
- 鏡頭可用時量即時鏡頭 Full 的實際 FPS（livePerformance）。
