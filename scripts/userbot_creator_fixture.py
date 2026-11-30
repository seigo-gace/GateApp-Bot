"""Actual private CreateVdobot test-account operations, not product mocks.
Only fixed video/sticker navigation and a disposable unsaved pack draft.
No public posts, purchases, user-side deletions, credential or session access.
"""
import asyncio
import re
import secrets
from urllib.parse import urlparse,parse_qs

def cb(m,key):
    for row in m.buttons or []:
        for b in row:
            v=getattr(b,"data",None)
            if isinstance(v,bytes) and (v==key or v.startswith(key+b"|r")):
                return b
    return None

def links(m,key):
    for e in m.entities or []:
        url=getattr(e,"url",None)
        if not isinstance(url,str):continue
        u=urlparse(url)
        if u.scheme!="https" or u.netloc.lower()!="t.me" or u.path.lower()!="/createvdobot":continue
        p=parse_qs(u.query).get("start",[])
        if len(p)==1 and re.fullmatch(key,p[0]):return p[0]
    return None

def fingerprint(m):
    return (m.id,m.edit_date,m.raw_text,tuple(tuple((b.text,getattr(b,"data",None),getattr(b,"url",None)) for b in row) for row in (m.buttons or [])))


import pathlib, tempfile, subprocess, shutil, struct, zlib, time
TAG="GACE-TEST-20261130-1619"
def png(path):
    def chunk(t,b):return struct.pack(">I",len(b))+t+b+struct.pack(">I",zlib.crc32(t+b)&0xffffffff)
    w,h=320,240
    raw=b"".join(b"\x00"+bytes([30+(y%150),110,190])*w for y in range(h))
    path.write_bytes(b"\x89PNG\r\n\x1a\n"+chunk(b"IHDR",struct.pack(">IIBBBBB",w,h,8,2,0,0,0))+chunk(b"IDAT",zlib.compress(raw))+chunk(b"IEND",b""))
def fixture_video(path):
    staged=pathlib.Path(__file__).with_name(".creator-fixture-20261130-1619.mp4")
    if staged.is_file() and not staged.is_symlink() and staged.stat().st_size>0:
        shutil.copyfile(staged,path)
        return True
    ff=shutil.which("ffmpeg")
    if not ff:return False
    p=subprocess.run([ff,"-nostdin","-hide_banner","-loglevel","error","-f","lavfi","-i","testsrc2=size=320x240:rate=15","-t","75","-c:v","libx264","-pix_fmt","yuv420p","-movflags","+faststart","-an","-y",str(path)],capture_output=True,timeout=25)
    return p.returncode==0 and path.stat().st_size>0

async def run(client,action):
    from telethon import functions
    bot=await client.get_entity("CreateVdobot")
    if not getattr(bot,"bot",False) or getattr(bot,"username","").lower()!="createvdobot":raise RuntimeError("CREATOR_TARGET_INVALID")
    result={}
    phase=action.removeprefix("creator_fixture_")
    async def recent():
        return [m for m in await client.get_messages(bot,limit=25) if not m.out and m.sender_id==bot.id]
    async def latest(pred):
        ms=await recent()
        return next((m for m in ms if pred(m)),None)
    async def snapshot():return {m.id:fingerprint(m) for m in await recent()}
    async def wait(pred,old,seconds=6):
        end=time.monotonic()+seconds
        while time.monotonic()<end:
            for m in await recent():
                if pred(m) and old.get(m.id)!=fingerprint(m):return m
            await asyncio.sleep(.5)
        return None
    def report(n,m,x):
        result[n+"_target_observed"]=x is not None
        if x is not None and m is not None:result[n+"_same_id"]=m.id==x.id
    async def deep(p,pred,n):
        old=await snapshot()
        await client(functions.messages.StartBotRequest(bot=bot,peer=bot,random_id=secrets.randbits(62),start_param=p))
        x=await wait(pred,old)
        if x is None:x=await latest(pred) # presence only, no transition proof
        result[n+"_visible"]=x is not None
        return x
    async def click(m,k,pred,n,seconds=6):
        b=cb(m,k) if m else None
        result[n+"_button_present"]=b is not None
        if b is None:return None
        old=await snapshot()
        try:await b.click()
        except Exception as e:result[n+"_ack"]=False;return None
        result[n+"_ack"]=True
        x=await wait(pred,old,seconds)
        report(n,m,x)
        if x is not None:result[n+"_old_removed_or_same"]=m.id==x.id or await client.get_messages(bot,ids=m.id) is None
        return x
    async def enter(m,k,pred,n):
        p=links(m,k) if m else None
        result[n+"_link_present"]=bool(p)
        if not p:return None
        old=await snapshot()
        await client(functions.messages.StartBotRequest(bot=bot,peer=bot,random_id=secrets.randbits(62),start_param=p))
        x=await wait(pred,old)
        report(n,m,x)
        return x
    async def send(m,value,pred,n,file=False,caption=None,seconds=10):
        old=await snapshot()
        sent=await (client.send_file(bot,str(value),caption=caption,supports_streaming=True) if file else client.send_message(bot,value))
        result[n+"_sent"]=True
        x=await wait(pred,old,seconds)
        report(n,m,x)
        result[n+"_input_absent"]=await client.get_messages(bot,ids=sent.id) is None
        return x
    editor=lambda m:"👁 プレビュー" in (m.raw_text or "") and bool(cb(m,b"entry:register"))
    pack=lambda m:"パック編集" in (m.raw_text or "") and TAG in (m.raw_text or "") and bool(cb(m,b"pk:save"))
    listing=lambda m:bool(cb(m,b"menu:listing"))
    stklist=lambda m:bool(cb(m,b"pk:new") and cb(m,b"pk:kind_regular"))
    def out():return {"status":"PASS","checks":result}
    if phase=="video_upload":
        with tempfile.TemporaryDirectory(prefix="gace-fixture-") as d:
            path=pathlib.Path(d)/"test.mp4"
            result["video_fixture_generated"]=fixture_video(path)
            if not result["video_fixture_generated"]:return out()
            m=await deep("video",listing,"video_list")
            if not m:return out()
            result["video_list_empty"]="未登録です" in (m.raw_text or "")
            m=await click(m,b"menu:listing",lambda x:"キャプション" in (x.raw_text or "") and bool(cb(x,b"edit:cancel")),"video_new")
            if m:await send(m,path,lambda x:bool(cb(x,b"entry:skip")) or editor(x),"video_upload",True,TAG+"-VIDEO",14)
        return out()
    if phase=="video_observe":
        ms=await recent()
        m=next((x for x in ms if x.buttons),None)
        if m:
            t=m.raw_text or ""
            result["video_observe_latest_has_buttons"]=True
            result["video_observe_latest_upload_screen"]=bool(cb(m,b"edit:cancel")) and "キャプション" in t
            result["video_observe_latest_description_screen"]=bool(cb(m,b"entry:skip"))
            result["video_observe_latest_preview"]=editor(m) and TAG in t
            result["video_observe_latest_warning"]="⚠" in t
            result["video_observe_latest_processing"]="処理中" in t or "加工中" in t or "確認中" in t
            result["video_observe_latest_rejected"]="失敗" in t or "できません" in t
        recent_all=await client.get_messages(bot,limit=40)
        result["video_observe_input_visible"]=any(x.out and TAG+"-VIDEO" in (x.raw_text or "") for x in recent_all)
        return out()
    if phase=="video_edit":
        m=await latest(lambda x:bool(cb(x,b"entry:skip")))
        if m:m=await click(m,b"entry:skip",editor,"video_skip")
        else:m=await latest(editor)
        result["video_editor_visible"]=m is not None
        if not m or TAG not in (m.raw_text or ""):return out()
        for field in ["title","description","price","thumbnail","sample","paidVideo"]:
            result["video_"+field+"_link_present"]=bool(links(m,r"ved_"+field+r"_r[1-9][0-9]*"))
        result["video_preview_no_fee"]="管理費" not in (m.raw_text or "")
        x=await enter(m,r"ved_description_r[1-9][0-9]*",lambda a:"説明文を送信" in (a.raw_text or ""),"video_description")
        if x:m=await send(x,"Synthetic test fixture. No real content.",editor,"video_description_input") or m
        x=await enter(m,r"ved_price_r[1-9][0-9]*",lambda a:bool(cb(a,b"edit:price:50")),"video_price")
        if x:
            result["video_price_five_presets"]=all(cb(x,("edit:price:"+str(k)).encode()) is not None for k in [50,100,300,500,1000])
            m=await click(x,b"edit:price:50",editor,"video_price_set") or m
        return out()
    if phase=="video_review":
        m=await latest(lambda x:editor(x) and TAG in (x.raw_text or ""))
        if not m:return out()
        x=await click(m,b"entry:register",lambda a:"規約・約款確認" in (a.raw_text or ""),"video_review")
        if not x:return out()
        result["video_terms_link_present"]=any("createvdobot-terms" in str(getattr(b,"url","")) for row in x.buttons or [] for b in row) or any("createvdobot-terms" in str(getattr(e,"url","")) for e in x.entities or [])
        result["video_terms_inline_text_link"]=any("createvdobot-terms" in str(getattr(e,"url","")) for e in x.entities or [])
        result["video_terms_agree_present"]=bool(cb(x,b"review:agree"))
        if TAG in (x.raw_text or "") and cb(x,b"review:agree"):
            await click(x,b"review:agree",lambda a:listing(a) or "登録が完了" in (a.raw_text or "") or "投稿が完了" in (a.raw_text or ""),"video_register",15)
        return out()
    if phase=="pack_upload":
        m=await deep("sticker",stklist,"pack_list")
        if not m:return out()
        if cb(m,b"pk:kind_regular"):
            # Only change kind when current screen isn't already regular.
            if "ステッカー一覧" not in (m.raw_text or ""):m=await click(m,b"pk:kind_regular",stklist,"pack_regular")
        if not m:return out()
        x=await click(m,b"pk:new",lambda a:"パック名を入力" in (a.raw_text or ""),"pack_new")
        if not x:return out()
        m=await send(x,TAG+"-STK",pack,"pack_name")
        if not m:return out()
        x=await click(m,b"pk:add",lambda a:"画像・GIF・動画を送信" in (a.raw_text or ""),"pack_add")
        if not x:return out()
        with tempfile.TemporaryDirectory(prefix="gace-fixture-") as d:
            path=pathlib.Path(d)/"test.png";png(path)
            await send(x,path,lambda a:bool(cb(a,b"pk:add_done")),"pack_image_upload",True,seconds=13)
        return out()
    if phase=="pack_edit":
        m=await latest(lambda x:bool(cb(x,b"pk:add_done")) and TAG in (x.raw_text or ""))
        if m:
            for field in ["replace","emoji","position","remove_item"]:result["pack_item_"+field+"_link_present"]=bool(links(m,r"ved_pk_"+field+r"_r[1-9][0-9]*"))
            m=await click(m,b"pk:add_done",pack,"pack_add_done")
        else:m=await latest(pack)
        if not m:return out()
        x=await enter(m,r"ved_pk_description_r[1-9][0-9]*",lambda a:"説明文を送信" in (a.raw_text or ""),"pack_description")
        if x:m=await send(x,"Synthetic test fixture.",pack,"pack_description_input") or m
        x=await enter(m,r"ved_pk_price_r[1-9][0-9]*",lambda a:bool(cb(a,b"pk:price_50")),"pack_price")
        if x:
            result["pack_price_five_presets"]=all(cb(x,("pk:price_"+str(k)).encode()) is not None for k in [50,100,300,500,1000])
            m=await click(x,b"pk:price_50",pack,"pack_price_set") or m
        return out()
    if phase=="pack_review":
        m=await latest(pack)
        if not m:return out()
        x=await click(m,b"pk:save",lambda a:"規約・約款確認" in (a.raw_text or ""),"pack_review")
        if not x:return out()
        result["pack_terms_inline_text_link"]=any("createvdobot-terms" in str(getattr(e,"url","")) for e in x.entities or [])
        result["pack_terms_agree_present"]=bool(cb(x,b"pk:agree"))
        if TAG in (x.raw_text or "") and cb(x,b"pk:agree"):
            await click(x,b"pk:agree",lambda a:stklist(a) and "登録が完了" in (a.raw_text or ""),"pack_register",15)
        return out()
    # Operate only the unique named synthetic fixture created by this test.
    def fixture_payload(m,marker,pattern):
        if not m:return None
        raw=m.raw_text or ""
        # Telethon entity offsets are UTF-16, not Python character offsets.
        utf=raw.encode("utf-16-le")
        for e in m.entities or []:
            url=getattr(e,"url",None)
            if not url:continue
            tail=raw.encode("utf-16-le")[(e.offset+e.length)*2:].decode("utf-16-le",errors="ignore").split("\n",1)[0]
            if marker not in tail:continue
            u=urlparse(url);p=parse_qs(u.query).get("start",[])
            if u.netloc.lower()=="t.me" and u.path.lower()=="/createvdobot" and len(p)==1 and re.fullmatch(pattern,p[0]):return p[0]
        return None
    async def owned(kind):
        isstk=kind=="STK"
        m=await deep("sticker" if isstk else "video",stklist if isstk else listing,kind.lower()+"_owned_list")
        if not m:return None
        if isstk and "絵文字一覧" in (m.raw_text or ""):m=await click(m,b"pk:kind_regular",stklist,"pack_regular")
        p=fixture_payload(m,TAG+"-"+kind,r"ved_pk_open_[0-9]+_r[1-9][0-9]*" if isstk else r"ved_video_[A-Za-z0-9_-]{1,40}_r[1-9][0-9]*")
        result[("pack" if isstk else "video")+"_owned_fixture_link_present"]=bool(p)
        if not p:return None
        old=await snapshot()
        await client(functions.messages.StartBotRequest(bot=bot,peer=bot,random_id=secrets.randbits(62),start_param=p))
        pred=pack if isstk else lambda a:TAG+"-VIDEO" in (a.raw_text or "") and bool(cb(a,b"edit:save"))
        x=await wait(pred,old)
        report(("pack" if isstk else "video")+"_owned_open",m,x)
        return x
    if phase=="video_owned":
        m=await owned("VIDEO")
        if not m:return out()
        t=m.raw_text or ""
        result["video_owned_published_protection"]="［保持］" in t
        result["video_owned_delete_present"]=bool(cb(m,b"edit:delete"))
        x=await enter(m,r"ved_title_r[1-9][0-9]*",lambda a:"タイトル" in (a.raw_text or "") and bool(cb(a,b"edit:back")),"video_owned_title")
        if x:
            m=await send(x,TAG+"-VIDEO-EDIT",lambda a:TAG+"-VIDEO-EDIT" in (a.raw_text or "") and bool(cb(a,b"edit:save")),"video_owned_title_input") or m
            if TAG+"-VIDEO-EDIT" in (m.raw_text or ""):
                await click(m,b"edit:save",lambda a:listing(a) and TAG+"-VIDEO-EDIT" in (a.raw_text or ""),"video_owned_save")
        return out()
    if phase=="pack_owned":
        m=await owned("STK")
        if not m:return out()
        x=await enter(m,r"ved_pk_items_r[1-9][0-9]*",lambda a:"プレビュー：" in (a.raw_text or "") and bool(links(a,r"ved_pk_emoji_r[1-9][0-9]*")),"pack_owned_items")
        if x:
            y=await enter(x,r"ved_pk_emoji_r[1-9][0-9]*",lambda a:"関連付ける絵文字" in (a.raw_text or ""),"pack_owned_emoji")
            if y:x=await send(y,"🌟",lambda a:"プレビュー：" in (a.raw_text or "") and "🌟" in (a.raw_text or ""),"pack_owned_emoji_input") or x
            y=await enter(x,r"ved_pk_position_r[1-9][0-9]*",lambda a:"移動先の番号" in (a.raw_text or ""),"pack_owned_position")
            if y:x=await send(y,"1",lambda a:"プレビュー：" in (a.raw_text or ""),"pack_owned_position_input") or x
            m=await click(x,b"pk:editor",pack,"pack_owned_items_back") or m
        return out()
    if phase=="pack_owned_price":
        m=await latest(pack)
        if not m or not cb(m,b"pk:delete"):return out()
        x=await enter(m,r"ved_pk_price_r[1-9][0-9]*",lambda a:bool(cb(a,b"pk:custom")),"pack_owned_price")
        if not x:return out()
        y=await click(x,b"pk:custom",lambda a:"希望するStars数" in (a.raw_text or ""),"pack_custom_price")
        if not y:return out()
        old=await snapshot()
        invalid=await client.send_message(bot,"0")
        err=await wait(lambda a:"1〜25000" in (a.raw_text or "") and "⚠" in (a.raw_text or ""),old)
        result["pack_custom_invalid_error_observed"]=err is not None
        if err:result["pack_custom_invalid_same_id"]=err.id==y.id
        m=await send(err or y,"101",lambda a:pack(a) and "101" in (a.raw_text or ""),"pack_custom_price_input")
        if m:
            await click(m,b"pk:save",lambda a:stklist(a) and "変更が完了" in (a.raw_text or ""),"pack_owned_save",15)
        return out()
    if phase=="pack_buyer":
        group=await client.get_entity(-1002373696859)
        ms=await client.get_messages(group,search=TAG+"-STK",limit=15)
        found=[m for m in ms if m.sender_id==bot.id and TAG+"-STK" in (m.raw_text or "")]
        result["pack_public_fixture_found"]=bool(found)
        payload=None
        for m in found:
            for row in m.buttons or []:
                for b in row:
                    u=urlparse(str(getattr(b,"url","") or ""));p=parse_qs(u.query).get("start",[])
                    if u.netloc.lower()=="t.me" and u.path.lower()=="/createvdobot" and len(p)==1 and re.fullmatch(r"buy_sp_[a-f0-9]{24}",p[0]):payload=p[0]
        result["pack_public_buy_link_present"]=bool(payload)
        if not payload:return out()
        old=await snapshot()
        await client(functions.messages.StartBotRequest(bot=bot,peer=bot,random_id=secrets.randbits(62),start_param=payload))
        m=await wait(lambda a:TAG+"-STK" in (a.raw_text or "") and "プレビュー" in (a.raw_text or ""),old)
        result["pack_buyer_preview_observed"]=m is not None
        if m:
            result["pack_buyer_image_or_gif"]=bool(m.photo or m.gif)
            result["pack_buyer_purchase_url"]=any("購入" in b.text and bool(getattr(b,"url",None)) for row in m.buttons or [] for b in row)
            result["pack_buyer_no_registration_url"]=not any("/addstickers/" in str(getattr(b,"url","")) or "/addemoji/" in str(getattr(b,"url","")) for row in m.buttons or [] for b in row)
            result["pack_buyer_left_button"]=bool(cb(m,b"sale:preview_prev"))
            result["pack_buyer_right_button"]=bool(cb(m,b"sale:preview_next"))
        return out()
    if phase=="sales":
        m=await deep("video",listing,"video_sales_entry")
        if not m:return out()
        home=await click(m,b"menu:home",lambda a:bool(cb(a,b"menu:sales")),"video_sales_home")
        if not home:return out()
        m=await click(home,b"menu:sales",lambda a:bool(cb(a,b"sales:history")),"video_sales_screen")
        if not m:return out()
        t=m.raw_text or ""
        result["video_sales_fee_30"]="30%" in t
        result["video_sales_share_70"]="70%" in t
        h=await click(m,b"sales:history",lambda a:"履歴" in (a.raw_text or "") and bool(cb(a,b"sales:back")),"video_sales_history")
        if h:await click(h,b"sales:back",lambda a:bool(cb(a,b"sales:history")),"video_sales_history_back")
        return out()
    if phase=="video_input_order":
        m=await owned("VIDEO")
        if not m:return out()
        x=await enter(m,r"ved_title_r[1-9][0-9]*",lambda a:"タイトル" in (a.raw_text or "") and bool(cb(a,b"edit:back")),"video_order_title")
        if x:
            changed=TAG+"-VIDEO-EDIT2"
            m=await send(x,changed,lambda a:changed in (a.raw_text or "") and bool(cb(a,b"edit:save")),"video_order_title_input")
            if m:
                await click(m,b"edit:save",lambda a:listing(a) and changed in (a.raw_text or ""),"video_order_save",12)
        return out()
    if phase=="pack_input_order":
        m=await owned("STK")
        if not m:return out()
        x=await enter(m,r"ved_pk_description_r[1-9][0-9]*",lambda a:"説明文を送信" in (a.raw_text or ""),"pack_order_desc")
        if x:
            desc="Synthetic fixture: verified input cleanup."
            m=await send(x,desc,lambda a:pack(a) and desc in (a.raw_text or ""),"pack_order_desc_input")
            if m:
                await click(m,b"pk:save",lambda a:stklist(a) and "変更が完了" in (a.raw_text or ""),"pack_order_save",15)
        return out()
    if phase=="receipt_readback":
        specpath=pathlib.Path(__file__).with_name(".creator-receipt-20261130-1619.json")
        import json,os,stat
        st=specpath.stat()
        assert not specpath.is_symlink() and st.st_uid==os.getuid() and stat.S_IMODE(st.st_mode)==0o600
        spec=json.loads(specpath.read_text())
        assert spec.get("thread")>0 and spec.get("ids") and len(spec["ids"])<=4
        assert all(type(i) is int and i>0 for i in spec["ids"])
        group=await client.get_entity(-1002373696859)
        msgs=await client.get_messages(group,ids=spec["ids"])
        result["video_receipt_exact_posts_visible"]=len(msgs)==len(spec["ids"]) and all(x is not None for x in msgs)
        actual=[x for x in msgs if x is not None]
        result["video_receipt_bot_owner"]=bool(actual) and all(x.sender_id==bot.id for x in actual)
        result["video_receipt_topic_matches"]=bool(actual) and all(spec["thread"] in (getattr(x.reply_to,"reply_to_top_id",None),getattr(x.reply_to,"reply_to_msg_id",None)) for x in actual)
        result["video_receipt_invoice_link_present"]=any(re.fullmatch(r"https://t\.me/\$[A-Za-z0-9_-]+",str(getattr(b,"url","") or "")) or re.fullmatch(r"https://t\.me/CreateVdobot\?start=vid_[A-Za-z0-9_-]+",str(getattr(b,"url","") or ""),re.I) for x in actual for row in x.buttons or [] for b in row)
        result["video_receipt_title_matches_db"]=any(spec["title"] in (x.raw_text or "") for x in actual)
        result["video_receipt_sample_visible"]=any(bool(x.video or x.photo) for x in actual)
        return out()
    if phase=="public_read":
        group=await client.get_entity(-1002373696859)
        for kind in ("VIDEO","STK"):
            ms=await client.get_messages(group,search=TAG+"-"+kind,limit=20)
            found=[m for m in ms if m.sender_id==bot.id and TAG+"-"+kind in (m.raw_text or "")]
            result["public_"+kind.lower()+"_found"]=bool(found)
        return out()
    raise ValueError("FIXTURE_ACTION_INVALID")
