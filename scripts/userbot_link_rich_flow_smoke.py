"""Private-only Telegram Rich-button callback acceptance via existing resident Userbot.

This is a bounded test of the already-real @GayBBS_bot DM message. It invokes
Telegram's GetBotCallbackAnswer for a real message, never a synthetic Bot
update. It cannot publish to any group. It uses one harmless draft only.
"""
from __future__ import annotations
import asyncio
import re
from datetime import datetime, timezone, timedelta
from userbot_link_photo_caption_smoke import registered_copy_code

def is_registered_receipt(message):
    """Read the actual raw inline markup, not the SDK button projection.

    Native copy buttons can be absent from Message.buttons even when Telegram
    returned their real TL objects in reply_markup. Do not accept text alone.
    """
    markup = getattr(message, "reply_markup", None)
    labels = [str(getattr(b, "text", ""))
              for row in (getattr(markup, "rows", ()) or ())
              for b in (getattr(row, "buttons", ()) or ())]
    return ("📋 登録コードをコピー" in labels and "編集" in labels
            and "新規作成" in labels)

async def _run(client, trace):
    from telethon import functions
    bot=await client.get_entity("GayBBS_bot")
    if not getattr(bot,"bot",False):
        raise RuntimeError("LINK_RICH_BOT_INVALID")

    def labels(m):
        return [str(getattr(b,"text","")) for row in (m.buttons or []) for b in row]
    def cb_data(b):
        d=getattr(b,"data",None)
        if d is None:
            d=getattr(getattr(b,"button",None),"data",None)
        return d
    def revision(msg):
        for row in (msg.buttons or []):
            for button in row:
                value=cb_data(button) or b""
                match=re.fullmatch(
                    rb"post:link:(?:register|back|restart|change|cancel):(\d+)",
                    value)
                if match:
                    return int(match.group(1))
        raise RuntimeError("LINK_RICH_REVISION_UNAVAILABLE")

    async def latest(predicate,mark,attempts=15,min_rev=None):
        for _ in range(attempts):
            messages=await client.get_messages(bot,limit=65)
            candidates=[]
            for m in messages:
                if m.out:continue
                t=m.edit_date or m.date
                if not (t and t>=mark-timedelta(seconds=3) and predicate(m)):continue
                if min_rev is not None:
                    try: fresh_rev=revision(m)
                    except RuntimeError:continue
                    if fresh_rev<=min_rev:continue
                candidates.append(m)
            if candidates:
                return max(candidates,key=lambda m:(m.edit_date or m.date,m.id))
            await asyncio.sleep(1)
        raise RuntimeError("LINK_RICH_SCREEN_NOT_FOUND")
    async def callback(msg,payload):
        from userbot_notice_rich_smoke import walk,raw
        observed=any(v==payload or v==payload.encode("utf8") for v in walk(raw(msg)))
        if not observed:
            raise RuntimeError("LINK_RICH_CALLBACK_NOT_OBSERVED")
        result=await client(functions.messages.GetBotCallbackAnswerRequest(
            peer=bot,msg_id=msg.id,data=payload.encode("utf8")))
        return str(getattr(result,"message","") or "")
    def mk():return datetime.now(timezone.utc)

    trace["stage"]="menu"
    before=await client.get_messages(bot,limit=1)
    cursor=before[0].id if before else 0
    await client.send_message(bot,"/start")
    menu=None
    for _ in range(12):
        for m in await client.get_messages(bot,limit=30):
            if m.id>cursor and not m.out and "🔗ボタン作成" in labels(m):
                menu=m;break
        if menu:break
        await asyncio.sleep(1)
    if not menu:raise RuntimeError("LINK_RICH_MENU_NOT_FOUND")

    trace["stage"]="open_link"
    mark=mk();await menu.click(text="🔗ボタン作成")
    # A safe test draft from an interrupted run may resume its preview.
    # Do not overwrite or delete it. The Host preflight has verified that
    # this resident owner has only a test-marked unregistered draft.
    entry=await latest(lambda m:
        "🔗ボタンを作成する上で一緒に投稿" in (m.raw_text or "")
        or ("登録" in labels(m) and "キャンセル" in labels(m))
        or ("戻る" in labels(m) and "キャンセル" in labels(m)),mark)
    if "登録" in labels(entry):
        preview=entry
    elif "戻る" in labels(entry) and "キャンセル" in labels(entry):
        rev=revision(entry)
        mark=mk();await callback(entry,f"post:link:back:{rev}")
        preview=await latest(lambda m:"登録" in labels(m) and "キャンセル" in labels(m),mark)
    else:
        trace["stage"]="material"
        mark=mk();await client.send_message(bot,"Rich編集の安全テスト")
        await latest(lambda m:"1行目：ボタンのタイトル" in (m.raw_text or "")
                     and any("標準" in label for label in labels(m)),mark)
        trace["stage"]="first_link"
        mark=mk();await client.send_message(bot,"一番目\nhttps://example.org/")
        preview=await latest(lambda m:"登録" in labels(m) and "キャンセル" in labels(m),mark)

    # Do not edit an unrelated previously saved user draft.
    from userbot_notice_rich_smoke import raw,walk
    if not any(isinstance(v,str) and "Rich編集の安全テスト" in v for v in walk(raw(preview))):
        raise RuntimeError("LINK_RICH_FOREIGN_DRAFT")
    rev=revision(preview)

    trace["stage"]="panel"
    mark=mk();await callback(preview,f"post:link:panel:{rev}")
    placement=await latest(lambda m:"戻る" in labels(m) and "キャンセル" in labels(m)
                           and "登録" not in labels(m),mark)
    trace["stage"]="add"
    rev=revision(placement)
    mark=mk();await callback(placement,f"post:link:add:{rev}")
    input_screen=await latest(lambda m:"1行目：ボタンのタイトル" in (m.raw_text or "")
                 and any("標準" in label for label in labels(m)),mark,min_rev=rev)
    rev=revision(input_screen)
    trace["stage"]="second_link"
    mark=mk();await client.send_message(bot,"二番目\nhttps://example.com/")
    placement=await latest(lambda m:"戻る" in labels(m)
                           and "キャンセル" in labels(m)
                           and "登録" not in labels(m),mark,min_rev=rev)
    trace["stage"]="delete"
    rev=revision(placement)
    mark=mk()
    answer=await callback(placement,f"post:link:delete:{rev}:1")
    if "削除" not in answer:
        trace["stage"]="delete_stale" if "状態が変わりました" in answer else "delete_no_ack"
        raise RuntimeError("LINK_RICH_DELETE_NOT_ACKNOWLEDGED")

    placement=await latest(lambda m:"戻る" in labels(m) and "キャンセル" in labels(m)
                           and "登録" not in labels(m),mark,min_rev=rev)
    trace["stage"]="back"
    rev=revision(placement)
    mark=mk();await callback(placement,f"post:link:back:{rev}")
    preview=await latest(lambda m:"登録" in labels(m),mark,min_rev=rev)
    trace["stage"]="content"
    rev=revision(preview)
    mark=mk();await callback(preview,f"post:link:content:{rev}")
    content=await latest(lambda m:"変更" in labels(m) and "戻る" in labels(m),mark,min_rev=rev)
    trace["stage"]="field"
    rev=revision(content)
    mark=mk();await callback(content,f"post:link:field:{rev}:text")
    selected=await latest(lambda m:"変更" in labels(m),mark,min_rev=rev)
    trace["stage"]="change"
    rev=revision(selected)
    mark=mk();await selected.click(text="変更")
    await latest(lambda m:"新しい文章をDMで送信" in (m.raw_text or ""),mark)
    trace["stage"]="save_edit"
    mark=mk();await client.send_message(bot,"個別編集済みの安全テスト")
    preview=await latest(lambda m:"登録" in labels(m) and "キャンセル" in labels(m),mark)
    if not any("一番目" in name for name in labels(preview)):
        raise RuntimeError("LINK_RICH_REAL_URL_BUTTON_NOT_VISIBLE")
    trace["stage"]="register_click"
    mark=mk();await preview.click(text="登録")
    trace["stage"]="register_receipt"
    receipt=await latest(is_registered_receipt,mark)
    trace["stage"]="register_copy_payload"
    original_code=registered_copy_code(receipt)
    if not original_code:
        raise RuntimeError("LINK_RICH_RECEIPT_CODE_NOT_VISIBLE")
    # Validate the real share in the account's private Saved Messages, before
    # and after changing the registered source. Never post to another chat.
    async def verify_share(code,expected):
        old=await client.get_messages("me",limit=1)
        cursor=old[0].id if old else 0
        result=await client.inline_query(bot,code)
        if len(result)!=1:raise RuntimeError("LINK_SHARE_RESULT_NOT_UNIQUE")
        output=await result[0].click("me")
        mid=getattr(output,"id",0)
        if not isinstance(mid,int) or mid<=cursor:raise RuntimeError("LINK_SHARE_RECEIPT_UNKNOWN")
        # Only the newly acknowledged, bot-attributed private test message
        # may be deleted. Do not infer the ID from nearby user messages.
        verified=False
        try:
            for _ in range(12):
                message=await client.get_messages("me",ids=mid)
                if message and message.id==mid and message.out and message.via_bot_id==bot.id:
                    verified=True
                    break
                await asyncio.sleep(1)
            if not verified:raise RuntimeError("LINK_SHARE_RECEIPT_UNKNOWN")
            body=getattr(message,"rich_message",None)
            if body is None or expected not in str(body):raise RuntimeError("LINK_SHARE_CONTENT_MISMATCH")
            actual=[[(b.text,b.url) for b in row] for row in (message.buttons or [])]
            if actual!=[[("一番目","https://example.org/")]]:raise RuntimeError("LINK_SHARE_BUTTON_LAYOUT_MISMATCH")
        finally:
            if verified:await client.delete_messages("me",[mid],revoke=True)
    trace["stage"]="share_before"
    await verify_share(original_code,"個別編集済みの安全テスト")
    trace["stage"]="registered_edit"
    mark=mk();await receipt.click(text="編集")
    edit_preview=await latest(lambda m:"登録" in labels(m)
                              and "キャンセル" in labels(m)
                              and "一番目" in labels(m),mark)
    trace["stage"]="registered_content_change"
    rev=revision(edit_preview)
    mark=mk();await callback(edit_preview,f"post:link:content:{rev}")
    editor=await latest(lambda m:"変更" in labels(m) and "戻る" in labels(m),mark,min_rev=rev)
    rev=revision(editor)
    mark=mk();await callback(editor,f"post:link:field:{rev}:text")
    selected=await latest(lambda m:"変更" in labels(m),mark,min_rev=rev)
    mark=mk();await selected.click(text="変更")
    await latest(lambda m:"新しい文章をDMで送信" in (m.raw_text or ""),mark)
    mark=mk();await client.send_message(bot,"登録後の変更反映テスト")
    edit_preview=await latest(lambda m:"登録" in labels(m) and "キャンセル" in labels(m) and "一番目" in labels(m),mark)
    trace["stage"]="registered_reregister_click"
    mark=mk();await edit_preview.click(text="登録")
    trace["stage"]="registered_reregister_receipt"
    final=await latest(is_registered_receipt,mark)
    if registered_copy_code(final) != original_code:
        raise RuntimeError("LINK_RICH_REGISTERED_CODE_CHANGED")
    trace["stage"]="share_after"
    await verify_share(original_code,"登録後の変更反映テスト")
    return {"status":"PASS","share_before_verified":True,"share_after_edit_verified":True,"rich_add":True,"rich_delete":True,
            "rich_field_select":True,"rich_text_change":True,
            "registered_code_created":True,"registered_edit_reopened":True,
            "registered_code_preserved":True,"real_url_button_visible":True,
            "no_public_post":True}


async def run(client):
    # Only a bounded phase code leaves the resident process; no Telegram
    # text, identity or raw exception is returned in failure responses.
    trace={"stage":"setup"}
    try:
        return await _run(client,trace)
    except Exception as exc:
        kind=type(exc).__name__
        allowed={"ButtonDataInvalidError","MessageIdInvalidError",
                 "MessageNotModifiedError","FloodWaitError","RuntimeError",
                 "TypeError","ValueError","AttributeError","TimeoutError",
                 "TypeNotFoundError","BotResponseTimeoutError"}
        safe_codes={"LINK_RICH_SCREEN_NOT_FOUND","LINK_RICH_RECEIPT_CODE_NOT_VISIBLE",
                    "LINK_RICH_REGISTERED_CODE_CHANGED","LINK_RICH_REVISION_UNAVAILABLE",
                    "LINK_RICH_REAL_URL_BUTTON_NOT_VISIBLE","LINK_RICH_DELETE_NOT_ACKNOWLEDGED"}
        code=str(exc) if str(exc) in safe_codes else "UNCLASSIFIED"
        return {"status":"FAIL","stage":trace["stage"],
                "error_class":kind if kind in allowed else "OTHER","error":code}
