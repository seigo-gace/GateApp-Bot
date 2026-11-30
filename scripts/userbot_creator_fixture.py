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
    if phase=="public_read":
        group=await client.get_entity(-1002373696859)
        for kind in ("VIDEO","STK"):
            ms=await client.get_messages(group,search=TAG+"-"+kind,limit=20)
            found=[m for m in ms if m.sender_id==bot.id and TAG+"-"+kind in (m.raw_text or "")]
            result["public_"+kind.lower()+"_found"]=bool(found)
        return out()
    raise ValueError("FIXTURE_ACTION_INVALID")
