"""Offline verification of the existing resident acceptance runner; no Telegram."""
import asyncio
import unittest
from unittest.mock import AsyncMock
from userbot_gaybbs_acceptance import execute, valid_result, REQUIRED

class RunnerTests(unittest.TestCase):
    def test_aggregate_requires_actual_steps_not_status_only(self):
        a="gaybbs_help_navigation_smoke"
        r={"action":a,"status":"PASS","no_public_post":True,"steps":list(REQUIRED[a])}
        self.assertTrue(valid_result(a,r))
        r["steps"].pop()
        self.assertFalse(valid_result(a,r))
    def test_missing_account_identity_never_calls_live_tests(self):
        a="bot_start_menu"
        ipc=AsyncMock(return_value={"status":"PASS","authorized":True,"connected":True})
        report=asyncio.run(execute([a],ipc,lambda:(1,2),lambda _:None))
        self.assertEqual(report[a]["status"],"BLOCKED")
        ipc.assert_awaited_once_with("health")
    def test_postflight_mismatch_is_not_pass_and_blocks_next(self):
        a,b="bot_start_menu","help_button_burst_smoke"
        good={"status":"PASS","authorized":True,"connected":True,"account_fingerprint":"a"*16,"gaybbs_acceptance_protocol":1,"gaybbs_action_count":101}
        menu={"status":"PASS","action":a,"menu_matches_contract":True,"row_sizes":[3,2,2,3,1]}
        ipc=AsyncMock(side_effect=[good,good,menu,{**good,"account_fingerprint":"b"*16}])
        report=asyncio.run(execute([a,b],ipc,lambda:(1,2),lambda _:None))
        self.assertEqual(report[a]["status"],"NOT_VERIFIED")
        self.assertEqual(report[b]["status"],"BLOCKED")
    def test_verified_case_is_pass_and_failure_is_not_retried(self):
        a,b,c="bot_start_menu","help_button_burst_smoke","gaybbs_help_navigation_smoke"
        good={"status":"PASS","authorized":True,"connected":True,"account_fingerprint":"a"*16,"gaybbs_acceptance_protocol":1,"gaybbs_action_count":101}
        menu={"status":"PASS","action":a,"menu_matches_contract":True,"row_sizes":[3,2,2,3,1]}
        ipc=AsyncMock(side_effect=[good,good,menu,good,good,{"status":"FAIL","action":b,"error":"TEST_FAILED"},good])
        receipts=[]
        report=asyncio.run(execute([a,b,c],ipc,lambda:(1,2),lambda v:receipts.append({k:r["status"] for k,r in v.items()})))
        self.assertEqual([report[k]["status"] for k in (a,b,c)],["PASS","FAIL","BLOCKED"])
        self.assertEqual(receipts[1][a],"RUNNING")
        self.assertEqual(receipts[2][a],"PASS")
        self.assertEqual(receipts[3][b],"RUNNING")
        self.assertEqual(sum(call.args==(b,) for call in ipc.call_args_list),1)
    def test_no_public_publish_or_arbitrary_action(self):
        with self.assertRaisesRegex(ValueError,"ACTION_SCOPE_INVALID"):
            asyncio.run(execute(["room_public_post_smoke"],AsyncMock(),lambda:(1,2),lambda _:None))

if __name__=="__main__":
    unittest.main()

class ExistingActionAcceptanceTests(unittest.TestCase):
    def test_existing_room_requires_full_flow_not_entry_only(self):
        r={"action":"gaybbs_existing_room_smoke","status":"PASS","steps":["start_menu","room_method"]}
        self.assertFalse(valid_result(r["action"],r))
        r["steps"]+=["room_input_preview","room_input_deleted","cancel_menu_restored"]
        self.assertTrue(valid_result(r["action"],r))
    def test_existing_report_requires_both_receipts_and_input_deletion(self):
        r={"action":"gaybbs_existing_bug_report_smoke","status":"PASS","userbot_inbox_received":True,"receipt_visible":True}
        self.assertFalse(valid_result(r["action"],r))
        r["input_deleted"]=True
        self.assertTrue(valid_result(r["action"],r))

class CompleteChoiceTests(unittest.TestCase):
    def test_all_appearance_and_area_cases_require_each_candidate(self):
        from userbot_gaybbs_navigation_smoke import CHOICE_CASES,choice_required,APPEARANCE_VALUES,AREA_VALUES
        self.assertEqual(len(CHOICE_CASES),15)
        self.assertEqual(sum(map(len,APPEARANCE_VALUES.values())),23)
        self.assertEqual(len(AREA_VALUES),13)
        for case in CHOICE_CASES:
            action="gaybbs_"+case+"_smoke"
            r={"action":action,"status":"PASS","no_public_post":True,"steps":list(choice_required(case))}
            self.assertTrue(valid_result(action,r),case)
            r["steps"].remove("choice_clear_0")
            self.assertFalse(valid_result(action,r),case)

class HelpActualNavigationTests(unittest.TestCase):
    def test_help_actual_open_not_only_callback_observed(self):
        from userbot_gaybbs_navigation_smoke import HELP_OPEN_CASES
        self.assertEqual(len(HELP_OPEN_CASES),5)
        for case in HELP_OPEN_CASES:
            action="gaybbs_"+case+"_smoke"
            result={"status":"PASS","action":action,"no_public_post":True,"steps":["menu_exact_11","help_open_home","help_open_detail","help_open_actual_destination","help_open_previous_screen_retired"]}
            self.assertTrue(valid_result(action,result))
            result["steps"].remove("help_open_actual_destination")
            self.assertFalse(valid_result(action,result))

class SearchFullChoiceTests(unittest.TestCase):
    def test_each_fixed_choice_is_required(self):
        from userbot_gaybbs_navigation_smoke import SEARCH_CHOICE_CASES,search_choice_required
        self.assertEqual(len(SEARCH_CHOICE_CASES),8)
        for case in SEARCH_CHOICE_CASES:
            a="gaybbs_"+case+"_smoke"
            r={"status":"PASS","action":a,"no_public_post":True,"steps":list(search_choice_required(case))}
            self.assertTrue(valid_result(a,r))
            r["steps"].remove("search_choice_clear_0")
            self.assertFalse(valid_result(a,r))

class SearchTagPageTests(unittest.TestCase):
    def test_frozen_catalog_matches_adopted_source_and_requires_every_candidate(self):
        import json,re
        from pathlib import Path
        from userbot_gaybbs_navigation_smoke import SEARCH_TAG_CASES,SEARCH_TAG_CATALOG,search_tag_required
        source=(Path(__file__).resolve().parents[1]/"artifacts/bot/src/services/profileLike.ts").read_text()
        catalog=json.loads(re.search(r"export const LIKE_CATEGORIES = (\[[\s\S]*?\]) as const;",source).group(1))
        self.assertEqual(catalog,SEARCH_TAG_CATALOG)
        self.assertEqual(len(SEARCH_TAG_CASES),28)
        for case in SEARCH_TAG_CASES:
            action="gaybbs_"+case+"_smoke"
            r={"action":action,"status":"PASS","no_public_post":True,"steps":list(search_tag_required(case))}
            self.assertTrue(valid_result(action,r))
            r["steps"].remove("search_tag_clear_0")
            self.assertFalse(valid_result(action,r))
