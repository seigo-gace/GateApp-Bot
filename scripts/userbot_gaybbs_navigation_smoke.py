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
from userbot_room_smoke import EXPECTED_MENU, resolve_posting_menu_after_start

HELP_ROWS=[["プロフ","Room+募集","告知/予告"],["🔗ボタン作成","検索/フィルター","戻る"]]
HELP_DETAIL=[["▶ この機能を開く"],["↩ 操作説明へ戻る"]]
APPEARANCE_ROWS=[["髪型","体型","エリア","戻る"],["保存"]]
SEARCH_HOME=[2,2,2,1]
SEARCH_FILTER=[3,3,2,2]
SEARCH_RECRUIT_FILTER=[3,2]


def search_filter_screen(m, *, recruitment: bool = False) -> bool:
    if "絞り込む項目を選択" not in body(m):
        return False
    s = sizes(m)
    if recruitment:
        return s in (SEARCH_RECRUIT_FILTER, [3, 2, 2])
    return s in (SEARCH_FILTER, [3, 3, 2, 2], [2, 3, 2, 2])
TAG_PAGE_COUNTS=(1,2,5,3,2,1)
TAG_CASES=frozenset("profile_tag_"+kind+"_"+str(cat)+"_"+str(page)
    for kind in ("like","love") for cat,count in enumerate(TAG_PAGE_COUNTS) for page in range(count))
# Frozen adopted catalogs. These must not be inferred from the actual
# returned keyboard alone: omitted/renamed choices are regression failures.
APPEARANCE_VALUES={
 "h":("坊主","短髪","ソフモヒ","ベリーショート","ショート","普通","刈り上げ","パーマ","ミディアム","ロング"),
 "b":("チビ","ガッチビ","細身","細マッチョ","普通","筋肉質","マッチョ","ガッチリ","ガチムチ","ガチポ","ムッチリ","ぽっちゃり","デブ")
}
AREA_VALUES={
 "北海道":("北海道",),"東北":("青森","秋田","岩手","山形","宮城","福島"),"甲信越":("新潟","長野","山梨"),
 "北陸":("富山","石川","福井"),"北関東":("群馬","栃木","茨城"),"東京":("池袋","新宿","渋谷","品川","都心","区東部","都下"),
 "南関東":("千葉","埼玉","横須賀・湘南・小田原","横浜・川崎","町田・相模原・厚木"),
 "東海":("静岡","愛知","岐阜","三重"),"関西":("滋賀","京都","大阪キタ","大阪ミナミ","兵庫","奈良","和歌山"),
 "中国":("鳥取","島根","岡山","広島","山口"),"四国":("徳島","香川","愛媛","高知"),
 "九州":("福岡","大分","佐賀","長崎","熊本","宮崎","鹿児島"),"沖縄":("沖縄",)
}
AREA_CASES=tuple("profile_area_"+str(i) for i in range(len(AREA_VALUES)))
CHOICE_CASES=frozenset(("profile_appearance_h","profile_appearance_b")+AREA_CASES)
HELP_OPEN_CASES=frozenset("help_open_"+key for key in ("profile","room","announcement","link","search"))
SEARCH_CHOICES={
 "region":tuple(AREA_VALUES),"position":("タチ","タチリバ","リバ","ウケリバ","ウケ","S","M"),
 "purpose":("サシ","複数","見せ合い","野外/露出","掘りたい","掘られたい","掘り合い","攻めたい","攻められたい","攻め合い","イチャイチャ","飲み/飯","旅行"),
 "hair":APPEARANCE_VALUES["h"],"body":APPEARANCE_VALUES["b"]
}
SEARCH_CHOICE_CASES=frozenset("search_choice_"+kind+"_"+key for kind in ("profile","recruitment") for key in SEARCH_CHOICES if kind=="profile" or key in ("region","position","purpose"))
# Adopted search catalog snapshot (source: profileLike.ts at d34bc0a65e7d74c5cfb449bc19a800836c6ea294).
SEARCH_TAG_CATALOG=[{"name":"エロワード","items":["変態","ド変態","生交尾","淫乱","ド淫乱","ドスケベ","ガッツリ","汗だく","アへ顔","淫語","モロ感"]},{"name":"パーツ","items":["乳首","ペニス","デカマラ","ドリチン","包茎","ズルムケ","亀頭","アナル","首","頭","背中","胸筋","腹筋","お尻","足","ふともも","腕","二の腕","胸毛","毛深い","体毛薄い","パイパン"]},{"name":"プレイ","items":["やり目","即やり","エロ友","飲み/飯","旅行","言葉攻め","SM","ドS","ドM","調教","拘束","目隠し","縛られたい[緊縛]","縛りたい[緊縛]","廻したい","廻されたい","攻めたい","攻められたい","攻め合い","掘りたい","掘られたい","掘り合い","ケツなし","バニラ","イチャイチャ","サシ","3p/4p","複数","乱交","見せ合い","露出/野外","ハッテン場","目隠し待機","場所あり","場所なし","移動可","足あり","キス","フェラ","イマラチオ","ガン掘り","タフマン","種付け","電マ","玩具","張り型","ディルド","亀頭責め","乳首責め","フィスト","二本挿し","三連結","スカトロ","ション浣"]},{"name":"雰囲気/外見","items":["年上好き","老け専","年下好き","同年代","若専","誰専","デブ専","細専","ガタイ専","チビ専","イカニモ系","イモ系","リーマン","体育会系","兄貴系","ヤンチャ系","イカツイ系","ウルフ系","コング系","犬顔","猿顔","猫顔","女装","NH","男の娘"]},{"name":"着衣/装備","items":["コックリング","ケツワレ","競パン","六尺","ラグパン","シングレット","エロ下着","スポユニ","スーツ","制服","作業着","ハーネス","全頭マスク","犬マスク","アイマスク","拘束具"]},{"name":"性感帯","items":["乳首","ペニス","亀頭","アナル","口","耳","首","胸","お腹","お尻","足","腕"]}]
SEARCH_TAG_CASES=frozenset("search_tag_"+kind+"_"+str(i)+"_"+str(p) for kind in ("like","love") for i,c in enumerate(SEARCH_TAG_CATALOG) for p in range((len(c["items"])+11)//12))
CASES=frozenset(("help","search","profile","utilities","recruit","profile_fixture","report43"))|TAG_CASES|CHOICE_CASES|HELP_OPEN_CASES|SEARCH_CHOICE_CASES|SEARCH_TAG_CASES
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

def button_rows(m):
    raw=getattr(getattr(m,"reply_markup",None),"rows",None)
    if raw is not None:
        return [row.buttons for row in raw]
    return list(getattr(m,"buttons",None) or [])

def callback(m,label,pattern):
    found=[]
    for row in button_rows(m):
        for b in row:
            text=getattr(b,"text",None)
            if text is None and hasattr(b,"button"):
                text=getattr(b.button,"text",None)
            data=getattr(b,"data",None)
            if data is None and hasattr(b,"button"):
                data=getattr(b.button,"data",None)
            if str(text)!=label or not isinstance(data,bytes):
                continue
            if re.fullmatch(pattern,data):
                found.append(b)
    if len(found)!=1:
        raise RuntimeError("OBSERVED_CALLBACK_MISSING_OR_AMBIGUOUS")
    return found[0]

def fingerprint(m):
    # Used in memory only. Never emit raw messages or callback data.
    raw=m.to_dict() if callable(getattr(m,"to_dict",None)) else None
    btn_rows=[]
    for row in button_rows(m):
        btn_rows.append(tuple((getattr(b,"text",None),getattr(b,"data",None)) for b in row))
    return (getattr(m,"edit_date",None),body(m),repr(raw) if raw is not None else tuple(btn_rows))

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

    async def wait(self,old,predicate,previous=None,clicked_at=None):
        from datetime import datetime, timezone, timedelta
        from userbot_room_smoke import _as_utc
        if clicked_at is None:
            clicked_at = datetime.now(timezone.utc)
        window = _as_utc(clicked_at) - timedelta(seconds=15)
        # Match resident single-step smokes; allow slow in-place DM wizard edits.
        for _ in range(40):
            if previous is not None:
                refreshed = await self.client.get_messages(self.bot, ids=previous)
                if refreshed and predicate(refreshed):
                    updated = _as_utc(refreshed.edit_date or refreshed.date)
                    if updated and updated >= window:
                        self.screen = refreshed
                        return refreshed
            candidates=[m for m in await self.recent()
                        if old.get(m.id)!=fingerprint(m) and predicate(m)]
            if len(candidates)>1:
                by_previous=[m for m in candidates if previous is not None and m.id==previous]
                if len(by_previous)==1:
                    self.screen=by_previous[0]
                    return by_previous[0]
                raise RuntimeError("DUPLICATE_FRESH_SCREEN")
            if candidates:
                m=candidates[0]
                self.screen=m
                return m
            await asyncio.sleep(.5)
        raise RuntimeError("FRESH_SCREEN_MISSING")

    async def start(self):
        """Same posting-menu resolution contract as resident bot_start_menu."""
        self.stage="MENU"
        from datetime import datetime, timezone
        before=await self.client.get_messages(self.bot,limit=1)
        cursor=before[0].id if before else 0
        clicked_at=datetime.now(timezone.utc)
        await self.client.send_message(self.bot,"/start")
        for _ in range(25):
            picked=await resolve_posting_menu_after_start(self.client,self.bot,cursor,clicked_at)
            if picked:
                self.screen=picked
                self.steps.append("menu_exact_11")
                return
            await asyncio.sleep(1)
        raise RuntimeError("FRESH_SCREEN_MISSING")

    async def click(self,label,pattern,predicate,stage):
        from datetime import datetime, timezone
        self.stage=stage
        current=self.screen
        button=callback(current,label,pattern)
        old=await self.snapshot()
        clicked_at=datetime.now(timezone.utc)
        await button.click()
        await self.wait(old,predicate,current.id,clicked_at)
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

async def report43_case(f):
    # Dedicated account only; no public post or saved-profile changes.
    profile_editor=lambda m:sizes(m) in ([3,2,2,2],[3,2,2,2,1]) and "プロフィール｜相手募集と共通入力" in body(m)
    await f.click("操作説明",rb"dm:help",
                  lambda m:rows(m)==HELP_ROWS,"report43_help")
    await f.click("プロフ",rb"help:topic:[1-9][0-9]*:profile",
                  lambda m:rows(m)==HELP_DETAIL and "プロフ｜" in body(m),"report43_profile_help")
    await f.click("▶ この機能を開く",rb"help:open:[1-9][0-9]*:profile",
                  profile_editor,"report43_profile_open")
    await f.click("キャンセル",rb"pc:[1-9][0-9]*:cancel",
                  lambda m:rows(m)==EXPECTED_MENU,"report43_profile_cancel")
    await f.click("操作説明",rb"dm:help",
                  lambda m:rows(m)==HELP_ROWS,"report43_help_reopen")
    await f.click("プロフ",rb"help:topic:[1-9][0-9]*:profile",
                  lambda m:rows(m)==HELP_DETAIL and "プロフ｜" in body(m),"report43_profile_help2")
    await f.click("▶ この機能を開く",rb"help:open:[1-9][0-9]*:profile",
                  profile_editor,"report43_profile_reopen")
    await f.input("自己紹介\nE2E43\n175 80 40\n報告43プロフ検証",
                  lambda m:profile_editor(m) and "E2E43" in body(m),"report43_profile_input")
    await f.click("キャンセル",rb"pc:[1-9][0-9]*:cancel",
                  lambda m:rows(m)==EXPECTED_MENU,"report43_profile_cleanup")
    await f.click("操作説明",rb"dm:help",
                  lambda m:rows(m)==HELP_ROWS,"report43_help_search")
    await f.click("検索/フィルター",rb"help:topic:[1-9][0-9]*:search",
                  lambda m:rows(m)==HELP_DETAIL,"report43_detail")
    old=await f.snapshot()
    sent=await f.client.send_message(f.bot,"E2E報告43検証")
    await f.wait(old,lambda m:"保存・反映されていません" in body(m))
    if await f.client.get_messages(f.bot,ids=sent.id) is None:
        raise RuntimeError("REPORT43_UNCLAIMED_INPUT_LOST")
    f.steps.append("report43_unclaimed_preserved")
    await f.click("↩ 操作説明へ戻る",rb"help:home:[1-9][0-9]*",lambda m:rows(m)==HELP_ROWS,"report43_help_home")
    await f.click("戻る",rb"help:back:[1-9][0-9]*",lambda m:rows(m)==EXPECTED_MENU,"report43_menu_after_unclaimed")
    home=lambda m:sizes(m)==SEARCH_HOME and "🎛 詳細フィルター" in labels(m)
    await f.click("検索/フィルター",rb"dm:search",home,"report43_editor")
    await f.click("条件クリア",rb"search:clear:[1-9][0-9]*",home,"report43_clear")
    await f.click("🔍 キーワード検索",rb"search:keyword:[1-9][0-9]*",
                  lambda m:"80文字以内" in body(m),"report43_prompt")
    await f.input("E2E報告43検証",lambda m:home(m) and "キーワード：E2E報告43検証" in body(m),"report43_input")
    await f.click("条件クリア",rb"search:clear:[1-9][0-9]*",
                  lambda m:home(m) and "キーワード：指定なし" in body(m),"report43_cleanup")
    await f.click("↩ 戻る",rb"search:back:[1-9][0-9]*",
                  lambda m:rows(m)==EXPECTED_MENU,"report43_back")

async def help_open_case(f,case):
    key=case.removeprefix("help_open_")
    name,heading={
        "profile":("プロフ","プロフ｜"),"room":("Room+募集","募集+Room｜"),
        "announcement":("告知/予告","告知/予告｜"),
        "link":("🔗ボタン作成","ボタン作成｜"),"search":("検索/フィルター","検索/フィルター｜"),
    }[key]
    home=lambda m:rows(m)==HELP_ROWS and "知りたい機能" in body(m)
    await f.click("操作説明",rb"dm:help",home,"help_open_home")
    await f.click(name,rb"help:topic:[1-9][0-9]*:"+key.encode(),
                  lambda m:rows(m)==HELP_DETAIL and heading in body(m),"help_open_detail")
    def target(m):
        # Fixed initial/editor layouts from the adopted production source.
        # Unexpected resumed state must not be treated as another feature.
        if key=="profile":
            return sizes(m) in ([3,2,2,2],[3,2,2,2,1]) and "プロフィール｜相手募集と共通入力" in body(m)
        if key=="room":
            return rows(m)==[["Room作成","Room持ち込み"],["キャンセル"]]
        if key=="announcement":
            return rows(m)==[["キャンセル"]] and "1行目：タイトル" in body(m) and "2行目：説明" in body(m)
        if key=="link":
            return rows(m)==[["キャンセル"]] and "🔗ボタンを作成する上で一緒に投稿" in body(m)
        return sizes(m)==SEARCH_HOME and "🎛 詳細フィルター" in labels(m)
    previous=f.screen.id
    await f.click("▶ この機能を開く",rb"help:open:[1-9][0-9]*:"+key.encode(),target,"help_open_actual_destination")
    # Flow.wait already checked the earlier Bot screen is either updated or
    # absent, so a duplicate/old help screen cannot be counted as success.
    f.steps.append("help_open_previous_screen_retired")

async def search_case(f):
    home=lambda m:sizes(m)==SEARCH_HOME and "🎛 詳細フィルター" in labels(m)
    filt=lambda m:search_filter_screen(m) and "#Like" in labels(m) and "#Love" in labels(m)
    await f.click("検索/フィルター",rb"dm:search",home,"search_home")
    # This test changes only the resident test account's transient search criteria.
    await f.click("条件クリア",rb"search:clear:[1-9][0-9]*",
                  lambda m:home(m) and "キーワード：指定なし" in body(m) and "✅ プロフ" in labels(m),"search_clear")
    await f.click("🎛 詳細フィルター",rb"search:filter:[1-9][0-9]*",filt,"search_filter")
    for label,key,display in [("📍 エリア","region","エリア"),("ポジション","position","ポジション"),
                              ("目的","purpose","目的"),("髪型","hair","髪型"),("体型","body","体型")]:
        pattern=rb"search:panel:[1-9][0-9]*:"+key.encode()
        await f.click(label,pattern,lambda m:display+"を選択" in body(m) and "↩ 戻る" in labels(m),"search_panel_"+key)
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
    region_names=("東北","甲信越","北陸","北関東","東京","南関東","東海","関西","中国","四国","九州")
    blocks=lambda m:(option_values(m)==tuple(AREA_VALUES) and sizes(m)==area_layout(tuple(AREA_VALUES))
                     and "全国13ブロック" in body(m))
    await f.click("エリア",rb"pf:ap:[1-9][0-9]*:area",blocks,"profile_area")
    blocks_layout=normalized_buttons(f.screen)
    for region in region_names:
        title=next((v for v in labels(f.screen) if v in ("▫️ "+region,"✅ "+region)),None)
        if title is None:raise RuntimeError("REGION_BUTTON_MISSING")
        await f.click(title,rb"pf:ar:[1-9][0-9]*:r:[0-9]+",
                      lambda m:region+"｜エリアを選択" in body(m) and "↩ 戻る" in labels(m),"profile_region_"+str(region_names.index(region)))
        await f.click("↩ 戻る",rb"pf:ar:[1-9][0-9]*:back",
                      lambda m:blocks(m) and normalized_buttons(m)==blocks_layout,"profile_region_back_"+str(region_names.index(region)))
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
    appearance_text,appearance_layout=await reconcile_appearance_area_unset(f,body(f.screen),normalized_buttons(f.screen))
    f.steps[-1]="profile_fixture_appearance"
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

def option_values(m):
    return tuple(x.removeprefix("▫️ ").removeprefix("✅ ") for x in labels(m)
                 if x.startswith(("▫️ ","✅ ")) and x!="✅ 保存")

def selected_values(m):
    return tuple(x.removeprefix("✅ ") for x in labels(m) if x.startswith("✅ ") and x!="✅ 保存")

def normalized_buttons(m):
    # Compare real button transport, label, row and native style, ignoring
    # only the changing revision component of an observed callback.
    raw_rows=getattr(getattr(m,"reply_markup",None),"rows",None)
    result=[]
    for row in raw_rows if raw_rows is not None else (getattr(m,"buttons",None) or []):
        cells=row.buttons if hasattr(row,"buttons") else row
        out=[]
        for b in cells:
            native=getattr(b,"button",b)
            action=getattr(native,"type",None)
            data=getattr(b,"data",None) or getattr(native,"data",None) or getattr(action,"data",None)
            if isinstance(data,bytes):
                try:d=data.decode("ascii")
                except UnicodeDecodeError:d="NON_ASCII_CALLBACK"
                d=re.sub(r"(?<=:)[1-9][0-9]*(?=:|$)","REV",d,count=1)
                transport=("callback",d)
            else:
                url=getattr(b,"url",None) or getattr(native,"url",None) or getattr(action,"url",None)
                copy=getattr(native,"copy_text",None) or getattr(action,"copy_text",None)
                transport=("url",url) if url else ("copy",copy) if copy else ("type",type(action or native).__name__)
            style=getattr(native,"style",None)
            if hasattr(style,"to_dict"):style=style.to_dict()
            out.append((b.text,transport,repr(style)))
        result.append(tuple(out))
    return tuple(result)

def area_layout(values):
    entries=list(values)+["↩ 戻る"]
    cols=2 if any(len(v)>=9 for v in values) else 4 if len(entries)%3==1 and len(entries)>=7 else 3
    return [len(entries[i:i+cols]) for i in range(0,len(entries),cols)]+[1]

async def reconcile_appearance_area_unset(f,appearance_text,appearance_layout):
    if "エリア：未設定" in appearance_text:
        return appearance_text,appearance_layout
    region_names=list(AREA_VALUES)
    blocks=lambda m:(option_values(m)==tuple(AREA_VALUES) and sizes(m)==area_layout(tuple(AREA_VALUES))
                     and "全国13ブロック" in body(m))
    await f.click("エリア",rb"pf:ap:[1-9][0-9]*:area",blocks,"choice_area_reconcile_open")
    blocks_layout=normalized_buttons(f.screen)
    for index,region in enumerate(region_names):
        values=AREA_VALUES[region]
        title=next((v for v in labels(f.screen) if v in (f"▫️ {region}",f"✅ {region}")),None)
        if title is None:
            continue
        if len(values)==1:
            if title.startswith("✅ "):
                pick=rb"pf:ar:[1-9][0-9]*:r:"+str(index).encode()
                await f.click(title,pick,lambda m,region=region:blocks(m) and f"✅ {region}" not in labels(m),
                              "choice_area_reconcile_block")
            continue
        open_label=f"✅ {region}" if f"✅ {region}" in labels(f.screen) else f"▫️ {region}"
        await f.click(open_label,rb"pf:ar:[1-9][0-9]*:r:"+str(index).encode(),
                      lambda m,region=region:region+"｜エリアを選択" in body(m),
                      "choice_area_reconcile_open_region")
        children=lambda m,expected=values,region=region:(option_values(m)==expected
                     and sizes(m)==area_layout(expected) and region+"｜エリアを選択" in body(m))
        for i,value in enumerate(values):
            sel=f"✅ {value}"
            if sel in labels(f.screen):
                await f.click(sel,rb"pf:ar:[1-9][0-9]*:a:"+str(i).encode(),
                              lambda m,children=children,value=value:children(m) and value not in selected_values(m),
                              "choice_area_reconcile_child")
        await f.click("↩ 戻る",rb"pf:ar:[1-9][0-9]*:back",
                      lambda m,blocks_layout=blocks_layout:blocks(m) and normalized_buttons(m)==blocks_layout,
                      "choice_area_reconcile_region_back")
    await f.click("↩ 戻る",rb"pf:ar:[1-9][0-9]*:back",
                  lambda m:rows(m)==APPEARANCE_ROWS and "エリア：未設定" in body(m),
                  "choice_area_reconcile_back")
    appearance_text=body(f.screen)
    appearance_layout=normalized_buttons(f.screen)
    if "エリア：未設定" not in appearance_text:
        raise RuntimeError("AREA_FIXTURE_NOT_EMPTY")
    return appearance_text,appearance_layout

async def ensure_choice_fixture(f):
    opened=lambda m:"プロフィール｜相手募集と共通入力" in body(m)
    await f.click("プロフ作成",rb"dm:profile",opened,"choice_fixture_open")
    if fixture_profile(f.screen):
        f.steps[-1]="choice_fixture"
        return
    if "【入力済みプレビュー】" in body(f.screen) or not any("アルバム 0/5" in x for x in labels(f.screen)):
        raise RuntimeError("NONFIXTURE_PROFILE_PRESERVED")
    await f.input(TEST_PROFILE_TITLE+"\nE2Eテスト\n170 70 30\n非公開の自動検証",fixture_profile,"choice_fixture_input")

async def profile_choice_case(f,case):
    await ensure_choice_fixture(f)
    parent_text=body(f.screen)
    parent_layout=normalized_buttons(f.screen)
    await f.click("容姿/エリア",rb"pc:[1-9][0-9]*:appearance",
                  lambda m:rows(m)==APPEARANCE_ROWS,"choice_appearance")
    appearance_text=body(f.screen)
    appearance_layout=normalized_buttons(f.screen)
    if case.startswith("profile_appearance_"):
        key=case[-1]
        expected=APPEARANCE_VALUES[key]
        layout=[3,3,3,2,1] if key=="h" else [3,3,3,3,2,1]
        await f.click("髪型" if key=="h" else "体型",rb"pf:ap:[1-9][0-9]*:open:"+key.encode(),
                      lambda m:sizes(m)==layout and option_values(m)==expected,"choice_catalog")
        original=selected_values(f.screen)
        if len(original)>1:raise RuntimeError("CHOICE_MULTIPLE_SELECTION")
        pattern=rb"pf:ap:[1-9][0-9]*:"+key.encode()+rb":[0-9]+"
        if original:
            await f.click("✅ "+original[0],pattern,lambda m:not selected_values(m),"choice_clear_original")
        for i,value in enumerate(expected):
            await f.click("▫️ "+value,pattern,lambda m:sizes(m)==layout and option_values(m)==expected and selected_values(m)==(value,) and "現在："+value in body(m),"choice_select_"+str(i))
            await f.click("✅ "+value,pattern,lambda m:sizes(m)==layout and option_values(m)==expected and not selected_values(m) and "現在：未設定" in body(m),"choice_clear_"+str(i))
        if original:
            await f.click("▫️ "+original[0],pattern,lambda m:selected_values(m)==original,"choice_restore_original")
        await f.click("↩ 戻る",rb"pf:ap:[1-9][0-9]*:back",
                      lambda m:body(m)==appearance_text and normalized_buttons(m)==appearance_layout,"choice_appearance_back")
    else:
        appearance_text,appearance_layout=await reconcile_appearance_area_unset(
            f,appearance_text,appearance_layout)
        index=int(case.rsplit("_",1)[1])
        region=list(AREA_VALUES)[index]
        expected=AREA_VALUES[region]
        blocks=lambda m:option_values(m)==tuple(AREA_VALUES) and sizes(m)==area_layout(tuple(AREA_VALUES)) and "全国13ブロック" in body(m)
        await f.click("エリア",rb"pf:ap:[1-9][0-9]*:area",blocks,"choice_catalog")
        blocks_layout=normalized_buttons(f.screen)
        if len(expected)==1:
            p=rb"pf:ar:[1-9][0-9]*:r:"+str(index).encode()
            await f.click("▫️ "+region,p,lambda m:blocks(m) and selected_values(m)==(region,) and region+" ＞ "+region in body(m),"choice_select_0")
            await f.click("✅ "+region,p,lambda m:blocks(m) and not selected_values(m),"choice_clear_0")
        else:
            children=lambda m:option_values(m)==expected and sizes(m)==area_layout(expected) and region+"｜エリアを選択" in body(m)
            await f.click("▫️ "+region,rb"pf:ar:[1-9][0-9]*:r:"+str(index).encode(),children,"choice_region_open")
            for i,value in enumerate(expected):
                p=rb"pf:ar:[1-9][0-9]*:a:"+str(i).encode()
                await f.click("▫️ "+value,p,lambda m:children(m) and selected_values(m)==(value,) and region+" ＞ "+value in body(m),"choice_select_"+str(i))
                await f.click("✅ "+value,p,lambda m:children(m) and not selected_values(m) and "現在：未設定" in body(m),"choice_clear_"+str(i))
            await f.click("↩ 戻る",rb"pf:ar:[1-9][0-9]*:back",lambda m:blocks(m) and normalized_buttons(m)==blocks_layout,"choice_region_back")
        await f.click("↩ 戻る",rb"pf:ar:[1-9][0-9]*:back",lambda m:body(m)==appearance_text and normalized_buttons(m)==appearance_layout,"choice_appearance_back")
    await f.click("戻る",rb"pf:ap:[1-9][0-9]*:back",lambda m:fixture_profile(m) and body(m)==parent_text and normalized_buttons(m)==parent_layout,"choice_parent_back")

def choice_required(case):
    if case not in CHOICE_CASES:return set()
    count=len(APPEARANCE_VALUES[case[-1]]) if case.startswith("profile_appearance_") else len(list(AREA_VALUES.values())[int(case.rsplit("_",1)[1])])
    required={"menu_exact_11","choice_fixture","choice_appearance","choice_catalog","choice_appearance_back","choice_parent_back"}
    required|={prefix+str(i) for prefix in ("choice_select_","choice_clear_") for i in range(count)}
    if case.startswith("profile_area_") and count>1:required|={"choice_region_open","choice_region_back"}
    return required

def search_choice_required(case):
    key=case.rsplit("_",1)[1]
    return {"menu_exact_11","search_choice_home","search_choice_clear","search_choice_filter","search_choice_catalog","search_choice_parent","search_choice_home_back","search_choice_menu_back"}|{prefix+str(i) for i in range(len(SEARCH_CHOICES[key])) for prefix in ("search_choice_select_","search_choice_clear_")}|({"search_choice_kind"} if "_recruitment_" in case else set())

async def search_choice_case(f,case):
    _,_,kind,key=case.split("_")
    display={"region":"エリア","position":"ポジション","purpose":"目的","hair":"髪型","body":"体型"}[key]
    expected=SEARCH_CHOICES[key]
    home=lambda m:sizes(m)==SEARCH_HOME and "🎛 詳細フィルター" in labels(m)
    await f.click("検索/フィルター",rb"dm:search",home,"search_choice_home")
    await f.click("条件クリア",rb"search:clear:[1-9][0-9]*",lambda m:home(m) and "✅ プロフ" in labels(m) and "キーワード：指定なし" in body(m),"search_choice_clear")
    if kind=="recruitment":
        await f.click("▫️ 相手募集",rb"search:kind:[1-9][0-9]*:recruitment",lambda m:home(m) and "✅ 相手募集" in labels(m),"search_choice_kind")
    filt=lambda m:search_filter_screen(m,recruitment=kind=="recruitment")
    await f.click("🎛 詳細フィルター",rb"search:filter:[1-9][0-9]*",filt,"search_choice_filter")
    parent_body=body(f.screen)
    parent_rows=normalized_buttons(f.screen)
    layout=[min(3,len(expected)-i) for i in range(0,len(expected),3)]+[1]
    catalog=lambda m:option_values(m)==expected and sizes(m)==layout and display+"を選択" in body(m)
    await f.click("📍 エリア" if key=="region" else display,rb"search:panel:[1-9][0-9]*:"+key.encode(),catalog,"search_choice_catalog")
    if selected_values(f.screen):raise RuntimeError("SEARCH_CLEAR_NOT_EFFECTIVE")
    for i,value in enumerate(expected):
        p=rb"search:pick:[1-9][0-9]*:"+key.encode()+rb":"+str(i).encode()
        await f.click("▫️ "+value,p,lambda m:catalog(m) and selected_values(m)==(value,) and display+"："+value in body(m),"search_choice_select_"+str(i))
        await f.click("✅ "+value,p,lambda m:catalog(m) and not selected_values(m) and display+"：指定なし" in body(m),"search_choice_clear_"+str(i))
    await f.click("↩ 戻る",rb"search:filter:[1-9][0-9]*",lambda m:filt(m) and body(m)==parent_body and normalized_buttons(m)==parent_rows,"search_choice_parent")
    await f.click("↩ 戻る",rb"search:back:[1-9][0-9]*",home,"search_choice_home_back")
    await f.click("↩ 戻る",rb"search:back:[1-9][0-9]*",lambda m:rows(m)==EXPECTED_MENU,"search_choice_menu_back")

def search_tag_required(case):
    _,_,kind,category,page=case.split("_")
    category,page=int(category),int(page)
    count=len(SEARCH_TAG_CATALOG[category]["items"][page*12:(page+1)*12])
    return {"menu_exact_11","search_tag_home","search_tag_clear","search_tag_filter","search_tag_categories","search_tag_page_0","search_tag_parent","search_tag_filter_back","search_tag_home_back","search_tag_menu_back"}|{"search_tag_page_"+str(p) for p in range(1,page+1)}|{prefix+str(i) for i in range(count) for prefix in ("search_tag_select_","search_tag_clear_")}|({"search_tag_previous_page","search_tag_forward_again"} if page else set())

async def search_tag_case(f,case):
    _,_,kind,cat,page=case.split("_")
    cat,page=int(cat),int(page)
    category=SEARCH_TAG_CATALOG[cat]
    home=lambda m:sizes(m)==SEARCH_HOME and "🎛 詳細フィルター" in labels(m)
    filt=lambda m:search_filter_screen(m) and "#Like" in labels(m) and "#Love" in labels(m)
    await f.click("検索/フィルター",rb"dm:search",home,"search_tag_home")
    await f.click("条件クリア",rb"search:clear:[1-9][0-9]*",lambda m:home(m) and "✅ プロフ" in labels(m),"search_tag_clear")
    await f.click("🎛 詳細フィルター",rb"search:filter:[1-9][0-9]*",filt,"search_tag_filter")
    filter_body,filter_rows=body(f.screen),normalized_buttons(f.screen)
    label="#Like" if kind=="like" else "#Love"
    cat_names=tuple(c["name"] for c in SEARCH_TAG_CATALOG)
    cats=lambda m:sizes(m)==[3,3,1] and option_values(m)==cat_names and "分類を選択" in body(m)
    await f.click(label,rb"search:tag:[1-9][0-9]*:"+kind.encode(),cats,"search_tag_categories")
    category_body,category_rows=body(f.screen),normalized_buttons(f.screen)
    prefix=rb"search:tagpage:[1-9][0-9]*:"+kind.encode()+rb":"+str(cat).encode()+rb":"
    def values(p):return tuple(category["items"][p*12:(p+1)*12])
    def page_matches(m,p):
        expected=values(p)
        nav=[(1 if p else 0)+(1 if (p+1)*12<len(category["items"]) else 0)]
        layout=[min(3,len(expected)-i) for i in range(0,len(expected),3)]+([nav[0]] if nav[0] else [])+[2]
        return option_values(m)==expected and sizes(m)==layout and category["name"]+"：1件選択" in body(m)
    await f.click("▫️ "+category["name"],prefix+rb"0",lambda m:page_matches(m,0),"search_tag_page_0")
    for p in range(1,page+1):
        await f.click("次へ ▶",prefix+str(p).encode(),lambda m:page_matches(m,p),"search_tag_page_"+str(p))
    if page:
        await f.click("◀ 前へ",prefix+str(page-1).encode(),lambda m:page_matches(m,page-1),"search_tag_previous_page")
        await f.click("次へ ▶",prefix+str(page).encode(),lambda m:page_matches(m,page),"search_tag_forward_again")
    if selected_values(f.screen):raise RuntimeError("SEARCH_CLEAR_NOT_EFFECTIVE")
    for i,value in enumerate(values(page)):
        pick=rb"search:tagpick:[1-9][0-9]*:"+kind.encode()+rb":"+str(cat).encode()+rb":"+str(page*12+i).encode()
        await f.click("▫️ "+value,pick,lambda m:page_matches(m,page) and selected_values(m)==(value,) and label+"："+value in body(m),"search_tag_select_"+str(i))
        await f.click("✅ "+value,pick,lambda m:page_matches(m,page) and not selected_values(m) and label+"：指定なし" in body(m),"search_tag_clear_"+str(i))
    await f.click("↩ 分類へ",rb"search:tag:[1-9][0-9]*:"+kind.encode(),lambda m:cats(m) and body(m)==category_body and normalized_buttons(m)==category_rows,"search_tag_parent")
    await f.click("↩ 戻る",rb"search:filter:[1-9][0-9]*",lambda m:filt(m) and body(m)==filter_body and normalized_buttons(m)==filter_rows,"search_tag_filter_back")
    await f.click("↩ 戻る",rb"search:back:[1-9][0-9]*",home,"search_tag_home_back")
    await f.click("↩ 戻る",rb"search:back:[1-9][0-9]*",lambda m:rows(m)==EXPECTED_MENU,"search_tag_menu_back")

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
        elif case in CHOICE_CASES:
            await profile_choice_case(f,case)
        elif case in HELP_OPEN_CASES:
            await help_open_case(f,case)
        elif case in SEARCH_CHOICE_CASES:
            await search_choice_case(f,case)
        elif case in SEARCH_TAG_CASES:
            await search_tag_case(f,case)
        else:
            await {"help":help_case,"search":search_case,"profile":profile_case,"utilities":utilities_case,
                   "recruit":recruit_case,"profile_fixture":profile_fixture_case,"report43":report43_case}[case](f)
        return {"status":"PASS","case":case,"steps":f.steps,"no_public_post":True}
    except Exception as exc:
        safe={"OBSERVED_CALLBACK_MISSING_OR_AMBIGUOUS","DUPLICATE_FRESH_SCREEN","PREVIOUS_SCREEN_NOT_REMOVED",
              "FRESH_SCREEN_MISSING","NEW_INPUT_NOT_DELETED","TEST_ACCOUNT_NOT_REGISTERED","TEST_ACCOUNT_RECORD_INVALID",
              "TEST_ACCOUNT_MISMATCH","NONFIXTURE_DRAFT_PRESERVED","NONFIXTURE_PROFILE_PRESERVED",
              "TAG_PAGE_COUNT_MISMATCH","TAG_RESTORE_MISMATCH","POSITION_COUNT_MISMATCH"}
        detail=str(exc)
        return {"status":"FAIL","case":case,"steps":f.steps if f else [],
                "error":"GAYBBS_"+case.upper()+"_"+(f.stage.upper() if f else "TARGET"),
                "reason":detail if detail in safe or isinstance(exc,RuntimeError) else "UNCLASSIFIED"}
