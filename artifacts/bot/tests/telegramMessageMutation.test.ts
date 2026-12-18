import test from "node:test";
import assert from "node:assert/strict";
import {installGayBbsMessageMutation,gayBbsMutationTarget} from "../src/services/telegramMessageMutation.js";
test("shared mutation transport routes old/group deletion; preserves fresh input and original edits",async()=>{
 const calls:string[]=[];
 const telegram={callApi:async(method:string)=>{calls.push("bot:"+method);return true;}} as any;
 installGayBbsMessageMutation(telegram,async(method)=>{calls.push("mt:"+method);return true;},{chatId:100,messageId:8});
 await telegram.callApi("deleteMessage",{chat_id:100,message_id:8});
 await telegram.callApi("deleteMessage",{chat_id:100,message_id:7});
 await telegram.callApi("deleteMessage",{chat_id:-1003847210571,message_id:5});
 for(const method of ["editMessageText","editMessageCaption","editMessageMedia","editMessageReplyMarkup","sendMessage","getUpdates"])
  await telegram.callApi(method,{chat_id:100,message_id:7,reply_markup:{inline_keyboard:[[{text:"x",style:"danger",callback_data:"x"}]]}});
 assert.deepEqual(calls,["bot:deleteMessage","mt:deleteMessage","mt:deleteMessage","bot:editMessageText","bot:editMessageCaption","bot:editMessageMedia","bot:editMessageReplyMarkup","bot:sendMessage","bot:getUpdates"]);
 assert.equal(gayBbsMutationTarget("deleteMessage",{chat_id:"@other",message_id:5}),null);
});
test("unknown MTProto result never falls back to Bot API",async()=>{
 let http=0,mt=0;
 const telegram={callApi:async()=>{http++;return true;}} as any;
 installGayBbsMessageMutation(telegram,async()=>{mt++;throw Error("unknown");});
 await assert.rejects(telegram.callApi("deleteMessage",{chat_id:-1003847210571,message_id:5}),/unknown/);
 assert.equal(http,0);assert.equal(mt,1);
});
