import unittest
from types import SimpleNamespace as S
from userbot_creator_ui_check import cb, links
class Tests(unittest.TestCase):
    def test_only_actual_callback(self):
        m=S(buttons=[[S(data=b'pk:new|r1')]])
        self.assertIsNotNone(cb(m,b'pk:new'))
        self.assertIsNone(cb(m,b'pk:save'))
    def test_only_exact_link(self):
        m=S(entities=[S(url='https://t.me/CreateVdobot?start=ved_pk_title_r3')])
        self.assertEqual(links(m,r'ved_pk_title_r[1-9][0-9]*'),'ved_pk_title_r3')
        m.entities=[S(url='https://example.org/CreateVdobot?start=ved_pk_title_r3')]
        self.assertIsNone(links(m,r'ved_pk_title_r[1-9][0-9]*'))
