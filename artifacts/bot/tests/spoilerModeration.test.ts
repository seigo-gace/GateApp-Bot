import {test} from "node:test";
import assert from "node:assert/strict";
import {isUnspoileredMedia,spoilerScreen,SPOILER_TTL_MS} from "../src/bot/spoilerModeration.js";
const user={id:123,is_bot:false,first_name:"Test",username:"sample_user"};
const base={chat:{id:-1002373696859,type:"supergroup"},message_id:10,date:Math.floor(Date.now()/1000),from:user,photo:[{}]};
test("only unspoilered human photo/video in three groups",()=>{
 for(const id of [-1003847210571,-1002373696859,-1003770334893]){
  assert.equal(isUnspoileredMedia({...base,chat:{...base.chat,id}}),true);
  assert.equal(isUnspoileredMedia({...base,chat:{...base.chat,id},photo:undefined,video:{}}),true);
 }
 for(const m of [{...base,has_media_spoiler:true},{...base,photo:undefined},{...base,from:{...user,is_bot:true}},{...base,sender_chat:{}},{...base,chat:{id:-100111,type:"supergroup"}},{...base,chat:{id:123,type:"private"}}])assert.equal(isUnspoileredMedia(m),false);
});
test("exact keyboard, native mentions and in-body callbacks",()=>{
 const warning=spoilerScreen("warning",user);
 assert.deepEqual(warning.reply_markup.inline_keyboard[0]?.map(b=>b.text),["📖 設定方法","削除"]);
 assert.match(JSON.stringify(warning),/@sample_user/);
 assert.match(JSON.stringify(spoilerScreen("warning",{...user,username:undefined})),/text_mention/);
 const menu=spoilerScreen("menu",user);
 assert.deepEqual(menu.reply_markup.inline_keyboard[0]?.map(b=>b.text),["戻る","削除"]);
 for(const key of ["iphone","android","web","desktop"] as const){
  assert.match(JSON.stringify(menu),new RegExp("spoiler:"+key));
  assert.equal(spoilerScreen(key,user).reply_markup.inline_keyboard[0]?.[0]?.callback_data,"spoiler:menu");
 }
 assert.equal(menu.reply_markup.inline_keyboard[0]?.[0]?.callback_data,"spoiler:warning");
 assert.equal(SPOILER_TTL_MS,180000);
});
