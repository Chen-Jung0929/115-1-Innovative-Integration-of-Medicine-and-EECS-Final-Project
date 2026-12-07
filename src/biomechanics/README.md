# biomechanics

knee.ts：純函式像素幾何、共用 landmark 篩檢（sourcePoint／sourcePoints）、左右膝 mapping 與 provisional proxy。

posture.ts：深蹲姿勢指標（髖角、上身（軀幹）前傾、膝蓋對腳尖鉛垂線，依講義 p.11），皆為 2D 影像平面暫定定義；gating 在 tracking/gate.ts。

clinicalFlexion.ts：臨床習慣的有號膝、髖屈曲（ADR-100，站直 0°、過伸／伸展為負），只在側面拍攝且看得出面向時分正負，否則退回 180° − 內角；只供顯示與匯出，存檔仍是內角。

研究與實測限制見 docs/ARCHITECTURE.md 及 docs/updates/iteration-01-dataset-demo.md。
