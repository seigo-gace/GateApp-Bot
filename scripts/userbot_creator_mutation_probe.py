"""Private CreateVdobot fixture readback through the existing resident client.
No send, callback, deletion, login, public chat, or credential access.
The controller must retain the observed user-side ID for subsequent phases.
"""
import re
from datetime import datetime, timezone

async def observe(client, request):
    probe, phase, mid = (request[k] for k in ("probe", "phase", "observer_message_id"))
    if not isinstance(probe, str) or not re.fullmatch(r"[a-f0-9]{24}", probe):
        raise ValueError("CREATOR_PROBE_INVALID")
    if phase not in ("before", "edited", "deleted"):
        raise ValueError("CREATOR_PHASE_INVALID")
    if (phase == "before" and mid is not None) or (phase != "before" and
        (type(mid) is not int or not 1 <= mid <= 2147483647)):
        raise ValueError("CREATOR_OBSERVER_ID_INVALID")
    bot = await client.get_entity("CreateVdobot")
    if getattr(bot, "bot", False) is not True or getattr(bot, "username", "").lower() != "createvdobot":
        raise RuntimeError("CREATOR_PROBE_TARGET_INVALID")
    marker = "GACE-MUTATION-" + probe
    if phase == "deleted":
        # The controller supplies the exact ID from its before receipt.
        if await client.get_messages(bot, ids=mid) is not None:
            raise RuntimeError("CREATOR_PROBE_NOT_DELETED")
        return {"status":"PASS","phase":phase,"observer_message_id":mid}
    expected = marker + (":before" if phase == "before" else ":edited")
    if phase == "before":
        recent = await client.get_messages(bot, limit=50)
        matches = [m for m in recent if m.sender_id == bot.id and not m.out
                   and m.raw_text == expected]
        if len(matches) != 1:
            raise RuntimeError("CREATOR_PROBE_NOT_UNIQUE")
        msg = matches[0]
    else:
        msg = await client.get_messages(bot, ids=mid)
        if msg is None or msg.id != mid or msg.sender_id != bot.id or msg.out or msg.raw_text != expected:
            raise RuntimeError("CREATOR_PROBE_EDIT_NOT_VERIFIED")
    if msg.date is None:
        raise RuntimeError("CREATOR_PROBE_DATE_INVALID")
    age = int((datetime.now(timezone.utc) - msg.date).total_seconds())
    if age < -5:
        raise RuntimeError("CREATOR_PROBE_DATE_INVALID")
    return {"status":"PASS","phase":phase,"observer_message_id":msg.id,
            "age_seconds":max(age,0),"same_sender":True,
            "over_48_hours":age>=172800}
