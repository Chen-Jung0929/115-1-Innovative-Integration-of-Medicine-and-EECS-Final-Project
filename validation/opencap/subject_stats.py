"""Subject-level paired tests on existing run_validation.py outputs (no inference).

Unit of analysis = subject (MAE averaged over trials and sides first), so frames and videos of the
same person are not treated as independent samples.
Test: Wilcoxon signed-rank (two-sided, exact for small n); Holm correction within each family.
Effect: median and mean paired difference (deg) with a t-based 95% CI of the mean.

Usage (from the project root; the near/far family needs near_far.py first):
  python validation/opencap/subject_stats.py --out validation/opencap/outputs
Writes <out>/figures/stats.md and stats.csv
"""
from __future__ import annotations

import argparse
from pathlib import Path

import numpy as np
import pandas as pd
from scipy import stats

HERE = Path(__file__).resolve().parent

JZ = {"knee": "膝屈曲", "hip_vs_pelvis_thigh": "髖屈曲（骨盆–大腿）", "hip_vs_trunk_thigh": "髖屈曲（軀幹–大腿）", "ankle": "踝背屈"}
MZ = {"2d": "2D", "2d_shank": "2D 小腿前傾", "3d_world": "3D world"}


def paired(a: pd.Series, b: pd.Series) -> dict:
    """a, b indexed by subject; difference = a - b."""
    d = (a - b).dropna()
    n = len(d)
    out = {"n": n, "mean_a": float(a.loc[d.index].mean()), "mean_b": float(b.loc[d.index].mean()),
           "median_diff": float(d.median()) if n else np.nan, "mean_diff": float(d.mean()) if n else np.nan,
           "ci_low": np.nan, "ci_high": np.nan, "n_a_worse": int((d > 0).sum()), "p": np.nan}
    if n >= 2:
        se = d.std(ddof=1) / np.sqrt(n)
        h = stats.t.ppf(0.975, n - 1) * se
        out["ci_low"], out["ci_high"] = out["mean_diff"] - h, out["mean_diff"] + h
    if n >= 5 and (d != 0).any():
        out["p"] = float(stats.wilcoxon(d, alternative="two-sided").pvalue)
    return out


def holm(p: list[float]) -> list[float]:
    p = np.asarray(p, dtype=float)
    ok = np.isfinite(p)
    adj = np.full_like(p, np.nan)
    idx = np.argsort(np.where(ok, p, np.inf))
    m = ok.sum()
    running = 0.0
    for rank, i in enumerate(idx[:m]):
        running = max(running, (m - rank) * p[i])
        adj[i] = min(1.0, running)
    return adj.tolist()


def subj_mean(df, **flt):
    for k, v in flt.items():
        df = df[df[k] == v]
    return df.groupby("subject").MAE.mean()


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", type=Path, default=HERE / "outputs", help="run_validation.py 之輸出資料夾")
    a = ap.parse_args()
    m = pd.read_csv(a.out / "all_metrics.csv")
    m = m[m.sync_reliable.astype(bool) & (m.model == "lite")]
    cams = sorted(m.camera.unique())
    rows = []

    # Family 1: 3D world vs 2D, knee and hip (both references), all cameras and per camera
    for jr in ("knee", "hip_vs_pelvis_thigh"):
        for cam in ["all"] + cams:
            d = m if cam == "all" else m[m.camera == cam]
            rows.append({"family": "1. 2D 與 3D world", "comparison": f"{JZ[jr]}，{'全部鏡頭' if cam == 'all' else cam}",
                         "a": "2D", "b": "3D world",
                         **paired(subj_mean(d, joint_ref=jr, method="2d"), subj_mean(d, joint_ref=jr, method="3d_world"))})
    # Family 2: ankle methods
    for cam in ["all"] + cams:
        d = m if cam == "all" else m[m.camera == cam]
        rows.append({"family": "2. 踝角算法", "comparison": f"3D world 對 2D 小腿前傾，{'全部鏡頭' if cam == 'all' else cam}",
                     "a": "3D world", "b": "2D 小腿前傾",
                     **paired(subj_mean(d, joint_ref="ankle", method="3d_world"), subj_mean(d, joint_ref="ankle", method="2d_shank"))})
    # Family 3: hip reference definition
    for meth in ("2d", "3d_world"):
        rows.append({"family": "3. 髖參考定義", "comparison": f"{MZ[meth]}，全部鏡頭", "a": "軀幹–大腿", "b": "骨盆–大腿",
                     **paired(subj_mean(m, joint_ref="hip_vs_trunk_thigh", method=meth),
                              subj_mean(m, joint_ref="hip_vs_pelvis_thigh", method=meth))})
    # Family 4: near vs far leg
    nf_path = a.out / "figures" / "near_far.csv"
    if nf_path.exists():
        nf = pd.read_csv(nf_path)
        nf = nf[nf.model == "lite"]
        for jr, meth in (("knee", "2d"), ("knee", "3d_world"), ("hip_vs_pelvis_thigh", "2d"),
                         ("hip_vs_pelvis_thigh", "3d_world"), ("ankle", "2d_shank")):
            d = nf[(nf.joint_ref == jr) & (nf.method == meth)]
            rows.append({"family": "4. 近側與遠側腿", "comparison": f"{JZ[jr]}，{MZ[meth]}", "a": "近側", "b": "遠側",
                         **paired(d[d.leg == "near"].groupby("subject").MAE.mean(), d[d.leg == "far"].groupby("subject").MAE.mean())})

    r = pd.DataFrame(rows)
    r["p_holm"] = np.nan
    for fam, g in r.groupby("family"):
        r.loc[g.index, "p_holm"] = holm(g.p.tolist())
    dst = a.out / "figures"
    dst.mkdir(exist_ok=True)
    r.to_csv(dst / "stats.csv", index=False, float_format="%.4f")

    def fp(p):
        return "—" if not np.isfinite(p) else ("< 0.001" if p < 0.001 else f"{p:.3f}")

    n_subj = m.subject.nunique()
    L = ["# 受試者層級配對檢定", "",
         f"分析單位為受試者（n = {n_subj}；Lite 模型；先將各試次與左右側之 MAE 平均），故同一人之多筆資料不視為獨立樣本。"
         "檢定為 Wilcoxon 符號等級檢定（雙尾），各組比較以 Holm 法校正多重比較。差值＝A − B（度），正值表示 A 誤差較大；"
         "95% CI 為平均差值之 t 分布信賴區間。", ""]
    for fam, g in r.groupby("family", sort=True):
        L += [f"## {fam}", "", "| 比較 | A | B | A MAE | B MAE | 差值中位數 | 平均差值 [95% CI] | A 較差人數 | p | p（Holm） |",
              "|---|---|---|---|---|---|---|---|---|---|"]
        for x in g.itertuples():
            L.append(f"| {x.comparison} | {x.a} | {x.b} | {x.mean_a:.1f} | {x.mean_b:.1f} | {x.median_diff:+.1f} | "
                     f"{x.mean_diff:+.1f} [{x.ci_low:+.1f}, {x.ci_high:+.1f}] | {x.n_a_worse}/{x.n} | {fp(x.p)} | {fp(x.p_holm)} |")
        L.append("")
    L += [f"受試者數 n = {n_subj} 時，Wilcoxon 檢定之最小可能雙尾 p 值約為 {2 / 2 ** n_subj:.4f}；"
          "「A 較差人數」為 n 位受試者中 A 之 MAE 大於 B 之人數。結果僅適用於本資料集之健康受試者與實驗室拍攝條件。"]
    (dst / "stats.md").write_text("\n".join(L), encoding="utf-8")
    print("\n".join(L))
    print(f"\n完成：{dst / 'stats.md'}")


if __name__ == "__main__":
    main()
