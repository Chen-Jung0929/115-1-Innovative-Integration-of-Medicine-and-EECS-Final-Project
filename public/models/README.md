# Local official models (not versioned)

Place the official Google Pose Landmarker files here for same-origin loading (ADR-100):

- pose_landmarker_heavy.task → /models/pose_landmarker_heavy.task (before/after comparison and single-video research mode)
- pose_landmarker_full.task → /models/pose_landmarker_full.task (live camera and default video analysis)
- pose_landmarker_lite.task → /models/pose_landmarker_lite.task (optional, only to reproduce sessions made before ADR-100 via the local .task picker)

GitHub Pages stages the pinned official Full and Heavy bundles after checking their SHA-256 digests. See the [Full notice](NOTICE-Full.md) and [Heavy notice](NOTICE-Heavy.md). Only the Pages release sets `VITE_PAGES_HEAVY=1` to pin Heavy in the browser as well. For local and self-hosted builds, missing models fall back to the fixed Google URLs when downloads are enabled.
Keep the binaries out of Git.
See ../../README.md for Traditional Chinese instructions.
