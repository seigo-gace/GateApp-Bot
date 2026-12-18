#!/usr/bin/env python3
"""No Telegram network, secrets, session or worker lifecycle used in these tests."""
import asyncio
import unittest
import pathlib
import tempfile
from unittest.mock import patch
from types import SimpleNamespace

from userbot_resident_ipc import EXPECTED_MENU, process_request


class MockClient:
    def __init__(self, authorized=True, menu=None):
        self.authorized = authorized
        self.menu = menu if menu is not None else EXPECTED_MENU
        self.sent = []

    async def is_user_authorized(self):
        return self.authorized

    def is_connected(self):
        return True

    async def get_me(self):
        return SimpleNamespace(id=12345,bot=False)

    async def get_entity(self, name):
        assert name == "GayBBS_bot"
        return SimpleNamespace(bot=True)

    async def get_messages(self, bot, limit):
        if not self.sent:
            return [SimpleNamespace(id=10)]
        buttons = [[SimpleNamespace(text=x) for x in row] for row in self.menu]
        return [SimpleNamespace(id=11, out=False, buttons=buttons)]

    async def send_message(self, bot, message):
        self.sent.append(message)


class NativeCopyReceiptTests(unittest.TestCase):
    def test_rich_flow_matches_actual_icon_prefixed_receipt(self):
        from userbot_link_rich_flow_smoke import is_registered_receipt
        def receipt(*labels):
            # Telegram native copy exists in raw TL markup even when Telethon
            # omits it from Message.buttons. A projected label is not proof.
            raw = [SimpleNamespace(text=x) for x in labels]
            projected = [x for x in raw if x.text != "📋 登録コードをコピー"]
            return SimpleNamespace(buttons=[projected],
                reply_markup=SimpleNamespace(rows=[SimpleNamespace(buttons=raw)]))
        self.assertTrue(is_registered_receipt(receipt("📋 登録コードをコピー", "戻る", "新規作成", "編集")))
        self.assertFalse(is_registered_receipt(receipt("登録コードをコピー", "新規作成", "編集")))
        self.assertFalse(is_registered_receipt(receipt("📋 登録コードをコピー", "編集")))
        self.assertFalse(is_registered_receipt(receipt("登録", "キャンセル")))
        self.assertFalse(is_registered_receipt(SimpleNamespace(buttons=[[SimpleNamespace(text=x) for x in ("📋 登録コードをコピー","編集","新規作成")]],reply_markup=None)))

    def test_copy_payload_without_rich_text_projection(self):
        from userbot_link_photo_caption_smoke import registered_copy_code
        code = "Abcdef123456ABCDEFxyz_--"
        def receipt(*buttons):
            return SimpleNamespace(raw_text="", reply_markup=SimpleNamespace(
                rows=[SimpleNamespace(buttons=list(buttons))]))
        valid = SimpleNamespace(text="📋 登録コードをコピー", copy_text="@GayBBS_bot "+code)
        self.assertEqual(registered_copy_code(receipt(valid)), code)
        class InlineButtonTypeCopy:
            def __init__(self, copy_text):
                self.copy_text = copy_text
        nested = SimpleNamespace(text=valid.text, type=InlineButtonTypeCopy(valid.copy_text))
        self.assertEqual(registered_copy_code(receipt(nested)), code)
        self.assertIsNone(registered_copy_code(receipt(valid, nested)))
        self.assertIsNone(registered_copy_code(receipt(SimpleNamespace(
            text=valid.text, type=SimpleNamespace(copy_text=valid.copy_text)))))
        self.assertIsNone(registered_copy_code(receipt(SimpleNamespace(
            text=valid.text, type=InlineButtonTypeCopy("@Other_bot "+code)))))

        self.assertIsNone(registered_copy_code(receipt(SimpleNamespace(text=valid.text))))
        self.assertIsNone(registered_copy_code(receipt(valid, valid)))
        self.assertIsNone(registered_copy_code(receipt(SimpleNamespace(
            text=valid.text, copy_text="@Other_bot "+code))))
        self.assertIsNone(registered_copy_code(SimpleNamespace(
            raw_text="@GayBBS_bot "+code, reply_markup=None)))


class PostingMenuContractTests(unittest.TestCase):
    def test_room_and_resident_menu_match_actual_product_contract(self):
        import ast
        import re
        from userbot_room_smoke import EXPECTED_MENU as room_menu
        renderer = pathlib.Path(__file__).resolve().parents[1] / "artifacts/bot/src/services/menuPanelRenderer.ts"
        match = re.search(r"APPROVED_POSTING_ROWS\s*=\s*(\[[\s\S]*?\])\s*as const;", renderer.read_text(encoding="utf-8"))
        self.assertIsNotNone(match)
        product_menu = ast.literal_eval(match.group(1))
        self.assertEqual(room_menu, product_menu)
        self.assertEqual(EXPECTED_MENU, product_menu)


class HealthClientEvidenceTests(unittest.TestCase):
    def test_cli_requires_connected_authorized_fingerprint(self):
        import contextlib
        import io
        from unittest.mock import AsyncMock
        import userbot_test_client as cli
        good = {"status": "PASS", "authorized": True, "connected": True,
                "account_fingerprint": "0123456789abcdef"}
        cases = [(good, 0), ({**good, "connected": False}, 2),
                 ({**good, "authorized": False}, 2),
                 ({**good, "account_fingerprint": None}, 2),
                 ({**good, "account_fingerprint": "invalid"}, 2)]
        for result, expected in cases:
            with self.subTest(result=result):
                output = io.StringIO()
                with patch("sys.argv", ["userbot_test_client.py", "health"]), \
                     patch.object(cli, "invoke", new=AsyncMock(return_value=result)), \
                     contextlib.redirect_stdout(output):
                    self.assertEqual(cli.main(), expected)
                self.assertEqual("USERBOT_TEST_RESULT=PASS" in output.getvalue(), expected == 0)
                self.assertEqual("USERBOT_ACCOUNT_FINGERPRINT=" in output.getvalue(), expected == 0)


class ResidentSafetyTests(unittest.TestCase):
    def test_health_only_reads_authorization(self):
        c = MockClient()
        out = asyncio.run(process_request(c, {"request_id": "health-1", "action": "health"}))
        self.assertEqual(out["status"], "PASS")
        self.assertEqual(c.sent, [])

    def test_live_bot_menu_allowlisted(self):
        c = MockClient()
        out = asyncio.run(process_request(c, {"request_id": "menu-1", "action": "bot_start_menu"}))
        self.assertEqual(out["status"], "PASS")
        self.assertEqual(out["row_sizes"], [3, 2, 2, 3, 1])
        self.assertEqual(c.sent, ["/start"])

    def test_link_button_smoke_uses_existing_bot_dm_without_session_restart(self):
        from datetime import datetime, timezone
        class LinkClient(MockClient):
            async def get_messages(self, bot, limit):
                if getattr(self, "clicked", False):
                    return [SimpleNamespace(id=12, out=False,
                        raw_text="🔗ボタンを作成する上で一緒に投稿",
                        edit_date=datetime.now(timezone.utc), date=datetime.now(timezone.utc))]
                messages=await super().get_messages(bot, limit)
                for m in messages:
                    async def click(text):
                        if text != "🔗ボタン作成":
                            raise RuntimeError("WRONG_LINK_BUTTON")
                        self.clicked=True
                    m.click=click
                return messages
        c=LinkClient()
        out=asyncio.run(process_request(c,{
            "request_id":"link-smoke-1", "action":"link_button_smoke"}))
        self.assertEqual(out["status"],"PASS")
        self.assertTrue(out["link_editor_opened"])
        self.assertEqual(c.sent,["/start"])

    def test_help_burst_is_fixed_five_private_clicks_on_one_screen(self):
        class HelpClient(MockClient):
            def __init__(self, duplicate=False):
                super().__init__()
                self.clicks = 0
                self.duplicate = duplicate
            async def get_messages(self, bot, limit):
                if self.clicks:
                    ids = [11, 12] if self.duplicate else [11]
                    return [SimpleNamespace(id=i, out=False,
                        raw_text="📚 操作説明\n知りたい機能を選択してください。") for i in ids]
                messages = await super().get_messages(bot, limit)
                for m in messages:
                    async def click(text):
                        assert text == "操作説明"
                        self.clicks += 1
                        await asyncio.sleep(0)
                    m.click = click
                return messages
        c = HelpClient()
        request = {"request_id":"help-burst-1", "action":"help_button_burst_smoke"}
        result = asyncio.run(process_request(c, request))
        self.assertEqual(result["status"], "PASS")
        self.assertEqual(c.clicks, 5)
        self.assertEqual(result["screen_count"], 1)
        self.assertEqual(result["accepted_callbacks"], 5)
        self.assertEqual(c.sent, ["/start"])
        with self.assertRaisesRegex(RuntimeError, "HELP_BURST_SCREEN_DUPLICATED"):
            asyncio.run(process_request(HelpClient(duplicate=True), request))

    def test_link_registration_uses_only_resident_allowlisted_action(self):
        from unittest.mock import AsyncMock
        c=MockClient()
        with patch("userbot_link_flow_smoke.run", new=AsyncMock(return_value={
            "status":"PASS", "registration_receipt":True})) as run:
            out=asyncio.run(process_request(c,{
                "request_id":"link-registration-1", "action":"link_registration_smoke"}))
        self.assertEqual(out["status"],"PASS")
        self.assertTrue(out["registration_receipt"])
        run.assert_awaited_once_with(c)
        self.assertEqual(c.sent,[])

    def test_inline_query_is_bounded_to_owner_code_and_no_post(self):
        class InlineClient(MockClient):
            def __init__(self):
                super().__init__()
                self.codes=[]
            async def inline_query(self, bot, code):
                self.codes.append(code)
                return [SimpleNamespace(title="リンクのプレビュー")]
        c=InlineClient()
        code="Abcdef123456ABCDEFxyz_--"
        self.assertEqual(len(code),24)
        out=asyncio.run(process_request(c,{
            "request_id":"inline-verify-1","action":"link_inline_query_smoke","code":code}))
        self.assertTrue(out["inline_result_found"])
        self.assertEqual(c.codes,[code])
        self.assertEqual(c.sent,[])
        with self.assertRaises(ValueError):
            asyncio.run(process_request(c,{
                "request_id":"inline-verify-2","action":"link_inline_query_smoke","code":"bad"}))

    def test_wrong_menu_not_pass(self):
        c = MockClient(menu=[["wrong"]])
        out = asyncio.run(process_request(c, {"request_id": "menu-2", "action": "bot_start_menu"}))
        self.assertEqual(out["status"], "FAIL")

    def test_no_arbitrary_actions_or_args(self):
        c = MockClient()
        for req in (
            {"request_id": "a", "action": "logout"},
            {"request_id": "a", "action": "stop_service"},
            {"request_id": "a", "action": "python", "script": "print(1)"},
            {"request_id": "../", "action": "health"},
            {"request_id": "a", "action": []},
        ):
            with self.assertRaises((ValueError, TypeError)):
                asyncio.run(process_request(c, req))
        self.assertEqual(c.sent, [])

    def test_expired_session_refused_without_login(self):
        c = MockClient(authorized=False)
        with self.assertRaises(RuntimeError):
            asyncio.run(process_request(c, {"request_id": "x", "action": "health"}))
        self.assertEqual(c.sent, [])



class HelpBurstMergeTests(unittest.TestCase):
    def test_merge_preserves_independent_adopted_source_and_rejects_wrong_anchor(self):
        import userbot_help_burst_merge as m
        root = pathlib.Path(__file__).resolve().parent
        reference = (root / "userbot_resident_ipc.py").read_text(encoding="utf-8")
        reference_client = (root / "userbot_test_client.py").read_text(encoding="utf-8")
        resident_block = m.verified_block(reference, m.RESIDENT_START, m.RESIDENT_END)
        client_block = m.verified_block(reference_client, m.CLIENT_START, m.CLIENT_END)
        # Simulate a separately adopted source, preserving all unrelated actions,
        # and the live client's insertion anchor without relying on its link branch.
        base = reference.replace(m.ACTION_WITH_BURST, m.ACTION_ANCHOR, 1)
        base = base.replace(resident_block, "", 1).replace(m.ERRORS, "", 1)
        base = base.replace(m.ACTION_ANCHOR, '"existing_action", ' + m.ACTION_ANCHOR, 1)
        base_client = reference_client.replace(client_block, "", 1)
        result, result_client = m.merge(base, base_client, reference, reference_client)
        self.assertIn('"existing_action"', result)
        self.assertIn(resident_block, result)
        self.assertIn(client_block, result_client)
        self.assertEqual(result.replace(m.ACTION_WITH_BURST, m.ACTION_ANCHOR, 1)
                         .replace(resident_block, "", 1).replace(m.ERRORS, "", 1), base)
        self.assertEqual(result_client.replace(client_block, "", 1), base_client)
        with self.assertRaises(ValueError):
            m.merge(base.replace(m.RESIDENT_END, '            if action == "different":\n'),
                    base_client, reference, reference_client)
        with self.assertRaises(ValueError):
            m.merge(result, result_client, reference, reference_client)

class ExactProfileTopicReadbackTests(unittest.TestCase):
    """Exact DB-bound topic IDs, no Telegram session, group join or credentials."""
    def test_rejects_wrong_shape_before_any_telegram_read(self):
        c = MockClient()
        for ids in (None, [], [4, 5], [4, 5, True], ["4", 5, 6],
                    [4, 5, 0], [4, 5, 2147483648]):
            with self.assertRaises(ValueError):
                asyncio.run(process_request(c, {
                    "request_id": "topic-reject", "action": "profile_topics_by_id",
                    "topic_ids": ids
                }))
        self.assertEqual(c.sent, [])

    def test_uses_exact_ids_and_existing_dialogs_without_revealing_titles(self):
        import sys
        ids = [77, 88, 99]
        class TopicClient:
            def __init__(self, mismatch=False):
                self.mismatch = mismatch
                self.calls = []
            async def is_user_authorized(self):
                return True
            async def get_dialogs(self, limit=500):
                self.calls.append(("dialogs", limit))
                return [
                    SimpleNamespace(id=chat, entity=SimpleNamespace(id=abs(chat)))
                    for chat in (-1003847210571, -1002373696859, -1003770334893)
                ]
            async def __call__(self, request):
                wanted = {1003847210571: 77, 1002373696859: 88,
                          1003770334893: 99}[request.peer.id]
                self.calls.append(("topic", wanted))
                title = "雑談" if self.mismatch and wanted == 88 else "みんなのプロフ"
                return SimpleNamespace(topics=[SimpleNamespace(id=wanted, title=title)])
        messages = SimpleNamespace(GetForumTopicsRequest=lambda **kwargs:
                                   SimpleNamespace(**kwargs))
        with patch.dict(sys.modules, {"telethon": SimpleNamespace(
                functions=SimpleNamespace(messages=messages))}):
            client = TopicClient()
            result = asyncio.run(process_request(client, {
                "request_id": "profile-exact", "action": "profile_topics_by_id",
                "topic_ids": ids
            }))
            self.assertEqual(result["status"], "PASS")
            self.assertEqual([x["found"] for x in result["topics"]], [True]*3)
            self.assertEqual(client.calls, [("dialogs", 500),
                                            ("topic", 77), ("topic", 88), ("topic", 99)])
            self.assertNotIn("みんなのプロフ", repr(result))
            bad = asyncio.run(process_request(TopicClient(mismatch=True), {
                "request_id": "profile-mismatch", "action": "profile_topics_by_id",
                "topic_ids": ids
            }))
            self.assertEqual([x["found"] for x in bad["topics"]], [True, False, True])

    def test_page_two_exact_id_still_found_without_title_query(self):
        import sys
        class PagingClient:
            def __init__(self):
                self.page2 = False
            async def is_user_authorized(self):
                return True
            async def get_dialogs(self, limit=500):
                return [SimpleNamespace(id=k, entity=SimpleNamespace(id=abs(k)))
                        for k in (-1003847210571,-1002373696859,-1003770334893)]
            async def __call__(self, request):
                self.assertable_query = request.q
                wanted={1003847210571:777,1002373696859:888,
                        1003770334893:999}[request.peer.id]
                if wanted == 777 and request.offset_topic == 0:
                    return SimpleNamespace(topics=[
                        SimpleNamespace(id=i,title="雑談",date=1,top_message=i)
                        for i in range(1,101)])
                return SimpleNamespace(topics=[
                    SimpleNamespace(id=wanted,title="みんなのプロフ")])
        messages = SimpleNamespace(GetForumTopicsRequest=lambda **kwargs:
                                   SimpleNamespace(**kwargs))
        with patch.dict(sys.modules, {"telethon": SimpleNamespace(
                functions=SimpleNamespace(messages=messages))}):
            client=PagingClient()
            result=asyncio.run(process_request(client,{
                "request_id":"topic-page2","action":"profile_topics_by_id",
                "topic_ids":[777,888,999]}))
            self.assertEqual([x["found"] for x in result["topics"]],[True,True,True])
            self.assertEqual(client.assertable_query,"")


class UserbotInboxProvisionTests(unittest.TestCase):
    def test_secure_setup_idempotent_and_no_identity_in_response(self):
        client = MockClient()
        async def get_me():
            return SimpleNamespace(id=123456789, bot=False)
        client.get_me = get_me
        with tempfile.TemporaryDirectory() as tmp:
            with patch("userbot_resident_ipc.SECRETS", pathlib.Path(tmp)):
                request = {"request_id": "inbox-1", "action": "bug_report_inbox_provision"}
                first = asyncio.run(process_request(client, request))
                second = asyncio.run(process_request(client, request))
                target = pathlib.Path(tmp) / "bug_report_userbot_account.txt"
                self.assertEqual(target.read_text(encoding="ascii"), "123456789\n")
                self.assertEqual(target.stat().st_mode & 0o077, 0)
                self.assertTrue(first["provisioned"])
                self.assertTrue(second["identity_unchanged"])
                self.assertNotIn("123456789", repr(first))
                self.assertEqual(client.sent, [])

    def test_setup_refuses_conflicting_existing_identity(self):
        client = MockClient()
        async def get_me():
            return SimpleNamespace(id=123456789, bot=False)
        client.get_me = get_me
        with tempfile.TemporaryDirectory() as tmp:
            target = pathlib.Path(tmp) / "bug_report_userbot_account.txt"
            target.write_text("987654321\n", encoding="ascii")
            target.chmod(0o600)
            with patch("userbot_resident_ipc.SECRETS", pathlib.Path(tmp)):
                with self.assertRaisesRegex(RuntimeError, "USERBOT_REPORT_IDENTITY_CONFLICT"):
                    asyncio.run(process_request(client, {
                        "request_id": "inbox-2", "action": "bug_report_inbox_provision"
                    }))
            self.assertEqual(target.read_text(encoding="ascii"), "987654321\n")


class RoomMessage:
    id = 11
    out = False

    def __init__(self, client):
        self.client = client

    @property
    def raw_text(self):
        if self.client.state == "guide":
            return "募集+Room 1行目タイトル 2行目以降説明 3行目ニックネーム"
        if self.client.state == "preview":
            return "募集+Room E2E動作検証（未投稿）"
        return "募集+Room" if self.client.state == "method" else "投稿メニュー"

    @property
    def buttons(self):
        labels = {
            "menu": EXPECTED_MENU,
            "method": [["Room作成"], ["キャンセル"]],
            "guide": [["キャンセル"]],
            "preview": [["キャンセル"], ["投稿する"]],
        }.get(self.client.state, [])
        return [[SimpleNamespace(text=label) for label in row] for row in labels]

    async def click(self, text):
        transitions = {
            ("menu", "募集+Room"): "method",
            ("method", "Room作成"): "guide",
            ("guide", "キャンセル"): "menu",
            ("method", "キャンセル"): "menu",
            ("preview", "キャンセル"): "menu",
        }
        self.client.state = transitions[(self.client.state, text)]


class RoomClient:
    """Private DM fake; no network, no session and no public publish capability."""
    def __init__(self, input_deleted=True):
        self.state = "initial"
        self.input_deleted = input_deleted
        self.sent = []
        self.bot = SimpleNamespace(bot=True)
        self.message = RoomMessage(self)

    async def is_user_authorized(self):
        return True

    async def get_entity(self, name):
        assert name == "GayBBS_bot"
        return self.bot

    async def get_messages(self, bot, limit=None, ids=None):
        assert bot is self.bot
        if ids == 99:
            return None if self.input_deleted else SimpleNamespace(id=99)
        if ids is not None:
            return self.message if ids == 11 else None
        return [SimpleNamespace(id=10)] if self.state == "initial" else [self.message]

    async def send_message(self, bot, message):
        assert bot is self.bot
        self.sent.append(message)
        if message == "/start":
            self.state = "menu"
            return SimpleNamespace(id=12)
        if self.state != "guide":
            raise AssertionError("PRIVATE_ROOM_TEST_SENT_AT_UNEXPECTED_STEP")
        self.state = "preview"
        return SimpleNamespace(id=99)


class ResidentRoomSafetyTests(unittest.TestCase):
    def test_private_room_wizard_returns_to_menu_without_publishing(self):
        client = RoomClient()
        result = asyncio.run(process_request(
            client, {"request_id": "room-private-1", "action": "room_private_smoke"}))
        self.assertEqual(result["status"], "PASS")
        self.assertEqual(result["action"], "room_private_smoke")
        self.assertEqual(result["steps"], [
            "start_menu", "room_method", "room_input_preview",
            "room_input_deleted", "cancel_menu_restored",
        ])
        self.assertEqual(client.state, "menu")
        self.assertEqual(len(client.sent), 2)
        self.assertEqual(client.sent[0], "/start")
        self.assertIn("未投稿", client.sent[1])

    def test_missing_new_input_deletion_fails_and_still_cancels(self):
        client = RoomClient(input_deleted=False)
        result = asyncio.run(process_request(
            client, {"request_id": "room-private-2", "action": "room_private_smoke"}))
        self.assertEqual(result["status"], "FAIL")
        self.assertEqual(result["error"], "ROOM_INPUT_MESSAGE_NOT_DELETED")
        self.assertEqual(result["request_id"], "room-private-2")
        self.assertEqual(client.state, "menu")
        self.assertEqual(len(client.sent), 2)



class PublicRoomReadClient:
    """Simulated existing Telegram message; no network or sending methods."""
    def __init__(self, marker="finished", has_join=False, owner_id=42, visible=True):
        self.marker = marker
        self.has_join = has_join
        self.owner_id = owner_id
        self.visible = visible
        self.requests = []

    async def is_user_authorized(self):
        return True

    async def get_entity(self, name):
        assert name == "GayBBS_bot"
        return SimpleNamespace(bot=True, id=42)

    async def get_messages(self, chat_id, ids=None):
        assert chat_id == -1003847210571
        assert ids == 123
        self.requests.append((chat_id, ids))
        if not self.visible:
            return None
        states = {"finished": "✅ 終了", "live": "🔴 LIVE中",
                  "scheduled": "📅 予告中", "unknown": "状態不明"}
        return SimpleNamespace(
            id=123, sender_id=self.owner_id,
            raw_text="🎬 ROOM\n状態：" + states[self.marker],
            buttons=[[SimpleNamespace(text="参加する")]] if self.has_join else [],
        )


class RoomPublicReadbackTests(unittest.TestCase):
    def test_existing_finished_public_card_reads_without_sending(self):
        client = PublicRoomReadClient()
        result = asyncio.run(process_request(client, {
            "request_id": "public-read-1", "action": "room_public_readback",
            "chat_id": -1003847210571, "message_id": 123}))
        self.assertEqual(result["status"], "PASS")
        self.assertEqual(result["marker"], "finished")
        self.assertEqual(result["has_join_button"], False)
        self.assertNotIn("chat_id", result)
        self.assertNotIn("message_id", result)
        self.assertEqual(client.requests, [(-1003847210571, 123)])

    def test_live_card_with_join_button_is_detected(self):
        result = asyncio.run(process_request(PublicRoomReadClient("live", True), {
            "request_id": "public-read-2", "action": "room_public_readback",
            "chat_id": -1003847210571, "message_id": 123}))
        self.assertEqual((result["marker"], result["has_join_button"]), ("live", True))

    def test_target_validation_precedes_any_telegram_group_read(self):
        client = PublicRoomReadClient()
        for invalid in (
            {"chat_id": -1001, "message_id": 123},
            {"chat_id": -1003847210571, "message_id": 0},
            {"chat_id": -1003847210571, "message_id": True},
            {"chat_id": -1003847210571, "message_id": "123"},
        ):
            with self.assertRaises(ValueError):
                asyncio.run(process_request(client, {
                    "request_id": "public-negative", "action": "room_public_readback",
                    **invalid,
                }))
        self.assertEqual(client.requests, [])

    def test_message_owner_must_be_real_target_bot(self):
        with self.assertRaisesRegex(RuntimeError, "ROOM_PUBLIC_MESSAGE_OWNER_MISMATCH"):
            asyncio.run(process_request(PublicRoomReadClient(owner_id=99), {
                "request_id": "owner-check", "action": "room_public_readback",
                "chat_id": -1003847210571, "message_id": 123}))

    def test_missing_message_is_explicit_failure(self):
        with self.assertRaisesRegex(RuntimeError, "ROOM_PUBLIC_MESSAGE_NOT_VISIBLE"):
            asyncio.run(process_request(PublicRoomReadClient(visible=False), {
                "request_id": "visible-check", "action": "room_public_readback",
                "chat_id": -1003847210571, "message_id": 123}))



class DialogResolvedClient(PublicRoomReadClient):
    """Only existing joined dialogs can provide missing Telegram input entities."""
    def __init__(self, joined=True):
        super().__init__()
        self.joined = joined
        self.entity = SimpleNamespace(id=3847210571)

    async def get_dialogs(self, limit=None):
        self.requested_dialog_limit = limit
        if not self.joined:
            return []
        return [SimpleNamespace(id=-1003847210571, entity=self.entity)]

    async def get_messages(self, chat, ids=None):
        if type(chat) is int:
            raise ValueError("Telethon private entity details must be redacted")
        assert chat is self.entity
        return await super().get_messages(-1003847210571, ids=ids)


class ResidentDialogResolutionTests(unittest.TestCase):
    def test_cold_cache_reads_only_joined_group(self):
        client = DialogResolvedClient()
        result = asyncio.run(process_request(client, {
            "request_id": "joined-read", "action": "room_public_readback",
            "chat_id": -1003847210571, "message_id": 123}))
        self.assertEqual(result["marker"], "finished")
        self.assertEqual(client.requested_dialog_limit, 500)

    def test_not_joined_fails_without_joining(self):
        client = DialogResolvedClient(joined=False)
        with self.assertRaisesRegex(RuntimeError, "ROOM_READ_GROUP_NOT_IN_EXISTING_DIALOGS"):
            asyncio.run(process_request(client, {
                "request_id": "not-joined", "action": "room_public_readback",
                "chat_id": -1003847210571, "message_id": 123}))
        self.assertEqual(client.requests, [])


class NativePaidVideoReadbackTests(unittest.TestCase):
    def test_reads_real_message_shapes_without_writing_or_new_session(self):
        paid = type("MessageMediaPaidMedia", (), {"stars_amount": 10, "extended_media": [type("MessageExtendedMediaPreview", (), {})()]})()
        reply = SimpleNamespace(reply_to_top_id=4650, reply_to_msg_id=None)
        class ReadOnlyClient:
            def __init__(self):
                self.calls = []
            async def is_user_authorized(self):
                return True
            async def get_entity(self, username):
                self.calls.append(("identity", username))
                return SimpleNamespace(id=500100, bot=True)
            async def get_messages(self, chat_id, ids):
                self.calls.append(("read", chat_id, tuple(ids)))
                return [
                    SimpleNamespace(id=111, sender_id=500100, grouped_id=900, reply_to=reply, media=object()),
                    SimpleNamespace(id=112, sender_id=500100, grouped_id=900, reply_to=reply, media=object()),
                    SimpleNamespace(id=113, sender_id=500100, grouped_id=None, reply_to=reply, media=paid),
                ]
        c=ReadOnlyClient()
        result=asyncio.run(process_request(c,{
            "request_id":"video-sale-read-1","action":"video_sale_readback",
            "chat_id":-1002373696859,"thread_id":4650,
            "message_ids":[111,112,113]}))
        self.assertTrue(result["free_album_grouped"])
        self.assertTrue(result["paid_media_native"])
        self.assertTrue(result["preview_for_reader"])
        self.assertEqual(result["paid_stars"],10)
        self.assertTrue(result["target_topic_confirmed"])
        self.assertEqual(c.calls,[("identity","CreateVdobot"),
                                  ("read",-1002373696859,(111,112,113))])

    def test_stars_purchase_form_is_read_only_and_requires_matching_native_paid_media(self):
        from telethon import functions, types
        reply=SimpleNamespace(reply_to_top_id=4650,reply_to_msg_id=None)
        media=type("MessageMediaPaidMedia",(),{"stars_amount":10,
             "extended_media":[type("MessageExtendedMediaPreview",(),{})()]})()
        class Buyer:
            def __init__(self):
                self.calls=[]
            async def is_user_authorized(self):
                return True
            async def get_entity(self,username):
                return SimpleNamespace(bot=True,id=700)
            async def get_messages(self,chat,ids):
                return [
                    SimpleNamespace(id=ids[0],sender_id=700,grouped_id=900,reply_to=reply,media=object()),
                    SimpleNamespace(id=ids[1],sender_id=700,grouped_id=900,reply_to=reply,media=object()),
                    SimpleNamespace(id=ids[2],sender_id=700,grouped_id=None,reply_to=reply,media=media)]
            async def get_input_entity(self,chat):
                assert chat==-1002373696859
                return SimpleNamespace()
            async def __call__(self,request):
                assert isinstance(request,functions.payments.GetPaymentFormRequest)
                assert isinstance(request.invoice,types.InputInvoiceMessage)
                assert request.invoice.msg_id==113
                self.calls.append("getPaymentForm")
                return type("PaymentFormStars",(),{"invoice":SimpleNamespace(currency="XTR",
                    prices=[SimpleNamespace(amount=10)])})()
        buyer=Buyer()
        result=asyncio.run(process_request(buyer,{"request_id":"quote-1",
            "action":"video_sale_payment_form","chat_id":-1002373696859,
            "thread_id":4650,"message_ids":[111,112,113]}))
        self.assertTrue(result["stars_purchase_form"])
        self.assertTrue(result["currency_xtr"])
        self.assertTrue(result["quote_matches_media"])
        self.assertEqual(buyer.calls,["getPaymentForm"])
        for wrong in ({"chat_id":-100999},{"message_ids":[111,112,112]},
                      {"message_ids":[111,112,True]}):
            with self.assertRaises(ValueError):
                asyncio.run(process_request(buyer,{"request_id":"quote-wrong",
                    "action":"video_sale_payment_form","chat_id":-1002373696859,
                    "thread_id":4650,"message_ids":[111,112,113],**wrong}))
        self.assertEqual(buyer.calls,["getPaymentForm"])

    def test_rejects_arbitrary_chat_or_unbounded_messages_before_read(self):
        class GuardClient:
            def __init__(self):
                self.calls=0
            async def is_user_authorized(self):
                return True
            async def get_entity(self,*args):
                self.calls+=1
                return None
        c=GuardClient()
        for overrides in (
            {"chat_id":-100999},
            {"message_ids":[111,111,112]},
            {"message_ids":[111,112]},
            {"message_ids":[111,112,True]},
            {"thread_id":0},
        ):
            payload={"request_id":"video-sale-reject","action":"video_sale_readback",
                     "chat_id":-1002373696859,"thread_id":4650,
                     "message_ids":[111,112,113]}
            payload.update(overrides)
            with self.assertRaises(ValueError):
                asyncio.run(process_request(c,payload))
        self.assertEqual(c.calls,0)



class TumblrResidentAcceptanceTests(unittest.TestCase):
    def test_tumblr_actions_delegate_only_fixed_private_manifest(self):
        from unittest.mock import AsyncMock
        client=MockClient()
        for action in ("tumblr_gate_entry_smoke","tumblr_winner_dm_smoke"):
            with patch("userbot_tumblr_campaign_smoke.run",new=AsyncMock(return_value={"status":"PASS"})) as run:
                result=asyncio.run(process_request(client,{"request_id":"tumblr-test","action":action}))
                self.assertEqual(result["status"],"PASS")
                run.assert_awaited_once_with(client,action)
            with self.assertRaises(ValueError):
                asyncio.run(process_request(client,{"request_id":"tumblr-test","action":action,"user_id":"1"}))
        self.assertEqual(client.sent,[])

    def test_tumblr_dm_readback_requires_exact_private_test_account_and_message(self):
        from types import SimpleNamespace
        from unittest.mock import AsyncMock
        import userbot_tumblr_campaign_smoke as smoke
        client=MockClient()
        client.get_me=AsyncMock(return_value=SimpleNamespace(id=123))
        client.get_entity=AsyncMock(return_value=SimpleNamespace(id=7,bot=True,username="GayBBS_bot"))
        client.get_messages=AsyncMock(return_value=[SimpleNamespace(id=92,out=False,sender_id=7,raw_text="企画「TEST-no-prize-abcdef012345」の結果：当選")])
        with tempfile.TemporaryDirectory() as directory:
            root=pathlib.Path(directory)
            (root/"bug_report_userbot_account.txt").write_text("123")
            with patch.object(smoke,"SECRETS",root),patch.object(smoke,"manifest",return_value={"campaign":"TEST-no-prize-abcdef012345","message_id":27}):
                result=asyncio.run(smoke.run(client,"tumblr_winner_dm_smoke"))
                self.assertTrue(result["recipient_dm_visible"])
                client.get_messages.assert_awaited_with(client.get_entity.return_value,limit=60)
                client.get_messages.return_value[0].sender_id=9
                with patch.object(smoke.asyncio,"sleep",new=AsyncMock()):
                    with self.assertRaisesRegex(RuntimeError,"TUMBLR_TEST_DM_UNVERIFIED"):
                        asyncio.run(smoke.run(client,"tumblr_winner_dm_smoke"))
                client.get_messages.return_value[0].sender_id=7
                client.get_messages.return_value.append(SimpleNamespace(id=93,out=False,sender_id=7,raw_text="企画「TEST-no-prize-abcdef012345」の結果：当選"))
                with self.assertRaisesRegex(RuntimeError,"TUMBLR_TEST_DM_DUPLICATE"):
                    asyncio.run(smoke.run(client,"tumblr_winner_dm_smoke"))

    def test_full_winner_readback_requires_exact_bound_claim_payload(self):
        import hashlib
        from types import SimpleNamespace
        from unittest.mock import AsyncMock
        import userbot_tumblr_campaign_smoke as smoke
        title="TEST-no-prize-abcdef012345"
        raw=f"企画「{title}」の結果：当選\n賞品：検証専用・賞品なし\n受取フォーム：https://tumblr.hentaigay.org/participate/claim?ticket="+("a"*43)
        item={"campaign":title,"message_id":27,"receipt_digest":hashlib.sha256(raw.encode()).hexdigest()}
        client=SimpleNamespace(get_me=AsyncMock(return_value=SimpleNamespace(id=123)),get_entity=AsyncMock(return_value=SimpleNamespace(id=7,bot=True,username="GayBBS_bot")),get_messages=AsyncMock(return_value=[SimpleNamespace(id=90,out=False,sender_id=7,raw_text=raw)]))
        with tempfile.TemporaryDirectory() as directory:
            root=pathlib.Path(directory)
            (root/"bug_report_userbot_account.txt").write_text("123")
            with patch.object(smoke,"SECRETS",root),patch.object(smoke,"manifest",return_value=item),patch.object(smoke.asyncio,"sleep",new=AsyncMock()):
                self.assertTrue(asyncio.run(smoke.run(client,"tumblr_winner_dm_smoke"))["recipient_dm_visible"])
                client.get_messages.return_value[0].raw_text=raw[:-1]+"b"
                with self.assertRaisesRegex(RuntimeError,"TUMBLR_TEST_DM_UNVERIFIED"):
                    asyncio.run(smoke.run(client,"tumblr_winner_dm_smoke"))
                client.get_messages.return_value[0].raw_text=raw
                client.get_messages.return_value.append(SimpleNamespace(id=91,out=False,sender_id=7,raw_text=raw))
                with self.assertRaisesRegex(RuntimeError,"TUMBLR_TEST_DM_DUPLICATE"):
                    asyncio.run(smoke.run(client,"tumblr_winner_dm_smoke"))

    def test_notification_only_readback_requires_neutral_exact_payload(self):
        import hashlib
        from types import SimpleNamespace
        from unittest.mock import AsyncMock
        import userbot_tumblr_campaign_smoke as smoke
        import pathlib, tempfile
        title="TEST-no-prize-abcdef012345"
        raw=f"企画「{title}」の抽選結果を確認できます。\nTumblrで本人認証して結果をご確認ください。\nhttps://tumblr.hentaigay.org/participate?link="+("a"*24)
        item={"campaign":title,"message_id":27,"notification_only":True,"receipt_digest":hashlib.sha256(raw.encode()).hexdigest()}
        client=SimpleNamespace(get_me=AsyncMock(return_value=SimpleNamespace(id=123)),get_entity=AsyncMock(return_value=SimpleNamespace(id=7,bot=True,username="GayBBS_bot")),get_messages=AsyncMock(return_value=[SimpleNamespace(id=90,out=False,sender_id=7,raw_text=raw)]))
        with tempfile.TemporaryDirectory() as directory:
            root=pathlib.Path(directory)
            (root/"bug_report_userbot_account.txt").write_text("123")
            with patch.object(smoke,"SECRETS",root),patch.object(smoke,"manifest",return_value=item),patch.object(smoke.asyncio,"sleep",new=AsyncMock()):
                self.assertTrue(asyncio.run(smoke.run(client,"tumblr_winner_dm_smoke"))["recipient_dm_visible"])
                client.get_messages.return_value[0].raw_text=raw.replace("抽選結果を確認できます。","当選しました。")
                with self.assertRaisesRegex(RuntimeError,"TUMBLR_TEST_DM_UNVERIFIED"):
                    asyncio.run(smoke.run(client,"tumblr_winner_dm_smoke"))

if __name__ == "__main__":
    unittest.main()

class CurrentNoticeAndCreatorContractTests(unittest.TestCase):
    def test_notice_requires_exact_actual_rich_actions_and_footer(self):
        from userbot_notice_rich_smoke import FIELDS, FOOTER, TEST_TITLE, verify_preview, media_seen
        buttons=[[SimpleNamespace(text=x) for x in FOOTER[0]]]
        def message(actions, title=TEST_TITLE):
            return SimpleNamespace(buttons=buttons,raw_text=title,to_dict=lambda:{"rich_message":{"blocks":[{"data":("post:announce:"+a+":7").encode()} for a in actions]+[{"_":"Photo"},{"_":"Document","mime_type":"video/mp4"}]}})
        actual=message(FIELDS)
        self.assertEqual(set(verify_preview(actual)),FIELDS)
        self.assertTrue(media_seen(actual,"photo"))
        self.assertTrue(media_seen(actual,"video"))
        with self.assertRaisesRegex(RuntimeError,"NOTICE_RICH_ACTIONS_NOT_OBSERVED"):
            verify_preview(message({"title"}))
        with self.assertRaisesRegex(RuntimeError,"NOTICE_FIXTURE_PREVIEW_MISSING"):
            verify_preview(message(FIELDS,"unrelated draft"))

    def test_creator_only_uses_observed_callback_data(self):
        from userbot_creator_navigation_smoke import cb
        b=SimpleNamespace(data=b"menu:video")
        m=SimpleNamespace(buttons=[[b,SimpleNamespace(data=b"menu:video:unknown")]])
        self.assertIs(cb(m,b"menu:video"),b)
        self.assertIsNone(cb(m,b"menu:listing"))
        self.assertIsNone(cb(m,b"menu:purchase"))

    def test_creator_active_pack_resume_requires_editor_controls(self):
        from userbot_creator_navigation_smoke import pack_editor
        def message(keys):
            return SimpleNamespace(buttons=[[SimpleNamespace(data=k) for k in keys]])
        self.assertTrue(pack_editor(message([b"pk:add|r42",b"pk:save|r42",b"pk:cancel|r42"])))
        self.assertFalse(pack_editor(message([b"pk:home|r42",b"pk:new|r42"])))
        self.assertFalse(pack_editor(message([b"pk:add|r42",b"pk:cancel|r42"])))

    def test_creator_resume_back_only_accepts_exact_revisioned_callback(self):
        from userbot_creator_navigation_smoke import cb
        good=SimpleNamespace(data=b"pk:home|r42")
        wrong=SimpleNamespace(data=b"pk:home|r0")
        m=SimpleNamespace(buttons=[[wrong,good]])
        self.assertIs(cb(m,b"pk:home"),good)
        self.assertIsNone(cb(m,b"pk:cancel"))

class GaybbsSearchNavigationDispatchTests(unittest.TestCase):
    def test_only_allowlisted_private_search_smoke_is_dispatched(self):
        from unittest.mock import AsyncMock
        with patch("userbot_gaybbs_navigation_smoke.run",new=AsyncMock(return_value={"status":"PASS","steps":["fixture"]})) as run:
            result=asyncio.run(process_request(MockClient(),{"request_id":"search-private-ci","action":"gaybbs_search_navigation_smoke"}))
            self.assertEqual(result["action"],"gaybbs_search_navigation_smoke")
            self.assertEqual(result["status"],"PASS")
            run.assert_awaited_once_with(unittest.mock.ANY,"search")
    def test_health_fingerprint_is_stable_and_not_plain_id(self):
        c=MockClient()
        a=asyncio.run(process_request(c,{"request_id":"health-a","action":"health"}))
        b=asyncio.run(process_request(c,{"request_id":"health-b","action":"health"}))
        self.assertRegex(a["account_fingerprint"],r"^[a-f0-9]{16}$")
        self.assertEqual(a["account_fingerprint"],b["account_fingerprint"])
        self.assertEqual(a["gaybbs_acceptance_protocol"],1)
        self.assertEqual(a["gaybbs_action_count"],102)
        from userbot_resident_ipc import ACTIONS
        self.assertIn("gaybbs_report43_smoke", ACTIONS)
        self.assertNotIn("12345",a["account_fingerprint"])

class GaybbsNavigationCoverageTests(unittest.TestCase):
    def test_cases_use_fixed_dispatch_and_reject_arbitrary_case(self):
        from unittest.mock import AsyncMock
        from userbot_gaybbs_navigation_smoke import run
        self.assertEqual(asyncio.run(run(MockClient(),"arbitrary"))["status"],"FAIL")
        for case in ("help","profile","utilities"):
            action="gaybbs_"+case+"_navigation_smoke"
            with patch("userbot_gaybbs_navigation_smoke.run",new=AsyncMock(return_value={"status":"PASS","steps":["fixture"]})) as runner:
                result=asyncio.run(process_request(MockClient(),{"request_id":"case-ci","action":action}))
                self.assertEqual(result["action"],action)
                runner.assert_awaited_once_with(unittest.mock.ANY,case)
    def test_callback_must_be_observed_and_unique(self):
        from userbot_gaybbs_navigation_smoke import callback,rows
        b=SimpleNamespace(text="戻る",data=b"help:back:8")
        msg=SimpleNamespace(buttons=[[b]])
        self.assertIs(callback(msg,"戻る",rb"help:back:[0-9]+"),b)
        with self.assertRaisesRegex(RuntimeError,"OBSERVED_CALLBACK"):
            callback(msg,"戻る",rb"pc:[0-9]+:back")
        msg.buttons=[[b,b]]
        with self.assertRaisesRegex(RuntimeError,"OBSERVED_CALLBACK"):
            callback(msg,"戻る",rb"help:back:[0-9]+")
        msg.reply_markup=SimpleNamespace(rows=[SimpleNamespace(buttons=[SimpleNamespace(text="コピー")])])
        self.assertEqual(rows(msg),[["コピー"]])
    def test_stale_screen_and_duplicate_replacement_are_not_pass(self):
        from unittest.mock import AsyncMock
        from userbot_gaybbs_navigation_smoke import Flow,fingerprint
        m=SimpleNamespace(id=4,out=False,sender_id=7,raw_text="old",buttons=[])
        n=SimpleNamespace(id=5,out=False,sender_id=7,raw_text="new",buttons=[])
        client=SimpleNamespace(get_messages=AsyncMock(return_value=[m]))
        flow=Flow(client,SimpleNamespace(id=7))
        with patch("userbot_gaybbs_navigation_smoke.asyncio.sleep",new=AsyncMock()):
            with self.assertRaisesRegex(RuntimeError,"FRESH_SCREEN_MISSING"):
                asyncio.run(flow.wait({4:fingerprint(m)},lambda _:True))
        client.get_messages.side_effect=lambda *a,**kw: m if "ids" in kw else [n]
        with self.assertRaisesRegex(RuntimeError,"PREVIOUS_SCREEN_NOT_REMOVED"):
            asyncio.run(flow.wait({4:fingerprint(m)},lambda _:True,4))
    def test_notice_dispatch_uses_existing_fixture_factories(self):
        from unittest.mock import AsyncMock
        with patch("userbot_gaybbs_navigation_smoke.assert_test_account",new=AsyncMock()), patch("userbot_notice_rich_smoke.run",new=AsyncMock(return_value={"status":"PASS","steps":["fixture"]})) as runner:
            result=asyncio.run(process_request(MockClient(),{"request_id":"notice-ci","action":"gaybbs_notice_private_smoke"}))
            self.assertEqual(result["action"],"gaybbs_notice_private_smoke")
            _,photo,video=runner.call_args.args
            self.assertEqual(photo().read(8),b"\x89PNG\r\n\x1a\n")
            self.assertEqual(video().read(8)[4:],b"ftyp")

    def test_every_profile_tag_page_has_a_bounded_action(self):
        from userbot_gaybbs_navigation_smoke import TAG_CASES
        from userbot_resident_ipc import ACTIONS
        from unittest.mock import AsyncMock
        self.assertEqual(len(TAG_CASES),28)
        for case in TAG_CASES:
            action="gaybbs_"+case+"_smoke"
            self.assertIn(action,ACTIONS)
            with patch("userbot_gaybbs_navigation_smoke.run",new=AsyncMock(return_value={"status":"PASS","steps":["fixture"]})) as runner:
                result=asyncio.run(process_request(MockClient(),{"request_id":"tag-ci","action":action}))
                self.assertEqual(result["action"],action)
                runner.assert_awaited_once_with(unittest.mock.ANY,case)
        with self.assertRaisesRegex(ValueError,"ACTION_NOT_ALLOWLISTED"):
            asyncio.run(process_request(MockClient(),{"request_id":"bad-tag","action":"gaybbs_profile_tag_like_7_0_smoke"}))
    def test_fixture_profile_rejects_other_profile_and_publication(self):
        from userbot_gaybbs_navigation_smoke import fixture_profile,TEST_PROFILE_TITLE
        msg=SimpleNamespace(raw_text="プロフィール｜相手募集と共通入力\nタイトル："+TEST_PROFILE_TITLE,buttons=[])
        self.assertTrue(fixture_profile(msg))
        msg.buttons=[[SimpleNamespace(text="🗑 投稿を削除")]]
        self.assertFalse(fixture_profile(msg))
        msg.buttons=[];msg.raw_text="プロフィール｜相手募集と共通入力\nタイトル：別のプロフィール"
        self.assertFalse(fixture_profile(msg))

    def test_dedicated_account_guard_preserves_unregistered_or_different_account(self):
        from userbot_gaybbs_navigation_smoke import assert_test_account
        import os
        with tempfile.TemporaryDirectory() as directory:
            root=pathlib.Path(directory)
            with patch("userbot_session.SECRETS",root):
                with self.assertRaisesRegex(RuntimeError,"TEST_ACCOUNT_NOT_REGISTERED"):
                    asyncio.run(assert_test_account(MockClient()))
                record=root/"bug_report_userbot_account.txt"
                record.write_text("99999\n");os.chmod(record,0o600)
                with self.assertRaisesRegex(RuntimeError,"TEST_ACCOUNT_MISMATCH"):
                    asyncio.run(assert_test_account(MockClient()))
                record.write_text("12345\n")
                asyncio.run(assert_test_account(MockClient()))
