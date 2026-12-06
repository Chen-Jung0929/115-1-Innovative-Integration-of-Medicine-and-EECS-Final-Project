"""The Python port must give the same numbers as the website TypeScript (PR #22) and known geometry."""
import json
import math
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from ocv import angles  # noqa: E402

FIX = json.loads((Path(__file__).parent / "fixtures" / "ts_parity.json").read_text())


def to_lms(rows):
    return [{"x": r[0], "y": r[1], "visibility": r[2], "presence": r[3], "world": tuple(r[4:7])} for r in rows]


def close(a, b, tol=1e-6):
    if a is None or b is None:
        return a is None and b is None
    return abs(a - b) < tol


@pytest.mark.parametrize("case", FIX["cases"], ids=lambda c: f"{c['expected']['view']}")
def test_matches_website_typescript(case):
    lms, w, h, exp = to_lms(case["landmarks"]), case["width"], case["height"], case["expected"]
    assert angles.classify_view(lms, w, h) == exp["view"]
    assert angles.near_side(lms) == exp["nearSide"]
    assert angles.facing_direction(lms, w, h) == exp["facing"]
    for side in ("left", "right"):
        for joint in ("knee", "hip"):
            a = angles.flexion_2d(lms, w, h, joint, side)
            assert close(a.value, exp[f"{joint}_{side}_2d"]), (joint, side, a, exp[f"{joint}_{side}_2d"])
            assert a.signed == exp[f"{joint}_{side}_signed"]
            assert close(angles.flexion_3d(lms, joint, side), exp[f"{joint}_{side}_3d"])


def test_parity_fixture_covers_every_branch():
    e = [c["expected"] for c in FIX["cases"]]
    assert {x["view"] for x in e} >= {"side", "frontal", "oblique"}
    assert {x["facing"] for x in e} >= {1, -1, None}
    assert any(x["knee_left_2d"] is None for x in e)  # low visibility -> invalid
    assert any(x["knee_left_2d"] is not None and x["knee_left_2d"] < 0 for x in e)  # signed hyperextension


def side_view_leg(knee_flex_deg, facing=1, ankle_df_deg=0.0, foot_flat=True):
    """Side view, person facing +x (facing=1). Thigh vertical, shank rotated back by knee flexion."""
    L = [{"x": 0.5, "y": 0.2, "visibility": 0.9, "presence": 0.9, "world": (0.0, 0.0, 0.0)} for _ in range(33)]
    W = H = 1000.0
    hip = (0.5, 0.5)
    knee = (0.5, 0.7)
    r = math.radians(knee_flex_deg)
    ankle = (knee[0] - facing * math.sin(r) * 0.2, knee[1] + math.cos(r) * 0.2)
    # foot: perpendicular to the shank rotated by dorsiflexion; heel behind, toe ahead
    shank_dir = (ankle[0] - knee[0], ankle[1] - knee[1])
    n = math.hypot(*shank_dir)
    up = (-shank_dir[0] / n, -shank_dir[1] / n)  # ankle -> knee
    ang = math.radians(90 - ankle_df_deg)  # angle between up and foot
    # rotate `up` toward the facing direction by `ang`
    c, s = math.cos(ang), math.sin(ang) * facing
    foot = (up[0] * c - up[1] * s, up[0] * s + up[1] * c)
    heel = (ankle[0] - foot[0] * 0.03, ankle[1] - foot[1] * 0.03)
    toe = (ankle[0] + foot[0] * 0.08, ankle[1] + foot[1] * 0.08)
    for side, (S, Hh, K, A, E, T, ear) in {"left": (11, 23, 25, 27, 29, 31, 7), "right": (12, 24, 26, 28, 30, 32, 8)}.items():
        dx = 0.002 if side == "left" else -0.002
        for idx, p in ((S, (0.5, 0.3)), (Hh, hip), (K, knee), (A, ankle), (E, heel), (T, toe), (ear, (0.5, 0.25))):
            L[idx] = {"x": p[0] + dx, "y": p[1], "visibility": 0.9, "presence": 0.9, "world": (p[0] + dx, -p[1], 0.0)}
    L[0] = {"x": 0.5 + facing * 0.03, "y": 0.25, "visibility": 0.9, "presence": 0.9, "world": (0.53, -0.25, 0.0)}
    return L, W, H


@pytest.mark.parametrize("flex", [0, 30, 90, 120])
@pytest.mark.parametrize("facing", [1, -1])
def test_knee_flexion_known_geometry(flex, facing):
    L, W, H = side_view_leg(flex, facing)
    a = angles.flexion_2d(L, W, H, "knee", "left")
    assert a.value == pytest.approx(flex, abs=1e-6)
    # signed only when the foot shows the facing direction (at 90+ deg this test foot is vertical -> unsigned)
    assert a.signed == (flex <= 30)
    assert angles.flexion_3d(L, "knee", "left") == pytest.approx(flex, abs=1e-6)


@pytest.mark.parametrize("df", [-20, 0, 15, 30])
def test_ankle_dorsiflexion_known_geometry(df):
    L, W, H = side_view_leg(40, 1, ankle_df_deg=df)
    assert angles.ankle_2d(L, W, H, "left").value == pytest.approx(df, abs=1e-6)
    assert angles.ankle_3d(L, "left") == pytest.approx(df, abs=1e-6)


def test_ankle_shank_lean_is_shank_from_vertical():
    L, W, H = side_view_leg(40, 1)  # thigh vertical, knee flexed 40 deg -> knee 40 deg ahead of the ankle
    assert angles.ankle_shank_2d(L, W, H, "left").value == pytest.approx(40, abs=1e-6)


def test_low_visibility_is_none_not_zero():
    L, W, H = side_view_leg(60)
    L[27]["visibility"] = 0.3
    out = angles.frame_angles(L, W, H)
    assert out["knee_left_2d"] is None and out["knee_left_reason"] == "low-confidence"
    assert out["knee_left_3d_world"] is None  # 3D shown only when 2D QC passes (website rule)
    assert out["ankle_left_2d"] is None and out["ankle_left_2d_shank"] is None


def test_no_pose_frame():
    out = angles.frame_angles(None, 100, 100)
    assert out["knee_left_2d"] is None and out["knee_left_reason"] == "no-pose"
