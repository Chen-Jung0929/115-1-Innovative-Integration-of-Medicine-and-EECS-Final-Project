import numpy as np
import pandas as pd

from ocv import calibration, report


def _make_trial(root, subject, bias, scale, seed):
    rng = np.random.default_rng(seed)
    d = root / f"{subject}_squats1"
    (d / "frames").mkdir(parents=True)
    t = np.arange(0, 20, 1 / 30)
    knee = 50 - 45 * np.cos(2 * np.pi * t / 4)  # 5 squats, 5..95 deg
    df = pd.DataFrame({"frame": np.arange(len(t)), "t_video": t, "t_reference": t})
    for side in ("left", "right"):
        df[f"ref_knee_{side}"] = knee
        df[f"knee_{side}_2d"] = (knee - bias) / scale + rng.normal(0, 1, len(t))
        df[f"knee_{side}_3d_world"] = knee + rng.normal(0, 1, len(t))
    df.loc[:10, "knee_left_2d"] = np.nan  # missing values stay missing
    df.to_csv(d / "frames" / "Cam1_lite.csv", index=False)
    pd.DataFrame([{"subject": subject, "trial": "squats1", "camera": "Cam1", "reliable": True}]).to_csv(d / "sync.csv", index=False)


def test_leave_one_subject_out_recovers_linear_mapping(tmp_path):
    for k, s in enumerate(["s1", "s2", "s3", "s4"]):
        _make_trial(tmp_path, s, bias=10, scale=1.5, seed=k)
    cal = calibration.run(tmp_path)
    row = cal[(cal.joint_ref == "knee") & (cal.method == "2d") & (cal.side == "left")].iloc[0]
    assert row.n_subjects == 4
    assert abs(row.linear_a - 1.5) < 0.05 and abs(row.linear_b - 10) < 1.5
    assert row.MAE_linear < 2 < row.MAE_raw
    assert row.ROM_abs_linear < 6 < 20 < row.ROM_abs_raw  # noise extremes add a few degrees to ROM
    best = calibration.best_method(cal)
    report.calibration_report(tmp_path, cal, best)
    text = (tmp_path / "calibration.md").read_text(encoding="utf-8")
    assert "跨受試者驗證" in text and "線性校正" in text


def test_needs_three_subjects(tmp_path):
    for k, s in enumerate(["s1", "s2"]):
        _make_trial(tmp_path, s, bias=0, scale=1, seed=k)
    assert calibration.run(tmp_path) is None


def test_unreliable_sync_is_excluded(tmp_path):
    for k, s in enumerate(["s1", "s2", "s3"]):
        _make_trial(tmp_path, s, bias=0, scale=1, seed=k)
    sync = tmp_path / "s3_squats1" / "sync.csv"
    pd.read_csv(sync).assign(reliable=False).to_csv(sync, index=False)
    assert calibration.run(tmp_path) is None


def test_compressing_fit_not_recommended(tmp_path):
    for k, s in enumerate(["s1", "s2", "s3"]):
        _make_trial(tmp_path, s, bias=0, scale=1, seed=k)
        f = tmp_path / f"{s}_squats1" / "frames" / "Cam1_lite.csv"
        df = pd.read_csv(f)
        df["knee_left_2d"] = np.random.default_rng(k).normal(50, 5, len(df))  # unrelated to reference
        df.to_csv(f, index=False)
    cal = calibration.run(tmp_path)
    best = calibration.best_method(cal)
    row = cal[(cal.method == "2d") & (cal.side == "left")].iloc[0]
    assert row.linear_a < calibration.SLOPE_WARN
    # 3d_world (unbiased) beats the noise series without needing the compressing fit
    b = best[best.joint_ref == "knee"].iloc[0]
    assert not (b.method == "2d" and b.correction == "linear")
