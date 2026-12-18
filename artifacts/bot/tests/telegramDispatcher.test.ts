import test from "node:test";
import assert from "node:assert/strict";
import type {Telegram} from "telegraf";
import {approvedCampaignEntities,createTelegramDispatcher} from "../src/services/telegramDispatcher.js";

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
  await d.publish(t,{text:"notice",media:[{kind:"photo",fileId:"p"},{kind:"sticker",fileId:"s"},{kind:"video",fileId:"v"},{kind:"photo",fileId:"p2"},{kind:"sticker",fileId:"s2"}]});
  assert.deepEqual(calls.map(c=>c.method),["photo","video","text","photo","sticker","album","album","sticker"]);
  for(const {opts} of calls){if(threadId===1)assert.equal(Object.prototype.hasOwnProperty.call(opts,"message_thread_id"),false);else assert.equal(opts.message_thread_id,42);}
 }
});

test("campaign in-place edit verifies original message, exact plain text and keyboard",async()=>{
 const buttons=[[{text:"Telegramから応募する",url:"https://t.me/GayBBS_bot?start=tc_"+"A".repeat(24)}]];
 const target={chatId:-1003847210571,threadId:1};
 let edited=0;
 const dispatcher=createTelegramDispatcher({async editMessageText(chatId:number,id:number,_inline:unknown,text:string,extra:any){
  edited++;return {message_id:id,chat:{id:chatId},text:edited===1?text:"wrong",reply_markup:extra.reply_markup};
 }} as any);
 await dispatcher.revise(target,77,{text:"Telegram応募",buttons},true);
 await assert.rejects(()=>dispatcher.revise(target,77,{text:"修正",buttons},true),/MPB_EDIT_TEXT_RECEIPT_MISMATCH/);
 assert.equal(edited,2);
});

test("approved New Year heading and bonus emphasis retain exact text and UTF-16 positions",async()=>{
 const text="🎍 2027年 お年玉プレゼントキャンペーン 🎍\n\n🎁 Telegram応募枠：抽選で3名様\n\n🎁 Tumblr応募枠：抽選で3名様\n\n🎊 さらにダブルチャンス！\n\n合計2個プレゼントします！";
 const entities=approvedCampaignEntities(text)!;
 assert.deepEqual(entities.map(e=>text.slice(e.offset,e.offset+e.length)),["🎍 2027年 お年玉プレゼントキャンペーン 🎍","🎊 さらにダブルチャンス！","合計2個プレゼントします！"]);
 assert.equal(approvedCampaignEntities("別の投稿"),undefined);
 let valid=true;
 const dispatcher=createTelegramDispatcher({async editMessageText(chatId:number,id:number,_inline:unknown,body:string,extra:any){
  assert.equal(body,text);assert.deepEqual(extra.entities,entities);
  return {message_id:id,chat:{id:chatId},text:body,entities:valid?extra.entities:[]};
 }} as any);
 await dispatcher.revise({chatId:-100123,threadId:1},77,{text,entities},true);
 valid=false;
 await assert.rejects(()=>dispatcher.revise({chatId:-100123,threadId:1},77,{text,entities},true),/MPB_EDIT_ENTITIES_RECEIPT_MISMATCH/);
});

test("next campaign initial publication uses identical plain text and reusable bold entities",async()=>{
 const text="🎁 春の企画 🎁\n\n🎁 Telegram応募枠：抽選で2名様\n\n🎁 Tumblr応募枠：抽選で4名様\n\n🎊 さらにダブルチャンス！\n\n合計5個プレゼントします！";
 const entities=approvedCampaignEntities(text)!;
 assert.deepEqual(entities.map(e=>text.slice(e.offset,e.offset+e.length)),["🎁 春の企画 🎁","🎊 さらにダブルチャンス！","合計5個プレゼントします！"]);
 let count=0;
 const d=createTelegramDispatcher({async sendMessage(_chat:number,body:string,opts:any){
  count++;assert.equal(body,text);assert.equal(opts.parse_mode,undefined);assert.deepEqual(opts.entities,entities);
  return {message_id:91,text:body,entities:opts.entities};
 }} as any);
 assert.equal(await d.publish({chatId:-100123,threadId:1},{text,entities}),91);
 assert.equal(count,1);
});


test("caption update validates original message, plain text and exact keyboard without sending",async()=>{
 const target={chatId:-100123,threadId:1};
 const calls:number[]=[];
 const buttons=[[{text:"詳細",url:"https://example.com/"}]];
 const telegram={editMessageCaption:async(chat:number,id:number,_inline:unknown,caption:string,extra:any)=>{
  calls.push(id);assert.equal(chat,target.chatId);assert.equal(caption,"A &amp; B");assert.equal(extra.parse_mode,"HTML");
  return {chat:{id:chat},message_id:id,caption:"A & B",reply_markup:extra.reply_markup};
 },sendMessage:async()=>{throw Error("CAPTION_EDIT_MUST_NOT_SEND");}} as unknown as Telegram;
 const dispatcher=createTelegramDispatcher(telegram);
 await dispatcher.reviseCaption(target,77,{text:"A &amp; B",expectedPlainText:"A & B",parseMode:"HTML",buttons});
 assert.deepEqual(calls,[77]);
 await assert.rejects(dispatcher.reviseCaption(target,77,{text:"A &amp; B",expectedPlainText:"wrong",parseMode:"HTML",buttons}),/MPB_EDIT_CAPTION_RECEIPT_MISMATCH/);
 await assert.rejects(dispatcher.reviseCaption(target,77,{text:"x".repeat(1025),buttons}),/MPB_CAPTION_EDIT_INVALID/);
 assert.deepEqual(calls,[77,77]);
});
