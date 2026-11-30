"""One actual private Telegram navigation test, no publication or payment.
Uses only the resident authorized test client, no login or secret read.
Never deletes messages itself; observes only Bot behavior.
"""
import asyncio
from datetime import datetime, timezone

def has(msg, data):
    return any(getattr(b,"data",None)==data for row in (msg.buttons or []) for b in row)

def layout(msg):
    return [[str(b.text) for b in row] for row in (msg.buttons or [])]

def callback(msg, key):
    found=[b for row in (msg.buttons or []) for b in row
           if getattr(b,"data",None)==key or
              (isinstance(getattr(b,"data",None),bytes) and b.data.startswith(key+b"|r"))]
    if len(found)!=1:
        return None
    return found[0]

async def run(client):
    bot=await client.get_entity("CreateVdobot")
    if not getattr(bot,"bot",False) or getattr(bot,"username","").lower()!="createvdobot":
        raise RuntimeError("CREATOR_TARGET_INVALID")
    async def recent():
        return [m for m in await client.get_messages(bot,limit=20)
                if not m.out and m.sender_id==bot.id]
    def fresh(m,started):
        return (m.edit_date or m.date)>=started
    async def wait(pred,started):
        for _ in range(10):
            ms=await recent()
            found=[m for m in ms if fresh(m,started) and pred(m)]
            if found:return max(found,key=lambda m:m.id)
            await asyncio.sleep(.6)
        return None
    result={"status":"PASS","observations":[],"public_post":False,"purchase":False}
    # Read back the previously sent /start, never repeat it.
    start=datetime.fromisoformat("2026-11-30T06:41:16+00:00")
    messages=await client.get_messages(bot,limit=30)
    received=[m for m in messages if not m.out and m.sender_id==bot.id and fresh(m,start)]
    remaining=[m for m in messages if m.out and (m.raw_text or "").strip()=="/start" and m.date>=start]
    home=next((m for m in received if has(m,b"menu:purchase") and has(m,b"menu:video")),None)
    obs={"step":"start_readback","received_home":home is not None,
         "new_bot_replies":len(received),"start_still_visible":bool(remaining),
         "reply_layouts":[layout(m) for m in received[:5]],
         "reply_has_buttons":any(bool(m.buttons) for m in received)}
    result["observations"].append(obs)
    if home is None:return result
    obs.update({"layout":layout(home),"message_id":home.id})
    async def move(msg,key,expected,step):
        btn=callback(msg,key)
        if btn is None:
            result["observations"].append({"step":step,"button_found":False})
            return None
        begun=datetime.now(timezone.utc).replace(microsecond=0)
        try:
            await btn.click()
        except Exception as e:
            result["observations"].append({"step":step,"callback_error":type(e).__name__})
            return None
        nxt=await wait(expected,begun)
        if nxt is None:
            result["observations"].append({"step":step,"button_found":True,"screen_received":False})
            return None
        result["observations"].append({"step":step,"screen_received":True,
            "same_message_id":nxt.id==msg.id,"old_screen_absent":await client.get_messages(bot,ids=msg.id) is None,
            "layout":layout(nxt),"message_id":nxt.id})
        return nxt
    ishome=lambda m:has(m,b"menu:purchase") and has(m,b"menu:video")
    purchase=await move(home,b"menu:purchase",lambda m:"Starsを購入" in (m.raw_text or "") and not ishome(m),"purchase")
    if purchase is None:return result
    home=await move(purchase,b"menu:home",ishome,"purchase_back")
    if home is None:return result
    video=await move(home,b"menu:video",lambda m:("マイ動画" in (m.raw_text or "") or callback(m,b"menu:listing") is not None) and not ishome(m),"video")
    if video is None:return result
    home=await move(video,b"menu:home",ishome,"video_back")
    if home is None:return result
    sticker=await move(home,b"menu:stickers",lambda m:("ステッカー" in (m.raw_text or "") or "絵文字" in (m.raw_text or "")) and not ishome(m) and m.buttons,"stickers")
    if sticker is None:return result
    await move(sticker,b"menu:home",ishome,"stickers_back")
    return result
