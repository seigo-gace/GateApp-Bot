#!/usr/bin/env python3
"""Build machine-readable adopted-spec manifest for SERVER_AI debug (no human README)."""
from __future__ import annotations

import hashlib
import importlib.util
import json
import sys
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "deploy/state/gaybbs-ai-manifest.json"

CANONICAL_ROOTS = (
    "artifacts/bot/src",
    "artifacts/bot/tests",
    "scripts",
    "deploy/gserver-compose.yaml",
)

EXCLUDED_ROOTS = (
    ".worktrees/",
    "deploy/state/gaybbs-dm-menu-",
    "deploy/state/gaybbs-debug-",
    "deploy/state/gaybbs-pr-",
    "deploy/state/gaybbs-report43-",
    "deploy/state/gaybbs-userbot-navigation-",
    "deploy/state/spoiler-userbot-",
    "deploy/state/reliability-pr",
    "deploy/.userbot-code-backup-",
    ".releases/",
)

FINGERPRINT_FILES = (
    "artifacts/bot/src/gaybbsBot.ts",
    "artifacts/bot/src/bot/bugReportHandlers.ts",
    "artifacts/bot/src/services/gaybbsErrorArchive.ts",
    "artifacts/bot/src/services/dmPostingMenuRestore.ts",
    "artifacts/bot/src/services/dmPostingMenuScreenRepository.ts",
    "artifacts/bot/src/services/dmBareStartPostingMenu.ts",
    "artifacts/bot/src/bot/unclaimedDmTextHandlers.ts",
    "scripts/userbot_resident_ipc.py",
    "scripts/userbot_gaybbs_acceptance.py",
    "scripts/userbot_gaybbs_navigation_smoke.py",
    "scripts/userbot_gaybbs_public_acceptance.py",
    "scripts/gaybbs_debug_status.py",
    "deploy/gserver-compose.yaml",
)


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(65536), b""):
            digest.update(chunk)
    return digest.hexdigest()


def load_acceptance_actions() -> list[str]:
    path = ROOT / "scripts/userbot_gaybbs_acceptance.py"
    spec = importlib.util.spec_from_file_location("ub_acc", path)
    assert spec and spec.loader
    mod = importlib.util.module_from_spec(spec)
    sys.modules["ub_acc"] = mod
    spec.loader.exec_module(mod)
    return sorted(mod.ALL_ACTIONS)


def load_ipc_actions() -> list[str]:
    scripts = ROOT / "scripts"
    if str(scripts) not in sys.path:
        sys.path.insert(0, str(scripts))
    from userbot_resident_ipc import ACTIONS

    return sorted(ACTIONS)


def feature_map() -> list[dict]:
    return [
        {
            "id": "dm_posting_menu_single_screen",
            "adopted": True,
            "summary": "DM 11-button posting menu; one canonical screen edited in place",
            "sources": [
                "artifacts/bot/src/services/dmPostingMenuRestore.ts",
                "artifacts/bot/src/services/dmPostingMenuScreenRepository.ts",
                "artifacts/bot/src/services/dmBareStartPostingMenu.ts",
                "artifacts/bot/src/services/menuPanelRenderer.ts",
            ],
            "persistence": ["dm_posting_menu_screens"],
            "user_entry": ["/start", "topic p_ payloads", "help:back to posting"],
            "verification": ["bot_start_menu", "gaybbs_*_smoke steps menu_exact_11"],
        },
        {
            "id": "bug_report_user_dm",
            "adopted": True,
            "summary": "User reports via 🐞 button + free-text DM; no MTProto userbot in bot",
            "sources": ["artifacts/bot/src/bot/bugReportHandlers.ts"],
            "persistence": ["gaybbs_bug_reports", "gaybbs_bug_report_userbot_delivery"],
            "user_entry": ["posting menu dm:bug:open", "/start bugreport"],
            "states": {
                "gaybbs_bug_reports": [
                    "pending", "forwarding", "delivered", "queued",
                    "uncertain", "cancelled",
                ],
                "gaybbs_bug_report_userbot_delivery": [
                    "queued", "forwarding", "delivered", "uncertain",
                ],
            },
            "runtime_config": [
                "GAYBBS_USERBOT_REPORT_CHAT_ID_FILE → deploy/secrets/bug_report_recipient.txt",
                "GAYBBS_USERBOT_ACCOUNT_CHAT_ID_FILE → deploy/secrets/bug_report_userbot_account.txt",
            ],
            "verification": [
                "bug_report_delivery_smoke",
                "gaybbs_existing_bug_report_smoke",
                "bug_report_inbox_recent",
            ],
        },
        {
            "id": "gaybbs_error_archive",
            "adopted": True,
            "summary": "Structured jsonl error/warn/info archive (no message bodies)",
            "sources": ["artifacts/bot/src/services/gaybbsErrorArchive.ts"],
            "runtime_config": [
                "GAYBBS_ERROR_ARCHIVE_DIR → /app/runtime-errors (host ~/.local/share/tgtumbler/runtime-errors)",
            ],
            "verification": ["gaybbs_debug_status.py --section errors"],
        },
        {
            "id": "userbot_resident_ipc",
            "adopted": True,
            "summary": "Unix socket tests via persistent Telethon session; never sign_out",
            "sources": [
                "scripts/userbot_keepalive.py",
                "scripts/userbot_resident_ipc.py",
                "scripts/userbot_test_client.py",
            ],
            "runtime_config": [
                "systemd user gace-userbot-verify.service",
                "deploy/secrets/userbot_verify.session",
            ],
            "verification": ["health", "userbot_gaybbs_acceptance ALL_ACTIONS"],
        },
        {
            "id": "unclaimed_dm_text",
            "adopted": True,
            "summary": "Non-menu DM text preserved with guidance; no silent swallow",
            "sources": ["artifacts/bot/src/bot/unclaimedDmTextHandlers.ts"],
            "verification": ["gaybbs_report43_smoke report43_unclaimed_preserved"],
        },
        {
            "id": "public_acceptance_publish",
            "adopted": True,
            "summary": "One-shot scoped public publish evidence via topic entry + userbot",
            "sources": [
                "scripts/userbot_gaybbs_public_acceptance.py",
                "scripts/provision_public_acceptance_scope.py",
            ],
            "verification": [
                "gaybbs_public_recruit_smoke",
                "gaybbs_public_profile_smoke",
                "gaybbs_public_room_smoke",
                "gaybbs_public_notice_smoke",
            ],
        },
        {
            "id": "compact_profile_recruitment_search_help",
            "adopted": True,
            "summary": "DM wizards registered in gaybbsBot.ts handler block",
            "sources": [
                "artifacts/bot/src/bot/profileCompactHandlers.ts",
                "artifacts/bot/src/bot/recruitmentHandlers.ts",
                "artifacts/bot/src/bot/searchHandlers.ts",
                "artifacts/bot/src/bot/operationHelpHandlers.ts",
            ],
            "verification": [
                "gaybbs_profile_navigation_smoke",
                "gaybbs_recruit_navigation_smoke",
                "gaybbs_search_navigation_smoke",
                "gaybbs_help_navigation_smoke",
            ],
        },
        {
            "id": "spoiler_moderation",
            "adopted": True,
            "in_104_gate": False,
            "summary": "Spoiler UI acceptance + expiry smokes (IPC supplemental)",
            "sources": ["artifacts/bot/src/bot/spoilerModeration.ts"],
            "verification": [
                "spoiler_ui_acceptance",
                "spoiler_expiry_begin",
                "spoiler_expiry_observe",
            ],
        },
        {
            "id": "link_inline_room_topic_video_tumblr",
            "adopted": True,
            "in_104_gate": False,
            "summary": "Link/room readback, topic audit, video sale, Tumblr gate (IPC supplemental)",
            "sources": [
                "artifacts/bot/src/bot/linkInlineHandlers.ts",
                "artifacts/bot/src/bot/roomHandlers.ts",
                "artifacts/bot/src/services/tumblrBridgeServer.ts",
                "artifacts/bot/src/services/tumblrGateEntry.ts",
            ],
            "verification": "see manifest crosswalk.ipc_supplemental_smokes",
        },
    ]


def build() -> dict:
    fingerprints = {}
    for rel in FINGERPRINT_FILES:
        path = ROOT / rel
        if path.is_file():
            fingerprints[rel] = sha256_file(path)

    acceptance = load_acceptance_actions()
    ipc = load_ipc_actions()
    ipc_supplemental = sorted(set(ipc) - set(acceptance))
    acceptance_missing_ipc = sorted(set(acceptance) - set(ipc))

    path = ROOT / "scripts/userbot_gaybbs_acceptance.py"
    spec = importlib.util.spec_from_file_location("ub_acc2", path)
    assert spec and spec.loader
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    acceptance_groups = {
        "PRIVATE_ACTIONS": list(mod.PRIVATE_ACTIONS),
        "FIXTURE_ACTIONS": list(mod.FIXTURE_ACTIONS),
        "PUBLIC_ACTIONS": list(mod.PUBLIC_ACTIONS),
        "EXISTING_ACTIONS": list(mod.EXISTING_ACTIONS),
        "HELP_OPEN_ACTIONS": list(mod.HELP_OPEN_ACTIONS),
        "SEARCH_CHOICE_ACTIONS": list(mod.SEARCH_CHOICE_ACTIONS),
        "SEARCH_TAG_ACTIONS": list(mod.SEARCH_TAG_ACTIONS),
    }

    return {
        "manifest_version": 1,
        "profile": "GATEAPP_BOT_GAYBBS_ADOPTED",
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "audience": "SERVER_AI_DEBUG",
        "canonical_roots": list(CANONICAL_ROOTS),
        "excluded_roots": list(EXCLUDED_ROOTS),
        "ai_debug_entrypoints": {
            "snapshot": "scripts/gaybbs_debug_status.py --skip-start",
            "manifest_rebuild": "scripts/build_gaybbs_ai_manifest.py",
            "acceptance_merge": "scripts/merge_userbot_acceptance_reports.py",
            "acceptance_retry_failures": "scripts/retry_failed_userbot_acceptance.py",
        },
        "runtime_topology": {
            "compose_file": "deploy/gserver-compose.yaml",
            "services": {
                "gaybbs_bot": "deploy-gaybbs-1",
                "postgres": "deploy-postgres-1",
            },
            "userbot_unit": "gace-userbot-verify.service",
            "userbot_socket": "deploy/secrets/userbot_verify.sock",
        },
        "handler_registrations_gaybbsBot_ts": [
            "registerSpoilerModeration(+startSpoilerNoticeCleanup)",
            "registerBugReportHandlers",
            "registerStartlessNavigationHandlers",
            "registerCompactRecruitmentHandlers",
            "registerPostingMenuUtilityHandlers",
            "registerCompactProfileHandlers",
            "registerProfileHandlers",
            "registerProfileViewerHandlers",
            "registerProfilePostManagement",
            "registerPostingHandlers",
            "registerNoticeInteractionHandlers",
            "registerLinkInlineHandlers",
            "registerTopicBindingHandlers",
            "registerGeneralGuideHandlers",
            "registerMenuPanelHandlers",
            "registerTopicBoardHandlers",
            "registerSearchHandlers",
            "registerOperationHelpHandlers",
            "registerApplicationHandlers",
            "registerRoomHandlers",
            "registerGayBbsApprovalHandlers(+startGayBbsAdmission)",
            "registerOnlineGateCheckHandler",
            "registerUnclaimedDmTextHandlers",
            "startBugReportDeliveryWorker",
            "startGayBbsWorkers",
            "startTumblrBridge",
        ],
        "features": feature_map(),
        "acceptance": {
            "protocol_version": 2,
            "action_count": len(acceptance),
            "actions": acceptance,
            "groups": acceptance_groups,
            "definition": "scripts/userbot_gaybbs_acceptance.py ALL_ACTIONS",
        },
        "userbot_ipc": {
            "action_count": len(ipc),
            "actions": ipc,
            "definition": "scripts/userbot_resident_ipc.py ACTIONS",
        },
        "crosswalk": {
            "model": "acceptance_subset_of_ipc",
            "ipc_supplemental_smokes": ipc_supplemental,
            "acceptance_missing_ipc_allowlist": acceptance_missing_ipc,
            "ipc_supplemental_meaning": "Adopted auxiliary IPC smokes (link/room/spoiler/tumblr/video/bug inbox); not in 104-case gate",
        },
        "source_fingerprints_sha256": fingerprints,
        "invariants": [
            "Never userbot sign_out or delete deploy/secrets/userbot_verify.session",
            "Do not treat .worktrees or deploy/state/* bundle copies as adopted source",
            "FACT live state: gaybbs_debug_status.py JSON output",
            "FACT adopted spec: this manifest fingerprints + handler_registrations list",
        ],
    }


def main() -> int:
    payload = build()
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"MANIFEST_PATH={OUT}")
    print(f"ACCEPTANCE_ACTIONS={payload['acceptance']['action_count']}")
    print(f"IPC_ACTIONS={payload['userbot_ipc']['action_count']}")
    cross = payload["crosswalk"]
    if cross["acceptance_missing_ipc_allowlist"]:
        print("ACCEPTANCE_NOT_ALLOWLISTED_IN_IPC", cross, file=sys.stderr)
        return 2
    return 0


if __name__ == "__main__":
    raise SystemExit(main())