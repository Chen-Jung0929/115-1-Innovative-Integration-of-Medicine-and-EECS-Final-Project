# Model and runtime provenance

## Current runtime

- `@mediapipe/tasks-vision` 1.2.3，精確版本與 npm integrity 見 package-lock.json。
- 套件 package.json 宣告 Apache-2.0；不把程式庫授權自動延伸為所有模型或資料集的授權。
- `npm ci` 的 postinstall 從該套件複製 WASM 至 `public/mediapipe/wasm`；不從外部 CDN 取 WASM。
- PoseLandmarker：VIDEO、CPU、numPoses=1、detection/presence/tracking thresholds=0.5。
- 推論時間使用解碼影格的來源 timestamp（ms），只送嚴格遞增值；重新分析使用新實例。
- 所有模型與 WASM 二進位檔均不提交 Git。node_modules／public generated assets／dist ignored。

## Model selection

預設官方模型（ADR-100，取代 Lite 預設）：Google Pose Landmarker，float16，asset version 1。
- 上傳影片的「研究重跑」與既有前後測影片流程：**Heavy**（30,664,242 bytes，SHA-256 `64437af8…fcbc7b`）
  https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_heavy/float16/1/pose_landmarker_heavy.task
- 上傳影片的「標準」「快速」與即時鏡頭：**Full**（9,398,198 bytes，SHA-256 `5134a3aa…9011b1`）
  https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/1/pose_landmarker_full.task
- 第 29 輪以前的預設：Lite（5,777,746 bytes，SHA-256 `59929e1d…690d574a`），只用於重現舊結果（以本機 .task 選取）。

順序（每種模型各自快取）：明確選取本機 File（兩種輸入都用它）→ 本站 BASE_URL + models/pose_landmarker_{heavy|full}.task →
固定版本的 Google 官方 URL。啟動分析才讀取模型，影片與鏡頭皆預設允許下載。
404 或 SPA 的 HTML fallback 判為不存在；403／其他部署錯誤不偷偷 fallback。
檔案限 50 MB；讀取內容計算 SHA-256 並記錄於每次 session。hash 表示內容識別，
不是預先簽署的可信驗證。取得與使用者自行提供模型時須自行核對官方來源。

同一頁重用最近使用的模型內容、SHA-256 及 WASM 檔案設定。每個獨立輸入使用新的 VIDEO 追蹤實例，避免沿用前一段的人物與時間戳。模型二進位檔不入版控。

第 49 輪起，只有在本站缺檔且允許官方下載時才查詢瀏覽器 Cache Storage 的 Heavy v1。唯一鍵是官方 Heavy 下載網址。寫入前及每次重讀均核對 30,664,242 bytes 和 SHA-256 `64437af838a65d18e5ba7a0d39b465540069bc8aae8308de3e318aad31fcbc7b`。無儲存權限、空間不足、內容不符或清掉網站資料時可重新下載。關閉頁面後可保留這份公開模型。這項快取不含自選模型、影片、姿態或量測。

Heavy 背景分析以 [Mediabunny 1.66.7](https://registry.npmjs.org/mediabunny/-/mediabunny-1.66.7.tgz) 讀取本機檔案與呈現時間，將瀏覽器解碼的影格直接送入 MediaPipe。動態載入的 Worker 沿用網站連線限制。兩片可共用一份同站 WASM 位元組，分別建立推論實例。建置時複製套件原附的 MPL-2.0 條款，隨站提供 [來源說明](../public/licenses/NOTICE.txt) 及 `licenses/mediabunny-MPL-2.0.txt`。

## Deployment and privacy

模型檔缺失不影響網頁啟動、選片與播放；分析提供可恢復的明確錯誤。
模型與 WASM 同站點時不需外部連線。未啟用 service worker，不保證關閉伺服器後仍能開啟網站。
「離線」是本地檔案分析，非 PWA 離線安裝承諾。自動下載只傳模型 GET，
不傳影片、landmarks 或量測值。頁面的 connect-src 限制外部連線至固定的三個模型網址（Heavy、Full、Lite），阻擋套件內建的紀錄端點。
GitHub Pages 的建置流程下載固定版本 Full，核對 SHA-256 後加入 `dist/models`。瀏覽器首次開鏡頭時直接向同一個站點取得 Full 和 WASM。模型網址帶版本查詢值以避開之前缺檔的快取。第一次開鏡頭仍需要連上 GitHub Pages。

依 ADR-125，同站 Full 和 Google 官方模型允許連續 60 秒無回應，同站 Heavy／Lite 探測為 15 秒。回應開始及每次收到非空資料都會重設等待時間。進度顯示收到的解壓縮後容量，不用壓縮回應的 Content-Length 推算百分比。中途取消、逾時或超過大小限制時不快取片段。WASM 由 MediaPipe 載入，獨立於模型檔的下載計量。

隨站提供未修改的 Full 模型，依據 [MediaPipe 維護者對該版本 Apache-2.0 授權的確認](https://github.com/google-ai-edge/mediapipe/issues/6306)。模型資產只進部署產物。授權與來源資訊隨網站發布在 [models 目錄](../public/models/NOTICE-Full.md)。其他模型如需隨自架站發布，先確認該檔案的再分發條款。

## 0.3.0 follow-up（2026-11-17）

團隊回報已取得官方 Lite 並成功分析真實 Squat；本環境仍未持有相同資產。
numPoses 仍為 1；adapter 改為回傳候選陣列並保留可用 z，沒有跨人合併。
輸入改為手動 ROI 實際裁切畫布；候選映射與保守追蹤介面見 SUBJECT_TRACKING.md。
來源時間、同版本本機 WASM、官方／本機模型載入規則不變。
