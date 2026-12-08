"""Short Traditional Chinese summaries (summary.md per trial, overview.md across trials)."""
from __future__ import annotations

from pathlib import Path

import numpy as np
import pandas as pd

METHOD_ZH = {"2d": "2D", "2d_shank": "2D 小腿前傾", "3d_world": "3D world"}
METHOD_ORDER = ("2d", "2d_shank", "3d_world")
JREF_ZH = {
    "knee": "膝屈曲",
    "hip_vs_pelvis_thigh": "髖屈曲（參考＝骨盆–大腿，OpenSim hip_flexion）",
    "hip_vs_trunk_thigh": "髖屈曲（參考＝軀幹–大腿，hip_flexion − lumbar_extension）",
    "ankle": "踝背屈",
}
SIDE_ZH = {"left": "左", "right": "右"}
MODEL_ORDER = {"lite": 0, "full": 1, "heavy": 2}


def _order_key(joint_ref, model, method):
    j = list(JREF_ZH).index(joint_ref) if joint_ref in JREF_ZH else 9
    return (j, MODEL_ORDER.get(model, 9), METHOD_ORDER.index(method) if method in METHOD_ORDER else 9)


def _f(v, nd=1, pct=False):
    if v is None or (isinstance(v, float) and not np.isfinite(v)):
        return "—"
    return f"{v * 100:.0f}%" if pct else f"{v:.{nd}f}"


def _table(header: list[str], rows: list[list[str]]) -> str:
    out = ["| " + " | ".join(header) + " |", "|" + "---|" * len(header)]
    out += ["| " + " | ".join(r) + " |" for r in rows]
    return "\n".join(out)


CAVEATS = """## 解讀限制

1. **參考值非零誤差真值**：Mocap 經 OpenSim IK 計算之角度亦含誤差，本分析稱為「參考值」。
2. **角度定義不完全相同**：MediaPipe 2D 為影像平面投影角；OpenSim 為三維模型之關節座標。正面與斜角拍攝時 2D 角度因投影而低估，誤差不全然來自模型。
3. **2D 有號角度僅限側面**：PR #22 之有號屈曲（站立＝0°）僅於判定為側面且可辨識面向時適用；其餘視角為 180° − 夾角（非負值）。`metrics.csv` 之 `signed_2d_rate` 為有號影格比例。
4. **髖角參考定義**：MediaPipe 無骨盆方向資訊，僅能計算軀幹–大腿角；OpenSim `hip_flexion` 為骨盆–大腿角。兩者並列，採用何者待醫學組確認。
5. **踝角為新定義**（網站尚未實作），兩種算法均對應 OpenSim `ankle_angle`（背屈為正），待醫學組確認：
   - 2D／3D world：背屈＝ 90° −（小腿與腳跟→腳尖連線之夾角）。依賴 MediaPipe 腳跟、腳尖關鍵點，鏡頭俯角下站立時即有十餘度偏差。
   - 2D 小腿前傾：小腿與影像垂直線之夾角（與網站側面檢查之小腿前傾相同）。僅於足底平貼地面、側面拍攝且鏡頭水平時近似背屈角。
6. **相鄰影格非獨立樣本**：Bland–Altman 一致性界限僅為描述性統計，不可視為獨立樣本之信賴區間；受試者數有限，結果不宜推論至一般族群。
7. **時間同步**：以膝屈曲曲線之相關係數 r 估計時間差；r < 0.8 之鏡頭標示為同步不可靠，其誤差指標不予採用。
"""


def trial_summary(out_dir: Path, subject, trial, ref, metrics: pd.DataFrame, peaks: pd.DataFrame,
                  sync: pd.DataFrame, models, joints) -> None:
    L = [f"# {subject} · {trial}：MediaPipe 角度 vs 參考角度", ""]
    if ref.kind == "mocap_ik":
        L.append(f"參考值：**Mocap → OpenSim IK**（`{ref.path.name}`）。")
    else:
        L.append(f"⚠ **參考值非 Mocap**（`{ref.path}`，類型 {ref.kind}）。練習資料之參考值為 OpenCap 影片估計之角度，"
                 "僅用於程式測試，不作為研究結果。")
    L += ["", "檔案：`metrics.csv`（全部指標）、`peaks.csv`（各次深蹲最低點）、`sync.csv`（時間同步）、"
          "`frames/`（逐影格角度）、`charts/`（圖表）。", ""]

    # 1. sync
    L += ["## 1. 時間同步", "", "參考時間＝影片時間＋時間差。每支鏡頭取相關係數最高之模型所估計之時間差，各模型共用。", ""]
    rows = []
    for cam, g in sync.groupby("camera"):
        best = g.loc[g["r"].idxmax()] if g["r"].notna().any() else g.iloc[0]
        view = metrics.loc[metrics.camera == cam, "view_deg"].iloc[0] if (metrics.camera == cam).any() else None
        rows.append([cam, f"{int(view):+d}°" if view is not None and np.isfinite(view) else "—", _f(best["used_lag_s"], 2),
                     _f(best["r"], 2), "可靠" if best["reliable"] else "**不可靠**",
                     "需以疊圖確認（相鄰週期之時間差相關係數相近）" if best["used_ambiguous"] else ""])
    L += [_table(["鏡頭", "拍攝角度（0°＝正面）", "時間差 (s)", "r", "同步", "備註"], rows), ""]
    if sync["used_ambiguous"].any():
        L += ["「需以疊圖確認」：深蹲為重複動作，另有時間差之 r 與最佳值相近；程式採最接近 0 之時間差，"
              "應以該鏡頭疊圖確認各次深蹲已對齊。", ""]

    # 2. per squat cycle: Peak Angle Error, ROM Error (cycles = reference knee peaks)
    if not peaks.empty:
        L += ["## 2. 各次深蹲：Peak Angle Error 與 ROM Error", "",
              "深蹲週期以參考膝屈曲之峰值界定，三個關節使用相同週期。時間差＝MediaPipe 峰值時間 − 參考峰值時間（秒，正值為較晚）；"
              "Peak Angle Error＝MediaPipe 峰值 − 參考峰值；ROM Error＝MediaPipe 週期內活動範圍 − 參考活動範圍（度，正值為高估）。"
              "表內為各週期之平均（括號內為有效週期數）。整體時間差已於第 1 節扣除，此處為剩餘之逐次差異。", ""]
        for jr in [j for j in JREF_ZH if j in set(peaks.joint_ref)]:
            L += [f"### {JREF_ZH[jr]}", ""]
            for model in models:
                pm = peaks[(peaks.model == model) & (peaks.joint_ref == jr)]
                if pm.empty:
                    continue
                methods = [m for m in METHOD_ORDER if (pm.method == m).any()]
                rows = []
                for (cam, side), g in pm.sort_values(["view_deg", "camera", "side"], kind="stable").groupby(["camera", "side"], sort=False):
                    r = [cam, SIDE_ZH[side]]
                    for method in methods:
                        h = g[g.method == method]
                        n = int(h["peak_angle_error_deg"].notna().sum())
                        r += [f"{_f(h['time_diff_s'].mean(), 2)} ({n})", _f(h["peak_angle_error_deg"].mean()), _f(h["rom_error_deg"].mean())]
                    rows.append(r)
                header = ["鏡頭", "側"] + [f"{METHOD_ZH[m]} {k}" for m in methods for k in ("時間差 s", "Peak Angle Error °", "ROM Error °")]
                L += [f"**模型 {model}**", "", _table(header, rows), ""]

    # 3. errors
    L += ["## 3. 誤差（同步後逐格比對）", "",
          "MAE：平均絕對誤差；RMSE：均方根誤差；Bias：平均偏差（正值為 MediaPipe 高估）。有效率：所需關鍵點 visibility ≥ 0.5 之影格比例；"
          "跳動率：相鄰有效影格差 > 10° 之比例。", ""]
    for jr in [j for j in JREF_ZH if j in set(metrics.joint_ref)]:
        L += [f"### {JREF_ZH[jr]}", ""]
        for model in models:
            d = metrics[(metrics.joint_ref == jr) & (metrics.model == model)].sort_values(["view_deg", "camera", "side"])
            if d.empty:
                continue
            methods = [m for m in METHOD_ORDER if (d.method == m).any()]
            rows = []
            for (cam, side), g in d.groupby(["camera", "side"], sort=False):
                r = [cam, SIDE_ZH[side]]
                for method in methods:
                    h = g[g.method == method].iloc[0]
                    r += [_f(h["MAE"]), _f(h["RMSE"]), _f(h["Bias"])]
                r += [_f(g[g.method == "2d"].iloc[0]["valid_rate"], pct=True)]
                r += [_f(g[g.method == m].iloc[0]["jump_rate"], pct=True) for m in methods]
                r += ["" if g.iloc[0]["sync_reliable"] else "同步不可靠"]
                rows.append(r)
            header = ["鏡頭", "側"] + [f"{METHOD_ZH[m]} {k}" for m in methods for k in ("MAE", "RMSE", "Bias")]
            header += ["有效率"] + [f"{METHOD_ZH[m]} 跳動率" for m in methods] + ["備註"]
            L += [f"**模型 {model}**", "", _table(header, rows), ""]
    L += ["圖表：`charts/overlay_<鏡頭>_<模型>.png`（角度曲線疊圖）、`charts/mae_<關節>.png`（各鏡頭 MAE）。", "", CAVEATS]
    (out_dir / "summary.md").write_text("\n".join(L), encoding="utf-8")


def overview(out_root: Path) -> None:
    """Across every <subject>_<trial> folder: mean MAE per joint × camera × method × model."""
    frames = [pd.read_csv(p) for p in sorted(out_root.glob("*/metrics.csv"))]
    if not frames:
        return
    m = pd.concat(frames, ignore_index=True)
    m.to_csv(out_root / "all_metrics.csv", index=False, float_format="%.4f")
    used = m[m["sync_reliable"].astype(bool)]
    L = ["# 總覽：所有受試者與試次", "",
         f"納入：{', '.join(sorted(set(m.subject + ' ' + m.trial)))}。", "",
         "表內為各受試者、試次與左右側之 **MAE 平均（度）**，僅納入同步可靠之鏡頭。完整數據見 `all_metrics.csv` 與各試次之 `summary.md`。", ""]
    if (m.reference_kind != "mocap_ik").any():
        L += ["⚠ 部分結果之參考值非 Mocap（練習資料），不作為研究結果。", ""]
    for jr in [j for j in JREF_ZH if j in set(used.joint_ref)]:
        d = used[used.joint_ref == jr]
        piv = d.groupby(["model", "method", "camera", "view_deg"])["MAE"].mean().reset_index()
        cams = piv.sort_values("view_deg")[["camera", "view_deg"]].drop_duplicates()
        rows = []
        order = {"lite": 0, "full": 1, "heavy": 2}
        for (model, method), g in sorted(piv.groupby(["model", "method"]), key=lambda kv: (order.get(kv[0][0], 9), METHOD_ORDER.index(kv[0][1]))):
            rows.append([model, METHOD_ZH[method]] + [_f(g[g.camera == c]["MAE"].mean()) for c in cams.camera])
        L += [f"## {JREF_ZH[jr]}", "", _table(["模型", "方法"] + [f"{c} ({int(v):+d}°)" for c, v in zip(cams.camera, cams.view_deg)], rows), ""]
    agg = used.groupby(["joint_ref", "model", "method"])[["MAE", "RMSE", "Bias", "peak_angle_error_abs_mean", "rom_error_abs_mean"]].mean().reset_index()
    if not agg.empty:
        agg["_k"] = agg.apply(lambda r: _order_key(r.joint_ref, r.model, r.method), axis=1)
        agg = agg.sort_values("_k")
        L += ["## 各指標彙總（所有鏡頭平均）", "",
              "Peak Angle Error 與 ROM Error 之絕對值為各深蹲週期絕對誤差之平均（度）。", "",
              _table(["關節", "模型", "方法", "MAE", "RMSE", "Bias", "Peak Angle Error 絕對值", "ROM Error 絕對值"],
                     [[JREF_ZH.get(r.joint_ref, r.joint_ref), r.model, METHOD_ZH[r.method], _f(r.MAE), _f(r.RMSE), _f(r.Bias),
                       _f(r.peak_angle_error_abs_mean), _f(r.rom_error_abs_mean)] for r in agg.itertuples()]), ""]
    rec = []
    for (jr, model, cam), g in used.groupby(["joint_ref", "model", "camera"]):
        mae = g.groupby("method")["MAE"].mean().dropna()
        if len(mae) < 2:
            continue
        best = mae.idxmin()
        rec.append([JREF_ZH.get(jr, jr), model, f"{cam} ({int(g.view_deg.iloc[0]):+d}°)",
                    " / ".join(f"{METHOD_ZH[k]} {_f(v)}" for k, v in mae.reindex([x for x in METHOD_ORDER if x in mae.index]).items()),
                    METHOD_ZH[best], _f(float(mae.drop(best).min() - mae[best]))])
    rec.sort(key=lambda r: (list(JREF_ZH.values()).index(r[0]) if r[0] in JREF_ZH.values() else 9,
                            MODEL_ORDER.get(r[1], 9), r[2]))
    if rec:
        L += ["## 各視角 MAE 最低之方法", "",
              "依 MAE（左右側與各試次平均）比較同一視角下之計算方法；差距為第二低 MAE 減最低 MAE（度）。此為描述性比較，未做統計檢定。", "",
              _table(["關節", "模型", "鏡頭", "MAE", "MAE 最低", "差距 °"], rec), ""]
    q = m[m.method == "2d"].groupby(["model", "camera"])[["valid_rate", "jump_rate"]].mean().reset_index()
    L += ["## 追蹤品質（2D，各關節與左右側平均）", "",
          _table(["模型", "鏡頭", "有效率", "跳動率"], [[r.model, r.camera, _f(r.valid_rate, pct=True), _f(r.jump_rate, pct=True)] for r in q.itertuples()]), "",
          CAVEATS]
    (out_root / "overview.md").write_text("\n".join(L), encoding="utf-8")


CAL_NOTES = """## 說明

- **校正方式**：偏移校正為「參考 ≈ 估計值 + b」；線性校正為「參考 ≈ a × 估計值 + b」。係數依關節、參考定義、計算方法、鏡頭、左右側與模型分別擬合。
- **交叉驗證**：每次保留一位受試者不參與擬合，以其餘受試者擬合之係數套用於保留者並計算誤差（leave-one-subject-out），表中誤差為各保留受試者之平均。同一受試者之所有試次同屬一組。
- **最終係數**：以全部受試者擬合，供後續系統使用；其誤差應以交叉驗證之數值為準。
- **斜率限制**：線性校正之斜率 a < 0.5 時，校正後曲線趨近常數，可能降低 MAE 但壓縮活動範圍，故不列為建議；ROM Error 欄可供檢查。
- **適用範圍**：係數僅適用於與 OpenCap LabValidation 相近之拍攝條件（鏡頭高度、距離、視角）；不同場地需重新驗證。校正後之角度仍為模型估計值，非臨床量測。"""


def calibration_report(out_root: Path, cal: pd.DataFrame, best: pd.DataFrame) -> None:
    corr_zh = {"raw": "不校正", "offset": "偏移校正", "linear": "線性校正"}
    subjects = int(cal["n_subjects"].max())
    L = ["# 角度校正對應：跨受試者驗證", "",
         f"受試者數：{subjects}（各組實際納入數見 `calibration.csv` 之 `n_subjects`）。僅納入同步可靠之鏡頭。", "",
         "## 1. 各視角建議之計算方法", "",
         "依交叉驗證 MAE（左右側平均）選出每個關節、每個視角誤差最低之「方法＋校正」組合。", ""]
    rows = []
    best = best.copy()
    best["_k"] = best.apply(lambda r: (_order_key(r.joint_ref, r.model, r.method)[:2], r.view_deg), axis=1)
    for r in best.sort_values("_k").itertuples():
        rows.append([JREF_ZH.get(r.joint_ref, r.joint_ref), r.model, f"{r.camera} ({int(r.view_deg):+d}°)",
                     METHOD_ZH[r.method], corr_zh[r.correction], _f(r.MAE_raw), _f(r.MAE), _f(r.ROM_abs)])
    L += [_table(["關節", "模型", "鏡頭", "方法", "校正", "原始 MAE", "建議組合 MAE", "ROM Error 絕對值"], rows), ""]

    L += ["## 2. 校正前後誤差（交叉驗證）", "",
          "MAE 與 ROM Error 絕對值（度），左右側分列。r 為估計值與參考值之相關係數（線性校正不改變 r）。", ""]
    g = cal.copy()
    g["_k"] = g.apply(lambda r: (_order_key(r.joint_ref, r.model, r.method), r.view_deg, r.side), axis=1)
    for jr in [j for j in JREF_ZH if j in set(g.joint_ref)]:
        d = g[g.joint_ref == jr].sort_values("_k")
        rows = [[r.model, METHOD_ZH[r.method], f"{r.camera} ({int(r.view_deg):+d}°)", SIDE_ZH[r.side], _f(r.r, 2),
                 _f(r.MAE_raw), _f(r.MAE_offset), _f(r.MAE_linear) + (" †" if r.linear_a < 0.5 else ""),
                 _f(r.ROM_abs_raw), _f(r.ROM_abs_offset), _f(r.ROM_abs_linear)] for r in d.itertuples()]
        L += [f"### {JREF_ZH[jr]}", "",
              _table(["模型", "方法", "鏡頭", "側", "r", "MAE 原始", "MAE 偏移", "MAE 線性", "ROM 原始", "ROM 偏移", "ROM 線性"], rows), ""]
    L += ["† 線性校正斜率 < 0.5（活動範圍被壓縮），不列為建議。", ""]

    L += ["## 3. 最終係數（全部受試者擬合）", "",
          "校正後角度＝ a × 估計值 + b（偏移校正 a = 1）。", ""]
    rows = [[JREF_ZH.get(r.joint_ref, r.joint_ref), r.model, METHOD_ZH[r.method], f"{r.camera} ({int(r.view_deg):+d}°)",
             SIDE_ZH[r.side], _f(r.offset_b), _f(r.linear_a, 3), _f(r.linear_b), str(r.n_frames)]
            for r in g.sort_values("_k").itertuples()]
    L += [_table(["關節", "模型", "方法", "鏡頭", "側", "偏移 b", "線性 a", "線性 b", "影格數"], rows), "", CAL_NOTES]
    (out_root / "calibration.md").write_text("\n".join(L), encoding="utf-8")
