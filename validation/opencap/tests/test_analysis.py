import math
import sys
from pathlib import Path

import numpy as np
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from ocv import analysis, dataset  # noqa: E402


def squats(t, period=1.5, depth=90.0):
    return depth * np.clip(np.sin(2 * np.pi * t / period), 0, None) ** 2


def test_error_metrics_hand_computed():
    est = np.array([10.0, 12.0, np.nan, 8.0])
    ref = np.array([9.0, 14.0, 5.0, np.nan])
    m = analysis.error_metrics(est, ref)  # errors: +1, -2
    assert m["n_paired"] == 2
    assert m["MAE"] == pytest.approx(1.5)
    assert m["RMSE"] == pytest.approx(math.sqrt(2.5))
    assert m["Bias"] == pytest.approx(-0.5)


def test_error_metrics_empty_is_none_not_zero():
    m = analysis.error_metrics(np.array([np.nan]), np.array([1.0]))
    assert m["n_paired"] == 0 and m["MAE"] is None


def test_quality_valid_and_jump_rate():
    v = np.array([0.0, 5.0, 20.0, np.nan, 21.0, 22.0])
    q = analysis.quality(v)
    assert q["n_valid"] == 5 and q["valid_rate"] == pytest.approx(5 / 6)
    assert q["n_adjacent_pairs"] == 3  # (0,5) (5,20) (21,22); the gap is not a pair
    assert q["n_jumps"] == 1 and q["jump_rate"] == pytest.approx(1 / 3)


def realistic(t):
    """Stand 1 s, five squats of different depth and length, then stand."""
    y = np.zeros_like(t)
    start = 1.0
    for depth, dur in ((80, 1.4), (95, 1.6), (70, 1.3), (90, 1.5), (85, 1.7)):
        m = (t >= start) & (t < start + dur)
        y[m] = depth * np.sin(np.pi * (t[m] - start) / dur) ** 2
        start += dur + 0.2
    return y


def test_estimate_lag_recovers_known_offset():
    t_ref = np.arange(0, 12, 0.01)
    ref = realistic(t_ref)
    true_lag = 1.37  # reference time = video time + lag
    t_vid = np.arange(0, 9, 1 / 60)
    vid = realistic(t_vid + true_lag) * 0.8 + 5  # different amplitude and offset must not matter
    vid[::7] = np.nan  # missing frames
    lag, r, ambiguous = analysis.estimate_lag(t_vid, vid, t_ref, ref, max_lag=5)
    assert lag == pytest.approx(true_lag, abs=0.011)
    assert r > 0.99 and not ambiguous


def test_estimate_lag_periodic_prefers_smallest_shift_and_flags_it():
    t_ref = np.arange(0, 12, 0.01)
    t_vid = np.arange(0, 9, 1 / 60)
    lag, r, ambiguous = analysis.estimate_lag(t_vid, squats(t_vid + 0.37), t_ref, squats(t_ref), max_lag=5)
    assert lag == pytest.approx(0.37, abs=0.011)  # not 0.37 + 1.5
    assert ambiguous


def test_compare_cycles_peak_angle_and_rom_error():
    t = np.arange(0, 6, 0.01)
    ref = squats(t)                      # 0..90 deg each cycle
    est = squats(t - 0.05) * 0.8 + 3     # 50 ms late, ROM 72 deg, peak 75 deg
    rows = analysis.compare_cycles(t, est, ref, analysis.find_squat_peaks(t, ref))
    assert len(rows) == 4
    for r in rows:
        assert r["time_diff_s"] == pytest.approx(0.05, abs=0.011)
        assert r["peak_angle_error_deg"] == pytest.approx(75 - 90, abs=0.3)
        assert r["rom_error_deg"] == pytest.approx(72 - 90, abs=0.5)
    s = analysis.cycle_summary(rows)
    assert s["n_cycles"] == 4 and s["peak_angle_error_abs_mean"] == pytest.approx(15, abs=0.3)


def test_compare_cycles_skips_mostly_missing_data():
    t = np.arange(0, 3, 0.01)
    ref = squats(t)
    est = np.full_like(t, np.nan)
    est[::10] = 1.0
    rows = analysis.compare_cycles(t, est, ref, analysis.find_squat_peaks(t, ref))
    assert rows and all(r["est_peak"] is None and r["rom_error_deg"] is None for r in rows)


MOT = """Coordinates
version=1
nRows=3
nColumns=6
inDegrees=yes
endheader
time\tknee_angle_r\tknee_angle_l\thip_flexion_r\thip_flexion_l\tlumbar_extension
0.00\t1\t2\t10\t11\t-5
0.00\t1\t2\t10\t11\t-5
0.01\t3\t4\t12\t13\t-6
"""


def test_read_mot_and_reference_angles(tmp_path):
    p = tmp_path / "squats1.mot"
    p.write_text(MOT)
    df = dataset.read_mot(p)
    assert list(df["time"]) == [0.0, 0.01]  # duplicate first time stamp dropped
    ref = dataset.reference_angles(df)
    assert list(ref["knee_left"]) == [2, 4]
    assert list(ref["hip_trunk_thigh_right"]) == [15, 18]  # hip_flexion - lumbar_extension


def test_find_labvalidation_layout(tmp_path):
    root = tmp_path / "LabValidation_withVideos"
    for cam in ("Cam0", "Cam2"):
        for trial in ("squats1", "squats10"):
            d = root / "subject2" / "VideoData" / "Session0" / cam / trial
            d.mkdir(parents=True)
            (d / f"{trial}.avi").write_bytes(b"x")
    ik = root / "subject2" / "OpenSimData" / "Mocap" / "IK"
    ik.mkdir(parents=True)
    (ik / "squats1.mot").write_text(MOT)
    (ik / "squats10.mot").write_text(MOT)
    v = dataset.find_videos(root, "subject2", "squats1")
    assert list(v) == ["Cam0", "Cam2"] and all(p.stem == "squats1" for p in v.values())
    r = dataset.find_reference(root, "subject2", "squats1")
    assert r.kind == "mocap_ik" and r.path.name == "squats1.mot"
    assert dataset.find_videos(root, "subject3", "squats1") == {}
