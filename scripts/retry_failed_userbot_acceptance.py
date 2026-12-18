#!/usr/bin/env python3
"""Re-run only FAIL cases from a full-*.json report (menu reset before each case)."""
from __future__ import annotations

import argparse
import asyncio
import datetime
import json
import re
import subprocess
import sys
import uuid
from pathlib import Path

from userbot_gaybbs_acceptance import valid_result, runtime_check, PUBLIC_ACTIONS
from userbot_test_client import invoke

ROOT = Path(__file__).resolve().parents[1]
OUT_DIR = ROOT / "deploy/state/gaybbs-userbot-acceptance"
FLOOD_RE = re.compile(r"^(?:MENU_RESET_)?FLOOD_WAIT(?:_(\d+))?$")
# Never block the host for multi-hour Telethon hints; poll in short chunks.
FLOOD_CHUNK_S = 90
FLOOD_BUDGET_S = 600


def flood_wait_seconds(reason: str) -> int | None:
    m = FLOOD_RE.fullmatch(str(reason or "").strip())
    if not m:
        return None
    if m.group(1):
        return max(1, min(int(m.group(1)) + 5, FLOOD_BUDGET_S))
    return 120


async def sleep_flood(wait: int, *, label: str) -> None:
    remaining = min(max(1, wait), FLOOD_BUDGET_S)
    while remaining > 0:
        chunk = min(FLOOD_CHUNK_S, remaining)
        print(f"  {label} flood wait {chunk}s (remaining ~{remaining}s)", flush=True)
        await asyncio.sleep(chunk)
        remaining -= chunk


def action_resets_menu_itself(action: str) -> bool:
    return action.startswith("gaybbs_")


async def warm_menu() -> dict:
    for attempt in range(6):
        try:
            warm = await invoke("bot_start_menu")
        except TimeoutError:
            warm = {"status": "FAIL", "error": "TIMEOUT"}
        if warm.get("status") == "PASS" and valid_result(
            "bot_start_menu", {**warm, "action": "bot_start_menu"}
        ):
            return warm
        err = str(warm.get("error") or warm.get("reason") or "CONTRACT")
        wait = flood_wait_seconds(err)
        if wait and attempt + 1 < 6:
            await sleep_flood(wait, label="menu_reset")
            continue
        return {"status": "FAIL", "reason": "MENU_RESET_" + err, "steps": []}
    return {"status": "FAIL", "reason": "MENU_RESET_EXHAUSTED", "steps": []}


def provision_public(action: str) -> None:
    kind = action.removeprefix("gaybbs_public_").removesuffix("_smoke")
    py = ROOT / "deploy/.userbot-venv/bin/python"
    exe = str(py if py.is_file() else sys.executable)
    subprocess.run(
        [exe, str(ROOT / "scripts/provision_public_acceptance_scope.py"), kind],
        check=True,
        cwd=str(ROOT),
    )


async def run_case(action: str) -> dict:
    # gaybbs_* smokes already call Flow.start() (/start once). Extra warm_menu doubled load
    # and triggered multi-hour FLOOD_WAIT sleeps.
    if action_resets_menu_itself(action):
        await asyncio.sleep(3)
    else:
        warm = await warm_menu()
        if warm.get("status") != "PASS":
            return warm if "reason" in warm else {"status": "FAIL", "reason": "MENU_RESET_FAILED"}
        await asyncio.sleep(3)
    if action in PUBLIC_ACTIONS:
        for prov_attempt in range(3):
            try:
                provision_public(action)
                break
            except subprocess.CalledProcessError:
                if prov_attempt + 1 >= 3:
                    return {"status": "FAIL", "reason": "PUBLIC_SCOPE_PROVISION_FAILED", "steps": []}
                await asyncio.sleep(2)
    for attempt in range(4):
        try:
            r = await invoke(action)
        except TimeoutError:
            r = {"status": "FAIL", "error": "TIMEOUT"}
        if r.get("status") == "FAIL" and r.get("error"):
            err = str(r.get("error"))
            wait = flood_wait_seconds(err)
            if wait and attempt + 1 < 4:
                await sleep_flood(wait, label="case")
                continue
        ok = valid_result(action, r)
        row = {"status": "PASS" if ok else "FAIL", "steps": r.get("steps", [])}
        if not ok:
            row["reason"] = str(r.get("error", r.get("reason", "CONTRACT_MISMATCH")))
        return row
    return {"status": "FAIL", "reason": "CASE_FLOOD_EXHAUSTED", "steps": []}


def main() -> int:
    p = argparse.ArgumentParser()
    p.add_argument("--from-report", type=Path, required=True)
    p.add_argument("--sleep", type=float, default=20.0)
    args = p.parse_args()
    base = json.loads(args.from_report.read_text(encoding="utf-8"))
    failed = [a for a, v in base.get("cases", {}).items() if v.get("status") == "FAIL"]
    if not failed:
        print("NO_FAIL_CASES")
        return 0
    runtime_check()
    run_id = uuid.uuid4().hex
    path = OUT_DIR / f"retry-{run_id}.json"
    report = {
        "version": 2,
        "run_id": run_id,
        "retry_of": base.get("run_id"),
        "from_report": str(args.from_report),
        "at_start": datetime.datetime.now(datetime.timezone.utc).isoformat(),
        "cases": {},
    }

    async def loop() -> None:
        for i, action in enumerate(failed):
            print(f"[{i + 1}/{len(failed)}] {action}", flush=True)
            row = await run_case(action)
            report["cases"][action] = row
            print(f"  -> {row['status']}", row.get("reason", ""), flush=True)
            path.write_text(json.dumps(report, ensure_ascii=False, sort_keys=True) + "\n", encoding="utf-8")
            if i + 1 < len(failed):
                await asyncio.sleep(args.sleep)

    asyncio.run(loop())
    passed = sum(1 for v in report["cases"].values() if v.get("status") == "PASS")
    print(f"RETRY_RUN_ID={run_id}")
    print(f"RETRY_PASS={passed}/{len(report['cases'])}")
    print(f"RETRY_PATH={path}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())