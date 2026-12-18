#!/usr/bin/env python3
"""Poll bot_start_menu with capped waits; run retry when Flood clears. Never touches auth."""
from __future__ import annotations

import asyncio
import re
import subprocess
import sys
from pathlib import Path

from userbot_test_client import invoke

ROOT = Path(__file__).resolve().parents[1]
MERGE = ROOT / "scripts/merge_userbot_acceptance_reports.py"
RETRY = ROOT / "scripts/retry_failed_userbot_acceptance.py"
UNTIL = ROOT / "scripts/run_acceptance_until_done.py"
REPORT = ROOT / "deploy/state/gaybbs-userbot-acceptance/merged-latest.json"
LOG = ROOT / "deploy/state/gaybbs-userbot-acceptance/resume-after-flood.log"
CHUNK_S = 90
MAX_POLLS = 240  # upper bound when flood hint absent
FLOOD_RE = re.compile(r"FLOOD_WAIT(?:_(\d+))?")


def log(msg: str) -> None:
    line = msg + "\n"
    LOG.parent.mkdir(parents=True, exist_ok=True)
    with LOG.open("a", encoding="utf-8") as f:
        f.write(line)
    print(msg, flush=True)


def flood_seconds(err: str) -> int | None:
    m = FLOOD_RE.search(err or "")
    if not m:
        return None
    if m.group(1):
        return max(1, int(m.group(1)))
    return 120


async def wait_until_ready() -> bool:
    for i in range(MAX_POLLS):
        try:
            r = await invoke("bot_start_menu")
        except TimeoutError:
            r = {"status": "FAIL", "error": "TIMEOUT"}
        if r.get("status") == "PASS":
            log(f"MENU_READY after {i + 1} poll(s)")
            return True
        err = str(r.get("error", ""))
        wait = flood_seconds(err)
        if wait and wait > CHUNK_S:
            nap = min(wait, 600)
            log(f"poll {i + 1} not ready ({err}); sleep {nap}s (hint {wait}s)")
            await asyncio.sleep(nap)
            continue
        log(f"poll {i + 1}/{MAX_POLLS} not ready ({err}); sleep {CHUNK_S}s")
        await asyncio.sleep(CHUNK_S)
    return False


def main() -> int:
    if not asyncio.run(wait_until_ready()):
        log("MENU_STILL_FLOODED_GIVING_UP")
        return 2
    subprocess.run([sys.executable, str(MERGE)], cwd=str(ROOT), check=False)
    if not REPORT.is_file():
        log("NO_MERGED_REPORT")
        return 1
    rc = subprocess.run(
        [sys.executable, str(UNTIL), "10", "60"],
        cwd=str(ROOT),
    ).returncode
    subprocess.run([sys.executable, str(MERGE)], cwd=str(ROOT), check=False)
    log(f"UNTIL_DONE exit={rc}")
    return 0 if rc == 0 else 1


if __name__ == "__main__":
    raise SystemExit(main())