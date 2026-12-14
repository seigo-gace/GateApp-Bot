"""Fixed private GayBBS verification cases using only the resident client.
No arbitrary callback, public send, saved-profile overwrite, payment or auth action.
A fresh, Bot-authored screen and real observed callback are required at each step.
"""
from __future__ import annotations
import asyncio
import re
import os
import stat
from typing import Any
from userbot_room_smoke import EXPECTED_MENU

HELP_ROWS=[["プロフ","Room+募集","告知/予告"],["🔗ボタン作成","検索/フィルター","戻る"]]
HELP_DETAIL=[["▶ この機能を開く"],["↩ 操作説明へ戻る"]]
APPEARANCE_ROWS=[["髪型","体型","エリア","戻る"],["保存"]]
SEARCH_HOME=[2,2,2,1]
SEARCH_FILTER=[3,3,2,2]
SEARCH_RECRUIT_FILTER=[3,2]
TAG_PAGE_COUNTS=(1,2,5,3,2,1)
TAG_CASES=frozenset("profile_tag_"+kind+"_"+str(cat)+"_"+str(page)
    for kind in ("like","love") for cat,count in enumerate(TAG_PAGE_COUNTS) for page in range(count))
CASES=frozenset(("help","search","profile","utilities","recruit","profile_fixture"))|TAG_CASES
TEST_TITLE="E2E動作検証（未投稿）"
TEST_PROFILE_TITLE="E2E専用プロフィール（非公開）"

async def assert_test_account(client):
    # Existing dedicated resident test-account record; never return its ID.
    from userbot_session import SECRETS
    record=SECRETS/"bug_report_userbot_account.txt"
    if record.is_symlink() or not record.is_file():
        raise RuntimeError("TEST_ACCOUNT_NOT_REGISTERED")
    st=record.stat()
    if st.st_uid!=os.getuid() or stat.S_IMODE(st.st_mode)!=0o600 or st.st_size>32:
        raise RuntimeError("TEST_ACCOUNT_RECORD_INVALID")
    identity=record.read_text(encoding="ascii").strip()
    me=await client.get_me()
    if not re.fullmatch(r"[1-9][0-9]{0,18}",identity) or me is None or getattr(me,"bot",False) or str(me.id)!=identity:
        raise RuntimeError("TEST_ACCOUNT_MISMATCH")

def rows(m):
    # Telegram may expose native copy/URL controls only in raw reply_markup.
    raw=getattr(getattr(m,"reply_markup",None),"rows",None)
    if raw is not None:
        return [[str(b.text) for b in row.buttons] for row in raw]
    return [[str(b.text) for b in row] for row in (getattr(m,"buttons",None) or [])]

def labels(m):
    return [x for r in rows(m) for x in r]

def body(m):
    return getattr(m,"raw_text","") or ""

def sizes(m):
    return [len(r) for r in rows(m)]

def callback(m,label,pattern):
    found=[b for row in (getattr(m,"buttons",None) or []) for b in row
           if b.text==label and isinstance(getattr(b,"data",None),bytes)
           and re.fullmatch(pattern,b.data)]
    if len(found)!=1:
        raise RuntimeError("OBSERVED_CALLBACK_MISSING_OR_AMBIGUOUS")
    return found[0]

def fingerprint(m):
    # Used in memory only. Never emit raw messages or callback data.
    raw=m.to_dict() if callable(getattr(m,"to_dict",None)) else None
    return (getattr(m,"edit_date",None),body(m),repr(raw) if raw is not None else
            tuple(tuple((b.text,getattr(b,"data",None)) for b in row)
                  for row in (getattr(m,"buttons",None) or [])))

class Flow:
    def __init__(self,client,bot):
        self.client,self.bot=client,bot
        self.screen=None
        self.steps=[]
        self.stage="MENU"

    async def recent(self):
        return [m for m in await self.client.get_messages(self.bot,limit=20)
                if not m.out and m.sender_id==self.bot.id]

    async def snapshot(self):
        return {m.id:fingerprint(m) for m in await self.recent()}

    async def wait(self,old,predicate,previous=None):
        for _ in range(18):
            candidates=[m for m in await self.recent()
                        if old.get(m.id)!=fingerprint(m) and predicate(m)]
            if len(candidates)>1:
                raise RuntimeError("DUPLICATE_FRESH_SCREEN")
            if candidates:
                m=candidates[0]
                if previous is not None and previous!=m.id:
                    if await self.client.get_messages(self.bot,ids=previous) is not None:
                        raise RuntimeError("PREVIOUS_SCREEN_NOT_REMOVED")
                self.screen=m
                return m
            await asyncio.sleep(.4)
        raise RuntimeError("FRESH_SCREEN_MISSING")

    async def start(self):
        self.stage="MENU"
        old=await self.snapshot()
        await self.client.send_message(self.bot,"/start")
        await self.wait(old,lambda m:rows(m)==EXPECTED_MENU)
        self.steps.append("menu_exact_11")

    async def click(self,label,pattern,predicate,stage):
        self.stage=stage
        current=self.screen
        button=callback(current,label,pattern)
        old=await self.snapshot()
        await button.click()
        await self.wait(old,predicate,current.id)
        self.steps.append(stage)

    async def input(self,text,predicate,stage):
        self.stage=stage
        old=await self.snapshot()
        previous=self.screen.id
        sent=await self.client.send_message(self.bot,text)
        await self.wait(old,predicate,previous)
        for _ in range(12):
            if await self.client.get_messages(self.bot,ids=sent.id) is None:
                self.steps.append(stage)
                self.steps.append(stage+"_input_deleted")
                return
            await asyncio.sleep(.3)
        raise RuntimeError("NEW_INPUT_NOT_DELETED")

async def help_case(f):
    home=lambda m:rows(m)==HELP_ROWS and "知りたい機能" in body(m)
    await f.click("操作説明",rb"dm:help",home,"help_home")
    for label,key,heading in [
        ("プロフ","profile","プロフ｜"),
        ("Room+募集","room","募集+Room｜"),
        ("告知/予告","announcement","告知/予告｜"),
        ("🔗ボタン作成","link","ボタン作成｜"),
        ("検索/フィルター","search","検索/フィルター｜"),
    ]:
        await f.click(label,rb"help:topic:[1-9][0-9]*:"+key.encode(),
                      lambda m:rows(m)==HELP_DETAIL and heading in body(m),
                      "help_"+key)
        # Verify the actual open control, not a text lookalike.
        callback(f.screen,"▶ この機能を開く",rb"help:open:[1-9][0-9]*:"+key.encode())
        await f.click("↩ 操作説明へ戻る",rb"help:home:[1-9][0-9]*",home,"help_back_"+key)
    await f.click("戻る",rb"help:back:[1-9][0-9]*",lambda m:rows(m)==EXPECTED_MENU,"help_back_posting")

async def search_case(f):
    home=lambda m:sizes(m)==SEARCH_HOME and "🎛 詳細フィルター" in labels(m)
    filt=lambda m:sizes(m)==SEARCH_FILTER and "#Like" in labels(m) and "#Love" in labels(m)
    await f.click("検索/フィルター",rb"dm:search",home,"search_home")
    # This test changes only the resident test account's transient search criteria.
    await f.click("条件クリア",rb"search:clear:[1-9][0-9]*",
                  lambda m:home(m) and "キーワード：指定なし" in body(m) and "✅ プロフ" in labels(m),"search_clear")
    await f.click("🎛 詳細フィルター",rb"search:filter:[1-9][0-9]*",filt,"search_filter")
    for label,key,display in [("📍 エリア","region","エリア"),("ポジション","position","ポジション"),
                              ("目的","purpose","目的"),("髪型","hair","髪型"),("体型","body","体型")]:
        pattern=rb"search:panel:[1-9][0-9]*:"+key.encode()
        await f.click(label,pattern,lambda m:key+"を選択" in body(m) and "↩ 戻る" in labels(m),"search_panel_"+key)
        # One actual candidate selected and deselected; no assumed index.
        candidate=next((v for v in labels(f.screen) if v.startswith("▫️ ")),None)
        if not candidate:raise RuntimeError("SEARCH_CANDIDATE_MISSING")
        value=candidate.removeprefix("▫️ ")
        pick=rb"search:pick:[1-9][0-9]*:"+key.encode()+rb":[0-9]+"
        await f.click(candidate,pick,lambda m:"✅ "+value in labels(m) and display+"："+value in body(m),"search_pick_"+key)
        await f.click("✅ "+value,pick,lambda m:candidate in labels(m) and display+"：指定なし" in body(m),"search_unpick_"+key)
        await f.click("↩ 戻る",rb"search:filter:[1-9][0-9]*",filt,"search_back_"+key)
    for kind in ("like","love"):
        label="#Like" if kind=="like" else "#Love"
        cats=lambda m:sizes(m)==[3,3,1] and "分類を選択" in body(m)
        await f.click(label,rb"search:tag:[1-9][0-9]*:"+kind.encode(),cats,"search_tags_"+kind)
        category=next(v for v in labels(f.screen) if v.startswith("▫️ "))
        page=rb"search:tagpage:[1-9][0-9]*:"+kind.encode()+rb":[0-9]+:[0-9]+"
        await f.click(category,page,lambda m:"↩ 分類へ" in labels(m),"search_category_"+kind)
        candidate=next(v for v in labels(f.screen) if v.startswith("▫️ "))
        value=candidate.removeprefix("▫️ ")
        pick=rb"search:tagpick:[1-9][0-9]*:"+kind.encode()+rb":[0-9]+:[0-9]+"
        await f.click(candidate,pick,lambda m:"✅ "+value in labels(m),"search_tag_pick_"+kind)
        await f.click("✅ "+value,pick,lambda m:candidate in labels(m),"search_tag_unpick_"+kind)
        await f.click("↩ 分類へ",rb"search:tag:[1-9][0-9]*:"+kind.encode(),cats,"search_tag_back_"+kind)
        await f.click("↩ 戻る",rb"search:filter:[1-9][0-9]*",filt,"search_tags_back_"+kind)
    await f.click("年齢",rb"search:age:[1-9][0-9]*",lambda m:"18-49" in body(m) and "年齢条件を解除" in labels(m),"search_age")
    await f.input("35",lambda m:home(m) and "年齢：35〜35歳" in body(m),"search_age_input")
    await f.click("🔍 キーワード検索",rb"search:keyword:[1-9][0-9]*",
                  lambda m:"通常のメッセージ入力欄" in body(m) and "80文字以内" in body(m),"search_keyword")
    await f.input("E2E-検証用",lambda m:home(m) and "キーワード：E2E-検証用" in body(m),"search_keyword_input")
    await f.click("🔎 検索実行",rb"search:run:[1-9][0-9]*",lambda m:"検索結果（参加済みグループ内）" in body(m) and "🎛 条件変更" in labels(m),"search_results")
    await f.click("↩ 戻る",rb"search:back:[1-9][0-9]*",home,"search_result_back")
    await f.click("条件クリア",rb"search:clear:[1-9][0-9]*",lambda m:home(m) and "キーワード：指定なし" in body(m),"search_final_clear")
    await f.click("↩ 戻る",rb"search:back:[1-9][0-9]*",lambda m:rows(m)==EXPECTED_MENU,"search_posting_back")

async def profile_case(f):
    # Navigation only: preserve every existing draft value; never save/publish/cancel.
    profile=lambda m:sizes(m) in ([3,2,2,2],[3,2,2,2,1]) and "プロフィール｜相手募集と共通入力" in body(m)
    await f.click("プロフ作成",rb"dm:profile",profile,"profile_home")
    original=body(f.screen)
    await f.click("容姿/エリア",rb"pc:[1-9][0-9]*:appearance",
                  lambda m:rows(m)==APPEARANCE_ROWS,"profile_appearance")
    appearance=body(f.screen)
    for label,key,layout in [("髪型","h",[3,3,3,2,1]),("体型","b",[3,3,3,3,2,1])]:
        await f.click(label,rb"pf:ap:[1-9][0-9]*:open:"+key.encode(),
                      lambda m:sizes(m)==layout and "任意で1つ選択" in body(m),"profile_"+key)
        await f.click("↩ 戻る",rb"pf:ap:[1-9][0-9]*:back",
                      lambda m:rows(m)==APPEARANCE_ROWS and body(m)==appearance,"profile_back_"+key)
    await f.click("エリア",rb"pf:ap:[1-9][0-9]*:area",
                  lambda m:"全国13ブロック" in body(m) and "↩ 戻る" in labels(m),"profile_area")
    for region in ("東北","甲信越","北陸","北関東","東京","南関東","東海","関西","中国","四国","九州"):
        title=next((v for v in labels(f.screen) if v in ("▫️ "+region,"✅ "+region)),None)
        if title is None:raise RuntimeError("REGION_BUTTON_MISSING")
        await f.click(title,rb"pf:ar:[1-9][0-9]*:r:[0-9]+",
                      lambda m:region+"｜エリアを選択" in body(m) and "↩ 戻る" in labels(m),"profile_region_"+str(("東北","甲信越","北陸","北関東","東京","南関東","東海","関西","中国","四国","九州").index(region)))
        await f.click("↩ 戻る",rb"pf:ar:[1-9][0-9]*:back",
                      lambda m:"全国13ブロック" in body(m),"profile_region_back_"+str(("東北","甲信越","北陸","北関東","東京","南関東","東海","関西","中国","四国","九州").index(region)))
    await f.click("↩ 戻る",rb"pf:ar:[1-9][0-9]*:back",
                  lambda m:rows(m)==APPEARANCE_ROWS and body(m)==appearance,"profile_area_back")
    await f.click("戻る",rb"pf:ap:[1-9][0-9]*:back",
                  lambda m:profile(m) and body(m)==original,"profile_appearance_back")
    for key in ("position","like","love","purpose","place"):
        pattern=rb"pc:[1-9][0-9]*:open:"+key.encode()
        candidates=[b for row in (f.screen.buttons or []) for b in row
                    if isinstance(getattr(b,"data",None),bytes) and re.fullmatch(pattern,b.data)]
        if len(candidates)!=1:raise RuntimeError("PROFILE_SELECTOR_MISSING")
        await f.click(candidates[0].text,pattern,
                      lambda m:"↩ 戻る" in labels(m) and "キャンセル" in labels(m),"profile_panel_"+key)
        await f.click("↩ 戻る",rb"pc:[1-9][0-9]*:back",
                      lambda m:profile(m) and body(m)==original,"profile_back_"+key)
    album=next(v for v in labels(f.screen) if "アルバム " in v)
    await f.click(album,rb"pc:[1-9][0-9]*:media",
                  lambda m:"↩ 戻る" in labels(m) and "アルバム" in body(m),"profile_album")
    await f.click("↩ 戻る",rb"pc:[1-9][0-9]*:back",
                  lambda m:profile(m) and body(m)==original,"profile_album_back")

async def utilities_case(f):
    await f.click("雑談",rb"dm:talk",lambda m:"雑談するグループ" in body(m) and sizes(m)==[1,1,1,1],"talk_menu")
    await f.click("↩ 戻る",rb"dm:utility:home",lambda m:rows(m)==EXPECTED_MENU,"talk_back")
    # Copy/URL controls are read from the real raw markup; do not follow
    # external bot, invite, or payment links or initiate membership changes.
    markup=getattr(getattr(f.screen,"reply_markup",None),"rows",None)
    if markup is None:raise RuntimeError("RAW_MENU_MARKUP_MISSING")
    cells=[b for row in markup for b in row.buttons]
    invite=[b for b in cells if b.text=="紹介/招待"]
    creator=[b for b in cells if b.text=="クリエーター投稿"]
    if len(invite)!=1 or len(creator)!=1:raise RuntimeError("UTILITY_CONTROL_MISSING")
    copy=getattr(getattr(invite[0],"type",None),"copy_text",None) or getattr(invite[0],"copy_text",None)
    url=getattr(getattr(creator[0],"type",None),"url",None) or getattr(creator[0],"url",None)
    if not isinstance(copy,str) or not copy.startswith("https://t.me/"):
        raise RuntimeError("INVITE_NATIVE_COPY_MISSING")
    if url!="https://t.me/CreateVdobot":raise RuntimeError("CREATOR_DESTINATION_MISMATCH")
    f.steps.extend(("invite_native_copy_observed","creator_url_observed"))

async def recruit_case(f):
    editor=lambda m:"容姿/エリア" in labels(m) and "🪪 プロフ登録" in labels(m) and "キャンセル" in labels(m)
    await f.click("相手募集",rb"dm:recruit",editor,"recruit_editor")
    # No existing non-test draft is overwritten. Initial instructions can
    # include profile-linked tag selections, which are retained.
    if "1行目：タイトル" in body(f.screen) and "相手募集を作成" in body(f.screen):
        payload=TEST_TITLE+"\n公開しない検証"
        if "3行目：身長" in body(f.screen):
            payload=TEST_TITLE+"\nE2Eテスト\n170 70 30\n公開しない検証"
        await f.input(payload,lambda m:editor(m) and TEST_TITLE in body(m),"recruit_input")
    elif TEST_TITLE not in body(f.screen):
        raise RuntimeError("NONFIXTURE_DRAFT_PRESERVED")
    else:f.steps.append("recruit_fixture_resumed")
    def preview(m):return editor(m) and TEST_TITLE in body(m)
    for key in ("position","purpose","place","like","love"):
        p=rb"recruit:panel:[1-9][0-9]*:"+key.encode()
        candidates=[b for row in (f.screen.buttons or []) for b in row if
                    isinstance(getattr(b,"data",None),bytes) and re.fullmatch(p,b.data)]
        if not candidates and key=="position":continue # linked profile
        if len(candidates)!=1:raise RuntimeError("RECRUIT_SELECTOR_MISSING")
        await f.click(candidates[0].text,p,lambda m:"↩ 戻る" in labels(m) and "キャンセル" in labels(m),"recruit_panel_"+key)
        if key in ("like","love"):
            choices=[b for row in f.screen.buttons for b in row if
                     isinstance(getattr(b,"data",None),bytes) and re.fullmatch(rb"recruit:tagcat:[1-9][0-9]*:[0-9]+",b.data)]
            if not choices:raise RuntimeError("RECRUIT_TAG_CATEGORY_MISSING")
            await f.click(choices[0].text,rb"recruit:tagcat:[1-9][0-9]*:[0-9]+",
                          lambda m:"✅ 保存" in labels(m),"recruit_tag_category_"+key)
            await f.click("↩ 戻る",rb"recruit:tagback:[1-9][0-9]*",
                          lambda m:sizes(m)==[3,3,2],"recruit_tag_category_back_"+key)
        elif key in ("purpose","place"):
            candidate=next(v for v in labels(f.screen) if v.startswith("▫️ "))
            value=candidate.removeprefix("▫️ ")
            pick=rb"recruit:select:[1-9][0-9]*:"+key.encode()+rb":[0-9]+"
            # Place is exclusive; do not replace a preexisting selection.
            if key!="place" or not any(x.startswith("✅ ") and x!="✅ 保存" for x in labels(f.screen)):
                await f.click(candidate,pick,lambda m:"✅ "+value in labels(m),"recruit_select_"+key)
                await f.click("✅ "+value,pick,lambda m:candidate in labels(m),"recruit_unselect_"+key)
        await f.click("↩ 戻る",rb"recruit:tagback:[1-9][0-9]*",preview,"recruit_back_"+key)
    await f.click("容姿/エリア",rb"recruit:appearance:[1-9][0-9]*",lambda m:rows(m)==APPEARANCE_ROWS,"recruit_appearance")
    await f.click("戻る",rb"ra:ap:[1-9][0-9]*:back",preview,"recruit_appearance_back")
    album=next(v for v in labels(f.screen) if "アルバム " in v)
    await f.click(album,rb"recruit:albumopen:[1-9][0-9]*",lambda m:"アルバム" in body(m) and "↩ 戻る" in labels(m),"recruit_album")
    await f.click("↩ 戻る",rb"recruit:albumback:[1-9][0-9]*",preview,"recruit_album_back")
    await f.click("キャンセル",rb"recruit:cancel:[1-9][0-9]*",lambda m:rows(m)==EXPECTED_MENU,"recruit_cancel")

def fixture_profile(m):
    return ("タイトル："+TEST_PROFILE_TITLE in body(m)
            and "プロフィール｜相手募集と共通入力" in body(m)
            and "🗑 投稿を削除" not in labels(m))

async def profile_fixture_case(f):
    home=lambda m:"プロフィール｜相手募集と共通入力" in body(m) and "容姿/エリア" in labels(m)
    await f.click("プロフ作成",rb"dm:profile",home,"profile_fixture_home")
    if not fixture_profile(f.screen):
        if "【入力済みプレビュー】" in body(f.screen) or any(x.startswith("✅ ") and x!="✅ 保存・3掲示板へ投稿" for x in labels(f.screen)) or not any("アルバム 0/5" in x for x in labels(f.screen)):
            raise RuntimeError("NONFIXTURE_PROFILE_PRESERVED")
        # Only a blank editor is populated; never overwrite a saved profile.
        await f.input(TEST_PROFILE_TITLE+"\nE2Eテスト\n170 70 30\n非公開の自動検証",fixture_profile,"profile_fixture_input")
    else:f.steps.append("profile_fixture_resumed")
    p=rb"pc:[1-9][0-9]*:open:position"
    candidates=[b for row in f.screen.buttons for b in row if
                isinstance(getattr(b,"data",None),bytes) and re.fullmatch(p,b.data)]
    if len(candidates)!=1:raise RuntimeError("PROFILE_POSITION_MISSING")
    await f.click(candidates[0].text,p,lambda m:"ポジションを選んでください" in body(m),"profile_fixture_position")
    # Mandatory single selection: every observed candidate must become selected.
    vals=[x.removeprefix("▫️ ").removeprefix("✅ ") for x in labels(f.screen)
          if x.startswith(("▫️ ","✅ ")) and x!="✅ 保存"]
    if len(vals)!=7:raise RuntimeError("POSITION_COUNT_MISMATCH")
    # The mandatory selector cannot deselect its current item. Exercise it
    # by moving the already-selected item to the end, so each click changes state.
    vals.sort(key=lambda value: "✅ "+value in labels(f.screen))
    for i,value in enumerate(vals):
        label=next(x for x in labels(f.screen) if x in ("▫️ "+value,"✅ "+value))
        await f.click(label,rb"pc:[1-9][0-9]*:pick:[0-9]+",
                      lambda m:"✅ "+value in labels(m) and sum(x.startswith("✅ ") and x!="✅ 保存" for x in labels(m))==1,"profile_position_"+str(i))
    await f.click("✅ 保存",rb"pc:[1-9][0-9]*:back",fixture_profile,"profile_position_save")
    await f.click("容姿/エリア",rb"pc:[1-9][0-9]*:appearance",lambda m:rows(m)==APPEARANCE_ROWS,"profile_fixture_appearance")
    # Only non-public section Save. Never press the public three-board Save.
    await f.click("保存",rb"pf:section:[1-9][0-9]*:save",
                  lambda m:fixture_profile(m) and "✅ 保存しました。" in body(m),"profile_private_save")

async def profile_tag_case(f,case):
    _,_,kind,c,p=case.split("_")
    cat,page=int(c),int(p)
    await f.click("プロフ作成",rb"dm:profile",fixture_profile,"profile_tags_fixture")
    pattern=rb"pc:[1-9][0-9]*:open:"+kind.encode()
    items=[b for row in f.screen.buttons for b in row if
           isinstance(getattr(b,"data",None),bytes) and re.fullmatch(pattern,b.data)]
    if len(items)!=1:raise RuntimeError("TAG_PANEL_NOT_FOUND")
    await f.click(items[0].text,pattern,lambda m:sizes(m)==[3,3,2],"tag_categories")
    cat_pattern=rb"pc:[1-9][0-9]*:cat:"+str(cat).encode()
    items=[b for row in f.screen.buttons for b in row if
           isinstance(getattr(b,"data",None),bytes) and re.fullmatch(cat_pattern,b.data)]
    if len(items)!=1:raise RuntimeError("TAG_CATEGORY_NOT_FOUND")
    await f.click(items[0].text,cat_pattern,lambda m:"✅ 保存" in labels(m),"tag_category")
    for i in range(page):
        await f.click("次 ➡️",rb"pc:[1-9][0-9]*:page:"+str(i+1).encode(),
                      lambda m:"✅ 保存" in labels(m),"tag_page_"+str(i+1))
    selected_before=tuple(x for x in labels(f.screen) if x.startswith("✅ ") and x!="✅ 保存")
    candidates=[x for x in labels(f.screen) if x.startswith(("▫️ ","✅ ")) and x!="✅ 保存"]
    expected=min(12,(11,22,54,25,16,12)[cat]-page*12)
    if expected==1:expected=2
    if cat==3 and page==0:expected=12
    if cat==3 and page==1:expected=11
    if len(candidates)!=expected:raise RuntimeError("TAG_PAGE_COUNT_MISMATCH")
    for i,label in enumerate(candidates):
        value=label.removeprefix("▫️ ").removeprefix("✅ ")
        opposite=("▫️ " if label.startswith("✅ ") else "✅ ")+value
        await f.click(label,rb"pc:[1-9][0-9]*:pick:[0-9]+",lambda m:opposite in labels(m),"tag_toggle_"+str(i))
        await f.click(opposite,rb"pc:[1-9][0-9]*:pick:[0-9]+",lambda m:label in labels(m),"tag_restore_"+str(i))
    if tuple(x for x in labels(f.screen) if x.startswith("✅ ") and x!="✅ 保存")!=selected_before:
        raise RuntimeError("TAG_RESTORE_MISMATCH")
    await f.click("✅ 保存",rb"pc:[1-9][0-9]*:savepanel",fixture_profile,"tag_back_profile")

async def run(client:Any,case="search"):
    if case not in CASES:return {"status":"FAIL","error":"GAYBBS_CASE_NOT_ALLOWED","steps":[]}
    f=None
    try:
        await assert_test_account(client)
        bot=await client.get_entity("GayBBS_bot")
        if not getattr(bot,"bot",False) or str(getattr(bot,"username","")).lower()!="gaybbs_bot":
            raise RuntimeError("TARGET_NOT_BOT")
        f=Flow(client,bot)
        await f.start()
        if case in TAG_CASES:
            await profile_tag_case(f,case)
        else:
            await {"help":help_case,"search":search_case,"profile":profile_case,"utilities":utilities_case,
                   "recruit":recruit_case,"profile_fixture":profile_fixture_case}[case](f)
        return {"status":"PASS","case":case,"steps":f.steps,"no_public_post":True}
    except Exception as exc:
        safe={"OBSERVED_CALLBACK_MISSING_OR_AMBIGUOUS","DUPLICATE_FRESH_SCREEN","PREVIOUS_SCREEN_NOT_REMOVED",
              "FRESH_SCREEN_MISSING","NEW_INPUT_NOT_DELETED","TEST_ACCOUNT_NOT_REGISTERED","TEST_ACCOUNT_RECORD_INVALID",
              "TEST_ACCOUNT_MISMATCH","NONFIXTURE_DRAFT_PRESERVED","NONFIXTURE_PROFILE_PRESERVED",
              "TAG_PAGE_COUNT_MISMATCH","TAG_RESTORE_MISMATCH","POSITION_COUNT_MISMATCH"}
        return {"status":"FAIL","case":case,"steps":f.steps if f else [],
                "error":"GAYBBS_"+case.upper()+"_"+(f.stage.upper() if f else "TARGET"),
                "reason":str(exc) if str(exc) in safe else "UNCLASSIFIED"}
