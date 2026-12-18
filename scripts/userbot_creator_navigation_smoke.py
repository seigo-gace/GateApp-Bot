"""Fixed private CreateVdobot navigation only, through the existing resident.

No media upload, publication, purchases, withdrawals or arbitrary commands.
"""
import asyncio
import re

def cb(msg,key):
    for row in (msg.buttons or []):
        for b in row:
            d=getattr(b,"data",None)
            if isinstance(d,bytes) and (d==key or re.fullmatch(re.escape(key)+rb"\|r[1-9][0-9]*",d)):
                return b
    return None

def pack_editor(msg):
    return bool(cb(msg,b"pk:add") and cb(msg,b"pk:save") and cb(msg,b"pk:cancel"))

async def run(client):
    bot=await client.get_entity("CreateVdobot")
    if not getattr(bot,"bot",False) or str(getattr(bot,"username","")).lower()!="createvdobot":
        return {"status":"FAIL","error":"CREATOR_TARGET_INVALID"}
    steps=[]
    async def recent():
        return [m for m in await client.get_messages(bot,limit=20) if not m.out and m.sender_id==bot.id]
    def fp(m):
        return (m.edit_date,m.raw_text,tuple(tuple((b.text,getattr(b,"data",None)) for b in row) for row in (m.buttons or [])))
    async def snap():
        return {m.id:fp(m) for m in await recent()}
    async def wait(old,pred):
        for _ in range(20):
            for m in await recent():
                if old.get(m.id)!=fp(m) and pred(m):return m
            await asyncio.sleep(.4)
        raise RuntimeError("CREATOR_FRESH_SCREEN_MISSING")
    home=lambda m:bool(cb(m,b"menu:video") and cb(m,b"menu:stickers") and cb(m,b"menu:sales"))
    video=lambda m:bool(cb(m,b"menu:listing") and cb(m,b"menu:home"))
    pack_list=lambda m:bool(cb(m,b"pk:home") and cb(m,b"pk:new") and cb(m,b"pk:kind_regular"))
    async def click(m,key,pred):
        b=cb(m,key)
        if b is None:raise RuntimeError("CREATOR_OBSERVED_CALLBACK_MISSING")
        old=await snap()
        await b.click()
        n=await wait(old,pred)
        if m.id!=n.id and await client.get_messages(bot,ids=m.id) is not None:
            raise RuntimeError("CREATOR_DUPLICATE_SCREEN")
        return n
    try:
        prior=await recent()
        active_editor=bool(prior and pack_editor(prior[0]))
        old={m.id:fp(m) for m in prior}
        sent=await client.send_message(bot,"/start")
        # The adopted pack-list contract deliberately resumes the list on
        # plain /start. Do not discard a non-list pack draft or require home
        # until its actual, observed Back button has been used.
        m=await wait(old,lambda x:home(x) or pack_list(x) or pack_editor(x))
        if await client.get_messages(bot,ids=sent.id) is not None:
            raise RuntimeError("CREATOR_COMMAND_NOT_DELETED")
        steps.append("command_deleted")
        if active_editor and not pack_editor(m):
            raise RuntimeError("CREATOR_ACTIVE_EDITOR_NOT_PRESERVED")
        if pack_editor(m):
            # Active draft: verify resume only. Never cancel, save, or discard it.
            steps.append("pack_editor_resumed")
            return {"status":"PASS","scope":"resume_only","steps":steps,"no_publication_or_payment":True}
        if pack_list(m):
            steps.append("pack_list_resumed")
            m=await click(m,b"pk:home",home)
        steps.append("home")
        m=await click(m,b"menu:video",video)
        steps.append("owned_video_list")
        m=await click(m,b"menu:home",home)
        steps.append("home_restored")
        return {"status":"PASS","scope":"navigation","steps":steps,"no_publication_or_payment":True}
    except Exception as e:
        code=str(e)
        return {"status":"FAIL","steps":steps,"error":code if re.fullmatch(r"CREATOR_[A-Z0-9_]{1,80}",code) else "CREATOR_NAVIGATION_UNCLASSIFIED"}
