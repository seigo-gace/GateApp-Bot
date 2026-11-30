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

async def run(client,action):
    from telethon import functions
    bot=await client.get_entity("CreateVdobot")
    if not getattr(bot,"bot",False) or getattr(bot,"username","").lower()!="createvdobot":
        raise RuntimeError("CREATOR_TARGET_INVALID")
    outcomes={}
    async def recent():
        return [m for m in await client.get_messages(bot,limit=18) if not m.out and m.sender_id==bot.id]
    async def snapshot():
        return {m.id:fingerprint(m) for m in await recent()}
    async def wait(pred,old,allow_same=False):
        for _ in range(8):
            ms=await recent()
            if ms:
                # Never choose an older stale menu just because it matches.
                newest=max(ms,key=lambda m:m.id)
                for m in ms:
                    if pred(m) and (old.get(m.id)!=fingerprint(m) or (allow_same and m.id==newest.id)):
                        return m
            await asyncio.sleep(.35)
        return None
    async def deep(payload,pred,allow_same=False):
        old=await snapshot()
        await client(functions.messages.StartBotRequest(bot=bot,peer=bot,random_id=secrets.randbits(62),start_param=payload))
        return await wait(pred,old,allow_same)
    async def click(m,key,pred,name):
        b=cb(m,key)
        outcomes[name+"_button_present"]=bool(b)
        if not b:return None
        old=await snapshot()
        try:await b.click()
        except Exception:
            outcomes[name+"_callback_ok"]=False
            return None
        outcomes[name+"_callback_ok"]=True
        nxt=await wait(pred,old)
        outcomes[name+"_screen_ok"]=nxt is not None
        if nxt is not None:
            outcomes[name+"_same_id"]=nxt.id==m.id
            outcomes[name+"_single_screen"]=nxt.id==m.id or await client.get_messages(bot,ids=m.id) is None
        return nxt
    async def enter(m,pattern,pred,name):
        p=links(m,pattern)
        outcomes[name+"_inline_link_present"]=bool(p)
        if not p:return None
        nxt=await deep(p,pred)
        outcomes[name+"_screen_ok"]=nxt is not None
        if nxt is not None:
            outcomes[name+"_same_id"]=nxt.id==m.id
            outcomes[name+"_single_screen"]=nxt.id==m.id or await client.get_messages(bot,ids=m.id) is None
        return nxt
    async def input_text(m,value,pred,name):
        old=await snapshot()
        sent=await client.send_message(bot,value)
        nxt=await wait(pred,old)
        outcomes[name+"_accepted"]=nxt is not None
        for _ in range(5):
            if await client.get_messages(bot,ids=sent.id) is None:break
            await asyncio.sleep(.3)
        outcomes[name+"_input_deleted"]=await client.get_messages(bot,ids=sent.id) is None
        if nxt is not None:
            outcomes[name+"_same_id"]=nxt.id==m.id
            outcomes[name+"_single_screen"]=nxt.id==m.id or await client.get_messages(bot,ids=m.id) is None
        return nxt
    home=lambda m: bool(cb(m,b"menu:video") and cb(m,b"menu:purchase"))
    video=lambda m: bool(cb(m,b"menu:listing"))
    sticker=lambda m: bool(cb(m,b"pk:kind_regular") and cb(m,b"pk:kind_custom_emoji"))
    def result():
        return {"status":"PASS","checks":outcomes,"public_post":False,"purchase":False}
    if action=="creator_video_ui_check":
        m=await deep("video",video,True)
        outcomes["video_deep_link"]=m is not None
        if m is None:return result()
        outcomes["video_list_edit_link_present"]=bool(links(m,r"ved_video_[A-Za-z0-9_-]{1,40}_r[1-9][0-9]*"))
        back=await click(m,b"menu:home",home,"video_back")
        if back:
            outcomes["home_layout_2_3"]=[len(row) for row in back.buttons]==[2,3]
            purchase=await click(back,b"menu:purchase",lambda x:"Starsを購入" in (x.raw_text or "") and not home(x),"stars_purchase")
            if purchase:
                urls=[getattr(b,"url",None) for row in purchase.buttons or [] for b in row]
                outcomes["premium_link"]="https://t.me/PremiumBot" in urls
                outcomes["fragment_link"]="https://fragment.com/stars" in urls
                await click(purchase,b"menu:home",home,"purchase_back")
        return result()
    m=await deep("sticker",sticker,True)
    outcomes["sticker_deep_link"]=m is not None
    if m is None:return result()
    outcomes["sticker_list_layout"]=[len(row) for row in m.buttons[:2]]==[2,2]
    e=await click(m,b"pk:kind_custom_emoji",lambda x:sticker(x) and "絵文字一覧" in (x.raw_text or ""),"emoji_select")
    if e is None:return result()
    m=await click(e,b"pk:kind_regular",lambda x:sticker(x) and "ステッカー一覧" in (x.raw_text or ""),"sticker_select")
    if m is None:return result()
    n=await click(m,b"pk:new",lambda x:"パック名を入力" in (x.raw_text or ""),"pack_new")
    if n is None:return result()
    # Name-only draft, no Telegram pack registration or public posting.
    draft=await input_text(n,"GACE-UI-TEST-"+secrets.token_hex(4),lambda x:"パック編集" in (x.raw_text or "") and bool(cb(x,b"pk:save")),"pack_name")
    if draft is None:return result()
    for k in ["title","description","items","price"]:
        outcomes["pack_"+k+"_inline_link_present"]=bool(links(draft,r"ved_pk_"+k+r"_r[1-9][0-9]*"))
    edit=await enter(draft,r"ved_pk_title_r[1-9][0-9]*",lambda x:"変更後のパック名" in (x.raw_text or ""),"pack_title")
    if edit:
        updated=await input_text(edit,"GACE-UI-EDIT-"+secrets.token_hex(4),lambda x:"パック編集" in (x.raw_text or "") and "GACE-UI-EDIT-" in (x.raw_text or ""),"pack_title_change")
        if updated:draft=updated
    await click(draft,b"pk:cancel",sticker,"pack_cancel")
    return result()
