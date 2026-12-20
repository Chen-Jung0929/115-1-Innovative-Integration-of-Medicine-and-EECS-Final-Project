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
- 上傳影片的「研究重跑」：**Heavy**（30,664,242 bytes，SHA-256 `64437af8…fcbc7b`）
  https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_heavy/float16/1/pose_landmarker_heavy.task
- 上傳影片的「標準」「快速」與即時鏡頭：**Full**（9,398,198 bytes，SHA-256 `5134a3aa…9011b1`）
  https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/1/pose_landmarker_full.task
- 第 29 輪以前的預設：Lite（5,777,746 bytes，SHA-256 `59929e1d…690d574a`），只用於重現舊結果（以本機 .task 選取）。

單片和即時鏡頭先採用使用者指定的本機模型。前後測固定使用內建 Full（ADR-187）。使用者啟動鏡頭、分析或明確按「準備量測」後才讀取對應模型。需下載時，先讀同站模型，只有 404 或回傳 HTML 代表缺檔、且允許外部下載時才會連線至 Google 固定版本。403、其他部署錯誤與 Pages 版 Full 或 Heavy 內容不符都會報錯。檔案限 50 MB。分析結果記錄模型來源及 SHA-256，自選檔案請另外確認官方來源。

同一頁重用最近使用的模型內容、SHA-256 及 WASM 檔案設定。每個獨立輸入使用新的 VIDEO 追蹤實例，避免沿用前一段的人物與時間戳。模型二進位檔不入版控。

### Full 與團隊模型

「準備量測」準備 Full、骨盆與 C7 點位、膝髖角度、側面骨盆估計的兩個資源，以及 WASM。前五個檔案共 11,719,571 bytes（解壓後），列在 [fullAssets.ts](../src/pose/fullAssets.ts)。每次寫入或從 Cache Storage 取回都核對該檔長度與 SHA-256。更新公開權重時同步更新該檔的長度和雜湊，網址帶有版本，舊資料不能通過新版本的驗證。正式版 Full 使用既有 Pages 建置旗標，自架站可沿用自己的 .task。選用本機檔時不顯示內建 Full 的預載按鈕。

瀏覽器儲存空間不足、封鎖快取或已清除資料時，仍可連網載入。WASM 和程式載入器沿用分頁記憶體與瀏覽器 HTTP 快取，沒有啟用離線站台。已就緒表示檔案準備完成，開始量測時才建立推論實例及要求攝影機權限。取消預載不會中斷其他操作仍在使用的下載。

### Heavy

瀏覽器的 Heavy 快取僅保存完整的官方 Heavy v1。每次存入及取出都核對 30,664,242 bytes 和 SHA-256 `64437af838a65d18e5ba7a0d39b465540069bc8aae8308de3e318aad31fcbc7b`。兩種模型快取都不存自選檔、影片、點位或量測資料。沒有儲存權限或快取損壞時可重新下載。

- GitHub Pages 在正式建置設定 `VITE_PAGES_HEAVY=1`。啟動時先查版本化的同站模型網址。允許外部模型時也會查先前以 Google 官方網址保存的同版權重，命中後保留原本來源資訊，無須再下載。若兩者均未命中，才由同站下載。
- 一般自架建置不設定這個變數，仍先讀本站檔案。只有本站缺檔且允許外部下載才會查 Google 版本的快取。

Heavy 背景分析以 [Mediabunny 1.66.7](https://registry.npmjs.org/mediabunny/-/mediabunny-1.66.7.tgz) 讀取本機檔案與呈現時間，將瀏覽器解碼的影格直接送入 MediaPipe。動態載入的 Worker 沿用網站連線限制。兩片可共用一份同站 WASM 位元組，分別建立推論實例。建置時複製套件原附的 MPL-2.0 條款，隨站提供 [來源說明](../public/licenses/NOTICE.txt) 及 `licenses/mediabunny-MPL-2.0.txt`。

第 50 輪將前後測的同站 WASM 準備方式套用到單片內建 Heavy。僅選檔或切換模式不會開始下載。按下分析且瀏覽器支援背景解碼時，可一邊準備執行檔一邊核對影片與取得權重。兩項工作可能重疊，`modelPreparationMs` 僅計模型讀取，請以完整操作的實測耗時評估等待。取消或分析失敗會中止尚未完成的請求。

第 72 輪起，前後測改用 Full，「預載 Heavy」由「準備量測」取代。以下是第 52 輪當時的紀錄。第 52 輪增加「預載 Heavy」。在同一分頁先準備內建權重，支援背景解碼時也嘗試準備 WASM。顯示「Heavy 已載入」代表權重已在記憶體中，推論仍須等正式分析時才會啟動。切換到鏡頭不會取消預載，網路較慢時可以等下載完成再開鏡頭。預載期間開始單片內建 Heavy 或前後測分析，會沿用同一份請求。取消已接續的分析會一併停止未完成的預載。使用單片自選檔或 Full 不必等待 Heavy。

第 53 輪讓鏡頭與影片共用同一分頁中的 WASM。啟動鏡頭時同步準備 Full 和辨識程式。WASM 檢查媒體類型和檔頭，交由 SDK 實例化。比照站內模型，連續 60 秒沒收到資料才中止。若預載仍在使用同一請求，取消鏡頭不會打斷預載，反向亦同。相符的 `vision_wasm_internal.js` 從同版套件延後載入，支援背景分析的桌機明確預載時也會載入 Worker 程式。每個輸入仍有自己的 VIDEO 實例。瀏覽器無法使用臨時 Blob 網址時會嘗試原來的同站路徑。若首次開啟、重整、換分頁或資源沒有準備完，仍可能需要網路。

## Deployment and privacy

模型檔缺失不影響網頁啟動、選片與播放；分析提供可恢復的明確錯誤。
模型與 WASM 同站點時不需外部連線。未啟用 service worker，不保證關閉伺服器後仍能開啟網站。
「離線」是本地檔案分析，非 PWA 離線安裝承諾。自動下載只傳模型 GET，
不傳影片、landmarks 或量測值。頁面的 connect-src 限制外部連線至固定的三個模型網址（Heavy、Full、Lite），阻擋套件內建的紀錄端點。
GitHub Pages 建置時取得指定版本的 Full 和 Heavy，逐一核對 SHA-256 後加入 `dist/models`，兩者皆使用版本化網址。第一次開啟鏡頭或分析影片仍需要能連線到 GitHub Pages。部署前後各用新瀏覽器環境封鎖 Google，核對 Full 可開啟模擬鏡頭、Heavy 可完成單片及再次讀取快取。

Full、Pages 內建 Heavy 與 Google 官方下載的逾時條件為連續 60 秒無回應。自架站的 Heavy／Lite 探測維持 15 秒。回應開始及每次收到非空資料都重設等待時間。畫面顯示實收容量。中途取消、逾時或大小超限均不快取片段。WASM 與模型分別計時。

模型二進位檔只進部署產物。Full 的來源與授權見 [Full 公告](../public/models/NOTICE-Full.md)。[Google AI Edge](https://developers.google.com/edge/mediapipe/solutions/vision/pose_landmarker) 連結的 [Heavy 模型卡](https://huggingface.co/litert-community/MediaPipe-PoseLandmarker-Heavy) 明列 Apache-2.0 及第 1 版檔案來源。[Heavy 公告](../public/models/NOTICE-Heavy.md) 附固定版本、檔案雜湊及授權文字。

## 0.3.0 follow-up（2026-11-17）

團隊回報已取得官方 Lite 並成功分析真實 Squat；本環境仍未持有相同資產。
numPoses 仍為 1；adapter 改為回傳候選陣列並保留可用 z，沒有跨人合併。
輸入改為手動 ROI 實際裁切畫布；候選映射與保守追蹤介面見 SUBJECT_TRACKING.md。
來源時間、同版本本機 WASM、官方／本機模型載入規則不變。
