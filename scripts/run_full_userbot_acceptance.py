#!/usr/bin/env python3
"""Run all 104 GayBBS userbot acceptance actions; record every case (no early stop)."""
from __future__ import annotations

import asyncio
import datetime
import json
import os
import uuid
from pathlib import Path

from userbot_gaybbs_acceptance import ALL_ACTIONS, valid_result, runtime_check
from userbot_test_client import invoke

ROOT = Path(__file__).resolve().parents[1]
OUT_DIR = ROOT / "deploy/state/gaybbs-userbot-acceptance"
SLEEP_S = 4


async def run_case(action: str) -> dict:
    try:
        r = await invoke(action)
        if r.get("status") == "FAIL" and r.get("error"):
            return {
                "status": "FAIL",
                "reason": str(r.get("error")),
                "steps": r.get("steps", []) if isinstance(r.get("steps"), list) else [],
            }
        ok = valid_result(action, r)
        row = {"status": "PASS" if ok else "FAIL", "steps": r.get("steps", [])}
        if not ok:
            row["reason"] = str(r.get("error", "CONTRACT_MISMATCH"))
        return row
    except Exception as exc:
        return {"status": "FAIL", "reason": type(exc).__name__}


def main() -> int:
    OUT_DIR.mkdir(mode=0o700, parents=True, exist_ok=True)
    run_id = uuid.uuid4().hex
    path = OUT_DIR / f"full-{run_id}.json"
    report: dict = {
        "version": 2,
        "run_id": run_id,
        "mode": "full_all_actions",
        "at_start": datetime.datetime.now(datetime.timezone.utc).isoformat(),
        "total": len(ALL_ACTIONS),
        "cases": {},
    }

    def flush() -> None:
        report["at_updated"] = datetime.datetime.now(datetime.timezone.utc).isoformat()
        counts = {}
        for v in report["cases"].values():
            s = v.get("status", "UNKNOWN")
            counts[s] = counts.get(s, 0) + 1
        report["counts"] = counts
        path.write_text(json.dumps(report, ensure_ascii=False, sort_keys=True) + "\n", encoding="utf-8")

    try:
        runtime_check()
    except Exception as exc:
        report["preflight"] = {"status": "BLOCKED", "reason": str(exc)}
        flush()
        print("PREFLIGHT_BLOCKED", exc)
        return 2

    async def main_async() -> None:
        for i, action in enumerate(ALL_ACTIONS):
            print(f"[{i + 1}/{len(ALL_ACTIONS)}] {action} ...", flush=True)
            # gaybbs_* cases already /start via Flow.start(); only pace between cases.
            if i > 0:
                await asyncio.sleep(SLEEP_S)
            report["cases"][action] = {"status": "RUNNING"}
            flush()
            report["cases"][action] = await run_case(action)
            flush()
            print(
                f"    -> {report['cases'][action]['status']}"
                + (
                    f" ({report['cases'][action].get('reason', '')})"
                    if report["cases"][action].get("status") != "PASS"
                    else ""
                ),
                flush=True,
            )
            if i + 1 < len(ALL_ACTIONS):
                await asyncio.sleep(SLEEP_S)

    asyncio.run(main_async())
    report["at_end"] = datetime.datetime.now(datetime.timezone.utc).isoformat()
    flush()
    c = report["counts"]
    print("GAYBBS_FULL_ACCEPTANCE_RUN_ID=" + run_id)
    print("GAYBBS_FULL_ACCEPTANCE_COUNTS=" + json.dumps(c, sort_keys=True))
    print("GAYBBS_FULL_ACCEPTANCE_PATH=" + str(path))
    return 0 if c.get("PASS") == len(ALL_ACTIONS) else 1


if __name__ == "__main__":
    raise SystemExit(main())