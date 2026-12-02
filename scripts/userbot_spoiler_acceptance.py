"""Bounded acceptance check for the adopted spoiler UI on the existing resident client.
Fixed harmless fixtures, fixed existing discussion topic; no authentication or session operations.
"""
import asyncio
import io
import hashlib
import os
import re
import time
import tempfile
import subprocess
from datetime import datetime, timezone
from userbot_link_photo_caption_smoke import png

BOARD = -1002373696859
TOPIC = 4291
DEVICES = ("iphone", "ipad", "android", "web_a", "web_k", "desktop")
LABELS = ("iPhone", "iPad", "Android", "Telegram Web A", "Telegram Web K", "Telegram デスクトップ")
pending = None
_ACCOUNT_SALT = os.urandom(32)

def objects(value):
    if isinstance(value, dict):
        yield value
        for child in value.values():
            yield from objects(child)
    elif isinstance(value, (tuple, list)):
        for child in value:
            yield from objects(child)

def body(msg):
    return {k:v for k,v in msg.to_dict().items() if k != "reply_markup"}

def text(msg):
    return " ".join([msg.raw_text or ""] + [v for d in objects(body(msg))
                     for k,v in d.items() if k != "_" and isinstance(v,str)])

def has_link(msg, device):
    target = ("spoiler:"+device).encode()
    return any(v == target or v == target.decode()
               for d in objects(body(msg)) for v in d.values())

def photos(msg):
    return {d["id"] for d in objects(body(msg)) if d.get("_")=="Photo" and "id" in d}

def topic(msg):
    r = getattr(msg,"reply_to",None)
    return TOPIC in (getattr(r,"reply_to_msg_id",None),getattr(r,"reply_to_top_id",None))

def keys(msg):
    return {b.text:b for row in (msg.buttons or []) for b in row}

def absent(msg):
    return msg is None or type(msg).__name__ == "MessageEmpty"

async def read_screen(client, peer, bot, mid, predicate, attempts=8):
    for _ in range(attempts):
        msg = await client.get_messages(peer, ids=mid)
        if not absent(msg) and msg.id==mid and msg.sender_id==bot.id and topic(msg) and predicate(msg):
            return msg
        await asyncio.sleep(.5)
    raise RuntimeError("SCREEN_NOT_VERIFIED")

async def notice(client, peer, bot, me, media, checks=None):
    from telethon import types
    data=io.BytesIO(png() if media=="photo" else b"")
    data.name="spoiler-check.png" if media=="photo" else "spoiler-check.mp4"
    opts={} if media=="photo" else dict(supports_streaming=True, mime_type="video/mp4",
        attributes=[types.DocumentAttributeVideo(duration=2,w=64,h=64,supports_streaming=True)])
    caption="【検証】スポイラー動作確認"
    if media=="video":
        # A real .mp4 filename lets Telethon classify the synthetic clip as
        # video rather than an arbitrary in-memory document.
        with tempfile.NamedTemporaryFile(suffix=".mp4",prefix="spoiler-video-test-") as clip:
            # An actual audio track distinguishes native MP4 video from Telegram animation.
            subprocess.run(["ffmpeg","-hide_banner","-loglevel","error","-y",
                "-f","lavfi","-i","color=c=blue:s=64x64:r=5:d=2",
                "-f","lavfi","-i","sine=frequency=440:sample_rate=8000:duration=2",
                "-c:v","libx264","-pix_fmt","yuv420p","-c:a","aac","-b:a","16k",
                "-shortest","-movflags","+faststart",clip.name],check=True,timeout=15,
                stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
            sent=await client.send_file(peer,clip.name,reply_to=TOPIC,
                caption=caption,force_document=False,**opts)
    else:
        sent=await client.send_file(peer,data,reply_to=TOPIC,caption=caption,**opts)
    if not getattr(sent,media,None) or not topic(sent):
        raise RuntimeError("FIXTURE_NOT_NATIVE")
    if getattr(sent.media,"spoiler",False):
        raise RuntimeError("FIXTURE_ALREADY_HAS_SPOILER")
    if media=="video":
        if any(type(a).__name__=="DocumentAttributeAnimated" for a in sent.video.attributes):
            raise RuntimeError("FIXTURE_CLASSIFIED_AS_ANIMATION")
        if checks is not None:
            checks.append("VIDEO_SENT_NATIVE_WITHOUT_SPOILER")
    for _ in range(16):
        recent=await client.get_messages(peer,reply_to=TOPIC,limit=20)
        candidates=[m for m in recent if m.id>sent.id and m.sender_id==bot.id and topic(m)
            and "📖 設定方法" in keys(m) and "削除" in keys(m)
            and 0 <= (m.date-sent.date).total_seconds() <= 20
            and ((me.username and re.search(r"(?<![A-Za-z0-9_])@"+re.escape(me.username)+r"(?![A-Za-z0-9_])",text(m),re.IGNORECASE)) or any(
                d.get("user_id")==me.id for d in objects(body(m))
                if "Mention" in d.get("_","")))]
        if len(candidates)>1:
            raise RuntimeError("AMBIGUOUS_NOTICE")
        if len(candidates)==1 and absent(await client.get_messages(peer,ids=sent.id)):
            return candidates[0]
        await asyncio.sleep(.5)
    if media=="video" and checks is not None:
        checks.append("VIDEO_INPUT_DELETED_NOTICE_MISSING" if absent(await client.get_messages(peer,ids=sent.id)) else "VIDEO_INPUT_STILL_PRESENT")
    raise RuntimeError("INPUT_DELETE_OR_NOTICE_UNVERIFIED")

async def run(client, action):
    from telethon import functions
    global pending
    checks=[]
    stage="context"
    fingerprint=None
    async def finish(payload):
        after=await client.get_me()
        if not await client.is_user_authorized() or after.id!=me.id:
            return {"status":"FAIL","steps":checks,"error":"SPOILER_ACCOUNT_CHANGED_OR_UNAUTHORIZED"}
        return {**payload,"account_fingerprint":fingerprint}
    try:
        me=await client.get_me()
        fingerprint=hashlib.sha256(_ACCOUNT_SALT+str(me.id).encode()).hexdigest()[:16]
        bot=await client.get_entity("GayBBS_bot")
        if not bot.bot or me.bot:
            raise RuntimeError("IDENTITY")
        peer=next((d.entity for d in await client.get_dialogs(limit=500) if d.id==BOARD),None)
        if peer is None:
            raise RuntimeError("GROUP_NOT_JOINED")
        forum=await client(functions.messages.GetForumTopicsRequest(peer=peer,q="雑談",
            offset_date=0,offset_id=0,offset_topic=0,limit=100))
        if len([t for t in forum.topics if t.id==TOPIC and "雑談" in t.title
                and not getattr(t,"closed",False)])!=1:
            raise RuntimeError("TOPIC_NOT_VERIFIED")
        if action=="spoiler_ui_acceptance":
            stage="photo"
            n=await notice(client,peer,bot,me,"photo")
            mid=n.id
            checks.extend(["PHOTO_DELETED","WARNING_MENTION_TOPIC"])
            stage="settings"
            await keys(n)["📖 設定方法"].click()
            n=await read_screen(client,peer,bot,mid,lambda m:"戻る" in keys(m))
            checks.append("SETTINGS")
            used=set()
            for device,label in zip(DEVICES,LABELS):
                stage=device
                if not has_link(n,device):
                    raise RuntimeError("RICH_LINK_NOT_VISIBLE")
                await client(functions.messages.GetBotCallbackAnswerRequest(
                    peer=peer,msg_id=mid,data=("spoiler:"+device).encode()))
                n=await read_screen(client,peer,bot,mid,
                    lambda m:label+"｜ネタバレ（スポイラー）の設定方法" in text(m))
                image=photos(n)
                if len(image)!=1 or used.intersection(image):
                    raise RuntimeError("DEVICE_IMAGE_NOT_VERIFIED")
                used.update(image)
                checks.append("SWITCH_"+device)
            stage="back"
            await keys(n)["戻る"].click()
            n=await read_screen(client,peer,bot,mid,lambda m:"下記から選択" in text(m))
            await keys(n)["戻る"].click()
            n=await read_screen(client,peer,bot,mid,lambda m:"📖 設定方法" in keys(m))
            checks.append("BACK")
            stage="manual_delete"
            await keys(n)["削除"].click()
            for _ in range(10):
                if absent(await client.get_messages(peer,ids=mid)):
                    checks.append("MANUAL_DELETE")
                    break
                await asyncio.sleep(.5)
            else:
                raise RuntimeError("MANUAL_DELETE_UNVERIFIED")
        elif action=="spoiler_expiry_begin":
            stage="video"
            if pending is not None:
                raise RuntimeError("EXPIRY_ALREADY_STARTED")
            # Inspect only this account's uniquely marked test fixtures in
            # the fixed topic, never delete or reuse another user's message.
            existing=await client.get_messages(peer,reply_to=TOPIC,limit=30)
            leftovers=[m for m in existing if m.sender_id==me.id and topic(m)
                and m.raw_text=="【検証】スポイラー動作確認"
                and (getattr(m,"photo",None) or getattr(m,"document",None))]
            if leftovers:
                # Recovery is only for the single exact earlier synthetic
                # test from b107, never a historical sweep or another user.
                start=datetime(2026,12,2,19,54,0,tzinfo=timezone.utc)
                end=datetime(2026,12,2,19,58,0,tzinfo=timezone.utc)
                if len(leftovers)!=1 or not start<=leftovers[0].date<=end or not getattr(leftovers[0],"video",None):
                    return await finish({"status":"FAIL","steps":checks,
                        "error":"PREVIOUS_TEST_INPUT_REMAINS",
                        "previous_native_video":any(bool(getattr(m,"video",None)) for m in leftovers)})
                old=leftovers[0]
                doc=old.video
                attrs={type(a).__name__ for a in getattr(doc,"attributes",[])}
                checks.extend(["PRIOR_TEST_VIDEO_PRESENT",
                    "PRIOR_HAS_SPOILER" if getattr(old.media,"spoiler",False) else "PRIOR_NO_SPOILER",
                    "PRIOR_MP4_MIME" if getattr(doc,"mime_type",None)=="video/mp4" else "PRIOR_OTHER_MIME",
                    "PRIOR_ANIMATED" if "DocumentAttributeAnimated" in attrs else "PRIOR_NOT_ANIMATED"])
                await old.delete()
                if not absent(await client.get_messages(peer,ids=old.id)):
                    raise RuntimeError("PRIOR_FIXTURE_CLEANUP_FAILED")
                checks.append("PRIOR_OWN_TEST_CLEANED_NOT_MODERATION")
            n=await notice(client,peer,bot,me,"video",checks)
            pending=(me.id,n.id,n.date.timestamp())
            checks.extend(["VIDEO_DELETED","WARNING_MENTION_TOPIC","EXPIRY_STARTED"])
        elif action=="spoiler_expiry_observe":
            stage="expiry"
            if pending is None or pending[0]!=me.id:
                raise RuntimeError("EXPIRY_NOT_STARTED")
            _,mid,created=pending
            remaining=created+180-time.time()
            if remaining>75:
                return await finish({"status":"PENDING","remaining_seconds":int(remaining)})
            if remaining<3:
                raise RuntimeError("EXPIRY_OBSERVATION_WINDOW_MISSED")
            if remaining>5:
                await asyncio.sleep(remaining-5)
            await read_screen(client,peer,bot,mid,lambda m:True,attempts=1)
            if time.time()>=created+180:
                raise RuntimeError("PRE_EXPIRY_WINDOW_MISSED")
            checks.append("PRESENT_BEFORE_180")
            while time.time()<=created+187:
                if absent(await client.get_messages(peer,ids=mid)):
                    elapsed=time.time()-created
                    pending=None
                    if not 180<=elapsed<=187:
                        raise RuntimeError("WRONG_EXPIRY")
                    checks.append("AUTO_DELETE")
                    return await finish({"status":"PASS","steps":checks,"elapsed_seconds":round(elapsed,2)})
                await asyncio.sleep(.5)
            raise RuntimeError("AUTO_DELETE_UNVERIFIED")
        else:
            raise RuntimeError("UNKNOWN_TEST")
        return await finish({"status":"PASS","steps":checks})
    except Exception as exc:
        safe={"FIXTURE_NOT_NATIVE","FIXTURE_CLASSIFIED_AS_ANIMATION","FIXTURE_ALREADY_HAS_SPOILER","PRIOR_FIXTURE_CLEANUP_FAILED","AMBIGUOUS_NOTICE","INPUT_DELETE_OR_NOTICE_UNVERIFIED",
              "EXPIRY_ALREADY_STARTED","EXPIRY_NOT_STARTED","EXPIRY_OBSERVATION_WINDOW_MISSED",
              "PRE_EXPIRY_WINDOW_MISSED","WRONG_EXPIRY","AUTO_DELETE_UNVERIFIED",
              "TOPIC_NOT_VERIFIED","GROUP_NOT_JOINED","IDENTITY"}
        reason=str(exc) if str(exc) in safe else type(exc).__name__
        return {"status":"FAIL","steps":checks,"error":"SPOILER_"+stage.upper()+"_"+reason,"account_fingerprint":fingerprint}
