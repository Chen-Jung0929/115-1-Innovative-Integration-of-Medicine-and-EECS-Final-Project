"""Run MediaPipe Pose Landmarker on a video and cache the landmarks locally (never committed)."""
from __future__ import annotations

import hashlib
import json
import time
import urllib.request
from pathlib import Path

import numpy as np

# Same official model files as the website (src/pose/mediapipe.ts, PR #22).
MODEL_URLS = {
    v: f"https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_{v}/float16/1/pose_landmarker_{v}.task"
    for v in ("lite", "full", "heavy")
}


def sha256(path: Path, chunk: int = 1 << 20) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        while b := f.read(chunk):
            h.update(b)
    return h.hexdigest()


def ensure_model(variant: str, models_dir: Path) -> Path:
    models_dir.mkdir(parents=True, exist_ok=True)
    path = models_dir / f"pose_landmarker_{variant}.task"
    if not path.exists() or path.stat().st_size == 0:
        print(f"  下載 MediaPipe {variant} 模型（僅首次）…")
        tmp = path.with_suffix(".part")
        urllib.request.urlretrieve(MODEL_URLS[variant], tmp)
        tmp.replace(path)
    return path


def extract(video: Path, variant: str, models_dir: Path, cache_dir: Path, stride: int = 1, log=print) -> dict:
    """Landmarks for every `stride`-th frame. Cached by video hash + model hash + stride."""
    import cv2  # imported here so tests without OpenCV still run

    model = ensure_model(variant, models_dir)
    video_hash, model_hash = sha256(video), sha256(model)
    cache_dir.mkdir(parents=True, exist_ok=True)
    key = f"{video_hash[:16]}_{variant}_{model_hash[:12]}_s{stride}"
    cache = cache_dir / f"{key}.npz"
    if cache.exists():
        d = np.load(cache, allow_pickle=False)
        meta = json.loads(str(d["meta"]))
        return {**{k: d[k] for k in d.files if k != "meta"}, "meta": meta}

    import mediapipe as mp
    from mediapipe.tasks.python import BaseOptions, vision

    opts = vision.PoseLandmarkerOptions(
        # bytes instead of a path: works even when the folder name has Chinese characters
        base_options=BaseOptions(model_asset_buffer=model.read_bytes(), delegate=BaseOptions.Delegate.CPU),
        running_mode=vision.RunningMode.VIDEO,
        num_poses=1,
        min_pose_detection_confidence=0.5,
        min_pose_presence_confidence=0.5,
        min_tracking_confidence=0.5,
    )
    cap = cv2.VideoCapture(str(video))
    if not cap.isOpened():
        raise RuntimeError(f"打不開影片：{video}\n（Windows 上路徑含中文或特殊字元時，OpenCV 可能無法開啟；"
                           "建議移至僅含英文之路徑，例如 D:\\opencap\\LabValidation_withVideos）")
    fps = cap.get(cv2.CAP_PROP_FPS) or 0.0
    total = int(cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0)
    if not fps or fps <= 0:
        raise RuntimeError(f"{video}: 讀不到影片的 FPS")
    img2d, world, det, frame_idx, t = [], [], [], [], []
    width = height = 0
    started = time.time()
    with vision.PoseLandmarker.create_from_options(opts) as lm:
        i = 0
        while True:
            ok, frame = cap.read()
            if not ok:
                break
            if i % stride == 0:
                height, width = frame.shape[:2]
                rgb = cv2.cvtColor(frame, cv2.COLOR_BGR2RGB)
                image = mp.Image(image_format=mp.ImageFormat.SRGB, data=rgb)
                res = lm.detect_for_video(image, int(round(i * 1000.0 / fps)))
                a = np.full((33, 5), np.nan)
                w = np.full((33, 3), np.nan)
                found = bool(res.pose_landmarks)
                if found:
                    for k, p in enumerate(res.pose_landmarks[0]):
                        a[k] = (p.x, p.y, p.z, p.visibility if p.visibility is not None else np.nan,
                                p.presence if p.presence is not None else np.nan)
                    if res.pose_world_landmarks:
                        for k, p in enumerate(res.pose_world_landmarks[0]):
                            w[k] = (p.x, p.y, p.z)
                img2d.append(a); world.append(w); det.append(found); frame_idx.append(i); t.append(i / fps)
                if len(t) % 100 == 0:
                    log(f"    {variant} {video.parent.name}: {i}/{total} 格")
            i += 1
    cap.release()
    meta = {
        "video": str(video), "video_sha256": video_hash, "model_variant": variant, "model_url": MODEL_URLS[variant],
        "model_sha256": model_hash, "mediapipe_version": mp.__version__, "opencv_version": cv2.__version__,
        "fps": fps, "width": width, "height": height, "stride": stride, "frames_read": i,
        "running_mode": "VIDEO", "seconds": round(time.time() - started, 1),
    }
    out = {"landmarks": np.array(img2d), "world": np.array(world), "detected": np.array(det),
           "frame": np.array(frame_idx), "t": np.array(t)}
    np.savez_compressed(cache, **out, meta=json.dumps(meta))
    return {**out, "meta": meta}


def to_landmark_dicts(landmarks: np.ndarray, world: np.ndarray, detected: bool) -> list[dict] | None:
    if not detected:
        return None
    out = []
    for k in range(landmarks.shape[0]):
        x, y, _z, vis, pres = landmarks[k]
        out.append({"x": float(x), "y": float(y), "visibility": float(vis),
                    "presence": None if np.isnan(pres) else float(pres),
                    "world": None if np.isnan(world[k]).any() else tuple(float(v) for v in world[k])})
    return out
