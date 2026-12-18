#!/usr/bin/env python3
from __future__ import annotations

import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
OUT_DIR = ROOT / "deploy/state/gaybbs-userbot-acceptance"


def main() -> int:
    merged: dict = {}
    paths = [p for p in OUT_DIR.glob("*.json") if not p.name.startswith("merged-")]
    for path in sorted(paths, key=lambda p: p.stat().st_mtime):
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
        except json.JSONDecodeError:
            continue
        cases = data.get("cases")
        if isinstance(cases, dict):
            merged.update(cases)
    if not merged:
        print("NO_CASES")
        return 1
    out = OUT_DIR / "merged-latest.json"
    payload = {
        "version": 2,
        "run_id": "merged-latest",
        "cases": merged,
        "counts": {
            "PASS": sum(1 for v in merged.values() if v.get("status") == "PASS"),
            "FAIL": sum(1 for v in merged.values() if v.get("status") == "FAIL"),
        },
    }
    out.write_text(json.dumps(payload, ensure_ascii=False, sort_keys=True) + "\n", encoding="utf-8")
    print(f"MERGED pass={payload['counts']['PASS']} fail={payload['counts']['FAIL']} total={len(merged)} path={out}")
    return 0 if payload["counts"]["FAIL"] == 0 else 2


if __name__ == "__main__":
    raise SystemExit(main())