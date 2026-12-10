# 網站整合：側面影片小腿前傾

- 執行：BB（ChatGPT Dot），2026-12-10。從 `main` 分離 [PR #30](https://github.com/Chen-Jung0929/115-1-Innovative-Integration-of-Medicine-and-EECS-Final-Project/pull/30) 的單一顯示項。
- 範圍：僅「上傳影片」的深蹲姿勢卡片，重用已受追蹤品質管制的 `frontalTimeline.lateral.tibiaLean`。以像素縱橫比校正後的畫面垂直線量角；足跟至腳尖決定方向。非側面、斜角近似、無可靠點位或無足部方向不報數字。
- 不變：演算法與門檻、即時鏡頭、角度曲線、3D 預設、研究匯出及 Aim 3A 前後測。
- 重現：`npm run check` 與 `npm run test:smoke`。瀏覽器驗收使用合成影片及合成姿勢，含側面、正面和低可見度點位。不是臨床驗證，也未重新估計研究誤差。
