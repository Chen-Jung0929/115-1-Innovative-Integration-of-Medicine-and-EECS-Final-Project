"""Cross-subject linear calibration of MediaPipe angles, from existing run_validation.py outputs.

Usage: python validation/opencap/calibrate.py --out validation/opencap/outputs_all
"""
from __future__ import annotations

import argparse
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

from ocv import calibration, report  # noqa: E402


def main(argv=None) -> int:
    p = argparse.ArgumentParser(description="角度校正對應（跨受試者驗證）")
    p.add_argument("--out", type=Path, default=HERE / "outputs", help="run_validation.py 之輸出資料夾")
    args = p.parse_args(argv)
    cal = calibration.run(args.out)
    if cal is None:
        print(f"同步可靠之受試者少於 {calibration.MIN_SUBJECTS} 位，無法做跨受試者驗證。")
        return 1
    report.calibration_report(args.out, cal, calibration.best_method(cal))
    print(f"完成：{args.out / 'calibration.md'}（係數：calibration.csv）")
    return 0


if __name__ == "__main__":
    sys.exit(main())
