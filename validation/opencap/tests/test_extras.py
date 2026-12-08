import json

import numpy as np
import pandas as pd

import near_far
import subject_stats
import toe_out


def test_paired_difference_and_ci():
    a = pd.Series([10.0, 12, 11, 13, 9, 14], index=list("abcdef"))
    b = a - 2.0 + np.array([0.1, -0.1, 0.2, -0.2, 0.0, 0.05])
    r = subject_stats.paired(a, b)
    assert r["n"] == 6 and r["n_a_worse"] == 6
    assert abs(r["mean_diff"] - 2.0) < 0.1 and r["ci_low"] < 2.0 < r["ci_high"]
    assert r["p"] < 0.05


def test_paired_uses_only_subjects_in_both():
    a = pd.Series([1.0, 2, 3, 4, 5], index=list("abcde"))
    b = pd.Series([0.0, 1, 2], index=list("abc"))
    assert subject_stats.paired(a, b)["n"] == 3


def test_holm_adjustment():
    adj = subject_stats.holm([0.01, 0.04, 0.03, float("nan")])
    assert np.allclose(adj[:3], [0.03, 0.06, 0.06]) and np.isnan(adj[3])


def _write_trc(path, toe_out_deg):
    names = ["r.ASIS_study", "L.ASIS_study", "r.PSIS_study", "L.PSIS_study",
             "r_calc_study", "L_calc_study", "r_toe_study", "L_toe_study"]
    t = np.deg2rad(toe_out_deg)
    # OpenSim axes: X forward, Y up, Z to the subject's right
    pos = {"r.ASIS_study": (0.1, 1, 0.12), "L.ASIS_study": (0.1, 1, -0.12),
           "r.PSIS_study": (-0.1, 1, 0.05), "L.PSIS_study": (-0.1, 1, -0.05),
           "r_calc_study": (0, 0, 0.1), "L_calc_study": (0, 0, -0.1),
           "r_toe_study": (0.2 * np.cos(t), 0, 0.1 + 0.2 * np.sin(t)),
           "L_toe_study": (0.2 * np.cos(t), 0, -0.1 - 0.2 * np.sin(t))}
    lines = ["PathFileType\t4\t(X/Y/Z)\tx.trc", "DataRate", "100",
             "Frame#\tTime\t" + "\t\t\t".join(names),
             "\t\t" + "\t".join(f"X{i}\tY{i}\tZ{i}" for i in range(1, len(names) + 1))]
    for f in range(5):
        lines.append(f"{f + 1}\t{f / 100}\t" + "\t".join("%.5f\t%.5f\t%.5f" % pos[n] for n in names))
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text("\n".join(lines) + "\n")


def test_toe_out_angle_from_markers(tmp_path):
    p = tmp_path / "squats1.trc"
    _write_trc(p, 12.0)
    r = toe_out.toe_out(p)
    assert abs(r["left"] - 12.0) < 0.01 and abs(r["right"] - 12.0) < 0.01


def test_find_trc_prefers_mocap_and_ignores_video_markers(tmp_path):
    root = tmp_path / "LabValidation_withVideos"  # the dataset folder name itself contains "Videos"
    _write_trc(root / "subject2" / "MarkerData" / "Video" / "HRNet" / "squats1_videoAndMocap.trc", 0)
    assert toe_out.find_trc(root, "subject2", "squats1") is None
    _write_trc(root / "subject2" / "MarkerData" / "Mocap" / "squats1.trc", 0)
    assert toe_out.find_trc(root, "subject2", "squats1").parent.name == "Mocap"


def test_near_side_from_image_depth(tmp_path):
    L = np.zeros((10, 33, 5))
    L[:, [23, 25, 27], 2] = -0.3  # left leg nearer the camera
    L[:, [24, 26, 28], 2] = 0.1
    L[:, :, 3] = 0.9
    meta = {"video": "/data/subject3/VideoData/Session0/Cam1/squats1/squats1.avi", "model_variant": "lite"}
    np.savez_compressed(tmp_path / "x.npz", landmarks=L, meta=json.dumps(meta))
    t = near_far.near_side_table(tmp_path)
    row = t.iloc[0]
    assert (row.subject, row.trial, row.camera, row.near_side) == ("subject3", "squats1", "Cam1", "left")
