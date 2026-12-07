"""Only the resident test account, a local private test manifest and existing Bot.
No general send, arbitrary recipient, new authentication or real reward.
"""
import asyncio
import hashlib
import json
import os
import re
import stat
import time
from userbot_session import SECRETS

def manifest():
    path=SECRETS/"tumblr-e2e.json"
    if path.is_symlink() or not path.is_file():
        raise ValueError("TUMBLR_TEST_MANIFEST_MISSING")
    st=path.stat()
    if st.st_uid!=os.getuid() or stat.S_IMODE(st.st_mode)!=0o600 or st.st_size>2048:
        raise ValueError("TUMBLR_TEST_MANIFEST_INVALID")
    item=json.loads(path.read_text())
    if not isinstance(item,dict):
        raise ValueError("TUMBLR_TEST_MANIFEST_INVALID")
    common=(type(item.get("expires")) is int
        and time.time()<item["expires"]<=time.time()+600
        and type(item.get("message_id")) is int
        and 0<=item["message_id"]<=2147483647)
    notification=item.get("notification_only") is True
    fresh_fields={"link","campaign","expires","message_id"}
    if notification:
        fresh_fields.add("notification_only")
    if item["message_id"]>0 and (notification or "receipt_digest" in item):
        fresh_fields.add("receipt_digest")
    fresh=(set(item)==fresh_fields
        and re.fullmatch(r"[A-Za-z0-9_-]{24}",str(item["link"]))
        and re.fullmatch(r"TEST-no-prize-[0-9a-f]{12}",str(item["campaign"])))
    recovery=(set(item)=={"receipt_digest","sent_at","expires","message_id"}
        and re.fullmatch(r"[0-9a-f]{64}",str(item["receipt_digest"]))
        and type(item["sent_at"]) is int and 0<=time.time()-item["sent_at"]<=86400
        and item["message_id"]>0)
    if (notification or "receipt_digest" in item) and item.get("message_id",0)>0 and not re.fullmatch(r"[0-9a-f]{64}",str(item.get("receipt_digest",""))):
        raise ValueError("TUMBLR_TEST_MANIFEST_INVALID")
    if not common or not (fresh or recovery):
        raise ValueError("TUMBLR_TEST_MANIFEST_INVALID")
    return item

async def run(client,action):
    item=manifest()
    identity=(SECRETS/"bug_report_userbot_account.txt").read_text().strip()
    self=await client.get_me()
    if not re.fullmatch(r"[1-9][0-9]{0,12}",identity) or str(self.id)!=identity:
        raise RuntimeError("TUMBLR_TEST_ACCOUNT_MISMATCH")
    bot=await client.get_entity("GayBBS_bot")
    if not getattr(bot,"bot",False) or getattr(bot,"username","").lower()!="gaybbs_bot":
        raise RuntimeError("TARGET_NOT_BOT")
    if action=="tumblr_gate_entry_smoke":
        if item["message_id"]!=0 or "link" not in item:raise ValueError("TUMBLR_TEST_STAGE_INVALID")
        from telethon.tl.functions.messages import StartBotRequest
        import secrets
        previous=await client.get_messages(bot,limit=1)
        cursor=previous[0].id if previous else 0
        await client(StartBotRequest(bot=bot,peer=bot,random_id=secrets.randbits(63),start_param="tc_"+item["link"]))
        expected=("抽選結果のTelegram通知先を確認しました。元のTumblr応募ページへ戻り、連携を確認してください。グループ参加や追加応募は行っていません。" if item.get("notification_only") is True else "受付を記録しました。参加条件の確認結果が反映されます。")
        for _ in range(16):
            for message in await client.get_messages(bot,limit=8):
                if (message.id>cursor and not message.out and message.sender_id==bot.id
                    and message.raw_text==expected):
                    return {"status":"PASS","entry_receipt_visible":True}
            await asyncio.sleep(0.5)
        raise RuntimeError("TUMBLR_TEST_ENTRY_RECEIPT_MISSING")
    if action=="tumblr_winner_dm_smoke":
        if item["message_id"]<=0:raise ValueError("TUMBLR_TEST_STAGE_INVALID")
        # Bot API and recipient MTProto private-chat message IDs belong to
        # different account sequences. Correlate the unique test payload, not
        # the sender's ID. Never resend during readback recovery.
        expected_digest=item.get("receipt_digest")
        if expected_digest is None:
            expected="企画「"+item["campaign"]+"」の結果：当選"
            expected_digest=hashlib.sha256(expected.encode("utf-8")).hexdigest()
        notification=item.get("notification_only") is True
        if notification:
            # Exact fixed neutral notice for the manifest-bound no-prize test.
            prefix="企画「"+item["campaign"]+"」の抽選結果を確認できます。\nTumblrで本人認証して結果をご確認ください。\n"
            pattern=re.escape(prefix)+r"https://tumblr\.hentaigay\.org/participate\?link=[A-Za-z0-9_-]{24}"
        elif item.get("receipt_digest") and "campaign" in item:
            prefix="企画「"+item["campaign"]+"」の結果：当選\n賞品：検証専用・賞品なし\n受取フォーム："
            pattern=re.escape(prefix)+r"https://tumblr\.hentaigay\.org/participate/claim\?ticket=[A-Za-z0-9_-]{43}"
        else:
            pattern=r"企画「TEST-no-prize-[0-9a-f]{12}」の結果：当選"
        for _ in range(10):
            matches=[]
            for message in await client.get_messages(bot,limit=60):
                raw=message.raw_text or ""
                if (message.out or message.sender_id!=bot.id
                    or not re.fullmatch(pattern,raw)
                    or hashlib.sha256(raw.encode("utf-8")).hexdigest()!=expected_digest):
                    continue
                if "sent_at" in item and (message.date is None or
                    abs(message.date.timestamp()-item["sent_at"])>30):
                    continue
                matches.append(message)
            if len(matches)>1:
                raise RuntimeError("TUMBLR_TEST_DM_DUPLICATE")
            if len(matches)==1:
                return {"status":"PASS","recipient_dm_visible":True,
                        "recipient_id_sequence_verified":True}
            await asyncio.sleep(0.5)
        raise RuntimeError("TUMBLR_TEST_DM_UNVERIFIED")
    raise ValueError("ACTION_NOT_ALLOWLISTED")
