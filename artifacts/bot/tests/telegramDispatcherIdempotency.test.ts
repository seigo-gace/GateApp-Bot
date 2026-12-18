import test from "node:test";
import assert from "node:assert/strict";
import type {Telegram} from "telegraf";
import {createTelegramDispatcher} from "../src/services/telegramDispatcher.js";

const target={chatId:-1003770334893,threadId:789};
const body={text:"📝 投稿メニュー\nボタンを選択してください。"};

test("editing an already identical public panel is an idempotent success",async()=>{
 let attempts=0;
 const tg={editMessageText:async()=>{
  attempts++;
  throw {response:{error_code:400,description:"Bad Request: message is not modified"}};
 }} as unknown as Telegram;
 await assert.doesNotReject(createTelegramDispatcher(tg).revise(target,210,body));
 assert.equal(attempts,1);
});
test("missing or forbidden panel edits remain failed, never silently replaced",async()=>{
 let calls=0;
 const tg={editMessageText:async()=>{
  calls++;
  throw new Error("Bad Request: message to edit not found");
 }} as unknown as Telegram;
 const dispatch=createTelegramDispatcher(tg);
 await assert.rejects(dispatch.revise(target,210,body),/not found/);
 assert.equal(calls,1);
 await assert.rejects(dispatch.revise(target,0,body),/MPB_MESSAGE_ID_INVALID/);
 assert.equal(calls,1);
});

test("non-inline edit rejects false, true, wrong chat and wrong message receipts",async()=>{
 for(const ack of [false,true,{message_id:211,chat:{id:target.chatId}},
  {message_id:210,chat:{id:-1001111111111}}]){
  const tg={editMessageText:async()=>ack} as unknown as Telegram;
  await assert.rejects(createTelegramDispatcher(tg).revise(target,210,body),/MPB_EDIT_RECEIPT_MISMATCH/);
 }
 const misleading={editMessageText:async()=>{throw new Error("message is not modified");}} as unknown as Telegram;
 await assert.rejects(createTelegramDispatcher(misleading).revise(target,210,body),/not modified/);
});
test("explicit empty keyboard removes every previous action; mismatched ACK remains uncertain",async()=>{
 let checked=0;
 const tg={editMessageText:async(chat:number,id:number,_inline:unknown,_text:string,extra:any)=>{
  assert.deepEqual(extra.reply_markup,{inline_keyboard:[]});
  checked++;return {message_id:id,chat:{id:chat}};
 }} as unknown as Telegram;
 await createTelegramDispatcher(tg).revise(target,210,{...body,buttons:[]});
 assert.equal(checked,1);
 const stale={editMessageText:async(chat:number,id:number)=>({
  message_id:id,chat:{id:chat},reply_markup:{inline_keyboard:[[{text:"old",url:"https://example.org"}]]}
 })} as unknown as Telegram;
 await assert.rejects(createTelegramDispatcher(stale).revise(target,210,{...body,buttons:[]}),/MPB_EDIT_KEYBOARD_RECEIPT_MISMATCH/);
});
