# 多關節角度驗證：MediaPipe 與 OpenCap Mocap/OpenSim IK 之比較

## 分析流程

1. 以 MediaPipe Pose Landmarker（Lite、Full、Heavy）處理 OpenCap LabValidation 多視角影片，計算髖、膝、踝角度：
   - **2D**：與網站相同之影像平面角度（PR #22 有號屈曲，站立＝0°）；
   - **3D world**：與網站「3D 骨架」相同之 world landmarks 三維角度。
2. 讀取同一試次之 Mocap → OpenSim IK 關節角度作為參考值。
3. 以膝屈曲曲線之互相關估計影片與參考值之時間差，完成時間同步後，計算每次深蹲最低點之時間差與幅度差，以及逐影格之 MAE、RMSE、Bias、Bland–Altman 一致性界限、有效率（visibility ≥ 0.5）與跳動率（相鄰有效影格差 > 10°）；並以參考膝屈曲峰值界定深蹲週期，計算各週期之 Peak Angle Error 與 ROM Error（髖、膝、踝共用同一週期）。
4. 輸出 CSV、圖表與摘要（`summary.md`）。
5. 受試者達 3 位以上時，另擬合角度校正對應（偏移校正、線性校正），並以 leave-one-subject-out 交叉驗證校正前後之誤差（`calibration.md`）。
6. 後續分析（僅讀取既有結果，不重新推論）：各視角誤差圖、近側與遠側腿之比較、腳尖外轉與視角之關係、受試者層級配對檢定（`figures/`）。

影片、關鍵點、模型檔與分析結果僅保存於本機（`cache/`、`models/`、`demo_data/`、`outputs*/` 已列入 `.gitignore`）。

---

## 一、環境建置

### 1. 安裝套件（於專案根目錄執行）

Windows：
```
python -m venv .venv
.venv\Scripts\activate
pip install -r validation/opencap/requirements.txt
```

macOS：
```
python3 -m venv .venv
source .venv/bin/activate
pip install -r validation/opencap/requirements.txt
```

之後每次開啟終端機須重新執行 `activate`；提示字元前出現 `(.venv)` 表示虛擬環境已啟用。

### 2. 安裝驗證（練習資料）
```
python validation/opencap/run_validation.py --demo
```
此指令下載 OpenCap 公開測試資料（`stanfordnmbl/opencap-test-data`，subject2 squats1，5 支影片約 120 MB，免登入）並完成一次分析，結果位於 `validation/opencap/outputs_demo/`。
該資料之參考值為 OpenCap 影片估計之運動學，**非 Mocap**，僅用於確認程式可執行，不作為研究結果。

---

## 二、資料集：OpenCap LabValidation_withVideos

來源：Uhlrich et al., 2023, *PLOS Computational Biology*，SimTK 專案 <https://simtk.org/projects/opencap>。

1. 註冊並登入 SimTK 帳號。
2. 於專案頁 Downloads 下載 `LabValidation_withVideos.zip`（含影片版本），並同意授權條款。檔案容量大，需預留足夠硬碟空間。
3. 解壓縮至英文路徑，例如 `D:\opencap\LabValidation_withVideos`。資料結構如下（程式自動搜尋，不需更名）：
   ```
   LabValidation_withVideos/
     subject2/
       VideoData/Session0/Cam0 … Cam4/<試次>/<試次>.avi      ← 5 個視角之影片
       OpenSimData/Mocap/IK/<試次>.mot                        ← Mocap → OpenSim IK 參考角度
     subject3/ …
   ```
4. 檢查程式是否能找到影片與參考檔：
   ```
   python validation/opencap/run_validation.py --data "D:/opencap/LabValidation_withVideos" --subjects subject2 --trials squatsAsym1 --list
   ```
   正常時應列出 `Cam0 … Cam4` 及一個標示 `(mocap_ik)` 之參考檔。若未找到參考檔，可用 `--ref "<路徑>/squatsAsym1.mot"` 直接指定。

鏡頭角度（依 OpenCap 論文，0° 為正對受試者）：Cam0 −70°、Cam1 −45°、Cam2 0°、Cam3 +45°、Cam4 +70°。

---

## 三、分析指令

以下 `--data` 路徑須替換為實際資料夾位置；結果輸出至 `validation/opencap/outputs/`。
首次使用某模型時會自動下載模型檔；同一影片與模型之關鍵點結果會暫存，重複執行時不重新推論。

**單一受試者：subject2 非對稱深蹲（squatsAsym1），Cam1–Cam4，膝關節**
```
python validation/opencap/run_validation.py --data "D:/opencap/LabValidation_withVideos" --subjects subject2 --trials squatsAsym1 --cams Cam1,Cam2,Cam3,Cam4 --joints knee
```

**多位受試者：一般深蹲（squats1）與非對稱深蹲，3 位受試者，比較 Lite/Full/Heavy**（可用 `--list` 確認受試者編號）
```
python validation/opencap/run_validation.py --data "D:/opencap/LabValidation_withVideos" --subjects subject2,subject3,subject4 --trials squats1,squatsAsym1 --models lite,full,heavy --joints knee
```

**多關節：加入髖、踝關節**
```
python validation/opencap/run_validation.py --data "D:/opencap/LabValidation_withVideos" --subjects subject2,subject3,subject4 --trials squats1,squatsAsym1 --models lite,full,heavy --joints knee,hip,ankle
```

Heavy 模型推論時間較長（10 秒影片於一般筆電約 1–3 分鐘）。

**角度校正對應（跨受試者驗證）**：受試者達 3 位以上時，上述指令結束後自動產生 `calibration.md`。若需以既有輸出重新計算（不重新推論）：
```
python validation/opencap/calibrate.py --out validation/opencap/outputs
```

**後續分析**（依序執行；`--out` 與分析指令相同，結果寫入 `<out>/figures/`）：
```
python validation/opencap/near_far.py --out validation/opencap/outputs
python validation/opencap/toe_out.py --data "D:/opencap/LabValidation_withVideos" --out validation/opencap/outputs
python validation/opencap/subject_stats.py --out validation/opencap/outputs
```
- `near_far.py`：各視角 MAE 圖；依 MediaPipe 影像深度（z）逐支影片判定靠近鏡頭之腿，比較近側與遠側腿之誤差。
- `toe_out.py`：由 Mocap 標記（腳跟→腳尖相對骨盆前方）計算腳尖外轉角，以「鏡頭角度 ∓ 外轉角」作為各腿之實際視角，比較其與鏡頭標稱角度對 MAE 之解釋力。
- `subject_stats.py`：以受試者為分析單位（試次與左右側先平均），Wilcoxon 符號等級檢定（雙尾）並以 Holm 法校正多重比較：2D 與 3D world、踝角算法、髖參考定義、近側與遠側腿。

---

## 四、輸出檔案

| 檔案 | 內容 |
|---|---|
| `overview.md` / `all_metrics.csv` | 所有受試者與試次之彙總：MAE 表、各指標平均、各視角 MAE 最低之方法 |
| `calibration.md` / `calibration.csv` | 角度校正對應：各視角建議之方法與校正、校正前後 MAE 與 ROM Error（leave-one-subject-out）、最終係數（3 位受試者以上才產生） |
| `figures/` | 後續分析：`fig_mae_by_view.png`、`fig_near_far.png`、`fig_toeout.png`，及 `near_far.md`、`toeout.md`、`stats.md`（含對應 CSV） |
| `<受試者>_<試次>/summary.md` | 單一試次摘要：時間同步、各週期 Peak Angle Error 與 ROM Error、誤差指標、追蹤品質、解讀限制 |
| `sync.csv` | 各鏡頭之時間差（秒）與相關係數 r；r < 0.8 標示為不可靠 |
| `peaks.csv` | 各深蹲週期：峰值時間差、Peak Angle Error、ROM Error（每個關節、方法、側別） |
| `metrics.csv` | 鏡頭 × 模型 × 方法 × 關節 × 側別之全部指標（含 Peak Angle Error、ROM Error 之週期平均） |
| `frames/<鏡頭>_<模型>.csv` | 逐影格角度與對應參考值 |
| `charts/overlay_<鏡頭>_<模型>.png` | 角度曲線疊圖（黑：參考值；藍：2D；橘：3D world；綠：踝之小腿前傾） |
| `charts/mae_<關節>.png` | 各鏡頭 MAE 長條圖（左右側平均） |
| `run_info.json` | 重現資訊：影片與模型雜湊值、套件版本、角度定義 |

建議檢視順序：時間同步結果 → 疊圖確認各次深蹲對齊 → 最低點比較 → 誤差指標。

---

## 五、角度定義（待醫學組確認）

| 關節 | MediaPipe 計算方式 | 參考值（OpenSim） | 狀態 |
|---|---|---|---|
| 膝屈曲 | 2D：髖–膝–踝；判定為側面且可辨識面向時為有號值（站立 0°，過伸為負，PR #22），其餘視角為 180° − 夾角。3D：同三點之三維夾角 | `knee_angle`（屈曲為正） | 與網站一致 |
| 髖屈曲 | 肩–髖–膝（軀幹–大腿），2D 規則同膝；3D 同三點 | ① `hip_flexion`（骨盆–大腿）② `hip_flexion − lumbar_extension`（近似軀幹–大腿） | 參考定義待確認 |
| 踝背屈 | ① 2D／3D：90° −（小腿與腳跟→腳尖連線之夾角）② 2D 小腿前傾：小腿與影像垂直線之夾角 | `ankle_angle`（背屈為正） | 新定義，網站尚未實作 |

- 有效影格：該角度所需之所有關鍵點 visibility ≥ 0.5、presence ≥ 0.5 且位於畫面內（與網站一致）。無效值保留為空值，不補零、不內插。
- 3D world 角度僅於同一影格 2D 有效時計算（與網站一致）。
- 2D／3D 角度之 Python 實作已與網站 TypeScript 以 150 組合成姿勢逐一比對，結果一致（`tests/test_angles.py`）。

---

## 六、常見問題

- 出現「`python` 不是內部或外部命令」：安裝時未加入 PATH，重新安裝並勾選；macOS 使用 `python3`。
- 無法開啟影片：路徑含中文或特殊字元時，移至英文路徑即可。
- 找不到影片或參考檔：以 `--list` 確認 `--data` 指向 `LabValidation_withVideos` 層級，且受試者、試次名稱大小寫正確（如 `squatsAsym1`）。
- 同步標示「不可靠」或「需以疊圖確認」：檢查該鏡頭疊圖之對齊情形；未對齊之鏡頭不納入誤差分析。
- 重新分析：再次執行相同指令即覆蓋結果；刪除 `validation/opencap/cache/` 可強制重新推論。

---

## 開發說明

- 程式結構：`run_validation.py`（入口）、`ocv/angles.py`（網站角度之 Python 移植）、`ocv/dataset.py`（檔案搜尋、.mot 讀取、參考角度）、
  `ocv/extract.py`（MediaPipe Tasks，VIDEO 模式，信心門檻 0.5，以影片與模型雜湊值暫存）、`ocv/analysis.py`（同步、指標、最低點）、
  `ocv/plots.py`、`ocv/report.py`。
- 測試：`python -m pytest validation/opencap/tests -q`。網站角度程式變更時須重新產生 `tests/fixtures/ts_parity.json`（方法見 `tests/ts_parity_gen.ts` 開頭）。
- 時間同步：MediaPipe 3D 左右膝平均與參考值左右膝平均，以 0.01 s 間隔搜尋 Pearson r 最大之時間差；若有多個候選之 r 差距小於 0.02，取最接近 0 者並標示需以疊圖確認。
- 尚未實作：映射法（mapping）3D 角度，可於 `ocv/angles.py` 之 `frame_angles` 新增方法欄位。
