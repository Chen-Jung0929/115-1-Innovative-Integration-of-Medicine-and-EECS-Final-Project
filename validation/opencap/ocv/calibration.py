"""Linear mapping (calibration) of MediaPipe angles to the reference, validated across subjects.

For every joint × reference definition × method × camera × side × model:
- offset:  ref ≈ est + b
- linear:  ref ≈ a · est + b
Coefficients are fitted on all subjects except one and evaluated on the held-out subject
(leave-one-subject-out), so the reported error is never measured on the data used for fitting.
Final coefficients are then fitted on all subjects.

Input: the per-trial folders written by run_validation.py (`frames/<cam>_<model>.csv`, `sync.csv`).
"""
from __future__ import annotations

from pathlib import Path

import numpy as np
import pandas as pd

from . import analysis

# (joint_ref label, estimate joint, reference column prefix, methods)
TARGETS = [
    ("knee", "knee", "knee", ("2d", "3d_world")),
    ("hip_vs_pelvis_thigh", "hip", "hip_pelvis_thigh", ("2d", "3d_world")),
    ("hip_vs_trunk_thigh", "hip", "hip_trunk_thigh", ("2d", "3d_world")),
    ("ankle", "ankle", "ankle", ("2d", "2d_shank", "3d_world")),
]
MIN_SUBJECTS = 3
SLOPE_WARN = 0.5  # slopes below this compress the range of motion toward a constant


def load_trials(out_root: Path) -> list[dict]:
    """Every (subject, trial, camera, model) frames table with a reliable time sync."""
    items = []
    for d in sorted(p for p in out_root.iterdir() if p.is_dir() and (p / "frames").is_dir()):
        sync_path = d / "sync.csv"
        if not sync_path.exists():
            continue
        sync = pd.read_csv(sync_path)
        info = sync.drop_duplicates("camera").set_index("camera")
        for f in sorted((d / "frames").glob("*.csv")):
            cam, model = f.stem.rsplit("_", 1)
            if cam not in info.index or not bool(info.loc[cam, "reliable"]):
                continue
            df = pd.read_csv(f)
            if "t_reference" not in df:
                continue
            subject = str(sync["subject"].iloc[0])
            trial = str(sync["trial"].iloc[0])
            items.append({"subject": subject, "trial": trial, "camera": cam, "model": model, "df": df})
    return items


def fit(est: np.ndarray, ref: np.ndarray, kind: str) -> tuple[float, float]:
    ok = np.isfinite(est) & np.isfinite(ref)
    if ok.sum() < 10:
        return float("nan"), float("nan")
    x, y = est[ok], ref[ok]
    if kind == "offset":
        return 1.0, float(np.mean(y - x))
    a, b = np.polyfit(x, y, 1)
    return float(a), float(b)


def _mae(est, ref):
    ok = np.isfinite(est) & np.isfinite(ref)
    return float(np.mean(np.abs(est[ok] - ref[ok]))) if ok.any() else float("nan")


def _rom_abs(t, est, ref, knee_ref):
    peaks = analysis.find_squat_peaks(t, knee_ref)
    if len(peaks) == 0:
        return float("nan")
    v = [abs(c["rom_error_deg"]) for c in analysis.compare_cycles(t, est, ref, peaks) if c["rom_error_deg"] is not None]
    return float(np.mean(v)) if v else float("nan")


def run(out_root: Path) -> pd.DataFrame | None:
    items = load_trials(out_root)
    if len({i["subject"] for i in items}) < MIN_SUBJECTS:
        return None
    rows = []
    for jr, joint, refcol, methods in TARGETS:
        for method in methods:
            for side in ("left", "right"):
                est_col, ref_col = f"{joint}_{side}_{method}", f"ref_{refcol}_{side}"
                groups: dict[tuple[str, str], list[dict]] = {}
                for it in items:
                    if est_col in it["df"] and ref_col in it["df"]:
                        groups.setdefault((it["camera"], it["model"]), []).append(it)
                for (cam, model), its in groups.items():
                    subjects = sorted({i["subject"] for i in its})
                    if len(subjects) < MIN_SUBJECTS:
                        continue
                    per_subject = []
                    for held in subjects:
                        train = [i for i in its if i["subject"] != held]
                        x = np.concatenate([i["df"][est_col].to_numpy(float) for i in train])
                        y = np.concatenate([i["df"][ref_col].to_numpy(float) for i in train])
                        coef = {k: fit(x, y, k) for k in ("offset", "linear")}
                        for i in (i for i in its if i["subject"] == held):
                            df = i["df"]
                            t = df["t_video"].to_numpy(float)
                            e, r = df[est_col].to_numpy(float), df[ref_col].to_numpy(float)
                            knee_ref = df[f"ref_knee_{side}"].to_numpy(float)
                            res = {"subject": held, "trial": i["trial"]}
                            for k, (a, b) in [("raw", (1.0, 0.0))] + list(coef.items()):
                                ec = a * e + b
                                res[f"MAE_{k}"] = _mae(ec, r)
                                res[f"ROM_abs_{k}"] = _rom_abs(t, ec, r, knee_ref)
                            per_subject.append(res)
                    ps = pd.DataFrame(per_subject)
                    x_all = np.concatenate([i["df"][est_col].to_numpy(float) for i in its])
                    y_all = np.concatenate([i["df"][ref_col].to_numpy(float) for i in its])
                    ok = np.isfinite(x_all) & np.isfinite(y_all)
                    a, b = fit(x_all, y_all, "linear")
                    _, off = fit(x_all, y_all, "offset")
                    rows.append({
                        "joint_ref": jr, "method": method, "camera": cam, "model": model, "side": side,
                        "view_deg": _view(cam), "n_subjects": len(subjects), "n_trials": len(its), "n_frames": int(ok.sum()),
                        "r": float(np.corrcoef(x_all[ok], y_all[ok])[0, 1]) if ok.sum() > 2 else float("nan"),
                        "offset_b": off, "linear_a": a, "linear_b": b,
                        **{c: float(ps[c].mean()) for c in ps.columns if c.startswith(("MAE_", "ROM_abs_"))},
                    })
    if not rows:
        return None
    cal = pd.DataFrame(rows)
    cal.to_csv(out_root / "calibration.csv", index=False, float_format="%.4f")
    return cal


def _view(cam):
    from .dataset import CAM_VIEW_DEG
    return CAM_VIEW_DEG.get(cam)


def best_method(cal: pd.DataFrame) -> pd.DataFrame:
    """Per joint_ref × camera × model: the method/correction with the lowest held-out MAE (sides averaged)."""
    long = []
    g = cal.groupby(["joint_ref", "camera", "view_deg", "model", "method"]).mean(numeric_only=True).reset_index()
    for r in g.itertuples():
        for k in ("raw", "offset", "linear"):
            if k == "linear" and r.linear_a < SLOPE_WARN:
                continue  # range-compressing fits are not recommended
            long.append({"joint_ref": r.joint_ref, "camera": r.camera, "view_deg": r.view_deg, "model": r.model,
                         "method": r.method, "correction": k, "MAE": getattr(r, f"MAE_{k}"),
                         "ROM_abs": getattr(r, f"ROM_abs_{k}"), "MAE_raw": r.MAE_raw})
    d = pd.DataFrame(long).dropna(subset=["MAE"])
    if d.empty:
        return d
    return d.loc[d.groupby(["joint_ref", "camera", "model"])["MAE"].idxmin()].reset_index(drop=True)
