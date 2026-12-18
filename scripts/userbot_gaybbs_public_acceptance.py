"""End-to-end publication evidence through the existing resident Userbot.
Fixed GayBBS operations only. The owner-reviewed, one-use local scope binds an
exact test origin and expected destinations; no arbitrary group write or login.
All publishing is via observed Bot DM controls, never a direct group send.
"""
from __future__ import annotations
import asyncio
import json
import os
import re
import stat
import time
from pathlib import Path
from urllib.parse import urlsplit,parse_qs
from userbot_gaybbs_navigation_smoke import (
    Flow,assert_test_account,rows,labels,body,sizes,callback,fixture_profile,
    TEST_PROFILE_TITLE,EXPECTED_MENU)
from userbot_topic_entry_audit import AUDIT_CHATS,existing_chat
from userbot_notice_rich_smoke import fields as notice_fields, walk,raw,has_text

PUBLIC_CASES=frozenset(("recruit","profile","room","notice"))
MAX_DESTINATIONS=3
PREFIX="【検証・参加募集ではありません】"

def scope_path():
    from userbot_session import ROOT
    return ROOT/"deploy/state/gaybbs-public-acceptance-scope.json"

def validate_scope(item,kind,now):
    if not isinstance(item,dict) or set(item)!={"case","run_id","expires_at","origin","targets"}:
        raise RuntimeError("PUBLIC_SCOPE_INVALID")
    if item["case"]!=kind or kind not in PUBLIC_CASES or not re.fullmatch(r"[a-f0-9]{16}",str(item["run_id"])):
        raise RuntimeError("PUBLIC_SCOPE_INVALID")
    if type(item["expires_at"]) is not int or not now<item["expires_at"]<=now+1800:
        raise RuntimeError("PUBLIC_SCOPE_EXPIRED")
    def target(v,origin=False):
        keys={"chat_id","thread_id","entry_message_id"} if origin else {"chat_id","thread_id"}
        return isinstance(v,dict) and set(v)==keys and type(v["chat_id"]) is int and v["chat_id"] in AUDIT_CHATS and all(type(v[k]) is int and 0<v[k]<=2147483647 for k in keys-{"chat_id"})
    targets=item["targets"]
    expected={"recruit":1,"profile":3,"room":2,"notice":1}[kind]
    if not target(item["origin"],True) or not isinstance(targets,list) or len(targets)!=expected or any(not target(v) for v in targets):
        raise RuntimeError("PUBLIC_SCOPE_TARGET_INVALID")
    pairs={(v["chat_id"],v["thread_id"]) for v in targets}
    if len(pairs)!=expected:
        raise RuntimeError("PUBLIC_SCOPE_TARGET_MISMATCH")
    origin_chat=item["origin"]["chat_id"]
    if kind!="profile" and not any(v["chat_id"]==origin_chat for v in targets):
        raise RuntimeError("PUBLIC_SCOPE_TARGET_MISMATCH")
    if kind=="profile" and {v["chat_id"] for v in targets}!=AUDIT_CHATS:
        raise RuntimeError("PUBLIC_SCOPE_THREE_BOARDS_REQUIRED")
    if kind=="room" and len({v["chat_id"] for v in targets})!=1:
        raise RuntimeError("PUBLIC_SCOPE_ROOM_SAME_GROUP_REQUIRED")
    return item

def load_scope(kind):
    p=scope_path()
    if p.is_symlink() or not p.is_file():raise RuntimeError("PUBLIC_SCOPE_NOT_AVAILABLE")
    st=p.stat()
    if st.st_uid!=os.getuid() or stat.S_IMODE(st.st_mode)!=0o600 or st.st_size>8192:
        raise RuntimeError("PUBLIC_SCOPE_PERMISSIONS_INVALID")
    return validate_scope(json.loads(p.read_text()),kind,int(time.time()))

def in_topic(m,thread):
    reply=getattr(m,"reply_to",None)
    return m.id==thread or getattr(reply,"reply_to_top_id",None)==thread or (
        getattr(reply,"reply_to_top_id",None) is None and getattr(reply,"reply_to_msg_id",None)==thread)

def actual_url(b):
    raw=getattr(b,"button",b)
    return getattr(b,"url",None) or getattr(raw,"url",None) or getattr(getattr(raw,"type",None),"url",None)

def posting_payload(url):
    u=urlsplit(url or "")
    if u.scheme!="https" or u.netloc.lower() not in ("t.me","telegram.me") or u.path.lower()!="/gaybbs_bot" or u.fragment:
        return None
    params=parse_qs(u.query,keep_blank_values=True)
    if set(params)!={"start"} or len(params["start"])!=1:return None
    p=params["start"][0]
    return p if re.fullmatch(r"p_[A-Za-z0-9_-]{32}",p) else None

def posting_entry_controls(message):
    found=[]
    for row in message.buttons or []:
        for b in row:
            payload=posting_payload(actual_url(b))
            data=getattr(b,"data",None)
            if payload and data is None:
                found.append(("url",payload,None))
            elif isinstance(data,bytes) and re.fullmatch(rb"gdm:p_[A-Za-z0-9_-]{32}",data) and not actual_url(b):
                found.append(("callback",data[4:].decode("ascii"),data))
    if len(found)!=1:raise RuntimeError("PUBLIC_TOPIC_ENTRY_NOT_UNIQUE")
    return found[0]

async def open_posting_entry(client,bot,chat,message):
    transport,payload,data=posting_entry_controls(message)
    if transport=="callback":
        from telethon.tl.functions.messages import GetBotCallbackAnswerRequest
        answer=await client(GetBotCallbackAnswerRequest(peer=chat,msg_id=message.id,data=data))
        if posting_payload(getattr(answer,"url",None))!=payload:
            raise RuntimeError("PUBLIC_CALLBACK_REDIRECT_MISMATCH")
    from telethon.tl.functions.messages import StartBotRequest
    import secrets
    await client(StartBotRequest(bot=bot,peer=bot,random_id=secrets.randbits(63),start_param=payload))
    return transport

def exact_fixture(m,bot_id,thread,marker):
    return m is not None and m.sender_id==bot_id and in_topic(m,thread) and has_text(m,marker)

class PublicFlow(Flow):
    def __init__(self,client,bot,scope):
        super().__init__(client,bot)
        self.scope=scope
        self.marker=PREFIX+scope["run_id"]
        self.before_title=self.marker+"-A"
        self.after_title=self.marker+"-B"
        self.targets=[]
        self.published=False
        self.attempted=False

    async def prepare(self):
        for target in self.scope["targets"]:
            chat=await existing_chat(self.client,target["chat_id"])
            self.targets.append((target,chat))
            topic=await self.client.get_messages(chat,ids=target["thread_id"])
            if topic is None:raise RuntimeError("PUBLIC_TARGET_TOPIC_NOT_VISIBLE")
        # Read the actual public entry, not a guessed callback or a synthetic update.
        origin=self.scope["origin"]
        chat=await existing_chat(self.client,origin["chat_id"])
        m=await self.client.get_messages(chat,ids=origin["entry_message_id"])
        if m is None or m.sender_id!=self.bot.id or not in_topic(m,origin["thread_id"]):
            raise RuntimeError("PUBLIC_ENTRY_NOT_VERIFIED")
        posting_entry_controls(m)
        await self.assert_absent()
        old=await self.snapshot()
        transport=await open_posting_entry(self.client,self.bot,chat,m)
        await self.wait(old,lambda x:rows(x)==EXPECTED_MENU)
        self.steps.append("public_entry_"+transport+"_verified")
        self.steps.append("public_topic_entry_latest_menu")

    async def matches(self,target,chat,marker):
        # Search for the single-use marker, then independently verify author/topic.
        # Never dump returned messages, tokens, participants or private texts.
        messages=await self.client.get_messages(chat,search=marker,limit=40)
        if len(messages)>=40:raise RuntimeError("PUBLIC_SEARCH_COVERAGE_UNPROVEN")
        return [m for m in messages if exact_fixture(m,self.bot.id,target["thread_id"],marker)]

    async def assert_absent(self):
        for target,chat in self.targets:
            if await self.matches(target,chat,self.marker):
                raise RuntimeError("PUBLIC_FIXTURE_ALREADY_EXISTS_NO_REPLAY")
        self.steps.append("no_existing_test_post")

    def claim_attempt(self):
        # Durable one-use claim BEFORE the public effect; even an uncertain
        # outcome may not be retried by invoking this action again.
        parent=scope_path().parent
        if parent.is_symlink() or not parent.is_dir():raise RuntimeError("PUBLIC_SCOPE_DIRECTORY_INVALID")
        p=parent/("gaybbs-public-attempt-"+self.scope["run_id"]+".json")
        flags=os.O_CREAT|os.O_EXCL|os.O_WRONLY|os.O_NOFOLLOW
        with os.fdopen(os.open(p,flags,0o600),"w") as f:
            json.dump({"case":self.scope["case"],"run_id":self.scope["run_id"],"state":"ATTEMPTED_NO_REPLAY"},f)
            f.flush();os.fsync(f.fileno())
        d=os.open(parent,os.O_RDONLY|os.O_DIRECTORY)
        try:os.fsync(d)
        finally:os.close(d)
        self.attempted=True

    async def read_public(self,title):
        for _ in range(16):
            result=[]
            for target,chat in self.targets:
                ms=await self.matches(target,chat,self.marker)
                if len(ms)>1:raise RuntimeError("DUPLICATE_PUBLICATION")
                if len(ms)==1 and has_text(ms[0],title):
                    result.append((target,chat,ms[0].id))
            if len(result)==len(self.targets):return result
            await asyncio.sleep(.5)
        raise RuntimeError("PUBLICATION_NOT_OBSERVED_IN_ALL_TARGETS")

    async def assert_updated(self,original,title):
        for _ in range(16):
            complete=True
            for target,chat,message_id in original:
                m=await self.client.get_messages(chat,ids=message_id)
                if not exact_fixture(m,self.bot.id,target["thread_id"],title):
                    complete=False;continue
                matches=await self.matches(target,chat,self.marker)
                if len(matches)>1:raise RuntimeError("DUPLICATE_PUBLICATION")
                if len(matches)!=1 or matches[0].id!=message_id:complete=False
            if complete:return
            await asyncio.sleep(.5)
        raise RuntimeError("ORIGINAL_PUBLIC_MESSAGE_NOT_UPDATED")

    async def publish_click(self,label,pattern,predicate,stage):
        self.stage=stage
        # Validate the exact current button before consuming the one-use scope.
        callback(self.screen,label,pattern)
        self.claim_attempt()
        await self.click(label,pattern,predicate,stage)
        self.published=True

async def recruit(f):
    editor=lambda m:"容姿/エリア" in labels(m) and "🪪 プロフ登録" in labels(m)
    await f.click("相手募集",rb"dm:recruit",editor,"recruit_editor")
    if "1行目：タイトル" not in body(f.screen) or "相手募集を作成" not in body(f.screen):
        raise RuntimeError("NONFIXTURE_DRAFT_PRESERVED")
    manual="3行目：身長" in body(f.screen)
    def content(title):
        return title+("\nE2Eテスト\n170 70 30" if manual else "")+"\n自動検証です。応募不要。"
    await f.input(content(f.before_title),lambda m:editor(m) and f.before_title in body(m),"public_initial_input")
    if manual:
        label=next(x for x in labels(f.screen) if "ポジション" in x)
        await f.click(label,rb"recruit:panel:[1-9][0-9]*:position",lambda m:"ポジションを選択" in body(m),"public_position")
        value=next(x for x in labels(f.screen) if x.startswith("▫️ "))
        await f.click(value,rb"recruit:select:[1-9][0-9]*:position:[0-9]+",lambda m:"✅ "+value.removeprefix("▫️ ") in labels(m),"public_position_selected")
        await f.click("✅ 保存",rb"recruit:tagsave:[1-9][0-9]*",lambda m:editor(m) and f.before_title in body(m),"public_position_back")
    receipt=lambda m:"募集を投稿しました。" in body(m) and "✏️ 編集" in labels(m) and "📍 投稿先を開く" in labels(m)
    await f.publish_click("✅ 投稿する",rb"recruit:post:[1-9][0-9]*",receipt,"public_publish")
    original=await f.read_public(f.before_title)
    f.steps.append("public_readback")
    owner_rows=rows(f.screen)
    await f.click("✏️ 編集",rb"recruit:published:edit:[1-9][0-9]*",lambda m:editor(m) and f.before_title in body(m) and "✅ 変更を反映" in labels(m),"published_edit_open")
    await f.click("容姿/エリア",rb"recruit:appearance:[1-9][0-9]*",lambda m:rows(m)==[["髪型","体型","エリア","戻る"],["保存"]],"published_child")
    await f.click("戻る",rb"ra:ap:[1-9][0-9]*:back",lambda m:editor(m) and f.before_title in body(m) and "✅ 変更を反映" in labels(m),"published_child_back")
    await f.input(content(f.after_title),lambda m:editor(m) and f.after_title in body(m),"published_edit_input")
    await f.click("✅ 変更を反映",rb"recruit:post:[1-9][0-9]*",lambda m:receipt(m) and rows(m)==owner_rows and f.after_title in body(m),"published_edit_commit")
    await f.assert_updated(original,f.after_title)
    f.steps.append("same_public_messages_updated")
    await f.click("🗑 削除",rb"recruit:published:delete:[1-9][0-9]*",lambda m:"この募集を削除" in body(m) and "キャンセル" in labels(m),"published_delete_prompt")
    await f.click("キャンセル",rb"recruit:published:back:[1-9][0-9]*",lambda m:receipt(m) and rows(m)==owner_rows,"published_delete_back")
    # Preserve evidence and the test post for independent verification.

async def profile(f):
    home=lambda m:"プロフィール｜相手募集と共通入力" in body(m) and "容姿/エリア" in labels(m)
    await f.click("プロフ作成",rb"dm:profile",home,"profile_editor")
    # Reuse only the designated fixture established by the private acceptance.
    if not fixture_profile(f.screen):raise RuntimeError("PROFILE_TEST_FIXTURE_REQUIRED")
    original_rows=rows(f.screen)
    def content(title):return title+"\nE2Eテスト\n170 70 30\n検証用。連絡不要。"
    await f.input(content(f.before_title),lambda m:home(m) and "タイトル："+f.before_title in body(m),"public_initial_input")
    receipt=lambda m:"3掲示板の「みんなのプロフ」に反映しました" in body(m) and "未確認0・保留0" in body(m) and rows(m)==[["↩ 元の操作へ戻る"]]
    await f.publish_click("✅ 保存・3掲示板へ投稿",rb"pc:[1-9][0-9]*:save",receipt,"public_publish")
    original=await f.read_public(f.before_title)
    f.steps.append("public_readback")
    await f.click("↩ 元の操作へ戻る",rb"pc:return:profile",lambda m:rows(m)==EXPECTED_MENU,"public_return_menu")
    await f.click("プロフ作成",rb"dm:profile",lambda m:home(m) and "タイトル："+f.before_title in body(m),"published_edit_open")
    published_rows=rows(f.screen)
    if published_rows[:-1]!=original_rows or published_rows[-1]!=["🗑 投稿を削除"]:
        raise RuntimeError("PROFILE_PUBLISHED_LAYOUT_MISMATCH")
    await f.click("容姿/エリア",rb"pc:[1-9][0-9]*:appearance",lambda m:rows(m)==[["髪型","体型","エリア","戻る"],["保存"]],"published_child")
    await f.click("戻る",rb"pf:ap:[1-9][0-9]*:back",lambda m:home(m) and rows(m)==published_rows and f.before_title in body(m),"published_child_back")
    await f.input(content(f.after_title),lambda m:home(m) and rows(m)==published_rows and "タイトル："+f.after_title in body(m),"published_edit_input")
    await f.click("✅ 保存・3掲示板へ投稿",rb"pc:[1-9][0-9]*:save",receipt,"published_edit_commit")
    await f.assert_updated(original,f.after_title)
    f.steps.append("same_public_messages_updated")
    await f.click("↩ 元の操作へ戻る",rb"pc:return:profile",lambda m:rows(m)==EXPECTED_MENU,"published_final_menu")

async def room(f):
    await f.click("募集+Room",rb"dm:room",lambda m:"Room作成" in labels(m),"room_method")
    method=callback(f.screen,"Room作成",rb"room:mode:[1-9][0-9]*:jitsi")
    await f.click(method.text,rb"room:mode:[1-9][0-9]*:jitsi",lambda m:"1行目" in body(m) and "募集+Room" in body(m),"room_input")
    manual="3行目" in body(f.screen)
    payload=f.before_title+("\nE2Eテスト\n170 70 30" if manual else "")+"\n自動検証です。参加不要。"
    preview=lambda m:f.before_title in body(m) and "▶ 即開始" in labels(m)
    await f.input(payload,preview,"public_initial_input")
    if manual:
        p=next(x for x in labels(f.screen) if "ポジション" in x)
        await f.click(p,rb"room:position:[1-9][0-9]*",lambda m:"ポジションを選んで" in body(m),"public_position")
        await f.click("リバ",rb"room:positionchoice:[1-9][0-9]*:[0-9]+",preview,"public_position_selected")
    manager=lambda m:"投稿ID：" in body(m) and "🔴 LIVE中" in body(m) and "✏️ 編集" in labels(m)
    await f.publish_click("▶ 即開始",rb"room:plan:[1-9][0-9]*:now",manager,"public_publish")
    original=await f.read_public(f.before_title)
    f.steps.append("public_readback")
    owner_rows=rows(f.screen)
    await f.click("✏️ 編集",rb"room:published:edit:[1-9][0-9]*",lambda m:"タイトルと説明文を修正" in body(m) and "キャンセル" in labels(m),"published_edit_open")
    await f.click("キャンセル",rb"room:published:editcancel:[1-9][0-9]*:[1-9][0-9]*",lambda m:manager(m) and rows(m)==owner_rows,"published_child_back")
    await f.click("✏️ 編集",rb"room:published:edit:[1-9][0-9]*",lambda m:"タイトルと説明文を修正" in body(m),"published_edit_reopen")
    await f.input(f.after_title+"\n更新検証。参加不要。",lambda m:manager(m) and f.after_title in body(m),"published_edit_input")
    await f.assert_updated(original,f.after_title)
    f.steps.extend(("published_edit_commit","same_public_messages_updated"))
    await f.click("✅ 終了する",rb"room:published:finish:[1-9][0-9]*:[1-9][0-9]*",lambda m:"状態：✅ 終了" in body(m),"room_finished_dm")
    for target,chat,message_id in original:
        for _ in range(16):
            m=await f.client.get_messages(chat,ids=message_id)
            if exact_fixture(m,f.bot.id,target["thread_id"],f.after_title) and has_text(m,"終了"):break
            await asyncio.sleep(.5)
        else:raise RuntimeError("ROOM_FINISH_PUBLIC_SYNC_MISSING")
    f.steps.append("room_finished_public")

async def notice(f):
    await f.click("告知/予告",rb"dm:announcement",lambda m:"1行目：タイトル" in body(m) and rows(m)==[["キャンセル"]],"notice_editor")
    preview=lambda m:has_text(m,f.before_title) and rows(m)==[["投稿する","キャンセル","下書き保存"]]
    await f.input(f.before_title+"\n自動検証です。参加不要。",preview,"public_initial_input")
    if set(notice_fields(f.screen))!={"title","body","date","deadline","joinmenu","media","link"}:
        raise RuntimeError("NOTICE_FIELDS_MISSING")
    manager=lambda m:"告知/予告 管理" in body(m) and f.before_title in body(m)
    await f.publish_click("投稿する",rb"post:announce:publish:[1-9][0-9]*",manager,"public_publish")
    original=await f.read_public(f.before_title)
    f.steps.append("public_readback")
    # Required by approved post-publication contract. Do not mark a
    # management-only screen as an edit success.
    f.stage="published_edit_open"
    if "✏️ 編集" not in labels(f.screen):
        raise RuntimeError("NOTICE_PUBLISHED_EDIT_ENTRY_MISSING")
    await f.click("✏️ 編集",rb"notice:owner:edit:[1-9][0-9]*",lambda m:has_text(m,f.before_title) and "変更を反映" in labels(m),"published_edit_open")
    # This uses only an observed body action and the genuine existing editor.
    # A missing transport or missing commit fails the test, never a synthetic PASS.
    data=notice_fields(f.screen).get("title")
    if not data:raise RuntimeError("NOTICE_PUBLISHED_TITLE_ACTION_MISSING")
    old=await f.snapshot()
    previous=f.screen.id
    from telethon import functions
    f.stage="published_title_open"
    await f.client(functions.messages.GetBotCallbackAnswerRequest(peer=f.bot,msg_id=previous,data=data.encode("ascii")))
    await f.wait(old,lambda m:has_text(m,"タイトルを入力してください"),previous)
    await f.input(f.after_title,lambda m:has_text(m,f.after_title) and "変更を反映" in labels(m),"published_edit_input")
    f.stage="published_edit_commit"
    # No second publish callback is ever accepted as an edit.
    await f.click("変更を反映",rb"notice:owner:apply:[1-9][0-9]*",lambda m:"告知/予告 管理" in body(m) and f.after_title in body(m),"published_edit_commit")
    await f.assert_updated(original,f.after_title)
    f.steps.append("same_public_messages_updated")

REQUIRED_STEPS={
 "recruit":{"public_topic_entry_latest_menu","no_existing_test_post","public_initial_input","public_publish","public_readback","published_edit_open","published_child_back","published_edit_input","published_edit_commit","same_public_messages_updated","published_delete_back"},
 "profile":{"public_topic_entry_latest_menu","no_existing_test_post","public_initial_input","public_publish","public_readback","published_edit_open","published_child_back","published_edit_input","published_edit_commit","same_public_messages_updated","published_final_menu"},
 "room":{"public_topic_entry_latest_menu","no_existing_test_post","public_initial_input","public_publish","public_readback","published_edit_open","published_child_back","published_edit_input","published_edit_commit","same_public_messages_updated","room_finished_dm","room_finished_public"},
 "notice":{"public_topic_entry_latest_menu","no_existing_test_post","public_initial_input","public_publish","public_readback","published_edit_open","published_edit_input","published_edit_commit","same_public_messages_updated"},
}

async def run(client,kind):
    f=None
    try:
        await assert_test_account(client)
        scope=load_scope(kind)
        bot=await client.get_entity("GayBBS_bot")
        if not bot.bot or str(bot.username).lower()!="gaybbs_bot":raise RuntimeError("TARGET_NOT_BOT")
        f=PublicFlow(client,bot,scope)
        await f.prepare()
        await {"recruit":recruit,"profile":profile,"room":room,"notice":notice}[kind](f)
        if not REQUIRED_STEPS[kind]<=set(f.steps):raise RuntimeError("PUBLIC_REQUIRED_STEPS_MISSING")
        return {"status":"PASS","steps":f.steps,"published":True,"same_original_messages":True,"destination_count":len(f.targets)}
    except Exception as exc:
        reason=str(exc)
        if not re.fullmatch(r"[A-Z][A-Z0-9_]{1,96}",reason):reason="UNCLASSIFIED"
        return {"status":"FAIL","steps":f.steps if f else [],"attempted":bool(f and f.attempted),"reason":reason,
                "error":"PUBLIC_"+kind.upper()+"_"+(f.stage.upper() if f else "PREFLIGHT")}
