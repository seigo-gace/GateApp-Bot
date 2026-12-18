import test from "node:test";
import assert from "node:assert/strict";
import {UNCLAIMED_DM_TEXT_NOTICE,registerUnclaimedDmTextHandlers}
 from "../src/bot/unclaimedDmTextHandlers.js";

test("unclaimed private text gets one explicit not-saved notice without a new posting menu",async()=>{
 let handler:((ctx:any,next:()=>Promise<void>)=>Promise<void>)|undefined;
 const bot={on:(kind:string,fn:typeof handler)=>{assert.equal(kind,"text");handler=fn;}};
 let refreshed=0;
 registerUnclaimedDmTextHandlers(bot as any,async()=>{refreshed++;return true;});
 assert.ok(handler);
 const receipts:any[]=[];
 let forward=0;
 const ctx={
  chat:{type:"private"},from:{id:4321},telegram:{},
  message:{text:"前の入力文章",message_id:78},
  reply:async(text:string,extra?:unknown)=>{receipts.push({text,extra});},
 };
 await handler!(ctx,async()=>{forward++;});
 assert.equal(refreshed,1);
 assert.equal(receipts.length,1);
 assert.equal(forward,0);
 assert.equal(receipts[0].text,UNCLAIMED_DM_TEXT_NOTICE);
 assert.equal(receipts[0].extra,undefined);
 assert.ok(receipts[0].text.includes("保存・反映されていません"));
 await handler!({...ctx,message:{text:"/start"}},async()=>{forward++;});
 await handler!({...ctx,chat:{type:"supergroup"}},async()=>{forward++;});
 assert.equal(forward,2);
 assert.equal(receipts.length,1);
});

test("menu refresh failure still explains that text was not saved with a single notice",async()=>{
 let handler:((ctx:any,next:()=>Promise<void>)=>Promise<void>)|undefined;
 registerUnclaimedDmTextHandlers({on:(_kind:string,fn:typeof handler)=>{handler=fn;}} as any,
  async()=>{throw Error("LOOKUP_FAILED");});
 assert.ok(handler);
 const receipts:string[]=[];
 await handler!({
  chat:{type:"private"},from:{id:4322},telegram:{},
  message:{text:"入力",message_id:90},
  reply:async(text:string)=>{receipts.push(text);}
 },async()=>{throw Error("UNEXPECTED_FORWARD");});
 assert.equal(receipts.length,1);
 assert.match(receipts[0],/保存・反映されていません/);
});