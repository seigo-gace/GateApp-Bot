import test from "node:test";
import assert from "node:assert/strict";
import {Markup} from "telegraf";
import {UNCLAIMED_DM_TEXT_NOTICE,registerUnclaimedDmTextHandlers}
 from "../src/bot/unclaimedDmTextHandlers.js";

test("unclaimed private text gets one explicit not-saved notice and canonical re-entry button",async()=>{
 let handler:((ctx:any,next:()=>Promise<void>)=>Promise<void>)|undefined;
 const bot={on:(kind:string,fn:typeof handler)=>{assert.equal(kind,"text");handler=fn;}};
 const keyboard=Markup.inlineKeyboard([[Markup.button.callback("プロフ作成","dm:profile")]]);
 registerUnclaimedDmTextHandlers(bot as any,async id=>{assert.equal(id,4321);return keyboard;});
 assert.ok(handler);
 const receipts:any[]=[];
 let forward=0;
 let deleted=0;
 const ctx={
  chat:{type:"private"},from:{id:4321},
  message:{text:"前の入力文章",message_id:78},
  reply:async(text:string,extra:any)=>{receipts.push({text,extra});},
  deleteMessage:async()=>{deleted++;}
 };
 await handler!(ctx,async()=>{forward++;});
 assert.equal(receipts.length,1);
 assert.equal(forward,0);
 assert.equal(deleted,0,"only unclaimed text must be preserved for copying");
 assert.equal(receipts[0].text,UNCLAIMED_DM_TEXT_NOTICE);
 assert.ok(receipts[0].text.includes("保存・反映されていません"));
 assert.equal(receipts[0].text.includes(ctx.message.text),false);
 assert.equal(receipts[0].extra.reply_markup.inline_keyboard[0][0].callback_data,"dm:profile");
 await handler!({...ctx,message:{text:"/start"}},async()=>{forward++;});
 await handler!({...ctx,chat:{type:"supergroup"}},async()=>{forward++;});
 assert.equal(forward,2);
 assert.equal(receipts.length,1);
});

test("menu lookup failure still explains that text was not saved without double sending",async()=>{
 let handler:((ctx:any,next:()=>Promise<void>)=>Promise<void>)|undefined;
 registerUnclaimedDmTextHandlers({on:(_kind:string,fn:typeof handler)=>{handler=fn;}} as any,
  async()=>{throw Error("LOOKUP_FAILED");});
 assert.ok(handler);
 const receipts:string[]=[];
 await handler!({
  chat:{type:"private"},from:{id:4322},message:{text:"入力",message_id:90},
  reply:async(text:string)=>{receipts.push(text);}
 },async()=>{throw Error("UNEXPECTED_FORWARD");});
 assert.equal(receipts.length,1);
 assert.match(receipts[0],/保存・反映されていません/);
 assert.match(receipts[0],/各掲示板の固定投稿メニュー/);
});
