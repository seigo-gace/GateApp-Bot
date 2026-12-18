import unittest
from types import SimpleNamespace
from userbot_spoiler_acceptance import has_link, photos, topic, absent

class Message:
    raw_text = ""
    reply_to = SimpleNamespace(reply_to_top_id=4291)
    def to_dict(self):
        return {"rich_message":{"blocks":[{"_":"RichTextButton","data":b"spoiler:iphone"},
                                          {"_":"Photo","id":17}]},
                "reply_markup":{"data":b"spoiler:ipad"}}

class SpoilerAcceptanceContract(unittest.TestCase):
    def test_body_not_keyboard(self):
        self.assertTrue(has_link(Message(),"iphone"))
        self.assertFalse(has_link(Message(),"ipad"))
    def test_photo_evidence(self):
        self.assertEqual(photos(Message()),{17})
    def test_topic(self):
        self.assertTrue(topic(Message()))
        other=Message()
        other.reply_to=SimpleNamespace(reply_to_top_id=9)
        self.assertFalse(topic(other))
    def test_absence(self):
        self.assertTrue(absent(None))
        self.assertFalse(absent(Message()))

if __name__=="__main__":
    unittest.main()
