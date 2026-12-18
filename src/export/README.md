# export

csv.ts：逐側 CSV、null／invalid reason、公式字串防護及本機下載。schema10 起每筆取樣另有 hip（左右）、trunk_lean、knee_toe_offset（左右）列；膝對腳尖線寫在 metric_value（metric_unit=hip-width），不放角度欄。ADR-100 起每列最後加 clinical_flexion_deg、clinical_flexion_signed、clinical_flexion_definition_version（只有 knee、hip 列有值；側面拍攝且看得出面向時為有號值，過伸為負；否則為 180° − 內角並標 signed=false；最終角度無效時留空）。ADR-170 起再加 shown_deg、shown_source（2d、3d、model）、shown_view、shown_version：畫面上那個數字、它的來源和拍攝方向。即時鏡頭與上傳影片用相同欄名（第 63 輪的即時 CSV 叫 live_shown_*）；沒有顯示時 shown_deg 留空。另有小腿前傾的列（shank_lean）。比較 CSV 是 pre-post-comparison-v3，膝、髖改為彎曲角度，並多 shooting_view。比較的來源看 definition 欄：side-2d、angle-model-from-standing 或 hybrid-3d。

研究與實測限制見 docs/ARCHITECTURE.md 及 docs/updates/iteration-01-dataset-demo.md。
