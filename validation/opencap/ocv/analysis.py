"""Time sync, error metrics, valid/jump rates and squat peak comparison. Pure NumPy/SciPy."""
from __future__ import annotations

import math
from typing import Optional

import numpy as np

JUMP_DEG = 10.0  # adjacent-frame difference counted as a jump (team pilot analysis)


def _interp_gaps(t: np.ndarray, y: np.ndarray) -> np.ndarray:
    """Linear fill of NaNs. Used ONLY to estimate the time lag, never for metrics."""
    ok = np.isfinite(y)
    if ok.sum() < 2:
        return np.full_like(y, np.nan)
    return np.interp(t, t[ok], y[ok])


def lag_curve(t_mp: np.ndarray, y_mp: np.ndarray, t_ref: np.ndarray, y_ref: np.ndarray,
              max_lag: float, step: float = 0.01, min_overlap: float = 0.5) -> tuple[np.ndarray, np.ndarray]:
    """Pearson r between the video signal and the reference shifted by each lag (reference time =
    video time + lag). Only lags that keep at least `min_overlap` of the video inside the reference count."""
    y = _interp_gaps(t_mp, y_mp)
    lags = np.arange(-max_lag, max_lag + step / 2, step)
    rs = np.full(len(lags), np.nan)
    if not np.isfinite(y).any():
        return lags, rs
    for k, lag in enumerate(lags):
        tt = t_mp + lag
        inside = (tt >= t_ref[0]) & (tt <= t_ref[-1]) & np.isfinite(y)
        if inside.mean() < min_overlap or inside.sum() < 10:
            continue
        a, b = y[inside], np.interp(tt[inside], t_ref, y_ref)
        if a.std() < 1e-9 or b.std() < 1e-9:
            continue
        rs[k] = float(np.corrcoef(a, b)[0, 1])
    return lags, rs


def estimate_lag(t_mp, y_mp, t_ref, y_ref, max_lag: float, step: float = 0.01, min_overlap: float = 0.5,
                 tie_r: float = 0.02, min_sep_s: float = 0.3) -> tuple[Optional[float], float, bool]:
    """Returns (lag, r, ambiguous).

    Squats repeat, so a lag shifted by one squat can correlate almost as well. Among local maxima whose r
    is within `tie_r` of the best, the smallest |lag| wins (video and mocap recordings start at about the
    same time), and `ambiguous` is True so the result gets checked on the overlay chart.
    """
    lags, rs = lag_curve(t_mp, y_mp, t_ref, y_ref, max_lag, step, min_overlap)
    if not np.isfinite(rs).any():
        return None, float("nan"), False
    r = np.where(np.isfinite(rs), rs, -np.inf)
    peaks = [k for k in range(len(r)) if np.isfinite(r[k]) and (k == 0 or r[k] >= r[k - 1]) and (k == len(r) - 1 or r[k] >= r[k + 1])]
    best = max(r[k] for k in peaks)
    near = [k for k in peaks if r[k] >= best - tie_r]
    k = min(near, key=lambda i: (abs(lags[i]), -r[i]))
    ambiguous = any(abs(lags[j] - lags[k]) > min_sep_s for j in near)
    return float(round(lags[k], 4)), float(r[k]), ambiguous


def ref_on_video_time(t_mp: np.ndarray, lag: float, t_ref: np.ndarray, y_ref: np.ndarray) -> np.ndarray:
    tt = t_mp + lag
    out = np.interp(tt, t_ref, y_ref)
    out[(tt < t_ref[0]) | (tt > t_ref[-1])] = np.nan
    return out


def error_metrics(est: np.ndarray, ref: np.ndarray) -> dict:
    """MAE, RMSE, Bias (est - ref, + = overestimate), Bland-Altman limits (descriptive only)."""
    m = np.isfinite(est) & np.isfinite(ref)
    n = int(m.sum())
    if n == 0:
        return {"n_paired": 0, "MAE": None, "RMSE": None, "Bias": None, "SD": None, "LoA_low": None, "LoA_high": None}
    e = est[m] - ref[m]
    bias, sd = float(e.mean()), float(e.std(ddof=1)) if n > 1 else float("nan")
    return {"n_paired": n, "MAE": float(np.abs(e).mean()), "RMSE": float(math.sqrt((e ** 2).mean())),
            "Bias": bias, "SD": sd, "LoA_low": bias - 1.96 * sd, "LoA_high": bias + 1.96 * sd}


def quality(values: np.ndarray, detected: Optional[np.ndarray] = None) -> dict:
    """Valid rate over all processed frames; jumps = |diff| > 10 deg between adjacent valid frames."""
    n = len(values)
    ok = np.isfinite(values)
    pairs = ok[1:] & ok[:-1]
    d = np.abs(np.diff(values))[pairs]
    jumps = int((d > JUMP_DEG).sum())
    return {"n_frames": n, "n_valid": int(ok.sum()), "valid_rate": float(ok.mean()) if n else None,
            "n_adjacent_pairs": int(pairs.sum()), "n_jumps": jumps,
            "jump_rate": float(jumps / pairs.sum()) if pairs.sum() else None,
            "pose_detected_rate": float(np.mean(detected)) if detected is not None and len(detected) else None}


def find_squat_peaks(t: np.ndarray, y: np.ndarray, min_prominence: float = 20.0, min_distance_s: float = 1.0) -> np.ndarray:
    """Indices of deepest points (knee flexion maxima) in the reference."""
    from scipy.signal import find_peaks

    ok = np.isfinite(y)
    if ok.sum() < 3:
        return np.array([], dtype=int)
    yy = np.where(ok, y, np.nanmin(y))
    dt = np.median(np.diff(t)) if len(t) > 1 else 1.0
    idx, _ = find_peaks(yy, prominence=min_prominence, distance=max(1, int(min_distance_s / dt)))
    return idx


def compare_cycles(t: np.ndarray, est: np.ndarray, ref: np.ndarray, peak_idx: np.ndarray,
                   window_s: float = 0.75, min_valid: float = 0.5) -> list[dict]:
    """Per squat cycle (cycles are defined by the reference KNEE peaks, so every joint uses the same squats).

    - Peak Angle Error = estimate maximum within +/- window_s of the reference peak time - reference value at
      that peak; also the time difference of the two maxima.
    - ROM Error = (max - min of the estimate in the cycle) - (max - min of the reference in the cycle).
      A cycle runs from the midpoint with the previous peak to the midpoint with the next one.
    Values are None when fewer than `min_valid` of the frames in the window/cycle are valid.
    """
    rows = []
    peak_idx = np.asarray(peak_idx, dtype=int)
    if len(peak_idx) == 0:
        return rows
    tp = t[peak_idx]
    half = float(np.median(np.diff(tp)) / 2) if len(tp) > 1 else 1.5
    for k, i in enumerate(peak_idx):
        lo = (tp[k - 1] + tp[k]) / 2 if k > 0 else tp[k] - half
        hi = (tp[k] + tp[k + 1]) / 2 if k + 1 < len(tp) else tp[k] + half
        row = {"cycle": k + 1, "t_ref": float(t[i]), "ref_peak": float(ref[i]) if np.isfinite(ref[i]) else None,
               "t_est": None, "est_peak": None, "time_diff_s": None, "peak_angle_error_deg": None,
               "ref_rom": None, "est_rom": None, "rom_error_deg": None}
        win = (t >= t[i] - window_s) & (t <= t[i] + window_s)
        w = win & np.isfinite(est)
        row["est_valid_in_window"] = float(w.sum() / max(1, win.sum()))
        if w.any() and row["est_valid_in_window"] >= min_valid and row["ref_peak"] is not None:
            j = np.flatnonzero(w)[np.argmax(est[w])]
            row.update(t_est=float(t[j]), est_peak=float(est[j]), time_diff_s=float(t[j] - t[i]),
                       peak_angle_error_deg=float(est[j] - ref[i]))
        cyc = (t >= lo) & (t < hi)
        rc, ec = ref[cyc], est[cyc]
        if np.isfinite(rc).sum() >= 2:
            row["ref_rom"] = float(np.nanmax(rc) - np.nanmin(rc))
            if cyc.sum() and np.isfinite(ec).mean() >= min_valid:
                row["est_rom"] = float(np.nanmax(ec) - np.nanmin(ec))
                row["rom_error_deg"] = row["est_rom"] - row["ref_rom"]
        rows.append(row)
    return rows


def cycle_summary(rows: list[dict]) -> dict:
    """Means over cycles for metrics.csv (None when no cycle had a value)."""
    def mean(key, absolute=False):
        v = [r[key] for r in rows if r.get(key) is not None]
        if not v:
            return None
        v = np.abs(v) if absolute else np.asarray(v)
        return float(np.mean(v))
    return {"n_cycles": len(rows),
            "n_cycles_peak": sum(r["peak_angle_error_deg"] is not None for r in rows),
            "peak_angle_error_mean": mean("peak_angle_error_deg"),
            "peak_angle_error_abs_mean": mean("peak_angle_error_deg", True),
            "peak_time_diff_mean_s": mean("time_diff_s"),
            "rom_error_mean": mean("rom_error_deg"),
            "rom_error_abs_mean": mean("rom_error_deg", True)}
