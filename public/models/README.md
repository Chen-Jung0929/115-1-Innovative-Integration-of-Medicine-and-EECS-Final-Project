# Local official models (not versioned)

Place the official Google Pose Landmarker files here for same-origin loading (ADR-100):

- pose_landmarker_heavy.task → /models/pose_landmarker_heavy.task (uploaded-video analysis)
- pose_landmarker_full.task → /models/pose_landmarker_full.task (live camera)
- pose_landmarker_lite.task → /models/pose_landmarker_lite.task (optional, only to reproduce sessions made before ADR-100 via the local .task picker)

Without these files the app downloads the pinned official float16 v1 file of the needed variant from storage.googleapis.com.
Do not commit the binaries until license and distribution are reviewed.
See ../../README.md for Traditional Chinese instructions.
