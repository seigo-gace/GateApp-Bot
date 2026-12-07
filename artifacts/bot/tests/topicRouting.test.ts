import test from "node:test";
import assert from "node:assert/strict";
import {assertVerifiedTopic,resolvePostingTopics,type VerifiedTopic} from "../src/services/topicRouting.js";

const sample:VerifiedTopic={
 id:1,board:"video_chat",purpose:"profile",chatId:-1002373696859,
 threadId:42,title:"みんなのプロフ",verifiedAt:new Date("2026-10-30T00:00:00Z"),enabled:true,
};
test("verified and matching destination only",()=>{
 assert.equal(assertVerifiedTopic(sample,"video_chat","profile").threadId,42);
 assert.deepEqual(resolvePostingTopics([sample],"video_chat","profile"),[sample]);
 assert.throws(()=>resolvePostingTopics([sample],"area_bbs","profile"),/TOPIC_NOT_VERIFIED/);
 assert.throws(()=>assertVerifiedTopic(sample,"video_chat","room"),/TOPIC_NOT_VERIFIED/);
});
test("message URL numeric suffix cannot be accepted as unverified topic",()=>{
 const bad=[{...sample,threadId:0},{...sample,verifiedAt:new Date("invalid")},
  {...sample,enabled:false},{...sample,chatId:2373696859},
  {...sample,verifiedAt:new Date(Date.now()+1000*3600)}];
 bad.forEach(x=>assert.throws(()=>assertVerifiedTopic(x,"video_chat","profile")));
});
test("ambiguous duplicate destinations never fan out",()=>{
 assert.throws(()=>resolvePostingTopics([sample,{...sample,id:2}],"video_chat","profile"),/DUPLICATE/);
});

import {bindingThreadId} from "../src/services/topicRouting.js";
test("only actual forum announcement root can bind missing thread as General",()=>{
 assert.equal(bindingThreadId("announcement",true,undefined,false),1);
 assert.equal(bindingThreadId("announcement",true,1,true),1);
 assert.equal(bindingThreadId("announcement",true,42,true),42);
 for(const purpose of ["profile","room","link"] as const)assert.equal(bindingThreadId(purpose,true,undefined,false),undefined);
 assert.equal(bindingThreadId("announcement",false,undefined,false),undefined);
 assert.equal(bindingThreadId("announcement",true,undefined,true),undefined);
 for(const invalid of [null,0,-1,1.5,"1"])assert.equal(bindingThreadId("announcement",true,invalid,false),undefined);
});
