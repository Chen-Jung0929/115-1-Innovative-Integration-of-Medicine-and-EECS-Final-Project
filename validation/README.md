# Validation

- `opencap/`：多關節角度驗證（MediaPipe 2D／3D world vs OpenCap Mocap/OpenSim IK），Python 離線分析。
  使用說明見 [opencap/README.md](opencap/README.md)；測試：`python -m pytest validation/opencap/tests -q`。
  這是研究比對，不是臨床驗證結果；參考值（OpenSim IK）也不是零誤差真值。

Python + NumPy + pandas + SciPy + pytest are used only for offline error and agreement analysis.
See ../docs/VALIDATION_PROTOCOL.md for the study and metric requirements.
Do not add synthetic passing tests to imply measurement validation.
