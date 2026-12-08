"""Check whether foot rotation (toe-out) explains the near-leg 2D error.

Hypothesis: with toe-out, the near leg turns toward an oblique camera, so the camera sees that leg's
flexion plane closer to frontal, and 2D (image-plane) angles underestimate more.

For each video and leg:
  toe-out      = horizontal angle between the foot (heel -> toe marker, Mocap) and the pelvis forward direction
  leg view     = nominal camera angle from the front (|view_deg|) - toe-out (near leg) or + toe-out (far leg),
                 i.e. how far from frontal the camera sees that leg (0 = frontal, 90 = pure side)
Then compares how well "leg view" vs the nominal camera angle alone predicts 2D MAE (Pearson r, R^2).

Usage (from the project root, after near_far.py):
  python validation/opencap/toe_out.py --data "/path/LabValidation_withVideos" --out validation/opencap/outputs
Writes <out>/figures/toeout.csv, toeout.md, fig_toeout.png
"""
from __future__ import annotations

import argparse
import re
from pathlib import Path

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt  # noqa: E402
import numpy as np  # noqa: E402
import pandas as pd  # noqa: E402

HERE = Path(__file__).resolve().parent

PAT = {  # first matching marker name (case-insensitive) wins
    "heel": [r"^{s}[_\.]?calc", r"^{s}[_\.]?heel", r"^{S}HEE$", r"^{s}[_\.]?hee"],
    "toe": [r"^{s}[_\.]?toe", r"^{S}TOE$", r"^{s}[_\.]?2nd", r"^{s}[_\.]?5meta", r"^{s}[_\.]?mt"],
    "asis": [r"^{s}[_\.]?asis", r"^{S}ASI$", r"^{s}[_\.]?asi"],
    "psis": [r"^{s}[_\.]?psis", r"^{S}PSI$", r"^{s}[_\.]?psi"],
}
JZ = {"knee": "膝屈曲", "hip_vs_pelvis_thigh": "髖屈曲（骨盆–大腿）", "ankle": "踝背屈"}


def read_trc(path: Path) -> tuple[list[str], np.ndarray]:
    lines = path.read_text(errors="ignore").splitlines()
    names_line = lines[3].split("\t")
    names = [n.strip() for n in names_line[2:] if n.strip()]
    data = []
    for ln in lines[5:]:
        parts = ln.strip().split("\t")
        if len(parts) < 2 + 3 * len(names):
            continue
        try:
            data.append([float(x) if x else np.nan for x in parts[2:2 + 3 * len(names)]])
        except ValueError:
            continue
    arr = np.array(data, dtype=float).reshape(len(data), len(names), 3)
    return names, arr


def find(names, kind, side):
    s, S = ("r", "R") if side == "right" else ("l", "L")
    low = [n.lower() for n in names]
    for p in PAT[kind]:
        rx = re.compile(p.format(s=s, S=S), re.IGNORECASE)
        for i, n in enumerate(names):
            if rx.search(n) or rx.search(low[i]):
                return i
    return None


def toe_out(trc: Path) -> dict | None:
    names, X = read_trc(trc)
    idx = {(k, sd): find(names, k, sd) for k in PAT for sd in ("left", "right")}
    if any(v is None for v in idx.values()):
        missing = sorted({k for (k, _), v in idx.items() if v is None})
        print(f"  ⚠ {trc.name}: 找不到標記 {missing}。標記名稱：{', '.join(names[:60])}")
        return None
    # OpenSim TRC: Y is vertical. Horizontal plane = X, Z.
    h = lambda v: v[..., [0, 2]]
    pel_mid_front = (X[:, idx[("asis", "left")]] + X[:, idx[("asis", "right")]]) / 2
    pel_mid_back = (X[:, idx[("psis", "left")]] + X[:, idx[("psis", "right")]]) / 2
    fwd = h(pel_mid_front - pel_mid_back)
    lat = h(X[:, idx[("asis", "left")]] - X[:, idx[("asis", "right")]])  # points to the subject's left
    fwd = fwd / np.linalg.norm(fwd, axis=1, keepdims=True)
    lat = lat / np.linalg.norm(lat, axis=1, keepdims=True)
    out = {}
    for side, sgn in (("left", 1), ("right", -1)):
        foot = h(X[:, idx[("toe", side)]] - X[:, idx[("heel", side)]])
        ang = np.degrees(np.arctan2(np.sum(foot * lat, 1) * sgn, np.sum(foot * fwd, 1)))  # + = toe out
        out[side] = float(np.nanmedian(ang))
    return out


def find_trc(data: Path, subject: str, trial: str) -> Path | None:
    root = data / subject
    cands = []
    for p in root.rglob("*.trc"):
        rel = [x.lower() for x in p.relative_to(root).parts]
        if "video" in rel or not (p.stem == trial or re.fullmatch(rf"{re.escape(trial)}([_\-].*)?", p.stem)):
            continue
        cands.append((0 if "mocap" in rel else 1, 0 if p.stem == trial else 1, str(p), p))
    return sorted(cands)[0][3] if cands else None


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--data", type=Path, required=True, help="OpenCap 資料夾（例如 LabValidation_withVideos）")
    p.add_argument("--out", type=Path, default=HERE / "outputs", help="run_validation.py 之輸出資料夾")
    a = p.parse_args()
    nf = pd.read_csv(a.out / "figures" / "near_far.csv")
    nf = nf[nf.model == "lite"]
    rows = []
    for (subj, trial), g in nf.groupby(["subject", "trial"]):
        trc = find_trc(a.data, subj, trial)
        if trc is None:
            print(f"  ⚠ {subj} {trial}：找不到 Mocap .trc")
            continue
        to = toe_out(trc)
        if to is None:
            continue
        for r in g.itertuples():
            t = to[r.side]
            view = abs(r.view_deg)
            leg_view = view - t if r.leg == "near" else view + t
            rows.append({"subject": subj, "trial": trial, "camera": r.camera, "view_deg": r.view_deg, "side": r.side,
                         "leg": r.leg, "joint_ref": r.joint_ref, "method": r.method, "MAE": r.MAE,
                         "toe_out_deg": t, "nominal_view_from_front": view, "leg_view_from_front": leg_view})
    if not rows:
        print("沒有可用資料。")
        return
    d = pd.DataFrame(rows)
    dst = a.out / "figures"
    d.to_csv(dst / "toeout.csv", index=False, float_format="%.3f")

    toe = d.drop_duplicates(["subject", "trial", "side"]).toe_out_deg
    L = ["# 腳尖外轉與近側腿 2D 誤差", "",
         f"腳尖外轉角（Mocap 腳跟→腳尖標記相對骨盆前方，水平面，整段試次中位數）：平均 {toe.mean():.1f}°，範圍 {toe.min():.1f}–{toe.max():.1f}°（{len(toe)} 隻腳·試次）。", "",
         "「腿的視角」＝ 鏡頭標稱角度（離正面幾度）減去近側腿之外轉角、加上遠側腿之外轉角（0° 為正面、90° 為正側面）。"
         "下表比較以標稱角度或腿的視角預測 MAE 之相關係數 r 與 R²；若腿的視角之 |r| 明顯較高，支持外轉造成投影差異之推測。", "",
         "| 關節 | 方法 | r（標稱角度） | R²（標稱角度） | r（腿的視角） | R²（腿的視角） | 資料點 |", "|---|---|---|---|---|---|---|"]
    stats = []
    for (jr, meth), g in d.groupby(["joint_ref", "method"]):
        if jr not in JZ:
            continue
        g = g.dropna(subset=["MAE"])
        r1 = np.corrcoef(g.nominal_view_from_front, g.MAE)[0, 1]
        r2 = np.corrcoef(g.leg_view_from_front, g.MAE)[0, 1]
        stats.append((jr, meth, r1, r2))
        L.append(f"| {JZ[jr]} | {meth} | {r1:.2f} | {r1**2:.2f} | {r2:.2f} | {r2**2:.2f} | {len(g)} |")
    L += ["", "僅斜角與側面鏡頭（正面不分近遠側）。資料點為影片 × 側別，同一受試者多筆資料非獨立樣本，此為描述性分析。"]
    (dst / "toeout.md").write_text("\n".join(L), encoding="utf-8")

    fig, axes = plt.subplots(1, 2, figsize=(10, 3.8), sharey=True)
    g = d[(d.joint_ref == "knee") & (d.method == "2d")]
    for ax, col, title in ((axes[0], "nominal_view_from_front", "Nominal camera angle"),
                           (axes[1], "leg_view_from_front", "Leg view angle (camera angle corrected for toe-out)")):
        for leg, c in (("near", "#257de0"), ("far", "#f47230")):
            s = g[g.leg == leg]
            ax.scatter(s[col], s.MAE, s=14, color=c, alpha=0.7, label=f"{leg} leg", edgecolors="white", linewidths=0.5)
        r = np.corrcoef(g[col], g.MAE)[0, 1]
        ax.set_title(f"{title}\nr = {r:.2f}", fontsize=9, loc="left")
        ax.set_xlabel("degrees from frontal (0 = frontal, 90 = side)")
        ax.grid(True, color="#e6e6e6")
        ax.spines[["top", "right"]].set_visible(False)
    axes[0].set_ylabel("Knee 2D MAE (deg)")
    axes[0].legend(frameon=False)
    fig.tight_layout()
    fig.savefig(dst / "fig_toeout.png", dpi=200)
    plt.close(fig)
    print("\n".join(L))
    print(f"\n完成：{dst}")


if __name__ == "__main__":
    main()
