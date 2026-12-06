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


def compare_peaks(t: np.ndarray, est: np.ndarray, ref: np.ndarray, window_s: float = 0.75,
                  min_valid: float = 0.5) -> list[dict]:
    """For each reference squat peak, the estimate's maximum within +/- window: time and amplitude diff.
    Both signals are on the same (synced) video time grid. A peak is left empty (None) when fewer than
    `min_valid` of the frames in the window are valid, because the maximum of a few frames is not a peak."""
    rows = []
    for k, i in enumerate(find_squat_peaks(t, ref), start=1):
        w = (t >= t[i] - window_s) & (t <= t[i] + window_s) & np.isfinite(est)
        row = {"peak": k, "t_ref": float(t[i]), "ref_peak": float(ref[i]),
               "t_est": None, "est_peak": None, "time_diff_s": None, "amp_diff_deg": None,
               "est_valid_in_window": float(w.sum() / max(1, ((t >= t[i] - window_s) & (t <= t[i] + window_s)).sum()))}
        if w.any() and row["est_valid_in_window"] >= min_valid:
            j = np.flatnonzero(w)[np.argmax(est[w])]
            row.update(t_est=float(t[j]), est_peak=float(est[j]), time_diff_s=float(t[j] - t[i]),
                       amp_diff_deg=float(est[j] - ref[i]))
        rows.append(row)
    return rows
