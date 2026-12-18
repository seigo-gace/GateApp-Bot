#!/usr/bin/env python3
"""Owner-only Unix socket for bounded tests THROUGH the resident Telegram client.

No auth state mutation, second session owner, logout, arbitrary code execution,
or generic Telegram API proxy. Socket is not exposed to the network.
"""
from __future__ import annotations

import asyncio
import hashlib
import json
import os
import pathlib
import re
import socket
import struct
from typing import Any

from userbot_session import SECRETS
from userbot_gaybbs_navigation_smoke import TAG_CASES, CHOICE_CASES, HELP_OPEN_CASES, SEARCH_CHOICE_CASES, SEARCH_TAG_CASES
from userbot_room_smoke import resolve_posting_menu_after_start
from userbot_gaybbs_public_acceptance import PUBLIC_CASES

SOCKET_PATH = SECRETS / "userbot_verify.sock"
MAX_REQUEST_BYTES = 2048
MAX_RESPONSE_BYTES = 8192
_ACCOUNT_SALT = os.urandom(32)
REQUEST_ID = re.compile(r"^[a-zA-Z0-9_-]{1,64}$")
ACTIONS = frozenset({"creator_navigation_smoke", "health", "bot_start_menu", "help_button_burst_smoke", "profile_button_smoke", "link_button_smoke", "link_registration_smoke", "link_inline_query_smoke", "link_send_saved_smoke", "link_photo_caption_smoke", "link_video_caption_smoke", "link_rich_flow_smoke", "room_private_smoke", "gaybbs_search_navigation_smoke", "gaybbs_help_navigation_smoke", "gaybbs_profile_navigation_smoke", "gaybbs_utilities_navigation_smoke", "gaybbs_notice_private_smoke", "gaybbs_recruit_navigation_smoke", "gaybbs_profile_fixture_smoke", "gaybbs_report43_smoke", "room_public_readback", "room_public_post_smoke", "profile_topics_readback", "profile_topics_by_id", "bug_report_inbox_provision", "bug_report_inbox_recent", "bug_report_delivery_smoke", "topic_entry_audit", "video_sale_readback", "video_sale_payment_form", "tumblr_gate_entry_smoke", "tumblr_winner_dm_smoke", "spoiler_ui_acceptance", "spoiler_expiry_begin", "spoiler_expiry_observe"})
ACTIONS = ACTIONS | frozenset("gaybbs_"+case+"_smoke" for case in TAG_CASES|CHOICE_CASES|HELP_OPEN_CASES|SEARCH_CHOICE_CASES|SEARCH_TAG_CASES) | frozenset("gaybbs_public_"+case+"_smoke" for case in PUBLIC_CASES) | frozenset("gaybbs_existing_"+case+"_smoke" for case in ("room","link_text","link_photo","link_video","link_rich","bug_report"))
# Project-approved groups only; never turn this into an arbitrary chat reader.
ROOM_READ_CHATS = frozenset({-1003847210571, -1002373696859, -1003770334893})
EXPECTED_MENU = [
    ["相手募集", "募集+Room", "告知/予告"],
    ["プロフ作成", "クリエーター投稿"],
    ["🔗ボタン作成", "検索/フィルター"],
    ["雑談", "紹介/招待", "操作説明"],
    ["🐞 不具合を報告"],
]


async def process_request(client: Any, request: Any) -> dict[str, Any]:
    if not isinstance(request, dict):
        raise ValueError("REQUEST_SHAPE_INVALID")
    action = request.get("action")
    expected = ({"request_id", "action", "chat_id", "message_id"}
                if action == "room_public_readback" else
                {"request_id", "action", "topic_ids"}
                if action == "profile_topics_by_id" else
                {"request_id", "action", "chat_id", "page"}
                if action == "topic_entry_audit" else
                {"request_id", "action", "chat_id", "thread_id", "message_ids"}
                if action in ("video_sale_readback","video_sale_payment_form") else
                {"request_id", "action", "code"}
                if action in ("link_inline_query_smoke","link_send_saved_smoke") else {"request_id", "action"})
    if set(request) != expected:
        raise ValueError("REQUEST_SHAPE_INVALID")
    request_id = request["request_id"]
    if not isinstance(request_id, str) or not REQUEST_ID.fullmatch(request_id):
        raise ValueError("REQUEST_ID_INVALID")
    if action not in ACTIONS:
        raise ValueError("ACTION_NOT_ALLOWLISTED")
    if not await client.is_user_authorized():
        raise RuntimeError("RESIDENT_USERBOT_NOT_AUTHORIZED")
    if action == "creator_navigation_smoke":
        from userbot_creator_navigation_smoke import run
        return {"request_id":request_id,"action":action,**await run(client)}
    if action == "health":
        me = await client.get_me()
        if me is None or getattr(me, "bot", False) or type(me.id) is not int or me.id <= 0:
            raise RuntimeError("USERBOT_ACCOUNT_ID_UNAVAILABLE")
        fingerprint = hashlib.sha256(_ACCOUNT_SALT + str(me.id).encode("ascii")).hexdigest()[:16]
        return {"request_id": request_id, "action": action, "authorized": True,
                "connected": bool(client.is_connected()), "status": "PASS",
                "account_fingerprint": fingerprint,
                "gaybbs_acceptance_protocol": 1,
                "gaybbs_action_count": sum(a.startswith("gaybbs_") for a in ACTIONS)}
    if action in ("spoiler_ui_acceptance", "spoiler_expiry_begin", "spoiler_expiry_observe"):
        from userbot_spoiler_acceptance import run
        return {"request_id": request_id, "action": action, **await run(client, action)}
    if action in ("tumblr_gate_entry_smoke","tumblr_winner_dm_smoke"):
        from userbot_tumblr_campaign_smoke import run
        return {"request_id":request_id,"action":action,**await run(client,action)}
    if action == "video_sale_payment_form":
        # Read-only payment offer. Never submit payments.sendStarsForm.
        from telethon import functions, types
        verification = await process_request(client, {**request, "action": "video_sale_readback"})
        if (verification.get("status") != "PASS" or
                verification.get("paid_media_native") is not True or
                verification.get("preview_for_reader") is not True):
            raise RuntimeError("VIDEO_SALE_LOCK_NOT_VERIFIED")
        chat_id = request["chat_id"]
        paid_message_id = request["message_ids"][2]
        peer = await client.get_input_entity(chat_id)
        form = await client(functions.payments.GetPaymentFormRequest(
            invoice=types.InputInvoiceMessage(peer=peer,msg_id=paid_message_id)))
        invoice = getattr(form, "invoice", None)
        prices = getattr(invoice, "prices", None)
        charge = (sum(p.amount for p in prices) if isinstance(prices, list) and
                  all(type(p.amount) is int for p in prices) else None)
        return {"request_id":request_id,"action":action,"status":"PASS",
                "form_type":type(form).__name__[:64],
                "stars_purchase_form":type(form).__name__=="PaymentFormStars",
                "currency_xtr":getattr(invoice,"currency",None)=="XTR",
                "quote_matches_media":charge == verification.get("paid_stars"),
                "not_purchased":True}
    if action == "video_sale_readback":
        # One read-only video-sale product in the already joined forum only.
        chat_id, thread_id, ids = (
            request["chat_id"], request["thread_id"], request["message_ids"])
        if chat_id != -1002373696859 or type(thread_id) is not int or not 1 <= thread_id <= 2147483647:
            raise ValueError("VIDEO_SALE_READ_TARGET_INVALID")
        if (type(ids) is not list or len(ids) != 3
                or any(type(v) is not int or not 1 <= v <= 2147483647 for v in ids)
                or len(set(ids)) != 3):
            raise ValueError("VIDEO_SALE_MESSAGE_IDS_INVALID")
        bot = await client.get_entity("CreateVdobot")
        if getattr(bot, "bot", False) is not True or type(bot.id) is not int:
            raise RuntimeError("VIDEO_SALE_BOT_IDENTITY_INVALID")
        try:
            messages = await client.get_messages(chat_id, ids=ids)
        except ValueError:
            dialogs = await client.get_dialogs(limit=500)
            existing = next((d.entity for d in dialogs if d.id == chat_id), None)
            if existing is None:
                raise RuntimeError("VIDEO_SALE_GROUP_NOT_JOINED")
            messages = await client.get_messages(existing, ids=ids)
        if (not isinstance(messages, list) or len(messages) != 3
                or any(m is None or m.id != ids[i] or m.sender_id != bot.id
                       for i, m in enumerate(messages))):
            raise RuntimeError("VIDEO_SALE_MESSAGES_NOT_VERIFIED")
        def topic_matches(m):
            reply = getattr(m, "reply_to", None)
            return (getattr(reply, "reply_to_top_id", None) == thread_id or
                    getattr(reply, "reply_to_msg_id", None) == thread_id)
        free = messages[:2]
        grouped = (isinstance(getattr(free[0], "grouped_id", None), int)
                   and free[0].grouped_id > 0
                   and free[0].grouped_id == free[1].grouped_id)
        paid_media = getattr(messages[2], "media", None)
        paid_type = type(paid_media).__name__
        native_paid = paid_type == "MessageMediaPaidMedia"
        stars = getattr(paid_media, "stars_amount", None) if native_paid else None
        extended = getattr(paid_media, "extended_media", None) if native_paid else None
        preview = (all(type(item).__name__ == "MessageExtendedMediaPreview" for item in extended)
                   if isinstance(extended, (list, tuple)) and extended else None)
        return {"request_id": request_id, "action": action, "status": "PASS",
                "all_from_creator_bot": True,
                "free_album_grouped": grouped,
                "paid_media_native": native_paid,
                "paid_stars": stars if type(stars) is int and 1 <= stars <= 25000 else None,
                "target_topic_confirmed": all(topic_matches(m) for m in messages),
                "paid_media_type": paid_type[:64], "preview_for_reader": preview}
    if action == "topic_entry_audit":
        from userbot_topic_entry_audit import audit
        return {"request_id": request_id,
                **await audit(client, request["chat_id"], request["page"])}
    if action == "bug_report_inbox_provision":
        # Provision the Bot API inbox without exposing the Userbot account ID.
        me = await client.get_me()
        if me is None or getattr(me, "bot", False) or not isinstance(me.id, int):
            raise RuntimeError("USERBOT_ACCOUNT_ID_UNAVAILABLE")
        target = SECRETS / "bug_report_userbot_account.txt"
        if target.is_symlink():
            raise RuntimeError("USERBOT_REPORT_TARGET_UNSAFE")
        if target.exists():
            if not target.is_file() or target.stat().st_mode & 0o077:
                raise RuntimeError("USERBOT_REPORT_TARGET_UNSAFE")
            current = target.read_text(encoding="ascii").strip()
            if current != str(me.id):
                raise RuntimeError("USERBOT_REPORT_IDENTITY_CONFLICT")
            return {"request_id": request_id, "action": action, "status": "PASS",
                    "provisioned": True, "identity_unchanged": True}
        # Exclusive create, owner-only mode; no session or credential modifications.
        descriptor = os.open(target, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600)
        try:
            with os.fdopen(descriptor, "w", encoding="ascii") as outfile:
                outfile.write(str(me.id) + "\n")
                outfile.flush()
                os.fsync(outfile.fileno())
        except Exception:
            target.unlink(missing_ok=True)
            raise
        return {"request_id": request_id, "action": action, "status": "PASS",
                "provisioned": True, "identity_unchanged": True}
    if action == "bug_report_inbox_recent":
        bot = await client.get_entity("GayBBS_bot")
        if not getattr(bot, "bot", False):
            raise RuntimeError("TARGET_NOT_BOT")
        import re
        from datetime import timezone

        rows = []
        for message in await client.get_messages(bot, limit=200):
            if message.out:
                continue
            text = message.raw_text or ""
            if "報告ID:" not in text or "報告内容:" not in text:
                continue
            match = re.search(r"報告ID:\s*([1-9][0-9]*)", text)
            if not match:
                continue
            when = message.date
            if when and when.tzinfo is None:
                when = when.replace(tzinfo=timezone.utc)
            rows.append({
                "report_id": match.group(1),
                "message_id": message.id,
                "at": when.isoformat() if when else None,
                "preview": text.split("報告内容:", 1)[-1].strip()[:160],
            })
        return {
            "request_id": request_id, "action": action, "status": "PASS",
            "count": len(rows), "recent": rows[:15],
        }
    if action == "profile_topics_by_id":
        # Compare exact DB-verified topic IDs with Telegram's existing forum API.
        # This Telethon runtime does not expose GetForumTopicsByIDRequest.
        ids = request["topic_ids"]
        if (type(ids) is not list or len(ids) != 3
                or any(type(v) is not int or not 1 <= v <= 2147483647 for v in ids)):
            raise ValueError("PROFILE_TOPIC_IDS_INVALID")
        from telethon import functions
        dialogs = await client.get_dialogs(limit=500)
        boards = (
            ("area_bbs", -1003847210571),
            ("video_chat", -1002373696859),
            ("gay_board", -1003770334893),
        )
        results = []
        for (board, chat_id), topic_id in zip(boards, ids):
            entity = next((d.entity for d in dialogs if d.id == chat_id), None)
            if entity is None:
                raise RuntimeError("PROFILE_READ_GROUP_NOT_IN_EXISTING_DIALOGS")
            offset_date, offset_id, offset_topic = 0, 0, 0
            seen_offsets = set()
            found = False
            for page_no in range(20):
                forum = await client(functions.messages.GetForumTopicsRequest(
                    peer=entity, q="", offset_date=offset_date,
                    offset_id=offset_id, offset_topic=offset_topic, limit=100))
                topics = list(getattr(forum, "topics", []))
                exact = [t for t in topics if type(t.id) is int and t.id == topic_id]
                if exact:
                    found = len(exact) == 1 and "プロフ" in getattr(exact[0], "title", "")
                    break
                if not topics or len(topics) < 100:
                    break
                last = topics[-1]
                new_offset = (
                    getattr(last, "date", None),
                    getattr(last, "top_message", None),
                    getattr(last, "id", None),
                )
                if (new_offset[0] is None or type(new_offset[1]) is not int
                        or type(new_offset[2]) is not int
                        or new_offset in seen_offsets):
                    raise RuntimeError("PROFILE_TOPIC_SCAN_CURSOR_INVALID")
                seen_offsets.add(new_offset)
                offset_date, offset_id, offset_topic = new_offset
            else:
                raise RuntimeError("PROFILE_TOPIC_SCAN_LIMIT_REACHED")
            results.append({"board": board, "found": found})
        return {"request_id": request_id, "action": action, "status": "PASS",
                "topics": results}
    if action == "profile_topics_readback":
        # Telegram's USER API returns real forum topic IDs, not t.me/c message
        # suffixes. Only inspect the three already-approved boards, read-only.
        from telethon import functions
        dialogs = await client.get_dialogs(limit=500)
        targets = (
            ("area_bbs", -1003847210571),
            ("video_chat", -1002373696859),
            ("gay_board", -1003770334893),
        )
        results = []
        for board, chat_id in targets:
            entity = next((d.entity for d in dialogs if d.id == chat_id), None)
            if entity is None:
                raise RuntimeError("PROFILE_READ_GROUP_NOT_IN_EXISTING_DIALOGS")
            forum = await client(functions.messages.GetForumTopicsRequest(
                peer=entity, q="みんなのプロフ",
                offset_date=0, offset_id=0, offset_topic=0, limit=100))
            matches = [t for t in forum.topics
                       if "みんなのプロフ" in getattr(t, "title", "")]
            if len(matches) > 1:
                raise RuntimeError("PROFILE_READ_MULTIPLE_TOPICS")
            results.append({"board": board, "chat_id": chat_id,
                            "thread_id": int(matches[0].id) if matches else None,
                            "found": len(matches) == 1})
        return {"request_id": request_id, "action": action, "status": "PASS",
                "topics": results}
    if action == "bug_report_delivery_smoke":
        # Exercise the actual no-command DM button and same Userbot account inbox.
        bot = await client.get_entity("GayBBS_bot")
        if not bot.bot:
            raise RuntimeError("TARGET_NOT_BOT")
        dialogs = await client.get_messages(bot, limit=80)
        menu = next((message for message in dialogs
                     if not message.out and any(
                         getattr(button, "text", "") == "🐞 不具合を報告"
                         for row in (message.buttons or []) for button in row)), None)
        if menu is None:
            raise RuntimeError("USERBOT_BUG_REPORT_MENU_NOT_VISIBLE")
        from datetime import datetime, timezone, timedelta
        clicked_at = datetime.now(timezone.utc)
        await menu.click(text="🐞 不具合を報告")
        for _ in range(12):
            recent = await client.get_messages(bot, limit=80)
            prompts = [m for m in recent
                       if not m.out and "下の入力欄" in (m.raw_text or "")
                       and (m.edit_date or m.date) is not None
                       and (m.edit_date or m.date) >= clicked_at - timedelta(seconds=2)]
            if prompts:
                prompt = max(prompts, key=lambda m: m.id)
                if prompt.id != menu.id:
                    old_menu = await client.get_messages(bot, ids=menu.id)
                    if old_menu is not None:
                        raise RuntimeError("USERBOT_BUG_REPORT_STALE_MENU_REMAINS")
                break
            await asyncio.sleep(1)
        else:
            raise RuntimeError("USERBOT_BUG_REPORT_SCREEN_NOT_OPENED")
        marker = "Userbot配送接続テスト_" + request_id
        original = await client.send_message(bot, marker)
        confirmation = False
        delivered_to_userbot = False
        input_removed = False
        for _ in range(40):
            messages = await client.get_messages(bot, limit=80)
            for message in messages:
                if message.out or marker not in (message.raw_text or ""):
                    continue
                body = message.raw_text or ""
                if "不具合報告を受け付けました" in body:
                    confirmation = True
                if "報告ID:" in body and "報告内容:" in body:
                    delivered_to_userbot = True
            if confirmation and delivered_to_userbot:
                input_removed = await client.get_messages(bot, ids=original.id) is None
                if input_removed:
                    return {"request_id": request_id, "action": action,
                            "status": "PASS", "userbot_inbox_received": True,
                            "receipt_visible": True, "input_deleted": True}
            await asyncio.sleep(2)
        raise RuntimeError("USERBOT_REPORT_E2E_INCOMPLETE")
    if action == "link_inline_query_smoke":
        code = request["code"]
        if (not isinstance(code, str)
                or not re.fullmatch(r"[A-Za-z0-9_-]{24}", code)):
            raise ValueError("LINK_CODE_INVALID")
        bot = await client.get_entity("GayBBS_bot")
        if not getattr(bot, "bot", False):
            raise RuntimeError("LINK_INLINE_BOT_INVALID")
        results = await client.inline_query(bot, code)
        if len(results) != 1:
            raise RuntimeError("LINK_INLINE_RESULT_NOT_FOUND")
        return {"request_id": request_id, "action": action, "status": "PASS",
                "inline_result_found": True}
    if action == "link_video_caption_smoke":
        from userbot_link_video_caption_smoke import run
        return {"request_id":request_id,**await run(client)}
    if action == "link_photo_caption_smoke":
        from userbot_link_photo_caption_smoke import run
        return {"request_id":request_id,**await run(client)}
    if action == "link_send_saved_smoke":
        from userbot_link_saved_message_smoke import run
        return {"request_id":request_id,**await run(client,request["code"])}
    if action == "link_rich_flow_smoke":
        from userbot_link_rich_flow_smoke import run
        return {"request_id":request_id, **await run(client)}
    if action == "link_registration_smoke":
        from userbot_link_flow_smoke import run
        return {"request_id": request_id, **await run(client)}
    if action in {"gaybbs_existing_"+case+"_smoke" for case in ("room","link_text","link_photo","link_video","link_rich","bug_report")}:
        from userbot_gaybbs_navigation_smoke import assert_test_account
        await assert_test_account(client)
        original={"room":"room_private_smoke","link_text":"link_registration_smoke",
                  "link_photo":"link_photo_caption_smoke","link_video":"link_video_caption_smoke",
                  "link_rich":"link_rich_flow_smoke","bug_report":"bug_report_delivery_smoke"}[action.removeprefix("gaybbs_existing_").removesuffix("_smoke")]
        # Existing, independently bounded action; no untrusted method or args.
        result=await process_request(client,{"request_id":request_id,"action":original})
        return {**result,"request_id":request_id,"action":action}
    if action.startswith("gaybbs_public_") and action.removeprefix("gaybbs_public_").removesuffix("_smoke") in PUBLIC_CASES:
        from userbot_gaybbs_public_acceptance import run
        return {"request_id":request_id,"action":action,**await run(client,action.removeprefix("gaybbs_public_").removesuffix("_smoke"))}
    if action in {"gaybbs_recruit_navigation_smoke","gaybbs_profile_fixture_smoke","gaybbs_report43_smoke"} or action.removeprefix("gaybbs_").removesuffix("_smoke") in TAG_CASES|CHOICE_CASES|HELP_OPEN_CASES|SEARCH_CHOICE_CASES|SEARCH_TAG_CASES:
        from userbot_gaybbs_navigation_smoke import run
        case={"gaybbs_recruit_navigation_smoke":"recruit","gaybbs_profile_fixture_smoke":"profile_fixture"}.get(action,action.removeprefix("gaybbs_").removesuffix("_smoke"))
        return {"request_id": request_id, "action": action, **await run(client,case)}
    if action in {"gaybbs_search_navigation_smoke", "gaybbs_help_navigation_smoke", "gaybbs_profile_navigation_smoke", "gaybbs_utilities_navigation_smoke"}:
        from userbot_gaybbs_navigation_smoke import run
        case = {"gaybbs_search_navigation_smoke":"search","gaybbs_help_navigation_smoke":"help",
                "gaybbs_profile_navigation_smoke":"profile","gaybbs_utilities_navigation_smoke":"utilities"}[action]
        return {"request_id": request_id, "action": action, **await run(client,case)}
    if action == "gaybbs_notice_private_smoke":
        from userbot_gaybbs_navigation_smoke import assert_test_account
        await assert_test_account(client)
        import io, base64
        from userbot_notice_rich_smoke import run
        from userbot_link_photo_caption_smoke import png
        from userbot_link_video_caption_smoke import VIDEO_BASE64
        def photo():
            f=io.BytesIO(png());f.name="notice-test.png";return f
        def video():
            f=io.BytesIO(base64.b64decode(VIDEO_BASE64));f.name="notice-test.mp4";return f
        result=await run(client,photo,video)
        return {**result,"request_id":request_id,"action":action}
    if action == "room_private_smoke":
        from userbot_room_smoke import run
        return {"request_id": request_id, **await run(client)}
    if action == "room_public_post_smoke":
        from userbot_room_public_smoke import run
        return {"request_id": request_id, **await run(client)}
    if action == "room_public_readback":
        chat_id, message_id = request["chat_id"], request["message_id"]
        if type(chat_id) is not int or chat_id not in ROOM_READ_CHATS:
            raise ValueError("ROOM_READ_CHAT_NOT_ALLOWLISTED")
        if type(message_id) is not int or not 1 <= message_id <= 2147483647:
            raise ValueError("ROOM_READ_MESSAGE_ID_INVALID")
        bot = await client.get_entity("GayBBS_bot")
        if not bot.bot:
            raise RuntimeError("TARGET_NOT_BOT")
        try:
            message = await client.get_messages(chat_id, ids=message_id)
        except ValueError:
            # The resident may be a joined member with a cold entity cache.
            # Resolve only from existing dialogs; NEVER join/invite/authenticate.
            dialogs = await client.get_dialogs(limit=500)
            existing = next((d.entity for d in dialogs if d.id == chat_id), None)
            if existing is None:
                raise RuntimeError("ROOM_READ_GROUP_NOT_IN_EXISTING_DIALOGS") from None
            message = await client.get_messages(existing, ids=message_id)
        if message is None or message.id != message_id:
            raise RuntimeError("ROOM_PUBLIC_MESSAGE_NOT_VISIBLE")
        if message.sender_id != bot.id:
            raise RuntimeError("ROOM_PUBLIC_MESSAGE_OWNER_MISMATCH")
        # Return classification only, never text/URL/identifiers or Telegram user data.
        status_lines = [line for line in (message.raw_text or "").splitlines()
                        if line.startswith("状態：")]
        marker = "unknown"
        if len(status_lines) == 1:
            last = status_lines[0]
            if "✅ 終了" in last:
                marker = "finished"
            elif "🔴 LIVE中" in last:
                marker = "live"
            elif "📅 予告中" in last:
                marker = "scheduled"
            elif "🚫 中止" in last:
                marker = "cancelled"
        has_join = any("参加" in getattr(button, "text", "")
                       for row in (message.buttons or []) for button in row)
        return {"request_id": request_id, "action": action, "status": "PASS",
                "marker": marker, "has_join_button": bool(has_join),
                "is_owned_bot_message": True}
    bot = await client.get_entity("GayBBS_bot")
    if not bot.bot:
        raise RuntimeError("TARGET_NOT_BOT")
    from datetime import datetime, timezone, timedelta

    before = await client.get_messages(bot, limit=1)
    cursor = before[0].id if before else 0
    clicked_at = datetime.now(timezone.utc)
    await client.send_message(bot, "/start")
    for _ in range(25):
        latest = await resolve_posting_menu_after_start(client, bot, cursor, clicked_at)
        if latest:
            labels = [[b.text for b in row] for row in latest.buttons]
            if action == "help_button_burst_smoke":
                # Fixed, private, read-only help navigation. Never publish,
                # change a profile, submit an application or open another session.
                from time import monotonic
                if labels != EXPECTED_MENU:
                    raise RuntimeError("HELP_BURST_MENU_INVALID")
                started = monotonic()
                results = await asyncio.gather(
                    *(latest.click(text="操作説明") for _ in range(5)),
                    return_exceptions=True)
                rejected = [r for r in results if isinstance(r, BaseException)]
                if any(type(r).__name__ not in {"DataInvalidError", "MessageIdInvalidError"}
                       for r in rejected) or len(rejected) == 5:
                    raise RuntimeError("HELP_BURST_CALLBACK_FAILED")
                for _ in range(24):
                    recent = await client.get_messages(bot, limit=20)
                    help_screens = [m for m in recent if not m.out and m.id >= latest.id
                                    and "知りたい機能を選択してください。" in (m.raw_text or "")]
                    if help_screens:
                        if len(help_screens) != 1 or help_screens[0].id != latest.id:
                            raise RuntimeError("HELP_BURST_SCREEN_DUPLICATED")
                        return {"request_id": request_id, "action": action, "status": "PASS",
                                "presses": 5, "accepted_callbacks": 5-len(rejected),
                                "stale_rejections": len(rejected), "same_screen": True,
                                "screen_count": 1, "elapsed_ms": round((monotonic()-started)*1000)}
                    await asyncio.sleep(0.5)
                raise RuntimeError("HELP_BURST_SCREEN_MISSING")
            if action == "link_button_smoke":
                # Bounded in-DM click verification. No public post, edit or session copy.
                from datetime import datetime, timezone, timedelta
                if labels != EXPECTED_MENU:
                    raise RuntimeError("LINK_MENU_LAYOUT_INVALID")
                clicked_at = datetime.now(timezone.utc)
                await latest.click(text="🔗ボタン作成")
                for _ in range(12):
                    recent = await client.get_messages(bot, limit=80)
                    for screen in recent:
                        if screen.out or "🔗ボタンを作成する上で一緒に投稿" not in (
                                screen.raw_text or ""):
                            continue
                        updated_at = screen.edit_date or screen.date
                        if updated_at and updated_at >= clicked_at - timedelta(seconds=2):
                            return {"request_id": request_id, "action": action,
                                    "status": "PASS", "link_editor_opened": True}
                    await asyncio.sleep(1)
                raise RuntimeError("LINK_BUTTON_SCREEN_NOT_OPENED")
            if action == "profile_button_smoke":
                from datetime import datetime, timezone, timedelta
                if labels != EXPECTED_MENU:
                    raise RuntimeError("PROFILE_MENU_LAYOUT_INVALID")
                clicked_at = datetime.now(timezone.utc)
                await latest.click(text="プロフ作成")
                for _ in range(12):
                    recent = await client.get_messages(bot, limit=80)
                    for screen in recent:
                        if screen.out or "プロフィール｜相手募集と共通入力" not in (screen.raw_text or ""):
                            continue
                        updated_at = screen.edit_date or screen.date
                        if updated_at and updated_at >= clicked_at - timedelta(seconds=2):
                            return {"request_id": request_id, "action": action,
                                    "status": "PASS", "profile_editor_opened": True}
                    await asyncio.sleep(1)
                raise RuntimeError("PROFILE_BUTTON_SCREEN_NOT_OPENED")
            return {
                "request_id": request_id, "action": action,
                "status": "PASS" if labels == EXPECTED_MENU else "FAIL",
                "menu_matches_contract": labels == EXPECTED_MENU,
                "row_sizes": [len(row) for row in labels],
            }
        await asyncio.sleep(1)
    raise RuntimeError("BOT_START_RESPONSE_MISSING")


def _telegram_safe_error(exc: BaseException) -> str:
    name = type(exc).__name__
    if name == "FloodWaitError":
        seconds = getattr(exc, "seconds", None)
        return f"FLOOD_WAIT_{seconds}" if isinstance(seconds, int) and seconds > 0 else "FLOOD_WAIT"
    text = str(exc)
    if text in {
        "BOT_START_RESPONSE_MISSING", "PROFILE_MENU_LAYOUT_INVALID", "LINK_MENU_LAYOUT_INVALID",
        "PROFILE_BUTTON_SCREEN_NOT_OPENED", "LINK_BUTTON_SCREEN_NOT_OPENED",
    }:
        return text
    return ""


async def serve_resident(client: Any, stop: asyncio.Event) -> None:
    if SOCKET_PATH.is_symlink():
        raise RuntimeError("USERBOT_IPC_SOCKET_SYMLINK_REFUSED")
    if SOCKET_PATH.exists():
        # A stale socket is cleaned ONLY when this resident holds the
        # exclusive userbot lock; never remove the live owner's socket.
        SOCKET_PATH.unlink()
    lock = asyncio.Lock()

    async def handle(reader: asyncio.StreamReader, writer: asyncio.StreamWriter) -> None:
        try:
            raw_socket = writer.get_extra_info("socket")
            if raw_socket is None or not hasattr(socket, "SO_PEERCRED"):
                raise PermissionError("PEER_CREDENTIALS_UNAVAILABLE")
            pid, uid, gid = struct.unpack("3i", raw_socket.getsockopt(
                socket.SOL_SOCKET, socket.SO_PEERCRED, struct.calcsize("3i")))
            if uid != os.getuid():
                raise PermissionError("PEER_UID_NOT_ALLOWED")
            data = await asyncio.wait_for(reader.readline(), timeout=5)
            if len(data) >= MAX_REQUEST_BYTES or not data.endswith(b"\n"):
                raise ValueError("REQUEST_SIZE_INVALID")
            request = json.loads(data.decode("utf-8"))
            async with lock:
                response = await asyncio.wait_for(
                    process_request(client, request),
                    timeout=180 if str(request.get("action","")).startswith("gaybbs_") else 95 if request.get("action") in {"spoiler_ui_acceptance", "spoiler_expiry_begin", "spoiler_expiry_observe"} else (95 if request.get("action") in {"gaybbs_search_navigation_smoke", "room_public_post_smoke", "bug_report_delivery_smoke", "link_registration_smoke", "link_rich_flow_smoke", "link_photo_caption_smoke", "topic_entry_audit"} else 30))
        except Exception as exc:
            # Never surface raw Telethon errors: they can include group/user IDs.
            safe_codes = {
                "REQUEST_SHAPE_INVALID", "REQUEST_ID_INVALID", "ACTION_NOT_ALLOWLISTED",
                "ROOM_READ_CHAT_NOT_ALLOWLISTED", "ROOM_READ_MESSAGE_ID_INVALID",
                "ROOM_PUBLIC_MESSAGE_NOT_VISIBLE", "ROOM_PUBLIC_MESSAGE_OWNER_MISMATCH",
                "ROOM_READ_GROUP_NOT_IN_EXISTING_DIALOGS", "RESIDENT_USERBOT_NOT_AUTHORIZED",
                "PROFILE_READ_GROUP_NOT_IN_EXISTING_DIALOGS", "PROFILE_READ_MULTIPLE_TOPICS", "PROFILE_TOPIC_IDS_INVALID", "PROFILE_TOPIC_SCAN_CURSOR_INVALID",
                "PROFILE_TOPIC_SCAN_LIMIT_REACHED",
                "TARGET_NOT_BOT", "PEER_UID_NOT_ALLOWED", "PEER_CREDENTIALS_UNAVAILABLE",
                "REQUEST_SIZE_INVALID", "USERBOT_ACCOUNT_ID_UNAVAILABLE",
                "TOPIC_AUDIT_CHAT_NOT_ALLOWED", "TOPIC_AUDIT_PAGE_INVALID",
                "TOPIC_AUDIT_GROUP_NOT_JOINED", "TOPIC_AUDIT_TOPIC_LIMIT",
                "TOPIC_AUDIT_PAGINATION_LIMIT", "TOPIC_AUDIT_PAGINATION_STALLED",
                "TOPIC_AUDIT_TARGET_BOT_INVALID",
                "VIDEO_SALE_READ_TARGET_INVALID", "VIDEO_SALE_MESSAGE_IDS_INVALID",
                "VIDEO_SALE_BOT_IDENTITY_INVALID", "VIDEO_SALE_GROUP_NOT_JOINED",
                "VIDEO_SALE_MESSAGES_NOT_VERIFIED",
                "USERBOT_REPORT_TARGET_UNSAFE", "USERBOT_REPORT_IDENTITY_CONFLICT",
                "USERBOT_BUG_REPORT_MENU_NOT_VISIBLE", "USERBOT_BUG_REPORT_SCREEN_NOT_OPENED",
                "USERBOT_REPORT_E2E_INCOMPLETE", "USERBOT_BUG_REPORT_STALE_MENU_REMAINS",
                "HELP_BURST_MENU_INVALID", "HELP_BURST_CALLBACK_FAILED",
                "HELP_BURST_SCREEN_DUPLICATED", "HELP_BURST_SCREEN_MISSING",
                "TUMBLR_TEST_MANIFEST_MISSING", "TUMBLR_TEST_MANIFEST_INVALID",
                "TUMBLR_TEST_ACCOUNT_MISMATCH", "TUMBLR_TEST_STAGE_INVALID",
                "TUMBLR_TEST_ENTRY_RECEIPT_MISSING", "TUMBLR_TEST_DM_DUPLICATE",
                "TUMBLR_TEST_DM_UNVERIFIED",
            }
            code = str(exc) if str(exc) in safe_codes else _telegram_safe_error(exc) or "INTERNAL"
            response = {"status": "FAIL", "error": code}
        try:
            encoded = (json.dumps(response, ensure_ascii=False) + "\n").encode("utf-8")
            if len(encoded) > MAX_RESPONSE_BYTES:
                encoded = b'{"status":"FAIL","error":"RESPONSE_TOO_LARGE"}\n'
            writer.write(encoded)
            await writer.drain()
        finally:
            writer.close()
            await writer.wait_closed()

    server = await asyncio.start_unix_server(handle, path=str(SOCKET_PATH))
    os.chmod(SOCKET_PATH, 0o600)
    try:
        async with server:
            await stop.wait()
    finally:
        server.close()
        await server.wait_closed()
        if SOCKET_PATH.exists() and SOCKET_PATH.is_socket():
            SOCKET_PATH.unlink()
