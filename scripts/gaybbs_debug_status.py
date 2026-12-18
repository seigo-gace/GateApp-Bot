#!/usr/bin/env python3
"""GayBBS operator debug snapshot (errors, user bug reports, health). Never logs out Userbot."""
from __future__ import annotations

import argparse
import json
import os
import subprocess
import sys
from collections import Counter
from datetime import datetime, timedelta, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DEPLOY = ROOT / "deploy"
MANIFEST = DEPLOY / "state/gaybbs-ai-manifest.json"
ERROR_DIR = Path.home() / ".local/share/tgtumbler/runtime-errors"
ACCEPTANCE = DEPLOY / "state/gaybbs-userbot-acceptance/merged-latest.json"
SECRETS = DEPLOY / "secrets"


def section_manifest(rebuild: bool) -> dict:
    if rebuild:
        import subprocess

        subprocess.run(
            [sys.executable, str(ROOT / "scripts/build_gaybbs_ai_manifest.py")],
            cwd=str(ROOT),
            check=False,
        )
    if not MANIFEST.is_file():
        return {"status": "MISSING", "path": str(MANIFEST), "hint": "run build_gaybbs_ai_manifest.py"}
    data = json.loads(MANIFEST.read_text(encoding="utf-8"))
    fps = data.get("source_fingerprints_sha256", {})
    drift = []
    for rel, expected in fps.items():
        path = ROOT / rel
        if not path.is_file():
            drift.append({"file": rel, "reason": "MISSING"})
            continue
        import hashlib

        digest = hashlib.sha256()
        with path.open("rb") as handle:
            for chunk in iter(lambda: handle.read(65536), b""):
                digest.update(chunk)
        if digest.hexdigest() != expected:
            drift.append({"file": rel, "reason": "SHA256_MISMATCH"})
    cross = data.get("crosswalk") or {}
    missing = cross.get("acceptance_missing_ipc_allowlist") or []
    return {
        "status": "STALE" if drift else "CURRENT",
        "path": str(MANIFEST),
        "manifest_version": data.get("manifest_version"),
        "generated_at": data.get("generated_at"),
        "feature_ids": [f["id"] for f in data.get("features", [])],
        "acceptance_action_count": data.get("acceptance", {}).get("action_count"),
        "acceptance_groups": {
            k: len(v) for k, v in (data.get("acceptance", {}).get("groups") or {}).items()
        },
        "ipc_action_count": data.get("userbot_ipc", {}).get("action_count"),
        "crosswalk_ok": not missing,
        "crosswalk": cross,
        "fingerprint_drift": drift,
        "ai_entrypoints": data.get("ai_debug_entrypoints"),
        "canonical_roots": data.get("canonical_roots"),
        "excluded_roots": data.get("excluded_roots"),
        "handler_registrations": data.get("handler_registrations_gaybbsBot_ts"),
    }


def jst_today() -> str:
    return (datetime.now(timezone.utc) + timedelta(hours=9)).strftime("%Y-%m-%d")


def tail_jsonl(path: Path, limit: int) -> list[dict]:
    if not path.is_file():
        return []
    lines = path.read_text(encoding="utf-8").splitlines()
    out: list[dict] = []
    for line in lines[-limit:]:
        line = line.strip()
        if not line:
            continue
        try:
            out.append(json.loads(line))
        except json.JSONDecodeError:
            continue
    return out


def section_errors(limit: int) -> dict:
    paths = [ERROR_DIR / f"{jst_today()}.jsonl"]
    yesterday = (datetime.now(timezone.utc) + timedelta(hours=9) - timedelta(days=1)).strftime("%Y-%m-%d")
    paths.append(ERROR_DIR / f"{yesterday}.jsonl")
    records: list[dict] = []
    for path in paths:
        records = tail_jsonl(path, limit)
        if records:
            break
    counts = Counter(r.get("marker", "?") for r in records if r.get("level") == "error")
    return {
        "archive_dir": str(ERROR_DIR),
        "file": str(paths[0] if records else paths[0]),
        "recent_errors": counts.most_common(8),
        "tail": records[-limit:],
    }


def psql(sql: str) -> str:
    cmd = [
        "docker", "exec", "deploy-postgres-1",
        "psql", "-U", "gace", "-d", "gaybbs",
        "-v", "ON_ERROR_STOP=1", "-At", "-F", "\t", "-c", sql,
    ]
    try:
        return subprocess.check_output(cmd, text=True, stderr=subprocess.STDOUT, timeout=20)
    except subprocess.CalledProcessError as exc:
        return f"DB_ERROR:{exc.output.strip()}"
    except FileNotFoundError:
        return "DB_SKIP(docker not available)"


def section_bugs() -> dict:
    summary = psql(
        "SELECT state, COUNT(*) FROM gaybbs_bug_reports GROUP BY state ORDER BY state;"
    )
    userbot = psql(
        "SELECT state, COUNT(*) FROM gaybbs_bug_report_userbot_delivery GROUP BY state ORDER BY state;"
    )
    recent = psql(
        "SELECT r.id, r.state, COALESCE(d.state,'-'), "
        "to_char(r.created_at AT TIME ZONE 'Asia/Tokyo', 'YYYY-MM-DD HH24:MI'), "
        "left(coalesce(r.body,''), 80) "
        "FROM gaybbs_bug_reports r "
        "LEFT JOIN gaybbs_bug_report_userbot_delivery d ON d.report_id = r.id "
        "ORDER BY r.id DESC LIMIT 12;"
    )
    config = {
        "recipient_file": (SECRETS / "bug_report_recipient.txt").is_file(),
        "userbot_account_file": (SECRETS / "bug_report_userbot_account.txt").is_file(),
    }
    return {
        "config_files": config,
        "reports_by_state": summary.strip(),
        "userbot_delivery_by_state": userbot.strip(),
        "recent_rows": recent.strip(),
    }


def section_bot_logs() -> dict:
    try:
        out = subprocess.check_output(
            ["docker", "logs", "deploy-gaybbs-1", "--since", "2h"],
            text=True, stderr=subprocess.STDOUT, timeout=20,
        )
    except (subprocess.CalledProcessError, FileNotFoundError, subprocess.TimeoutExpired) as exc:
        return {"lines": [], "note": str(exc)}
    keys = ("GAYBBS_ERROR", "BUG_REPORT", "PROFILE_DM_OPEN_FAILED", "POLLING_FAILURE")
    lines = [ln for ln in out.splitlines() if any(k in ln for k in keys)]
    return {"count": len(lines), "tail": lines[-25:]}


async def section_userbot(skip_start: bool) -> dict:
    from userbot_test_client import invoke

    health = await invoke("health")
    inbox = await invoke("bug_report_inbox_recent")
    start = {"skipped": True} if skip_start else await invoke("bot_start_menu")
    return {
        "health": {k: health.get(k) for k in ("status", "connected", "authorized", "account_fingerprint")},
        "inbox_recent": {
            "status": inbox.get("status"),
            "count": inbox.get("count"),
            "recent": inbox.get("recent", []),
        },
        "bot_start_menu": (
            {k: start.get(k) for k in ("status", "error", "menu_matches_contract")}
            if isinstance(start, dict) else start
        ),
    }


def section_acceptance() -> dict:
    if not ACCEPTANCE.is_file():
        return {"note": "NO_MERGED_ACCEPTANCE"}
    data = json.loads(ACCEPTANCE.read_text(encoding="utf-8"))
    return {"counts": data.get("counts"), "run_id": data.get("run_id")}


def main() -> int:
    parser = argparse.ArgumentParser(description="GayBBS debug snapshot")
    parser.add_argument(
        "--section",
        choices=("all", "manifest", "errors", "bugs", "bot", "userbot", "acceptance"),
        default="all",
    )
    parser.add_argument(
        "--rebuild-manifest",
        action="store_true",
        help="Regenerate deploy/state/gaybbs-ai-manifest.json before read",
    )
    parser.add_argument("--error-limit", type=int, default=12)
    parser.add_argument(
        "--skip-start",
        action="store_true",
        help="Do not call bot_start_menu (avoids extra /start while Flood-limited)",
    )
    args = parser.parse_args()
    report: dict = {
        "schema": "gaybbs_ai_debug_snapshot_v1",
        "at_jst": jst_today(),
        "sections": {},
    }
    if args.section in ("all", "manifest"):
        report["sections"]["manifest"] = section_manifest(args.rebuild_manifest)
    if args.section in ("all", "errors"):
        report["sections"]["errors"] = section_errors(args.error_limit)
    if args.section in ("all", "bugs"):
        report["sections"]["bugs"] = section_bugs()
    if args.section in ("all", "bot"):
        report["sections"]["bot_logs"] = section_bot_logs()
    if args.section in ("all", "acceptance"):
        report["sections"]["acceptance"] = section_acceptance()
    if args.section in ("all", "userbot"):
        import asyncio
        report["sections"]["userbot"] = asyncio.run(section_userbot(args.skip_start))

    if args.section == "all" and "manifest" in report["sections"]:
        m = report["sections"]["manifest"]
        report["ai_bootstrap"] = {
            "adopted_spec": m.get("path"),
            "canonical_roots": m.get("canonical_roots"),
            "do_not_load": m.get("excluded_roots"),
            "live_snapshot_schema": report["schema"],
        }

    print(json.dumps(report, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())