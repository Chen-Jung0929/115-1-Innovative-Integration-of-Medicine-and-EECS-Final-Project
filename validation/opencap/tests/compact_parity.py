"""Compact the raw output of ts_parity_gen.ts into tests/fixtures/ts_parity.json."""
import json
import sys
from pathlib import Path

d = json.loads(Path(sys.argv[1]).read_text())
out = {"source": d["source"] + "; landmark = [x, y, visibility, presence, wx, wy, wz]", "cases": [
    {"width": c["width"], "height": c["height"],
     "landmarks": [[p["x"], p["y"], p["visibility"], p["presence"], *p["world"]] for p in c["landmarks"]],
     "expected": c["expected"]} for c in d["cases"]]}
(Path(__file__).parent / "fixtures" / "ts_parity.json").write_text(json.dumps(out, separators=(",", ":")))
