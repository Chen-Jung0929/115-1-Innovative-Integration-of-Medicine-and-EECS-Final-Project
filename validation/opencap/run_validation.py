#!/usr/bin/env python3
"""多關節角度驗證：MediaPipe（2D、3D world）與 OpenCap Mocap/OpenSim IK 之比較。

最常用：
    python validation/opencap/run_validation.py --data "<路徑>/LabValidation_withVideos"

使用說明見 validation/opencap/README.md。
"""
from __future__ import annotations

import argparse
import json
import platform
import sys
import urllib.request
import warnings
from datetime import datetime
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

import numpy as np  # noqa: E402
import pandas as pd  # noqa: E402

from ocv import analysis, angles, calibration, dataset, extract, plots, report  # noqa: E402

JOINTS_ALL = ("knee", "hip", "ankle")
METHODS = ("2d", "3d_world")
METHODS_BY_JOINT = {"knee": METHODS, "hip": METHODS, "ankle": ("2d", "2d_shank", "3d_world")}

DEMO_BASE = "https://raw.githubusercontent.com/stanfordnmbl/opencap-test-data/main/Data/labvalidation-fixtures/subject2_session0_5-cameras"
DEMO_FILES = [f"Videos/Cam{c}/InputMedia/squats1/squats1.mov" for c in range(5)] + ["OpenSimData/Kinematics/squats1.mot"]


def parse_args(argv=None):
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--data", type=Path, help="OpenCap 資料夾（例如 LabValidation_withVideos）")
    p.add_argument("--subjects", default="subject2", help="受試者，逗號分隔，例如 subject2,subject3,subject4")
    p.add_argument("--trials", default="squatsAsym1", help="試次，逗號分隔，例如 squats1,squatsAsym1")
    p.add_argument("--cams", default="all", help="鏡頭，例如 Cam1,Cam2,Cam3,Cam4；預設 all")
    p.add_argument("--models", default="lite", help="MediaPipe 模型：lite,full,heavy 任意組合")
    p.add_argument("--joints", default="knee,hip,ankle", help="關節：knee,hip,ankle")
    p.add_argument("--stride", type=int, default=1, help="取樣間隔（影格數，預設 1 = 逐格分析）")
    p.add_argument("--ref", type=Path, help="（選用）直接指定參考 .mot 檔")
    p.add_argument("--out", type=Path, default=HERE / "outputs", help="輸出資料夾")
    p.add_argument("--list", action="store_true", help="僅列出找到之影片與參考檔，不進行分析")
    p.add_argument("--demo", action="store_true", help="下載 OpenCap 公開練習資料（免登入）並執行一次分析")
    return p.parse_args(argv)


def download_demo(dest: Path) -> Path:
    root = dest / "subject2_session0_5-cameras"
    for rel in DEMO_FILES:
        target = root / rel
        if target.exists() and target.stat().st_size > 0:
            continue
        target.parent.mkdir(parents=True, exist_ok=True)
        print(f"  下載練習資料 {rel} …")
        tmp = target.with_suffix(target.suffix + ".part")
        urllib.request.urlretrieve(f"{DEMO_BASE}/{rel}", tmp)
        tmp.replace(target)
    return dest


def angle_table(ex: dict, joints) -> pd.DataFrame:
    meta = ex["meta"]
    w, h = meta["width"], meta["height"]
    rows = []
    for k in range(len(ex["t"])):
        lms = extract.to_landmark_dicts(ex["landmarks"][k], ex["world"][k], bool(ex["detected"][k]))
        r = angles.frame_angles(lms, w, h, joints)
        r["frame"] = int(ex["frame"][k]); r["t_video"] = float(ex["t"][k]); r["pose_detected"] = bool(ex["detected"][k])
        rows.append(r)
    df = pd.DataFrame(rows)
    first = ["frame", "t_video", "pose_detected", "view_detected"]
    return df[first + [c for c in df.columns if c not in first]]


def sync_signal(df: pd.DataFrame) -> np.ndarray:
    """Mean of left/right 3D knee flexion (view-robust); falls back to 2D when 3D is empty."""
    for m in ("3d_world", "2d"):
        cols = [f"knee_left_{m}", f"knee_right_{m}"]
        if all(c in df for c in cols):
            v = df[cols].to_numpy(dtype=float)
            with warnings.catch_warnings():
                warnings.simplefilter("ignore", RuntimeWarning)  # rows where both sides are missing -> NaN
                s = np.nanmean(v, axis=1)
            if np.isfinite(s).sum() > 10:
                return s
    return np.full(len(df), np.nan)


def ref_pairs(joint: str):
    """(joint_ref label, reference column prefix)."""
    if joint == "hip":
        return [("hip_vs_pelvis_thigh", "hip_pelvis_thigh"), ("hip_vs_trunk_thigh", "hip_trunk_thigh")]
    return [(joint, joint)]


def run_trial(args, subject: str, trial: str, models, joints, cams_wanted, log) -> pd.DataFrame | None:
    videos = dataset.find_videos(args.data, subject, trial)
    if cams_wanted:
        videos = {c: p for c, p in videos.items() if c in cams_wanted}
    if not videos:
        log(f"⚠ 找不到 {subject} / {trial} 的影片，略過。可以先用 --list 檢查。")
        return None
    ref = dataset.find_reference(args.data, subject, trial, args.ref)
    if ref is None:
        log(f"⚠ 找不到 {subject} / {trial} 的參考 .mot 檔（Mocap IK），略過。可用 --ref 直接指定。")
        return None
    refang = dataset.reference_angles(ref.table)
    t_ref = refang["time"].to_numpy()
    out_dir = args.out / f"{subject}_{trial}"
    (out_dir / "frames").mkdir(parents=True, exist_ok=True)
    (out_dir / "charts").mkdir(parents=True, exist_ok=True)
    log(f"▶ {subject} / {trial}：{len(videos)} 支影片，參考檔 {ref.path.name}（{ref.kind}）")

    tables: dict[tuple[str, str], pd.DataFrame] = {}
    metas: dict[tuple[str, str], dict] = {}
    for cam, video in videos.items():
        for model in models:
            log(f"  MediaPipe {model} → {cam} …")
            ex = extract.extract(video, model, HERE / "models", HERE / "cache", args.stride, log=log)
            tables[(cam, model)] = angle_table(ex, joints)
            metas[(cam, model)] = ex["meta"]

    # --- time sync: one lag per camera (same video for every model), best-correlated model wins
    ref_knee = refang[[c for c in ("knee_left", "knee_right") if c in refang]].mean(axis=1).to_numpy()
    sync_rows, lag_by_cam = [], {}
    for cam in videos:
        for model in models:
            df = tables[(cam, model)]
            t = df["t_video"].to_numpy()
            max_lag = float(max(t[-1], t_ref[-1] - t_ref[0]))
            lag, r, amb = analysis.estimate_lag(t, sync_signal(df), t_ref, ref_knee, max_lag=max_lag)
            sync_rows.append({"subject": subject, "trial": trial, "camera": cam, "model": model, "lag_s": lag, "r": r,
                              "ambiguous": amb})
        cand = [s for s in sync_rows if s["camera"] == cam and s["lag_s"] is not None]
        best = max(cand, key=lambda s: s["r"]) if cand else None
        lag_by_cam[cam] = (best["lag_s"], best["r"], best["model"], best["ambiguous"]) if best else (None, float("nan"), None, False)
    sync = pd.DataFrame(sync_rows)
    sync["used_lag_s"] = sync["camera"].map(lambda c: lag_by_cam[c][0])
    sync["used_from_model"] = sync["camera"].map(lambda c: lag_by_cam[c][2])
    sync["used_ambiguous"] = sync["camera"].map(lambda c: bool(lag_by_cam[c][3]))
    sync["reliable"] = sync["camera"].map(lambda c: bool(np.isfinite(lag_by_cam[c][1]) and lag_by_cam[c][1] >= 0.8))

    # --- per frame tables with the reference on video time, metrics, peaks, charts
    metric_rows, peak_rows = [], []
    for (cam, model), df in tables.items():
        lag = lag_by_cam[cam][0]
        t = df["t_video"].to_numpy()
        if lag is not None:
            df.insert(2, "t_reference", t + lag)
            for col in refang.columns:
                if col != "time":
                    df[f"ref_{col}"] = analysis.ref_on_video_time(t, lag, t_ref, refang[col].to_numpy())
        df.to_csv(out_dir / "frames" / f"{cam}_{model}.csv", index=False, float_format="%.3f")
        view = dataset.CAM_VIEW_DEG.get(cam)
        for joint in joints:
            for side in ("left", "right"):
                for method in METHODS_BY_JOINT[joint]:
                    est = df[f"{joint}_{side}_{method}"].to_numpy(dtype=float)
                    q = analysis.quality(est, df["pose_detected"].to_numpy())
                    signed_rate = float(df[f"{joint}_{side}_signed"].mean()) if method == "2d" else None
                    knee_ref = df[f"ref_knee_{side}"].to_numpy(dtype=float) if f"ref_knee_{side}" in df else None
                    peak_idx = analysis.find_squat_peaks(t, knee_ref) if (lag is not None and knee_ref is not None) else []
                    for joint_ref, refcol in ref_pairs(joint):
                        col = f"ref_{refcol}_{side}"
                        refv = df[col].to_numpy(dtype=float) if (lag is not None and col in df) else np.full(len(df), np.nan)
                        m = analysis.error_metrics(est, refv)
                        cycles = analysis.compare_cycles(t, est, refv, peak_idx) if len(peak_idx) else []
                        metric_rows.append({"subject": subject, "trial": trial, "camera": cam, "view_deg": view,
                                            "model": model, "method": method, "joint": joint, "joint_ref": joint_ref,
                                            "side": side, **q, **m, **analysis.cycle_summary(cycles),
                                            "signed_2d_rate": signed_rate,
                                            "sync_r": lag_by_cam[cam][1], "sync_reliable": bool(sync.loc[sync.camera == cam, "reliable"].iloc[0]),
                                            "reference_kind": ref.kind})
                        for c in cycles:
                            peak_rows.append({"subject": subject, "trial": trial, "camera": cam, "view_deg": view,
                                              "model": model, "method": method, "joint": joint, "joint_ref": joint_ref,
                                              "side": side, **c})
        plots.overlay(df, joints, f"{subject} {trial} · {cam} ({view:+d}°) · MediaPipe {model} · lag {f'{lag:.2f}' if lag is not None else 'N/A'} s"
                      if view is not None else f"{subject} {trial} · {cam} · {model}", out_dir / "charts" / f"overlay_{cam}_{model}.png")

    metrics = pd.DataFrame(metric_rows)
    peaks = pd.DataFrame(peak_rows)
    metrics.to_csv(out_dir / "metrics.csv", index=False, float_format="%.4f")
    peaks.to_csv(out_dir / "peaks.csv", index=False, float_format="%.4f")
    sync.to_csv(out_dir / "sync.csv", index=False, float_format="%.4f")
    for jr in metrics["joint_ref"].unique():
        plots.mae_by_camera(metrics, jr, f"{subject} {trial} · {jr} MAE by camera", out_dir / "charts" / f"mae_{jr}.png")

    info = {
        "created": datetime.now().isoformat(timespec="seconds"), "subject": subject, "trial": trial,
        "reference": {"path": str(ref.path), "kind": ref.kind, "definitions": dataset.REF_DEFINITIONS},
        "angle_definitions": {f"{j}/{m}": d for (j, m), d in angles.DEFINITIONS.items()},
        "qc": {"visibility_min": angles.VISIBILITY_MIN, "jump_deg": analysis.JUMP_DEG},
        "sync": {"signal": "mean L/R knee flexion, MediaPipe 3D world vs reference", "method": "max Pearson r over lags, 0.01 s step"},
        "runs": {f"{c}/{m}": metas[(c, m)] for (c, m) in metas},
        "python": platform.python_version(), "platform": platform.platform(),
    }
    (out_dir / "run_info.json").write_text(json.dumps(info, indent=2, ensure_ascii=False), encoding="utf-8")
    report.trial_summary(out_dir, subject, trial, ref, metrics, peaks, sync, models, joints)
    log(f"  ✓ 完成：{out_dir}")
    return metrics


def main(argv=None) -> int:
    args = parse_args(argv)
    log = print
    if args.demo:
        args.data = download_demo(HERE / "demo_data")
        args.subjects, args.trials = "subject2", "squats1"
        args.out = HERE / "outputs_demo" if args.out == HERE / "outputs" else args.out
    if args.data is None:
        print("須以 --data 指定 OpenCap 資料夾，例如：\n  python validation/opencap/run_validation.py --data \"D:/LabValidation_withVideos\"\n"
              "或以 --demo 執行練習資料。詳見 validation/opencap/README.md")
        return 2
    args.data = args.data.expanduser().resolve()
    if not args.data.exists():
        print(f"找不到資料夾：{args.data}")
        return 2
    subjects = [s.strip() for s in args.subjects.split(",") if s.strip()]
    trials = [t.strip() for t in args.trials.split(",") if t.strip()]
    models = [m.strip().lower() for m in args.models.split(",") if m.strip()]
    joints = [j.strip().lower() for j in args.joints.split(",") if j.strip()]
    bad = [m for m in models if m not in extract.MODEL_URLS] + [j for j in joints if j not in JOINTS_ALL]
    if bad:
        print(f"不認得：{bad}。模型只能是 lite/full/heavy，關節只能是 knee/hip/ankle。")
        return 2
    cams = None if args.cams.lower() == "all" else {c.strip() for c in args.cams.split(",")}

    if args.list:
        for s in subjects:
            print(f"== {s}：可用試次 {', '.join(dataset.list_trials(args.data, s)) or '（未找到）'}")
            for t in trials:
                v = dataset.find_videos(args.data, s, t)
                r = dataset.find_reference(args.data, s, t, args.ref)
                print(f"   {t}: 影片 {list(v) or '（未找到）'}；參考 {r.path if r else '（未找到）'} {('(' + r.kind + ')') if r else ''}")
        return 0

    args.out.mkdir(parents=True, exist_ok=True)
    all_metrics = []
    for s in subjects:
        for t in trials:
            m = run_trial(args, s, t, models, joints, cams, log)
            if m is not None:
                all_metrics.append(m)
    if not all_metrics:
        print("沒有任何結果。可先以 --list 檢查資料夾路徑。")
        return 1
    report.overview(args.out)
    cal = calibration.run(args.out)
    if cal is not None:
        report.calibration_report(args.out, cal, calibration.best_method(cal))
        print(f"校正對應（跨受試者驗證）：{args.out / 'calibration.md'}")
    print(f"\n全部完成。總覽：{args.out / 'overview.md'}；各試次摘要：<受試者>_<試次>/summary.md。")
    return 0


if __name__ == "__main__":
    sys.exit(main())
