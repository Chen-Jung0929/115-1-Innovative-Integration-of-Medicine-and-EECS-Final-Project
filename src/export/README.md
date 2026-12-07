# export

csv.ts：逐側 CSV、null／invalid reason、公式字串防護及本機下載。schema10 起每筆取樣另有 hip（左右）、trunk_lean、knee_toe_offset（左右）列；膝對腳尖線寫在 metric_value（metric_unit=hip-width），不放角度欄。ADR-100 起每列最後加 clinical_flexion_deg、clinical_flexion_signed、clinical_flexion_definition_version（只有 knee、hip 列有值；側面拍攝且看得出面向時為有號值，過伸為負；否則為 180° − 內角並標 signed=false；最終角度無效時留空）。

研究與實測限制見 docs/ARCHITECTURE.md 及 docs/updates/iteration-01-dataset-demo.md。
