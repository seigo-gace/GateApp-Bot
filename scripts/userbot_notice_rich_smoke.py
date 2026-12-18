"""Current Rich notice private-only smoke, reusing the existing synthetic media fixtures.

No public publication, no arbitrary callback, no account/session changes. A
non-fixture draft is not edited, discarded or overwritten.
"""
import asyncio
import re

TEST_TITLE = "【検証】告知プレビュー（未投稿）"
FOOTER = [["投稿する", "キャンセル", "下書き保存"]]
FIELDS = frozenset(("title","body","date","deadline","joinmenu","media","link"))
FIELD_RE = re.compile(r"post:announce:(title|body|date|deadline|joinmenu|media|link):([1-9][0-9]*)")

def rows(msg):
    return [[b.text for b in row] for row in (getattr(msg,"buttons",None) or [])]

def walk(value):
    yield value
    if isinstance(value,dict):
        for v in value.values():
            yield from walk(v)
    elif isinstance(value,(list,tuple)):
        for v in value:
            yield from walk(v)

def raw(msg):
    return msg.to_dict() if callable(getattr(msg,"to_dict",None)) else {}

def text_parts(msg):
    return [getattr(msg,"raw_text","") or ""]+[v for v in walk(raw(msg)) if isinstance(v,str)]

def has_text(msg,text):
    return any(text in v for v in text_parts(msg))

def fields(msg):
    result={}
    for v in walk(raw(msg)):
        if isinstance(v,bytes):
            try:v=v.decode("ascii")
            except UnicodeDecodeError:continue
        if not isinstance(v,str):continue
        m=FIELD_RE.fullmatch(v)
        if m:
            k=m.group(1)
            if k in result and result[k]!=v:
                raise RuntimeError("NOTICE_RICH_ACTION_CONFLICT")
            result[k]=v
    return result

def fixture_preview(msg):
    return rows(msg)==FOOTER and has_text(msg,TEST_TITLE)

def verify_preview(msg):
    if not fixture_preview(msg):
        raise RuntimeError("NOTICE_FIXTURE_PREVIEW_MISSING")
    actions=fields(msg)
    if set(actions)!=FIELDS:
        raise RuntimeError("NOTICE_RICH_ACTIONS_NOT_OBSERVED")
    if len({v.rsplit(":",1)[1] for v in actions.values()})!=1:
        raise RuntimeError("NOTICE_RICH_REVISION_MISMATCH")
    return actions

def media_seen(msg,kind):
    for v in walk(raw(msg)):
        if isinstance(v,dict):
            name=str(v.get("_","")).lower()
            if kind=="photo" and name in ("photo","pageblockphoto","richmessageblockphoto"):
                return True
            if kind=="video" and (name in ("pageblockvideo","richmessageblockvideo") or
                (name=="document" and str(v.get("mime_type","")).startswith("video/"))):
                return True
    return False

async def run(client,photo_factory,video_factory):
    from telethon import functions
    steps=[]
    phase="IDENTITY"
    current=None
    bot=await client.get_entity("GayBBS_bot")
    if not getattr(bot,"bot",False) or str(getattr(bot,"username","")).lower()!="gaybbs_bot":
        return {"action":"notice_private_smoke","status":"FAIL","error":"NOTICE_BOT_IDENTITY_INVALID","steps":steps}

    async def recent():
        return [m for m in await client.get_messages(bot,limit=20) if not m.out and m.sender_id==bot.id]
    def fingerprint(m):
        return (m.edit_date,m.raw_text,repr(raw(m)))
    async def snapshot():
        return {m.id:fingerprint(m) for m in await recent()}
    async def changed(old,predicate,code):
        for _ in range(14):
            for m in await recent():
                if old.get(m.id)!=fingerprint(m) and predicate(m):
                    return m
            await asyncio.sleep(.35)
        raise RuntimeError(code)
    async def click(m,label,predicate,code):
        old=await snapshot()
        await m.click(text=label)
        return await changed(old,predicate,code)
    async def body_action(m,field,predicate,code):
        data=verify_preview(m)[field]
        old=await snapshot()
        await client(functions.messages.GetBotCallbackAnswerRequest(peer=bot,msg_id=m.id,data=data.encode("ascii")))
        return await changed(old,predicate,code)
    def guide(m):
        return has_text(m,"1行目：タイトル") and has_text(m,"2行目：説明") and rows(m)==[["キャンセル"]]
    def menu(m):
        return any("告知/予告" in row for row in rows(m))
    async def assert_deleted(m,code):
        for _ in range(10):
            if await client.get_messages(bot,ids=m.id) is None:return
            await asyncio.sleep(.3)
        raise RuntimeError(code)
    try:
        phase="START"
        old=await snapshot()
        sent=await client.send_message(bot,"/start")
        entry=await changed(old,menu,"NOTICE_START_MENU_MISSING")
        phase="ENTER"
        # Inspect the actual button target before clicking. A disabled release
        # gate or other callback must not be treated as a successful editor.
        button=next(b for row in entry.buttons for b in row if b.text=="告知/予告")
        if getattr(button,"data",None)!=b"dm:announcement":
            raise RuntimeError("NOTICE_ENTRY_CALLBACK_NOT_ACTIVE")
        old=await snapshot()
        await button.click()
        current=await changed(old,lambda m:guide(m) or rows(m)==FOOTER or
                              has_text(m,"タイトルを入力してください。"),
                              "NOTICE_ENTRY_SCREEN_MISSING")
        if guide(current):
            phase="INITIAL"
            old=await snapshot()
            sent=await client.send_message(bot,TEST_TITLE+"\n現行Richプレビュー検証。公開しません。")
            current=await changed(old,fixture_preview,"NOTICE_INITIAL_PREVIEW_MISSING")
            await assert_deleted(sent,"NOTICE_INPUT_NOT_DELETED")
            steps.append("initial_input_deleted")
        elif not fixture_preview(current):
            raise RuntimeError("NOTICE_NONFIXTURE_DRAFT_PRESERVED")
        else:
            steps.append("existing_fixture_resumed")
        phase="RICH"
        verify_preview(current)
        steps.append("three_footer_seven_real_body_actions")
        phase="TITLE"
        current=await body_action(current,"title",lambda m:has_text(m,"タイトルを入力してください。"),"NOTICE_TITLE_GUIDE_MISSING")
        # Explicit re-entry must retain the field rather than showing initial guide.
        old=await snapshot()
        await client.send_message(bot,"/start")
        entry=await changed(old,menu,"NOTICE_REENTRY_MENU_MISSING")
        current=await click(entry,"告知/予告",lambda m:has_text(m,"タイトルを入力してください。"),"NOTICE_REENTRY_FIELD_MISMATCH")
        old=await snapshot()
        sent=await client.send_message(bot,TEST_TITLE)
        current=await changed(old,fixture_preview,"NOTICE_TITLE_PREVIEW_MISSING")
        await assert_deleted(sent,"NOTICE_TITLE_INPUT_NOT_DELETED")
        verify_preview(current)
        steps.append("exact_title_field_reentry_and_input_deleted")
        phase="JOIN"
        current=await body_action(current,"joinmenu",lambda m:all(any(x in r for r in rows(m)) for x in ("自由参加","承認制","設定を解除")),"NOTICE_JOIN_CHOICES_MISSING")
        current=await click(current,"自由参加",lambda m:fixture_preview(m) and has_text(m,"参加方法：自由参加"),"NOTICE_FREE_JOIN_MISSING")
        current=await body_action(current,"joinmenu",lambda m:any("設定を解除" in r for r in rows(m)),"NOTICE_JOIN_RESET_MISSING")
        current=await click(current,"設定を解除",lambda m:fixture_preview(m) and has_text(m,"参加方法：未登録"),"NOTICE_UNSET_JOIN_MISSING")
        steps.append("participation_select_reset")
        phase="PHOTO"
        old=await snapshot()
        sent=await client.send_file(bot,photo_factory(),force_document=False)
        current=await changed(old,lambda m:fixture_preview(m) and media_seen(m,"photo"),"NOTICE_RICH_PHOTO_NOT_OBSERVED")
        await assert_deleted(sent,"NOTICE_PHOTO_INPUT_NOT_DELETED")
        steps.append("rich_photo_and_input_deleted")
        phase="VIDEO"
        from telethon.tl.types import DocumentAttributeVideo
        old=await snapshot()
        sent=await client.send_file(bot,video_factory(),force_document=False,supports_streaming=True,
             attributes=[DocumentAttributeVideo(duration=1,w=64,h=64,supports_streaming=True)])
        current=await changed(old,lambda m:fixture_preview(m) and media_seen(m,"photo") and media_seen(m,"video"),"NOTICE_RICH_VIDEO_NOT_OBSERVED")
        await assert_deleted(sent,"NOTICE_VIDEO_INPUT_NOT_DELETED")
        steps.append("rich_photo_video_and_input_deleted")
        phase="CANCEL"
        current=await click(current,"キャンセル",menu,"NOTICE_CANCEL_MENU_MISSING")
        steps.append("cancel_menu_restored")
        return {"action":"notice_private_smoke","status":"PASS","steps":steps,"published":False}
    except Exception as exc:
        code=str(exc)
        if not re.fullmatch(r"NOTICE_[A-Z0-9_]{1,80}",code):code="NOTICE_TEST_FAILED_"+phase
        return {"action":"notice_private_smoke","status":"FAIL","error":code,"phase":phase,"steps":steps,
                "rich_fields_observed":sorted(fields(current)) if current is not None else [],
                "footer_observed":rows(current)==FOOTER if current is not None else False}
