import test from "node:test";
import assert from "node:assert/strict";
import type {Telegram} from "telegraf";
import {handleTumblrBridge,startTumblrBridge} from "../src/services/tumblrBridgeServer.js";

test("existing Bot works without optional Tumblr owner bridge settings",()=>{
 const original=process.env.TUMBLR_BRIDGE_KEY_FILE;
 delete process.env.TUMBLR_BRIDGE_KEY_FILE;
 try{
  assert.equal(startTumblrBridge({} as Telegram),null);
 }finally{
  if(original!==undefined)process.env.TUMBLR_BRIDGE_KEY_FILE=original;
 }
});

test("unverified or arbitrary destinations never call existing Telegram",async()=>{
 const telegram={getMe(){throw new Error("should not use telegram")}} as unknown as Telegram;
 await assert.rejects(()=>handleTumblrBridge(telegram,
  {action:"authorize",destination:"-1001"}),/BRIDGE_TARGET_INVALID/);
 await assert.rejects(()=>handleTumblrBridge(telegram,
  {action:"publish",destination:"0",operation_key:"x",text:"test"}),/BRIDGE_TARGET_INVALID/);
});

import {tumblrEntryPayload,parseTumblrEntryPayload,tumblrEntryUrl,recordTumblrEntryVisit} from "../src/services/tumblrGateEntry.js";
test("invalid Telegram update identity is rejected before any DB write",async()=>{
 await assert.rejects(()=>recordTumblrEntryVisit("Abcd0123_-Abcd0123_-Abcd",1,"member","Example",-1),/BRIDGE_UPDATE_INVALID/);
});
test("public entrance binds only opaque link and verified existing Bot identity",()=>{
 const id="Abcd0123_-Abcd0123_-Abcd";
 assert.equal(parseTumblrEntryPayload(tumblrEntryPayload(id)),id);
 assert.equal(tumblrEntryUrl(id,"GayBBS_bot"),"https://t.me/GayBBS_bot?start=tc_"+id);
 assert.throws(()=>tumblrEntryUrl(id,"other_bot"),/BRIDGE_BOT_IDENTITY/);
 assert.throws(()=>parseTumblrEntryPayload("tc_123"),/BRIDGE_LINK_INVALID/);
});

import {tumblrUrlRows} from "../src/services/tumblrBridgeServer.js";
test("Tumblr URL rows preserve original and CM buttons without accepting callback or invalid URLs",()=>{
 const a=[[{text:"応募",url:"https://t.me/GayBBS_bot?start=tc_Abcd0123_-Abcd0123_-Abcd"}]];
 const b=[[{text:"PR / example",url:"https://example.com/"}]];
 assert.deepEqual(tumblrUrlRows([...a,...b]),[...a,...b]);
 assert.deepEqual(tumblrUrlRows([]),[]);
 assert.throws(()=>tumblrUrlRows([[{text:"x",callback_data:"x"}]]),/BRIDGE_BUTTONS_INVALID/);
 assert.throws(()=>tumblrUrlRows([[{text:"x",url:"https://a:b@example.com/"}]]),/BRIDGE_BUTTONS_INVALID/);
});

import {newJoinState} from "../src/services/tumblrGateEntry.js";
test("new admission needs a pre-entry nonmember observation and later GATE receipt",()=>{
 assert.equal(newJoinState("member",false,"1800000000",true),"existing");
 assert.equal(newJoinState("not_member",true,"1800000000",true),"existing");
 assert.equal(newJoinState("unknown",false,"1800000000",true),"unknown");
 assert.equal(newJoinState("not_member",false,null,true),"pending");
 assert.equal(newJoinState("not_member",false,"1800000000",false),"pending");
 assert.equal(newJoinState("not_member",false,"1800000000",true),"verified");
});

import {communityInitialMembership,campaignStatusUrl} from "../src/services/tumblrGateEntry.js";
test("community new-member proof excludes members of any existing board and unknown observations",()=>{
 assert.equal(communityInitialMembership(["not_member","member","unknown"]),"member");
 assert.equal(communityInitialMembership(["not_member","not_member","unknown"]),"unknown");
 assert.equal(communityInitialMembership(["not_member","not_member","not_member"]),"not_member");
 assert.equal(communityInitialMembership(["not_member"]),"unknown");
 const link="Abcd0123_-Abcd0123_-Abcd";
 assert.equal(campaignStatusUrl(link),"https://tumblr.hentaigay.org/participate?link="+link);
 assert.throws(()=>campaignStatusUrl("https://example.com/"),/BRIDGE_LINK_INVALID/);
});

import {handleTumblrEntryBridge} from "../src/services/tumblrGateEntry.js";
test("notification-only capability is explicit and does not call Telegram",async()=>{
 const result=await handleTumblrEntryBridge({} as Telegram,{action:"campaign_capabilities",destination:"100"},100,1,1,1);
 assert.equal(result?.notification_contact,true);
});
test("notification links reject malformed tokens before database or Telegram",async()=>{
 await assert.rejects(()=>handleTumblrEntryBridge({} as Telegram,{action:"notification_link",destination:"100",link_id:"invalid"},100,1,1,1),/BRIDGE_LINK_INVALID/);
});

import {verifyGeneralBoards} from "../src/services/tumblrGeneralRouting.js";
import {BOARD_KEYS,BOARD_GROUP_CHAT_IDS} from "../src/services/topicRouting.js";
test("General routing requires all three exact forums, each registered human owner, live Bot admin and canonical GATE",async()=>{
 const ids=BOARD_KEYS.map(k=>BOARD_GROUP_CHAT_IDS[k]);
 const mock=(denied?:number,nonForum?:number)=>({
  getMe:async()=>({id:7,is_bot:true,username:"GayBBS_bot"}),
  getChat:async(id:number)=>({id,type:"supergroup",is_forum:id!==nonForum}),
  getChatMember:async(chat:number,user:number)=>({status:chat===denied?"member":"administrator",user:{id:user,is_bot:user===7}})
 }) as unknown as Telegram;
 const target=async(id:number)=>({target_id:ids.indexOf(id)+1,target_type:"entry_group",owner_user_id:42,chat_id:id});
 const anchor=async()=>2;
 const proof=await verifyGeneralBoards(mock(),target,anchor);
 assert.deepEqual(proof.routes.map(x=>x.chatId),ids);
 assert.equal(proof.anchorId,2);
 await assert.rejects(()=>verifyGeneralBoards(mock(ids[1]),target,anchor),/BRIDGE_GENERAL_ADMIN_UNVERIFIED/);
 await assert.rejects(()=>verifyGeneralBoards(mock(undefined,ids[2]),target,anchor),/BRIDGE_GENERAL_ADMIN_UNVERIFIED/);
 const distinct=await verifyGeneralBoards(mock(),async id=>({...await target(id),owner_user_id:id===ids[2]?43:42}),anchor);
 assert.deepEqual(distinct.routes.map(x=>x.ownerId),[42,42,43]);
 await assert.rejects(()=>verifyGeneralBoards(mock(),async id=>({...await target(id),target_id:1}),anchor),/BRIDGE_GENERAL_TARGET_MISMATCH/);
 await assert.rejects(()=>verifyGeneralBoards(mock(),target,async()=>null),/BRIDGE_COMMON_GATE_UNVERIFIED/);
 await assert.rejects(()=>handleTumblrBridge(mock(),{action:"bind_general",destination:"1"}),/BRIDGE_TARGET_INVALID/);
});
