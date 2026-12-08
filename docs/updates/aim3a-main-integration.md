# Aim 3A：整合前後測功能至 main

2026-12-08（台北） · BB（ChatGPT Dot）· 整合基底 `main@45ce34c` 與 `feature/compare-auto-squat@fc5df40`。範圍為前後測同頁選片、複數次深蹲自動對齊、雙片標線、直式放大、慢放與分析時間視窗，以及這些功能依賴的 Compare V0.1／V0.2。未納入 #23 的正側面手動對齊或 #26 的另一套介面修補。

- 解開 `App.tsx` 與 `LivePanel.tsx` 的衝突：維持 main 的影片 Heavy／即時 Full、原有骨盆和參考點功能，並開放即時量測（僅選定時間與角度資料）作進階本頁比較用。比較頁重用 main 的姿勢標線，將正面左右髖點稱為「髖關節連線」；不把它解讀成 ASIS 或骨盆傾角。前後測指定兩段影像內角，不與 main 另有的 signed flexion 混成同一指標。
- 比較 JSON／CSV 補記 identity 與 joint QC 規則版本。進階手動比較遇到不同或不明的版本時顯示警告；自動對齊拒絕兩份資料已記錄的 QC 版本不一致，避免把追蹤規則差異當成個案變化。舊資料兩邊均缺少細部版本仍保留原相容性，不當作 QC 已核實。
- 瀏覽器有時在暫停定位時呈現隔壁影格；疊圖改用實際回傳時間附近且通過追蹤檢查的觀測，超過顯示容許窗仍留空，不改研究匯出時間或量值。
- 整合後仍以同人同側面、相同規程為影像前提。未重跑 OpenCap、未使用真人影片，亦未驗證介入前後變化量的準確性。舊 Lite 分析與新 Heavy 各有版本指紋；比較建議以同一個版本重跑前後兩段。
- 重現：`PAGES_BASE_PATH=/115-1-Innovative-Integration-of-Medicine-and-EECS-Final-Project/ npm run check`、`npm run test:smoke`、`npm run test:browser`。合併觸發既有 Pages 工作流，須另核對正式網址的版本資訊。
