import unittest
from types import SimpleNamespace
from userbot_gaybbs_public_acceptance import validate_scope,exact_fixture,in_topic,REQUIRED_STEPS,posting_payload,posting_entry_controls
from userbot_gaybbs_acceptance import valid_result

class PublicAcceptanceTests(unittest.TestCase):
    def scope(self,kind="recruit"):
        return {"case":kind,"run_id":"0123456789abcdef","expires_at":1200,
                "origin":{"chat_id":-1003847210571,"thread_id":10,"entry_message_id":11},
                "targets":[{"chat_id":-1003847210571,"thread_id":10}]}
    def test_exact_scope_only(self):
        s=self.scope()
        self.assertEqual(validate_scope(s,"recruit",1000),s)
        with self.assertRaisesRegex(RuntimeError,"PUBLIC_SCOPE"):
            validate_scope(s,"room",1000)
        s["targets"][0]["thread_id"]=20
        with self.assertRaisesRegex(RuntimeError,"PUBLIC_SCOPE"):
            validate_scope(s,"recruit",1000)
    def test_profile_requires_all_three_verified_boards(self):
        s=self.scope("profile")
        s["targets"]=[{"chat_id":v,"thread_id":10} for v in (-1003847210571,-1002373696859,-1003770334893)]
        self.assertEqual(validate_scope(s,"profile",1000),s)
        s["targets"][2]["chat_id"]=-1003847210571
        with self.assertRaisesRegex(RuntimeError,"PUBLIC_SCOPE"):
            validate_scope(s,"profile",1000)
    def test_public_readback_checks_author_thread_and_content(self):
        m=SimpleNamespace(id=20,sender_id=7,raw_text="TEST-B",reply_to=SimpleNamespace(reply_to_top_id=10))
        self.assertTrue(exact_fixture(m,7,10,"TEST-B"))
        self.assertFalse(exact_fixture(m,8,10,"TEST-B"))
        self.assertFalse(exact_fixture(m,7,11,"TEST-B"))
        self.assertFalse(exact_fixture(m,7,10,"TEST-A"))
    def test_receipt_alone_cannot_pass_edit(self):
        a="gaybbs_public_recruit_smoke"
        r={"action":a,"status":"PASS","published":True,"same_original_messages":True,"destination_count":1,"steps":list(REQUIRED_STEPS["recruit"]|{"public_entry_url_verified"})}
        self.assertTrue(valid_result(a,r))
        r["steps"].remove("same_public_messages_updated")
        self.assertFalse(valid_result(a,r))
        r["steps"]=list(REQUIRED_STEPS["recruit"]|{"public_entry_callback_verified"});r["destination_count"]=2
        self.assertFalse(valid_result(a,r))
    def test_notice_missing_edit_is_not_pass(self):
        a="gaybbs_public_notice_smoke"
        self.assertFalse(valid_result(a,{"action":a,"status":"FAIL","steps":["public_readback"],"error":"NOTICE_PUBLISHED_EDIT_ENTRY_MISSING"}))

    def test_observed_public_callback_and_url(self):
        p="p_"+"A"*32
        self.assertEqual(posting_payload("https://t.me/GayBBS_bot?start="+p),p)
        for url in ("https://t.me/GayBBS_bot?start="+p+"&x=1","https://t.me/GayBBS_bot?start="+p+"#extra","https://other.example/GayBBS_bot?start="+p):
            self.assertIsNone(posting_payload(url))
        url=SimpleNamespace(url="https://t.me/GayBBS_bot?start="+p,data=None)
        cb=SimpleNamespace(url=None,data=("gdm:"+p).encode())
        self.assertEqual(posting_entry_controls(SimpleNamespace(buttons=[[url]])),("url",p,None))
        self.assertEqual(posting_entry_controls(SimpleNamespace(buttons=[[cb]])),("callback",p,cb.data))
        with self.assertRaisesRegex(RuntimeError,"NOT_UNIQUE"):
            posting_entry_controls(SimpleNamespace(buttons=[[url,cb]]))
