import asyncio
import unittest
from datetime import datetime, timezone, timedelta
from types import SimpleNamespace
from userbot_creator_mutation_probe import observe

PROBE = "a"*24
class Client:
    def __init__(self):
        self.bot = SimpleNamespace(bot=True,username="CreateVdobot",id=100)
        self.msg = SimpleNamespace(id=10,sender_id=100,out=False,
            raw_text="GACE-MUTATION-"+PROBE+":before",
            date=datetime.now(timezone.utc)-timedelta(hours=49))
    async def get_entity(self,name):
        assert name=="CreateVdobot"
        return self.bot
    async def get_messages(self,bot,limit=None,ids=None):
        assert bot is self.bot
        if ids is not None:
            return self.msg if self.msg is not None and self.msg.id==ids else None
        return [self.msg] if self.msg is not None else []

def request(phase,mid=None):
    return {"probe":PROBE,"phase":phase,"observer_message_id":mid}
class ProbeTests(unittest.TestCase):
    def test_same_id_and_age_and_deletion(self):
        c=Client()
        before=asyncio.run(observe(c,request("before")))
        self.assertTrue(before["over_48_hours"])
        c.msg.raw_text="GACE-MUTATION-"+PROBE+":edited"
        self.assertEqual(asyncio.run(observe(c,request("edited",10)))["observer_message_id"],10)
        with self.assertRaisesRegex(RuntimeError,"NOT_DELETED"):
            asyncio.run(observe(c,request("deleted",10)))
        c.msg=None
        self.assertEqual(asyncio.run(observe(c,request("deleted",10)))["status"],"PASS")
    def test_wrong_sender_and_wrong_id_rejected(self):
        c=Client()
        c.msg.sender_id=999
        with self.assertRaisesRegex(RuntimeError,"NOT_UNIQUE"):
            asyncio.run(observe(c,request("before")))
        c.msg.sender_id=100
        c.msg.raw_text="GACE-MUTATION-"+PROBE+":edited"
        with self.assertRaisesRegex(RuntimeError,"EDIT_NOT_VERIFIED"):
            asyncio.run(observe(c,request("edited",11)))
    def test_wrong_probe_and_phase_rejected(self):
        c=Client()
        with self.assertRaisesRegex(ValueError,"PROBE_INVALID"):
            asyncio.run(observe(c,{"probe":"any","phase":"before","observer_message_id":None}))
        with self.assertRaisesRegex(ValueError,"PHASE_INVALID"):
            asyncio.run(observe(c,request("send")))
    def test_no_new_fixture_can_be_called_old(self):
        c=Client()
        c.msg.date=datetime.now(timezone.utc)
        self.assertFalse(asyncio.run(observe(c,request("before")))["over_48_hours"])

if __name__=="__main__":
    unittest.main()
