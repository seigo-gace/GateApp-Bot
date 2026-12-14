#!/usr/bin/env python3
"""Bounded real Telegram read-only-feature navigation using the existing test account.
No public posts, account changes, payments, or session access. Search criteria
are private test state. Never return message bodies, IDs, or opaque links."""
from __future__ import annotations
import asyncio
from typing import Any
from userbot_room_smoke import EXPECTED_MENU, rows, wait_for_screen

async def run(client: Any) -> dict[str, Any]:
    steps=[]
    stage="TARGET"
    try:
        bot=await client.get_entity("GayBBS_bot")
        if not bot.bot: raise RuntimeError("TARGET")
        latest=await client.get_messages(bot,limit=1)
        before=latest[0].id if latest else 0
        await client.send_message(bot,"/start")
        stage="MENU"
        screen=await wait_for_screen(client,bot,None,before,lambda m:rows(m)==EXPECTED_MENU,stage)
        origin=screen.id
        steps.append("menu_latest_layout")
        async def click(label,predicate,code):
            nonlocal screen,stage
            stage=code
            await screen.click(text=label)
            screen=await wait_for_screen(client,bot,origin,before,predicate,code)
            if screen.id!=origin:raise RuntimeError("SCREEN_REPLACED")
            steps.append(code)
        def has(m,label):return any(label==b for row in rows(m) for b in row)
        def labels(m):return [b for row in rows(m) for b in row]
        await click("検索/フィルター",lambda m:has(m,"🎛 詳細フィルター") and [len(r) for r in rows(m)]==[2,2,2,1],"search_home_layout")
        await click("条件クリア",lambda m:has(m,"🎛 詳細フィルター") and "キーワード：指定なし" in (m.raw_text or "") and has(m,"✅ プロフ"),"clear_test_filters")
        await click("🎛 詳細フィルター",lambda m:has(m,"髪型") and [len(r) for r in rows(m)]==[3,3,2,2],"filter_layout")
        await click("髪型",lambda m:has(m,"▫️ 短髪"),"hair_open")
        await click("▫️ 短髪",lambda m:has(m,"✅ 短髪") and "髪型：短髪" in (m.raw_text or ""),"hair_selected")
        await click("✅ 短髪",lambda m:has(m,"▫️ 短髪") and "髪型：指定なし" in (m.raw_text or ""),"hair_deselected")
        await click("↩ 戻る",lambda m:has(m,"髪型") and [len(r) for r in rows(m)]==[3,3,2,2],"back_filter_layout")
        await click("↩ 戻る",lambda m:has(m,"🔍 キーワード検索") and [len(r) for r in rows(m)]==[2,2,2,1],"back_home_layout")
        await click("🔍 キーワード検索",lambda m:"80文字以内" in (m.raw_text or "") and has(m,"↩ 戻る"),"keyword_input_screen")
        stage="keyword_input"
        sent=await client.send_message(bot,"E2E-検証用")
        screen=await wait_for_screen(client,bot,origin,before,lambda m:has(m,"🎛 詳細フィルター") and "キーワード：E2E-検証用" in (m.raw_text or ""),stage)
        if screen.id!=origin:raise RuntimeError("SCREEN_REPLACED")
        steps.append(stage)
        stage="input_deleted"
        if await client.get_messages(bot,ids=sent.id) is not None:raise RuntimeError(stage)
        steps.append(stage)
        await click("条件クリア",lambda m:"キーワード：指定なし" in (m.raw_text or "") and has(m,"🎛 詳細フィルター"),"clear_test_input")
        await click("↩ 戻る",lambda m:rows(m)==EXPECTED_MENU,"back_latest_posting_menu")
        return {"status":"PASS","steps":steps,"no_public_post":True}
    except Exception:
        return {"status":"FAIL","steps":steps,"error":"GAYBBS_SEARCH_"+stage.upper()}
