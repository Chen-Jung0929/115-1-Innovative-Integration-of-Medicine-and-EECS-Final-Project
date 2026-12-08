# Iteration 33 · 骨盆前傾數字改用畫面上的點（ADR-108）

## 完成
- 上傳影片的「骨盆前傾變化」（卡片、圖表、CSV）改用影片上畫的同一組近鏡頭側 ASIS／PSIS（ADR-107 小模型）：PSIS→ASIS 連線與畫面水平線的夾角，減去站直中位數。數字和畫面上的線一起動。
- 小模型未載入、載入失敗或舊分析沒有 z／world 點時，退回原本 enhancer 數字；卡片「怎麼算」依來源切換，用小模型時不顯示身高體重。
- CSV 的 definition 改為 `pelvic-tilt-change-from-standing-points-v1`（退回 enhancer 時維持原定義）。

## 檢查
- `npm run typecheck`、`npm test`（396 passed，新增 `src/motion/pelvicTiltPoints.test.ts` 3 個）、`npm run build` 通過。
- 實際瀏覽器（本機 vite＋Chrome）分析使用者提供的 subject_009 側面深蹲：2.4 秒站直 +3°、3.6 秒蹲到底 +16°，和離線量畫面點的結果一致；圖表曲線與畫面連線同步。

## 限制
- 留一人在外的動捕比對（4 人、深蹲、側面）：變化誤差平均 6.2°（各人 3.1–10.6°），enhancer 為 5.2°；平均略差、因人而異。
- 角度相對畫面水平，鏡頭沒擺平或不是正側面時會偏；不是相對上身。
- 即時鏡頭仍用 enhancer。
- 播放中畫面的點會在兩個分析取樣之間平滑移動，卡片與圖表游標停在最近的取樣，所以兩者最多差一個取樣間隔的變化；暫停在分析取樣上時完全一致。
- 數字要等 enhancer 算完才出現（沿用原本的載入流程）；enhancer 權重載入失敗時卡片仍顯示錯誤。
