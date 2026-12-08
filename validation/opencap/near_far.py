"""Summary figure by camera view and near/far-leg (occlusion) comparison from run_validation.py outputs.

Reads only finished results (all_metrics.csv and the landmark cache); no MediaPipe inference.
Usage (from the project root):
  python validation/opencap/near_far.py --out validation/opencap/outputs
Writes into <out>/figures/: fig_mae_by_view.png, fig_near_far.png, near_far.csv, near_far.md
"""
from __future__ import annotations

import argparse
import json
import re
from pathlib import Path

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt  # noqa: E402
import numpy as np  # noqa: E402
import pandas as pd  # noqa: E402

HERE = Path(__file__).resolve().parent

COL = {"2d": "#257de0", "2d_shank": "#00b894", "3d_world": "#f47230"}
LAB = {"2d": "2D", "2d_shank": "2D shank lean", "3d_world": "3D world"}
PANELS = [("knee", "Knee flexion"), ("hip_vs_pelvis_thigh", "Hip flexion (ref: pelvis-thigh)"), ("ankle", "Ankle dorsiflexion")]
JZ = {"knee": "膝屈曲", "hip_vs_pelvis_thigh": "髖屈曲（骨盆–大腿）", "hip_vs_trunk_thigh": "髖屈曲（軀幹–大腿）", "ankle": "踝背屈"}
MZ = {"2d": "2D", "2d_shank": "2D 小腿前傾", "3d_world": "3D world"}
LEG = {"left": (23, 25, 27), "right": (24, 26, 28)}  # hip, knee, ankle
FRONTAL_DZ = 0.05

plt.rcParams.update({"font.size": 9, "axes.spines.top": False, "axes.spines.right": False, "axes.grid": True,
                     "grid.color": "#e6e6e6", "axes.axisbelow": True, "axes.edgecolor": "#999999"})


def bars(ax, cats, series, ylabel):
    """Grouped bars, value label on every bar (few bars per panel)."""
    keys = [k for k in COL if k in series]
    w = 0.8 / max(1, len(keys))
    x = np.arange(len(cats))
    for i, k in enumerate(keys):
        v = np.array(series[k], dtype=float)
        pos = x - 0.4 + w * (i + 0.5)
        ax.bar(pos, v, w - 0.03, color=COL[k], label=LAB[k], edgecolor="white", linewidth=1)
        for p, val in zip(pos, v):
            if np.isfinite(val):
                ax.text(p, val + 0.6, f"{val:.1f}", ha="center", va="bottom", fontsize=7, color="#333333")
    ax.set_xticks(x, cats)
    ax.set_ylabel(ylabel)
    ax.axhline(5, color="#666666", lw=0.8, ls="--")


def fig_by_view(m, path):
    fig, axes = plt.subplots(1, 3, figsize=(13, 3.8), sharey=True)
    for ax, (jr, title) in zip(axes, PANELS):
        d = m[m.joint_ref == jr]
        cams = d[["camera", "view_deg"]].drop_duplicates().sort_values("view_deg")
        cats = [f"{c}\n({int(v):+d} deg)" for c, v in zip(cams.camera, cams.view_deg)]
        series = {k: [d[(d.method == k) & (d.camera == c)].MAE.mean() for c in cams.camera] for k in d.method.unique()}
        bars(ax, cats, series, "MAE (deg)" if ax is axes[0] else "")
        ax.set_title(title, fontsize=10, loc="left")
    h, l = axes[-1].get_legend_handles_labels()
    fig.legend(h, l, frameon=False, loc="upper center", ncol=len(h))
    fig.text(0.01, 0.005, "MediaPipe vs Mocap/OpenSim IK. Mean over subjects, trials and sides; reliable sync only. Dashed line: 5 deg target.",
             fontsize=7, color="#666666")
    fig.tight_layout(rect=(0, 0.03, 1, 0.92))
    fig.savefig(path, dpi=200)
    plt.close(fig)


def near_side_table(cache: Path) -> pd.DataFrame:
    """Per (subject, trial, camera, model): which leg is nearer the camera, from MediaPipe image z (smaller = nearer)."""
    rows = []
    for f in sorted(cache.glob("*.npz")):
        d = np.load(f, allow_pickle=True)
        meta = json.loads(str(d["meta"]))
        parts = Path(meta["video"]).parts
        subj = next((re.match(r"subject\d+", p).group(0) for p in parts if re.match(r"subject\d+", p)), None)
        cam = next((p for p in parts if re.fullmatch(r"Cam\d+", p)), None)
        if subj is None or cam is None:
            continue
        L = d["landmarks"]
        z = {s: float(np.nanmean(L[:, list(idx), 2])) for s, idx in LEG.items()}
        dz = z["left"] - z["right"]
        vis = {s: float(np.nanmean(L[:, list(idx), 3])) for s, idx in LEG.items()}
        near = "frontal" if abs(dz) < FRONTAL_DZ else ("left" if dz < 0 else "right")
        rows.append({"subject": subj, "trial": Path(meta["video"]).stem, "camera": cam,
                     "model": meta.get("model_variant"), "near_side": near, "z_left_minus_right": dz,
                     "visibility_left": vis["left"], "visibility_right": vis["right"]})
    return pd.DataFrame(rows)


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--out", type=Path, default=HERE / "outputs", help="run_validation.py 之輸出資料夾")
    p.add_argument("--cache", type=Path, default=HERE / "cache", help="關鍵點暫存資料夾")
    a = p.parse_args()
    m = pd.read_csv(a.out / "all_metrics.csv")
    m = m[m.sync_reliable.astype(bool)]
    if "lite" in set(m.model):
        m = m[m.model == "lite"]
    dst = a.out / "figures"
    dst.mkdir(exist_ok=True)
    fig_by_view(m, dst / "fig_mae_by_view.png")

    ns = near_side_table(a.cache)
    j = m.merge(ns, on=["subject", "trial", "camera", "model"], how="inner")
    j = j[j.near_side != "frontal"]
    j["leg"] = np.where(j.side == j.near_side, "near", "far")
    j.to_csv(dst / "near_far.csv", index=False, float_format="%.3f")
    g = j.groupby(["joint_ref", "method", "leg"]).MAE.mean().unstack("leg")
    n = j.groupby(["joint_ref", "method"]).apply(lambda x: x[["subject", "trial", "camera"]].drop_duplicates().shape[0])

    L = ["# 遮擋：近側腿與遠側腿之誤差比較", "",
         "近側／遠側依 MediaPipe 影像關鍵點之深度（z，髖、膝、踝平均，數值較小者較靠近鏡頭）逐支影片判定；"
         f"兩側差 < {FRONTAL_DZ} 視為正面，不納入。表內為 MAE 平均（度），僅 Lite 模型、同步可靠之鏡頭。", "",
         "| 關節 | 方法 | 近側 MAE | 遠側 MAE | 遠側 − 近側 | 影片數 |", "|---|---|---|---|---|---|"]
    for (jr, meth), r in g.iterrows():
        if jr not in JZ:
            continue
        L.append(f"| {JZ[jr]} | {MZ.get(meth, meth)} | {r.get('near', np.nan):.1f} | {r.get('far', np.nan):.1f} | "
                 f"{r.get('far', np.nan) - r.get('near', np.nan):+.1f} | {n.loc[(jr, meth)]} |")
    L += ["", "判定結果（每支影片）見 `near_far.csv` 之 `near_side` 欄，並附左右側 visibility 供核對（近側通常 visibility 較高）。此為描述性比較，未做統計檢定。"]
    (dst / "near_far.md").write_text("\n".join(L), encoding="utf-8")

    fig, axes = plt.subplots(1, 3, figsize=(13, 3.6), sharey=True)
    for ax, (jr, title) in zip(axes, PANELS):
        sub = g.loc[jr] if jr in g.index.get_level_values(0) else None
        if sub is None:
            continue
        meths = [k for k in COL if k in sub.index]
        series = {k: [sub.loc[k].get("near", np.nan), sub.loc[k].get("far", np.nan)] for k in meths}
        bars(ax, ["Near leg", "Far leg"], series, "MAE (deg)" if ax is axes[0] else "")
        ax.set_title(title, fontsize=10, loc="left")
    h, l = axes[-1].get_legend_handles_labels()
    fig.legend(h, l, frameon=False, loc="upper center", ncol=len(h))
    fig.text(0.01, 0.005, "Oblique/side cameras only. Near/far leg from MediaPipe image depth per video. Dashed line: 5 deg target.",
             fontsize=7, color="#666666")
    fig.tight_layout(rect=(0, 0.03, 1, 0.92))
    fig.savefig(dst / "fig_near_far.png", dpi=200)
    plt.close(fig)
    print(f"完成：{dst}")


if __name__ == "__main__":
    main()
