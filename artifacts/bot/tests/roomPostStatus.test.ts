import test from "node:test";
import assert from "node:assert/strict";
import {roomStatusMessage,roomBadge,roomTelegramMessageAlreadyMatches,roomTerminalMatchesSource,classifyRoomTelegramEditFailure,roomStatusButtons} from "../src/services/roomPostStatus.js";

test("Existing ROOM post switches badges without new Telegram messages",()=>{
 const text="🎬 ROOM：夜の交流会\n方式：Jitsi\n状態：準備完了";
 assert.equal(roomStatusMessage(text,"started"),
  "🎬 ROOM：夜の交流会\n方式：Jitsi\n状態：🔴 LIVE中");
 assert.equal(roomStatusMessage(text,"finished"),
  "🎬 ROOM：夜の交流会\n方式：Jitsi\n状態：✅ 終了");
 assert.equal(roomStatusMessage(text,"cancelled"),
  "🎬 ROOM：夜の交流会\n方式：Jitsi\n状態：🚫 中止");
 assert.equal(roomBadge("prepared"),"🟢 準備完了");
});
test("Never show a private meeting URL in an old public ROOM message",()=>{
 assert.throws(()=>roomStatusMessage("🎬 ROOM\nhttps://meet.jit.si/GayBBS-secret","started"),
  /ROOM_PRIVATE_LINK_PUBLIC_REFUSED/);
 assert.throws(()=>roomStatusMessage("","finished"),/INVALID/);
});

test("Room+募集 title and description edit updates original card and preserves status",()=>{
 const original="🎬 ROOM：旧タイトル\n旧説明\n方式：無料Jitsi\n開催：今すぐ\n状態：🔴 LIVE中";
 const edited=roomStatusMessage(original,"details_changed",
  {title:"新タイトル",description:"新しい説明\n2行目"});
 assert.match(edited,/^🎬 ROOM：新タイトル\n新しい説明\n2行目\n方式：無料Jitsi/m);
 assert.match(edited,/状態：🔴 LIVE中/);
 const done=roomStatusMessage(edited,"finished");
 assert.match(done,/新タイトル\n新しい説明/);
 assert.match(done,/状態：✅ 終了/);
 assert.doesNotMatch(done,/旧タイトル|旧説明/);
 assert.throws(()=>roomStatusMessage("旧式カード","details_changed",
  {title:"A",description:"B"}),/ROOM_PUBLIC_CARD_LAYOUT_NOT_VERIFIED/);
});

test("Final Room status can supersede stale LIVE only when source is terminal",()=>{
 assert.equal(roomTerminalMatchesSource("finished","finished"),true);
 assert.equal(roomTerminalMatchesSource("cancelled","cancelled"),true);
 assert.equal(roomTerminalMatchesSource("finished","started"),false);
 assert.equal(roomTerminalMatchesSource("live","finished"),false);
 const oldLive="🎬 ROOM：募集\n方式：Jitsi\n状態：🔴 LIVE中";
 assert.equal(roomStatusMessage(oldLive,"finished"),
  "🎬 ROOM：募集\n方式：Jitsi\n状態：✅ 終了");
});
test("Only Telegram's exact 400 no-change acknowledgement proves idempotence",()=>{
 assert.equal(roomTelegramMessageAlreadyMatches({
  response:{error_code:400,description:"Bad Request: message is not modified"},
 }),true);
 assert.equal(roomTelegramMessageAlreadyMatches({
  response:{error_code:403,description:"Bad Request: message is not modified"},
 }),false);
 assert.equal(roomTelegramMessageAlreadyMatches({
  response:{error_code:400,description:"Bad Request: message to edit not found"},
 }),false);
 assert.equal(roomTelegramMessageAlreadyMatches(new Error("network timeout")),false);
});

test("Telegram rejected edits report only fixed non-sensitive failure classes",()=>{
 assert.equal(classifyRoomTelegramEditFailure({
  response:{error_code:400,description:"Bad Request: message to edit not found"}
 }),"MESSAGE_TO_EDIT_NOT_FOUND");
 assert.equal(classifyRoomTelegramEditFailure({
  response:{error_code:400,description:"Bad Request: message can't be edited"}
 }),"MESSAGE_EDIT_NOT_PERMITTED");
 assert.equal(classifyRoomTelegramEditFailure({
  response:{error_code:400,description:"Bad Request: can't parse entities"}
 }),"MESSAGE_PARSE_REJECTED");
 assert.equal(classifyRoomTelegramEditFailure({
  response:{error_code:403,description:"private ID 123"}
 }),"TELEGRAM_FORBIDDEN");
 assert.equal(classifyRoomTelegramEditFailure(new Error("user phone and group id")),
  "NO_TELEGRAM_RESPONSE");
});

test("LIVE detail edits retain exactly one existing join action; non-LIVE and terminal remove it",()=>{
 const token="A".repeat(32);
 const base=[[{text:"🪪 プロフを見る",url:"https://t.me/GayBBS_bot"}]];
 const started=roomStatusButtons(base,"started","live",token);
 assert.deepEqual(started,[[...base[0]!,{text:"🎥 参加する",url:"https://t.me/GayBBS_bot?start=j_"+token}]]);
 assert.deepEqual(roomStatusButtons(started,"details_changed","live",token,true),started);
 assert.deepEqual(roomStatusButtons(started,"visibility_changed","live",token,true),started);
 const originalRows=[[started[0]![1]!],[started[0]![0]!]];
 assert.deepEqual(roomStatusButtons(originalRows,"details_changed","live",token,true),originalRows);
 assert.deepEqual(roomStatusButtons(base,"details_changed","live",token,false),base);
 assert.deepEqual(roomStatusButtons(started,"postponed","postponed",token),base);
 assert.deepEqual(roomStatusButtons(started,"finished","finished",token),[]);
 assert.throws(()=>roomStatusButtons(base,"details_changed","live",null,true),/ROOM_LIVE_JOIN_LINK_MISSING/);
});
