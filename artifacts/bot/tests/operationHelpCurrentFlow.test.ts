import test from "node:test";
import assert from "node:assert/strict";
import {sectionText,helpHomeKeyboard,helpSectionKeyboard} from "../src/bot/operationHelpHandlers.js";
import {APPROVED_HELP_ROWS} from "../src/services/menuPanelRenderer.js";

test("every help topic describes purpose, effects and real operations before opening feature",()=>{
 const topics=["profile","room","announcement","link","search"] as const;
 for(const topic of topics){
  const text=sectionText[topic];
  assert.match(text,/<b>/);
  assert.match(text,/➔/);
  for(const step of ["①","②","③","④"])assert.ok(text.includes(step),topic+" "+step);
  const buttons=helpSectionKeyboard(9,topic).reply_markup.inline_keyboard;
  assert.equal(buttons[0]?.[0]?.callback_data,"help:open:9:"+topic);
  assert.equal(buttons[1]?.[0]?.callback_data,"help:home:9");
 }
});
test("help keeps adopted 3 by 2 layout, not old profile/commands/URLs",()=>{
 const rows=helpHomeKeyboard(5).reply_markup.inline_keyboard;
 assert.deepEqual(rows.map(row=>row.map(b=>b.text)),APPROVED_HELP_ROWS);
 assert.deepEqual(rows.map(row=>row.length),[3,3]);
 for(const row of rows)for(const b of row){
  assert.ok(b.callback_data?.startsWith("help:"));
  assert.equal(b.url,undefined);
 }
 const profile=sectionText.profile;
 assert.match(profile,/自己紹介/);
 assert.match(profile,/3掲示板/);
 assert.match(profile,/ポジション/);
 assert.match(profile,/アルバム/);
 assert.match(profile,/保存・3掲示板へ投稿/);
 assert.doesNotMatch(profile,/下の7つのボタン|1〜3列|表示名 \| https/);
 const link=sectionText.link;
 assert.match(link,/1行目/);
 assert.match(link,/2行/);
 assert.match(link,/［➡️］/);
 assert.match(link,/［⬇️］/);
 assert.match(link,/［ボタンの追加］|［編集］/);
 assert.doesNotMatch(link,/表示名 \| https/);
});
test("room and announcement descriptions follow current stage and publication choices",()=>{
 assert.match(sectionText.room,/Room作成/);
 assert.match(sectionText.room,/Room持ち込み/);
 assert.match(sectionText.room,/即開始/);
 assert.match(sectionText.room,/予告する/);
 assert.match(sectionText.room,/自由参加/);
 assert.match(sectionText.room,/承認制/);
 assert.match(sectionText.announcement,/下書き保存/);
 assert.match(sectionText.announcement,/投稿先/);
 assert.match(sectionText.search,/5件ずつ/);
 assert.match(sectionText.search,/#Like/);
 assert.match(sectionText.search,/#Love/);
});

test("all five instructions are rich, stepwise and readable without developer terminology",()=>{
 const topics=["profile","room","announcement","link","search"] as const;
 for(const topic of topics){
  const manual=sectionText[topic];
  assert.ok(manual.length>500,topic+" must explain full operation");
  assert.match(manual,/➔/);
  assert.match(manual,/<b>① /);
  assert.match(manual,/<b>② /);
  assert.match(manual,/<b>③ /);
  assert.match(manual,/<b>④ /);
  assert.ok((manual.match(/➔/g)||[]).length>=10,topic+" needs actionable steps");
  assert.doesNotMatch(manual,/callback|revision|handler|Telegraf|API|SQL|DB|ウィザード/);
  const opened=(manual.match(/<b>/g)||[]).length;
  assert.equal(opened,(manual.match(/<\/b>/g)||[]).length,topic+" bold tags");
  assert.equal((manual.match(/<code>/g)||[]).length,(manual.match(/<\/code>/g)||[]).length,topic+" code tags");
  assert.ok(manual.length<4096,topic+" exceeds Telegram message limit");
 }
 assert.match(sectionText.profile,/差替 1/);
 assert.match(sectionText.room,/自由参加/);
 assert.match(sectionText.room,/承認制/);
 assert.match(sectionText.announcement,/下書き保存/);
 assert.match(sectionText.link,/［➡️］/);
 assert.match(sectionText.link,/［⬇️］/);
 assert.match(sectionText.search,/条件クリア/);
});

test("input help points to the native message composer and gives a single-message instruction",()=>{assert.match(sectionText.profile,/通常のメッセージ入力欄/);assert.match(sectionText.profile,/1通にまとめて送信/);assert.match(sectionText.room,/通常のメッセージ入力欄/);});

test("notice help and input instructions describe the adopted seven-field editor",()=>{const t=sectionText.announcement;assert.match(t,/通常のメッセージ入力欄/);assert.match(t,/［編集］［未登録］/);assert.match(t,/［投稿する］/);assert.match(t,/受付期限/);assert.doesNotMatch(t,/［📝 本文編集］|［📅 日時・受付］|［🔗 プロフ連携］/);});
