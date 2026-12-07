import test from "node:test";
import assert from "node:assert/strict";
import type {Telegram} from "telegraf";
import {createTelegramDispatcher} from "../src/services/telegramDispatcher.js";

test("one MPB Telegram adapter sends, revises same message id and cancels",async()=>{
 const calls:Array<{method:string;id?:number;text?:string}>=[];
 const fake={
  sendMessage:async(_chat:number,text:string,_opts:unknown)=>{
   calls.push({method:"publish",text});return {message_id:87};
  },
  editMessageText:async(_chat:number,id:number,_inline:unknown,text:string,_opts:unknown)=>{
   calls.push({method:"revise",id,text});return {message_id:id,chat:{id:_chat}};
  },
  deleteMessage:async(_chat:number,id:number)=>{
   calls.push({method:"cancel",id});return true;
  },
 } as unknown as Telegram;
 const d=createTelegramDispatcher(fake);
 const t={chatId:-1003847210571,threadId:23};
 const id=await d.publish(t,{text:"original",parseMode:"HTML",
  buttons:[[{text:"案内",url:"https://t.me/GayBBS_bot"}]]});
 assert.equal(id,87);
 await d.revise(t,id,{text:"edited"});
 await d.cancel(t,id);
 assert.deepEqual(calls.map(x=>x.method),["publish","revise","cancel"]);
 assert.equal(calls[1]!.id,87);assert.equal(calls[2]!.id,87);
});
test("never send to guessed, missing or wrong-group topics",async()=>{
 const fake={sendMessage:async()=>{throw new Error("should not send");}} as unknown as Telegram;
 const d=createTelegramDispatcher(fake);
 await assert.rejects(()=>d.publish({chatId:123,threadId:1},{text:"oops"}),/UNVERIFIED/);
 await assert.rejects(()=>d.publish({chatId:-100123,threadId:0},{text:"oops"}),/UNVERIFIED/);
 await assert.rejects(()=>d.revise({chatId:-100123,threadId:1},0,{text:"bad"}),/INVALID/);
});

test("MPB records every sent message ID in original media order",async()=>{
 const seen:number[][]=[];
 const fake={
  sendMessage:async()=>({message_id:70}),
  sendSticker:async()=>({message_id:71}),
  sendMediaGroup:async()=>[{message_id:72},{message_id:73}],
  sendVideo:async()=>({message_id:74}),
 } as unknown as Telegram;
 const id=await createTelegramDispatcher(fake).publish({chatId:-1003847210571,threadId:23},
  {text:"notice",media:[{kind:"sticker",fileId:"s"},{kind:"photo",fileId:"p"},{kind:"video",fileId:"v"}]},
  async ids=>{seen.push(ids);});
 assert.equal(id,70);assert.deepEqual(seen,[[70],[71],[72,73]]);
});

test("verified General omits thread option for text and all media; ordinary topics retain it",async()=>{
 for(const threadId of [1,42]){
  const calls:Array<{method:string;opts:Record<string,unknown>}>=[];
  let n=100;
  const take=(method:string,opts:Record<string,unknown>)=>{calls.push({method,opts});return {message_id:++n};};
  const fake={
   sendMessage:async(_chat:number,_text:string,opts:Record<string,unknown>)=>take("text",opts),
   sendPhoto:async(_chat:number,_file:string,opts:Record<string,unknown>)=>take("photo",opts),
   sendVideo:async(_chat:number,_file:string,opts:Record<string,unknown>)=>take("video",opts),
   sendSticker:async(_chat:number,_file:string,opts:Record<string,unknown>)=>take("sticker",opts),
   sendMediaGroup:async(_chat:number,files:unknown[],opts:Record<string,unknown>)=>files.map(()=>take("album",opts)),
  } as unknown as Telegram;
  const d=createTelegramDispatcher(fake),t={chatId:-1003847210571,threadId};
  await d.publish(t,{text:"caption",media:[{kind:"photo",fileId:"p"}]});
  await d.publish(t,{text:"caption",media:[{kind:"video",fileId:"v"}]});
  await d.publish(t,{text:"notice",media:[{kind:"photo",fileId:"p"},{kind:"sticker",fileId:"s"},{kind:"video",fileId:"v"},{kind:"photo",fileId:"p2"},{kind:"sticker",fileId:"s2"},{kind:"video",fileId:"v2"}] .slice(0,5) as {kind:"photo"|"video"|"sticker";fileId:string}[]});
  assert.deepEqual(calls.map(c=>c.method),["photo","video","text","photo","sticker","album","album","sticker"]);
  for(const {opts} of calls){if(threadId===1)assert.equal(Object.hasOwn(opts,"message_thread_id"),false);else assert.equal(opts.message_thread_id,42);}
 }
});
