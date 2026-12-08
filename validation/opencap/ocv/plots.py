"""Static PNG charts (matplotlib). Colours: reference = near-black, 2D = blue, 3D = orange (fixed order)."""
from __future__ import annotations

from pathlib import Path

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt  # noqa: E402
import numpy as np  # noqa: E402
import pandas as pd  # noqa: E402

REF = "#191919"
REF2 = "#8a8a8a"
SERIES = {"2d": "#257de0", "3d_world": "#f47230", "2d_shank": "#00b894"}
LABEL = {"2d": "MediaPipe 2D", "3d_world": "MediaPipe 3D world", "2d_shank": "MediaPipe 2D shank lean (ankle)"}
JOINT_EN = {"knee": "Knee flexion", "hip": "Hip flexion", "ankle": "Ankle dorsiflexion"}

plt.rcParams.update({
    "font.size": 9, "axes.spines.top": False, "axes.spines.right": False,
    "axes.grid": True, "grid.color": "#e6e6e6", "grid.linewidth": 0.6,
    "axes.edgecolor": "#999999", "axes.labelcolor": "#333333", "xtick.color": "#666666", "ytick.color": "#666666",
    # Labels are English only so the charts render on any computer without CJK fonts.
    "axes.unicode_minus": False,
})


def overlay(frames: pd.DataFrame, joints, title: str, path: Path) -> None:
    fig, axes = plt.subplots(len(joints), 2, figsize=(11, 2.6 * len(joints)), sharex=True, squeeze=False)
    t = frames["t_video"].to_numpy()
    for r, joint in enumerate(joints):
        for c, side in enumerate(("left", "right")):
            ax = axes[r][c]
            if joint == "hip":
                for col, color, ls, lab in (("ref_hip_pelvis_thigh", REF, "-", "Reference pelvis-thigh"),
                                            ("ref_hip_trunk_thigh", REF2, "--", "Reference trunk-thigh")):
                    if f"{col}_{side}" in frames:
                        ax.plot(t, frames[f"{col}_{side}"], color=color, lw=2, ls=ls, label=lab)
            elif f"ref_{joint}_{side}" in frames:
                ax.plot(t, frames[f"ref_{joint}_{side}"], color=REF, lw=2, label="Reference (OpenSim)")
            for m in ("2d", "3d_world", "2d_shank"):
                col = f"{joint}_{side}_{m}"
                if col in frames:
                    ax.plot(t, frames[col], color=SERIES[m], lw=1.4, label=LABEL[m])
            ax.set_title(f"{JOINT_EN[joint]} – {side}", loc="left", fontsize=9)
            ax.set_ylabel("deg")
    axes[-1][0].set_xlabel("video time (s)")
    axes[-1][1].set_xlabel("video time (s)")
    handles, labels = [], []
    for ax in axes.flat:
        for h, l in zip(*ax.get_legend_handles_labels()):
            if l not in labels:
                handles.append(h); labels.append(l)
    fig.legend(handles, labels, loc="lower center", ncol=min(len(labels), 4), frameon=False, fontsize=8)
    fig.suptitle(title, x=0.01, ha="left", fontsize=10)
    fig.tight_layout(rect=(0, 0.06, 1, 0.97))
    fig.savefig(path, dpi=130)
    plt.close(fig)


def mae_by_camera(metrics: pd.DataFrame, joint_ref: str, title: str, path: Path) -> None:
    """Small multiples: one panel per model; bars = cameras, grouped 2D vs 3D; mean of left/right."""
    d = metrics[(metrics["joint_ref"] == joint_ref) & metrics["MAE"].notna()]
    if d.empty:
        return
    d = d.groupby(["model", "camera", "view_deg", "method"], as_index=False)["MAE"].mean()
    models = [m for m in ("lite", "full", "heavy") if (d["model"] == m).any()]
    fig, axes = plt.subplots(1, len(models), figsize=(4.2 * len(models), 3.2), sharey=True, squeeze=False)
    for ax, model in zip(axes[0], models):
        dm = d[d["model"] == model]
        cams = dm.sort_values("view_deg")[["camera", "view_deg"]].drop_duplicates()
        x = np.arange(len(cams))
        methods = [m for m in ("2d", "2d_shank", "3d_world") if (dm["method"] == m).any()]
        bw = 0.8 / len(methods)
        for k, m in enumerate(methods):
            vals = [dm[(dm["camera"] == c) & (dm["method"] == m)]["MAE"].mean() for c in cams["camera"]]
            bars = ax.bar(x + (k - (len(methods) - 1) / 2) * bw, vals, width=bw * 0.95, color=SERIES[m], label=LABEL[m],
                          edgecolor="white", linewidth=1)
            for b, v in zip(bars, vals):
                if np.isfinite(v):
                    ax.text(b.get_x() + b.get_width() / 2, v, f"{v:.0f}", ha="center", va="bottom", fontsize=7, color="#333333")
        ax.set_xticks(x, [f"{c}\n{v:+d}°" for c, v in zip(cams["camera"], cams["view_deg"])])
        ax.set_title(model, loc="left")
        ax.set_ylabel("MAE (deg, mean L/R)")
    axes[0][0].legend(frameon=False, fontsize=8)
    fig.suptitle(title, x=0.01, ha="left", fontsize=10)
    fig.tight_layout(rect=(0, 0, 1, 0.92))
    fig.savefig(path, dpi=130)
    plt.close(fig)
