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
