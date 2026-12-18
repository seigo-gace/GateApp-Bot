#!/usr/bin/env python3
"""Write one-shot gaybbs-public-acceptance-scope.json from verified local DB readback."""
from __future__ import annotations

import json
import os
import secrets
import sys
import time
from pathlib import Path

from userbot_gaybbs_public_acceptance import PUBLIC_CASES, validate_scope

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "deploy/state/gaybbs-public-acceptance-scope.json"

# Verified posting-menu pins (deploy-postgres-1 readback 2026-12-18).
ORIGINS = {
    "area": {"chat_id": -1003847210571, "thread_id": 48, "entry_message_id": 1714},
    "video": {"chat_id": -1002373696859, "thread_id": 1613, "entry_message_id": 4623},
    "gay": {"chat_id": -1003770334893, "thread_id": 210, "entry_message_id": 1133},
}

TARGETS = {
    "recruit": [{"chat_id": -1003847210571, "thread_id": 116}],
    "notice": [{"chat_id": -1003847210571, "thread_id": 84}],
    "room": [
        {"chat_id": -1002373696859, "thread_id": 1695},
        {"chat_id": -1002373696859, "thread_id": 1724},
    ],
    "profile": [
        {"chat_id": -1003847210571, "thread_id": 48},
        {"chat_id": -1002373696859, "thread_id": 1613},
        {"chat_id": -1003770334893, "thread_id": 210},
    ],
}

ORIGIN_BY_CASE = {
    "recruit": "area",
    "notice": "area",
    "profile": "area",
    "room": "video",
}


def main() -> int:
    if len(sys.argv) != 2 or sys.argv[1] not in PUBLIC_CASES:
        print("USAGE: provision_public_acceptance_scope.py <recruit|profile|room|notice>", file=sys.stderr)
        return 2
    kind = sys.argv[1]
    now = int(time.time())
    item = {
        "case": kind,
        "run_id": secrets.token_hex(8),
        "expires_at": now + 1800,
        "origin": dict(ORIGINS[ORIGIN_BY_CASE[kind]]),
        "targets": [dict(t) for t in TARGETS[kind]],
    }
    validate_scope(item, kind, now)
    OUT.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    if OUT.exists():
        OUT.unlink()
    flags = os.O_CREAT | os.O_WRONLY | os.O_TRUNC | os.O_NOFOLLOW
    fd = os.open(OUT, flags, 0o600)
    with os.fdopen(fd, "w", encoding="utf-8") as f:
        json.dump(item, f, ensure_ascii=False, separators=(",", ":"))
        f.flush()
        os.fsync(f.fileno())
    d = os.open(OUT.parent, os.O_RDONLY | os.O_DIRECTORY)
    try:
        os.fsync(d)
    finally:
        os.close(d)
    # best-effort: clear stale one-shot attempt markers for this case prefix
    for p in OUT.parent.glob("gaybbs-public-attempt-*.json"):
        try:
            p.unlink()
        except OSError:
            pass
    print(f"PUBLIC_SCOPE_WRITTEN case={kind} run_id={item['run_id']} path={OUT}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())