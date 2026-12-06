"""Joint angles from MediaPipe landmarks, ported 1:1 from the website (TypeScript).

Sources (keep in sync when the website changes):
- src/biomechanics/knee.ts            geometricAngle, sourcePoint(s) (visibility/presence >= 0.5, in-frame)
- src/biomechanics/lateral.ts         viewRatio, classifyView, nearSide, SIDE_PLUMB_INDICES
- src/biomechanics/clinicalFlexion.ts signedFlexionDeg, facingDirection, clinicalFlexion (PR #22, ADR-100)
- src/biomechanics/lift3d.ts          flexion3D (world landmarks, used by worldFlexion, ADR-068)

New here (not on the website yet, needs 醫學組 review):
- ankle dorsiflexion: 90 deg - angle(knee-ankle, heel->foot index), 2D and 3D.
- ankle "shank" method: forward lean of the shank from the image vertical (same geometry as the
  website's side-view tibiaLean, lateral.ts). Equals dorsiflexion only with a flat foot on a level
  floor and a level camera; meant for side views. Avoids MediaPipe's heel/foot-index points.

A landmark is a dict-like with x, y (normalised 0..1), visibility, presence (optional) and
world (x, y, z metres, optional). All functions return None for an invalid measurement; never 0.
"""
from __future__ import annotations

import math
from dataclasses import dataclass
from typing import Optional, Sequence

DEG = 180.0 / math.pi

KNEE_INDICES = {"left": (23, 25, 27), "right": (24, 26, 28)}  # hip, knee, ankle
HIP_INDICES = {"left": (11, 23, 25), "right": (12, 24, 26)}  # shoulder, hip, knee
ANKLE_INDICES = {"left": (25, 27, 29, 31), "right": (26, 28, 30, 32)}  # knee, ankle, heel, foot index
LATERAL_INDICES = {"left": (11, 23, 25, 27, 29, 31), "right": (12, 24, 26, 28, 30, 32)}
SIDE_PLUMB_INDICES = {
    "left": {"ear": 7, "shoulder": 11, "hip": 23, "knee": 25, "ankle": 27, "heel": 29, "toe": 31},
    "right": {"ear": 8, "shoulder": 12, "hip": 24, "knee": 26, "ankle": 28, "heel": 30, "toe": 32},
}

VISIBILITY_MIN = 0.5
FRONTAL_MIN_RATIO = 0.55
SIDE_MAX_RATIO = 0.3
MIN_FOOT_SHANK = 0.15
MIN_NOSE_SHANK = 0.05

DEFINITIONS = {
    ("knee", "2d"): "knee-flexion-clinical-signed-v1 (side view) / flexion-proxy-180-minus-interior (other views)",
    ("hip", "2d"): "hip-flexion-clinical-signed-v1 (side view) / hip-flexion-proxy-180-minus-interior-v1 (other views); trunk-thigh",
    ("ankle", "2d"): "ankle-dorsiflexion-90-minus-shank-foot-image-v0 (NEW, not on website)",
    ("knee", "3d_world"): "world-landmark-3d-flexion-v1",
    ("hip", "3d_world"): "world-landmark-3d-flexion-v1 (trunk-thigh)",
    ("ankle", "2d_shank"): "shank-forward-lean-image-vertical (= website tibiaLean geometry; dorsiflexion only if foot flat, side view)",
    ("ankle", "3d_world"): "ankle-dorsiflexion-90-minus-shank-foot-world-v0 (NEW, not on website)",
}


@dataclass
class Point:
    x: float
    y: float


def _finite(*v: float) -> bool:
    return all(isinstance(a, (int, float)) and math.isfinite(a) for a in v)


def source_point(lms: Sequence[dict], index: int, width: float, height: float):
    """Normalised landmark -> source pixels, or an invalid-reason string (knee.ts sourcePoint)."""
    if index >= len(lms) or lms[index] is None:
        return "missing-landmark"
    p = lms[index]
    presence = p.get("presence")
    if not _finite(p["x"], p["y"], p["visibility"], 1.0 if presence is None else presence):
        return "non-finite"
    if p["visibility"] < 0 or p["visibility"] > 1 or (presence is not None and (presence < 0 or presence > 1)):
        return "out-of-range-confidence"
    if p["visibility"] < VISIBILITY_MIN or (presence is not None and presence < VISIBILITY_MIN):
        return "low-confidence"
    if p["x"] < 0 or p["x"] > 1 or p["y"] < 0 or p["y"] > 1:
        return "out-of-frame"
    return Point(p["x"] * width, p["y"] * height)


def source_points(lms, indices, width, height):
    if not (_finite(width, height) and width > 0 and height > 0):
        return "non-finite"
    out = []
    for i in indices:
        p = source_point(lms, i, width, height)
        if isinstance(p, str):
            return p
        out.append(p)
    return out


def geometric_angle(a: Point, b: Point, c: Point) -> Optional[float]:
    """Interior angle at b in degrees (knee.ts geometricAngle)."""
    ux, uy, vx, vy = a.x - b.x, a.y - b.y, c.x - b.x, c.y - b.y
    lu, lv = math.hypot(ux, uy), math.hypot(vx, vy)
    if not _finite(ux, uy, vx, vy, lu, lv) or lu < 1e-6 or lv < 1e-6:
        return None
    cos = (ux / lu) * (vx / lv) + (uy / lu) * (vy / lv)
    return math.acos(max(-1.0, min(1.0, cos))) * DEG


def view_ratio(lms, width, height) -> Optional[float]:
    """Shoulder width / torso length (lateral.ts viewRatio); no visibility gate."""
    pts = []
    for i in (11, 12, 23, 24):
        q = lms[i] if i < len(lms) else None
        if q is None or not _finite(q["x"], q["y"]):
            return None
        pts.append(Point(q["x"] * width, q["y"] * height))
    ls, rs, lh, rh = pts
    torso = math.hypot((ls.x + rs.x) / 2 - (lh.x + rh.x) / 2, (ls.y + rs.y) / 2 - (lh.y + rh.y) / 2)
    if not torso > 1e-6:
        return None
    return abs(ls.x - rs.x) / torso


def classify_view(lms, width, height) -> Optional[str]:
    r = view_ratio(lms, width, height)
    if r is None:
        return None
    return "frontal" if r >= FRONTAL_MIN_RATIO else "side" if r <= SIDE_MAX_RATIO else "oblique"


def near_side(lms) -> str:
    def mean(idx):
        s = 0.0
        for i in idx:
            v = lms[i].get("visibility") if i < len(lms) and lms[i] is not None else None
            s += v if v is not None and math.isfinite(v) else 0.0
        return s / len(idx)

    return "left" if mean(LATERAL_INDICES["left"]) >= mean(LATERAL_INDICES["right"]) else "right"


def signed_flexion_deg(proximal: Point, joint: Point, distal: Point, forward: int, flexion_toward: str) -> Optional[float]:
    """clinicalFlexion.ts signedFlexionDeg (image y grows downward)."""
    dx, dy = joint.x - proximal.x, joint.y - proximal.y
    sx, sy = distal.x - joint.x, distal.y - joint.y
    if not _finite(dx, dy, sx, sy):
        return None
    if math.hypot(dx, dy) < 1e-6 or math.hypot(sx, sy) < 1e-6:
        return None
    theta = math.atan2(dx * sy - dy * sx, dx * sx + dy * sy) * DEG
    value = theta * forward * (1 if flexion_toward == "posterior" else -1)
    if not math.isfinite(value):
        return None
    return -value if value < -90 else value


def facing_direction(lms, width, height) -> Optional[int]:
    """+1 toes toward +x, -1 toward -x, None when not a side view or undecided (clinicalFlexion.ts)."""
    if classify_view(lms, width, height) != "side":
        return None
    i = SIDE_PLUMB_INDICES[near_side(lms)]
    p = source_points(lms, [i["knee"], i["ankle"], i["heel"], i["toe"]], width, height)
    if isinstance(p, str):
        return None
    K, A, E, T = p
    shank = math.hypot(K.x - A.x, K.y - A.y)
    if not shank > 1e-6:
        return None
    foot = T.x - E.x
    if abs(foot) < MIN_FOOT_SHANK * shank:
        return None
    forward = 1 if foot > 0 else -1
    nose = source_point(lms, 0, width, height)
    ear = source_point(lms, i["ear"], width, height)
    if not isinstance(nose, str) and not isinstance(ear, str):
        head = nose.x - ear.x
        if abs(head) >= MIN_NOSE_SHANK * shank and (1 if head > 0 else -1 if head < 0 else 0) != forward:
            return None
    return forward


@dataclass
class Angle:
    value: Optional[float]
    reason: str = ""  # "" when valid, else the invalid reason
    signed: bool = False


def flexion_2d(lms, width, height, joint: str, side: str) -> Angle:
    """Website 2D flexion for knee/hip: signed in a side view with known facing, else 180 - interior."""
    idx = KNEE_INDICES[side] if joint == "knee" else HIP_INDICES[side]
    p = source_points(lms, idx, width, height)
    if isinstance(p, str):
        return Angle(None, p)
    interior = geometric_angle(*p)
    if interior is None:
        return Angle(None, "degenerate-geometry")
    unsigned = Angle(180.0 - interior, "", False)
    forward = facing_direction(lms, width, height)
    if forward is None:
        return unsigned
    v = signed_flexion_deg(p[0], p[1], p[2], forward, "posterior" if joint == "knee" else "anterior")
    return unsigned if v is None else Angle(v, "", True)


def ankle_2d(lms, width, height, side: str) -> Angle:
    """NEW: dorsiflexion + = 90 - angle between ankle->knee and heel->foot index (image plane)."""
    p = source_points(lms, ANKLE_INDICES[side], width, height)
    if isinstance(p, str):
        return Angle(None, p)
    K, A, E, T = p
    ux, uy, vx, vy = K.x - A.x, K.y - A.y, T.x - E.x, T.y - E.y
    lu, lv = math.hypot(ux, uy), math.hypot(vx, vy)
    if lu < 1e-6 or lv < 1e-6:
        return Angle(None, "degenerate-geometry")
    cos = max(-1.0, min(1.0, (ux * vx + uy * vy) / (lu * lv)))
    return Angle(90.0 - math.acos(cos) * DEG)


def ankle_shank_2d(lms, width, height, side: str) -> Angle:
    """Shank (ankle->knee) forward lean from image vertical, + = knee ahead of ankle (toward the toes)."""
    p = source_points(lms, ANKLE_INDICES[side], width, height)
    if isinstance(p, str):
        return Angle(None, p)
    K, A, E, T = p
    forward = (T.x > E.x) - (T.x < E.x)
    if forward == 0 or A.y - K.y <= 0:
        return Angle(None, "degenerate-geometry")
    return Angle(math.atan2((K.x - A.x) * forward, A.y - K.y) * DEG)


def _vec(a, b):
    return (a[0] - b[0], a[1] - b[1], a[2] - b[2])


def _angle3(u, w) -> Optional[float]:
    nu, nw = math.sqrt(sum(c * c for c in u)), math.sqrt(sum(c * c for c in w))
    if nu < 1e-6 or nw < 1e-6:
        return None
    return math.acos(max(-1.0, min(1.0, sum(a * b for a, b in zip(u, w)) / (nu * nw)))) * DEG


def _world(lms, indices):
    out = []
    for i in indices:
        w = lms[i].get("world") if i < len(lms) and lms[i] is not None else None
        if w is None or not _finite(*w):
            return None
        out.append(w)
    return out


def flexion_3d(lms, joint: str, side: str) -> Optional[float]:
    """lift3d.ts flexion3D: 180 - 3D interior angle from world landmarks."""
    pts = _world(lms, KNEE_INDICES[side] if joint == "knee" else HIP_INDICES[side])
    if pts is None:
        return None
    a = _angle3(_vec(pts[0], pts[1]), _vec(pts[2], pts[1]))
    return None if a is None else 180.0 - a


def ankle_3d(lms, side: str) -> Optional[float]:
    pts = _world(lms, ANKLE_INDICES[side])
    if pts is None:
        return None
    K, A, E, T = pts
    a = _angle3(_vec(K, A), _vec(T, E))
    return None if a is None else 90.0 - a


def frame_angles(lms, width, height, joints=("knee", "hip", "ankle")) -> dict:
    """All angles for one frame. Keys like 'knee_left_2d'. 3D values use the same 2D QC gate as
    the website (shown only when the 2D measurement of that joint passes)."""
    out: dict = {}
    view = classify_view(lms, width, height) if lms else None
    out["view_detected"] = view or ""
    for joint in joints:
        for side in ("left", "right"):
            key = f"{joint}_{side}"
            if not lms:
                out[f"{key}_2d"], out[f"{key}_3d_world"] = None, None
                if joint == "ankle":
                    out[f"{key}_2d_shank"] = None
                out[f"{key}_reason"], out[f"{key}_signed"] = "no-pose", False
                continue
            a = ankle_2d(lms, width, height, side) if joint == "ankle" else flexion_2d(lms, width, height, joint, side)
            out[f"{key}_2d"] = a.value
            out[f"{key}_reason"] = a.reason
            out[f"{key}_signed"] = a.signed
            if joint == "ankle":
                out[f"{key}_2d_shank"] = ankle_shank_2d(lms, width, height, side).value
            if a.value is None:
                out[f"{key}_3d_world"] = None
            else:
                out[f"{key}_3d_world"] = ankle_3d(lms, side) if joint == "ankle" else flexion_3d(lms, joint, side)
    return out
