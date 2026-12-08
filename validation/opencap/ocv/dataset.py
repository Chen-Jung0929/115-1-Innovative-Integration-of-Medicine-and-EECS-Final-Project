"""Find videos and reference kinematics in an OpenCap data folder.

Supported layouts (searched in this order):
1. LabValidation_withVideos (SimTK):  <root>/<subject>/VideoData/Session*/Cam*/<trial>/<trial>.avi|mov|mp4
   Mocap IK reference:                <root>/<subject>/OpenSimData/Mocap/IK/<trial>.mot (any *.mot under a
                                      folder named 'Mocap' whose name starts with the trial)
2. opencap-test-data fixture (demo):  <root>/<subject>_session0_5-cameras/Videos/Cam*/InputMedia/<trial>/<trial>.mov
   Reference = OpenCap 5-camera video kinematics (NOT mocap): OpenSimData/Kinematics/<trial>.mot
"""
from __future__ import annotations

import re
from dataclasses import dataclass
from pathlib import Path
from typing import Optional

import numpy as np
import pandas as pd

VIDEO_EXT = (".avi", ".mov", ".mp4", ".MOV", ".MP4", ".AVI")
# OpenCap paper / labValidationVideosToKinematics.py: 0 deg faces the participant.
CAM_VIEW_DEG = {"Cam0": -70, "Cam1": -45, "Cam2": 0, "Cam3": 45, "Cam4": 70}


@dataclass
class Reference:
    path: Path
    kind: str  # 'mocap_ik' or 'opencap_video' or 'unknown'
    table: pd.DataFrame


def _subject_dirs(root: Path, subject: str) -> list[Path]:
    out = [p for p in root.glob(f"{subject}*") if p.is_dir()]
    # also allow the user to point --data at the subject folder itself
    if root.name.startswith(subject):
        out.append(root)
    return sorted(set(out))


def find_videos(root: Path, subject: str, trial: str) -> dict[str, Path]:
    """Return {'Cam0': path, ...}. Matches the trial name exactly (squats1 != squats10)."""
    found: dict[str, Path] = {}
    for sdir in _subject_dirs(root, subject):
        for p in sorted(sdir.rglob(f"{trial}.*")):
            if p.suffix not in VIDEO_EXT:
                continue
            cam = next((part for part in p.parts if re.fullmatch(r"Cam\d+", part)), None)
            if cam and cam not in found:
                found[cam] = p
    return dict(sorted(found.items()))


def list_trials(root: Path, subject: str) -> list[str]:
    names = set()
    for sdir in _subject_dirs(root, subject):
        for p in sdir.rglob("*"):
            if p.suffix in VIDEO_EXT and any(re.fullmatch(r"Cam\d+", x) for x in p.parts):
                names.add(p.stem)
    return sorted(names)


def find_reference(root: Path, subject: str, trial: str, override: Optional[Path] = None) -> Optional[Reference]:
    if override is not None:
        return Reference(override, "mocap_ik" if "mocap" in str(override).lower() else "unknown", read_mot(override))
    candidates: list[tuple[int, Path, str]] = []
    for sdir in _subject_dirs(root, subject):
        for p in sdir.rglob("*.mot"):
            if p.stem != trial and not re.fullmatch(rf"{re.escape(trial)}([_\-].*)?", p.stem):
                continue
            low = [x.lower() for x in p.parts]
            if "forcedata" in low or "forces" in p.stem.lower():
                continue
            if "mocap" in low:
                rank, kind = (0 if "ik" in low else 1), "mocap_ik"
            elif "kinematics" in low:
                rank, kind = 5, "opencap_video"
            else:
                continue
            candidates.append((rank + (0 if p.stem == trial else 2), p, kind))
    if not candidates:
        return None
    _, path, kind = sorted(candidates, key=lambda c: (c[0], str(c[1])))[0]
    return Reference(path, kind, read_mot(path))


def read_mot(path: Path) -> pd.DataFrame:
    """OpenSim .mot/.sto (header ... endheader, then a tab-separated table). Degrees expected."""
    lines = Path(path).read_text(errors="replace").splitlines()
    in_degrees = True
    start = None
    for i, line in enumerate(lines):
        if line.strip().lower().startswith("indegrees="):
            in_degrees = line.strip().lower().endswith("yes")
        if line.strip().lower() == "endheader":
            start = i + 1
            break
    if start is None:
        raise ValueError(f"{path}: no 'endheader' line, not an OpenSim .mot file")
    cols = lines[start].split("\t") if "\t" in lines[start] else lines[start].split()
    cols = [c.strip() for c in cols]
    rows = [np.array(l.split(), dtype=float) for l in lines[start + 1:] if l.strip()]
    df = pd.DataFrame(np.vstack(rows), columns=cols)
    if not in_degrees:
        for c in df.columns:
            if c != "time" and not c.endswith(("_tx", "_ty", "_tz")):
                df[c] = np.degrees(df[c])
    # some files repeat the first time stamp; keep strictly increasing time
    df = df.loc[~df["time"].duplicated()].reset_index(drop=True)
    return df


# Reference angle definitions (OpenSim LaiUhlrich2022 / Rajagopal coordinates, degrees).
# Sign conventions: knee_angle + = flexion; hip_flexion + = flexion (pelvis-thigh);
# ankle_angle + = dorsiflexion; lumbar_extension + = extension (trunk tilted back relative to pelvis).
REF_DEFINITIONS = {
    "knee": "OpenSim knee_angle_{r,l} (flexion +)",
    "hip_pelvis_thigh": "OpenSim hip_flexion_{r,l} (pelvis-thigh, flexion +)",
    "hip_trunk_thigh": "OpenSim hip_flexion_{r,l} - lumbar_extension (approx. trunk-thigh, sagittal only)",
    "ankle": "OpenSim ankle_angle_{r,l} (dorsiflexion +)",
}


def reference_angles(table: pd.DataFrame) -> pd.DataFrame:
    """Columns: time, knee_left, knee_right, hip_pelvis_thigh_left, hip_trunk_thigh_left, ankle_left ..."""
    out = pd.DataFrame({"time": table["time"].to_numpy()})
    for side, s in (("left", "l"), ("right", "r")):
        if f"knee_angle_{s}" in table:
            out[f"knee_{side}"] = table[f"knee_angle_{s}"]
        if f"hip_flexion_{s}" in table:
            out[f"hip_pelvis_thigh_{side}"] = table[f"hip_flexion_{s}"]
            if "lumbar_extension" in table:
                out[f"hip_trunk_thigh_{side}"] = table[f"hip_flexion_{s}"] - table["lumbar_extension"]
        if f"ankle_angle_{s}" in table:
            out[f"ankle_{side}"] = table[f"ankle_angle_{s}"]
    return out
