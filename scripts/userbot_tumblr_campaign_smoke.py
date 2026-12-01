"""Only the resident test account, a local private test manifest and existing Bot.
No general send, arbitrary recipient, new authentication or real reward.
"""
import asyncio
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
    if not isinstance(item,dict) or set(item)!={"link","campaign","expires","message_id"}:
        raise ValueError("TUMBLR_TEST_MANIFEST_INVALID")
    if (not re.fullmatch(r"[A-Za-z0-9_-]{24}",str(item["link"]))
        or not re.fullmatch(r"TEST-no-prize-[0-9a-f]{12}",str(item["campaign"]))
        or type(item["expires"]) is not int or not time.time()<item["expires"]<=time.time()+600
        or type(item["message_id"]) is not int or not 0<=item["message_id"]<=2147483647):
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
        if item["message_id"]!=0:raise ValueError("TUMBLR_TEST_STAGE_INVALID")
        from telethon.tl.functions.messages import StartBotRequest
        import secrets
        previous=await client.get_messages(bot,limit=1)
        cursor=previous[0].id if previous else 0
        await client(StartBotRequest(bot=bot,peer=bot,random_id=secrets.randbits(63),start_param="tc_"+item["link"]))
        for _ in range(16):
            for message in await client.get_messages(bot,limit=8):
                if (message.id>cursor and not message.out and message.sender_id==bot.id
                    and message.raw_text=="受付を記録しました。参加条件の確認結果が反映されます。"):
                    return {"status":"PASS","entry_receipt_visible":True}
            await asyncio.sleep(0.5)
        raise RuntimeError("TUMBLR_TEST_ENTRY_RECEIPT_MISSING")
    if action=="tumblr_winner_dm_smoke":
        if item["message_id"]<=0:raise ValueError("TUMBLR_TEST_STAGE_INVALID")
        message=await client.get_messages(bot,ids=item["message_id"])
        expected="企画「"+item["campaign"]+"」の結果：当選"
        if (message is None or message.id!=item["message_id"] or message.out
            or message.sender_id!=bot.id or message.raw_text!=expected):
            raise RuntimeError("TUMBLR_TEST_DM_UNVERIFIED")
        return {"status":"PASS","recipient_dm_visible":True}
    raise ValueError("ACTION_NOT_ALLOWLISTED")
