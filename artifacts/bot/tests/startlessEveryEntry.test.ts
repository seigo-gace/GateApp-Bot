import test from "node:test";
import assert from "node:assert/strict";
import {helpReturnToPostingKeyboard} from "../src/bot/operationHelpHandlers.js";
import {publicNavigationButton,isPostingMenuJumpPayload,postingMenuJumpUrl} from "../src/services/startlessNavigation.js";
import {registerStartlessNavigationHandlers} from "../src/bot/startlessNavigationHandlers.js";

test("help exit never links to a Bot Start prompt",()=>{
 const k=helpReturnToPostingKeyboard();
 const b=k.reply_markup.inline_keyboard[0][0] as {text:string;callback_data?:string;url?:string};
 assert.equal(b.text,"↩ 投稿メニュー");
 assert.equal(b.callback_data,"dm:utility:home");
 assert.equal(b.url,undefined);
});

test("routine DM entry payloads retain callbacks except direct topic posting doorway",()=>{
 for(const p of ["search","help","bugreport","talk","invite","link",
   "p_"+"A".repeat(32),"m_"+"B".repeat(32),"r_"+"C".repeat(32),
   "j_"+"D".repeat(32),"a_"+"E".repeat(32),
   "pv_"+"F".repeat(32),"pm_"+"G".repeat(32),"pt_"+"H".repeat(32)]){
  const b=publicNavigationButton({text:"入口",url:"https://t.me/GayBBS_bot?start="+p});
  if(p.startsWith("p_")){
   assert.equal(b.url,"https://t.me/GayBBS_bot?start="+p,p);
   assert.equal(b.callback_data,undefined,p);
  }else{
   assert.equal(b.url,undefined,p);
   assert.equal(b.callback_data,"gdm:"+p,p);
  }
 }
});

test("all three forums: existing posting menu callbacks jump with no DM push or keyboard mutation",async()=>{
 const actions:{pattern:RegExp;handler:(ctx:any)=>Promise<void>}[]=[];
 registerStartlessNavigationHandlers({action(pattern:RegExp,handler:(ctx:any)=>Promise<void>){actions.push({pattern,handler});}} as any);
 const payloads=["p_"+"A".repeat(32),"m_"+"B".repeat(32),"r_"+"C".repeat(32),"search","help","bugreport","talk","invite","link"];
 for(const chatId of [-1003847210571,-1002373696859,-1003770334893]){
  for(const payload of payloads){
   const data="gdm:"+payload;
   const handler=actions.find(a=>a.pattern.test(data))!;
   const replies:any[][]=[];
   const forbidden=()=>{throw Error("UNEXPECTED_DM_OR_PUBLIC_MUTATION");};
   await handler.handler({from:{id:42},chat:{id:chatId,type:"supergroup"},
    match:handler.pattern.exec(data),telegram:{sendMessage:forbidden,editMessageReplyMarkup:forbidden,deleteMessage:forbidden},
    reply:forbidden,answerCbQuery:async(...args:any[])=>{replies.push(args);}});
   assert.deepEqual(replies,[[undefined,{url:"https://t.me/GayBBS_bot?start="+payload,cache_time:0}]],data);
  }
 }
 for(const invalid of ["p_bad","j_"+"A".repeat(32),"a_"+"A".repeat(32),"pv_"+"A".repeat(32),"gate_abc","https://example.com"]){
  assert.equal(isPostingMenuJumpPayload(invalid),false);
  assert.throws(()=>postingMenuJumpUrl(invalid),/POSTING_MENU_JUMP_INVALID/);
 }
 const rejected:any[][]=[];
 await actions[0]!.handler({from:{id:42},chat:{id:-1000000000000},match:["gdm:search","search"],answerCbQuery:async(...args:any[])=>{rejected.push(args);}});
 assert.equal(rejected[0]![1].show_alert,true);
 assert.equal(rejected[0]![1].url,undefined);
});

test("private application and profile viewer continuations are not captured by group-only handler",()=>{
 const actions:RegExp[]=[];
 registerStartlessNavigationHandlers({action(pattern:RegExp){actions.push(pattern);}} as any);
 for(const data of ["gdm:application:"+"A".repeat(32),"gdm:viewer:pv_"+"B".repeat(32),"gdm:viewer:pm_"+"C".repeat(32),"gdm:viewer:pt_"+"D".repeat(32)]){
  const matched=actions.filter(p=>p.test(data));
  assert.equal(matched.length,1,data);
  assert.notEqual(matched[0],actions[0],data);
 }
 assert.equal(actions.filter(p=>p.test("gdm:search")).length,1);
});
