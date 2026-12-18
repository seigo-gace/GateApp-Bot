import {test} from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {isUnspoileredMedia,spoilerScreen,prepareSpoilerScreen,verifySpoilerImages,SPOILER_IMAGE_PROOFS,SPOILER_TTL_MS,type SpoilerImages,type GuideDevice} from "../src/bot/spoilerModeration.js";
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
 for(const key of ["iphone","ipad","android","web_a","web_k","desktop"] as const){
  assert.match(JSON.stringify(menu),new RegExp("spoiler:"+key));
  assert.equal(spoilerScreen(key,user).reply_markup.inline_keyboard[0]?.[0]?.callback_data,"spoiler:menu");
 }
 assert.equal(menu.reply_markup.inline_keyboard[0]?.[0]?.callback_data,"spoiler:warning");
 assert.equal(SPOILER_TTL_MS,180000);
});

test("all six exact approved image assets and in-message layout",()=>{
 const keys=Object.keys(SPOILER_IMAGE_PROOFS) as GuideDevice[];
 const images=Object.fromEntries(keys.map(key=>[key,readFileSync(new URL("../assets/spoiler-guides/"+SPOILER_IMAGE_PROOFS[key].filename,import.meta.url))])) as SpoilerImages;
 assert.doesNotThrow(()=>verifySpoilerImages(images));
 assert.throws(()=>verifySpoilerImages({...images,ipad:images.iphone}),/SPOILER_GUIDE_IMAGE_MISMATCH:ipad/);
 for(const key of keys){
  const screen=spoilerScreen(key,user);
  const blocks=screen.rich_message.blocks as Array<{type:string;text?:unknown;photo?:{media:string}}>;
  assert.equal(blocks[0]?.type,"photo");
  assert.equal(blocks[0]?.photo?.media,"attach://spoiler_guide");
  const divider=blocks.findIndex(b=>b.type==="divider");
  assert.ok(divider>5);
  assert.equal(blocks.length-divider-1,6);
  for(const target of keys)assert.ok(JSON.stringify(blocks.slice(divider+1)).includes('"callback_data":"spoiler:'+target+'"'));
  assert.deepEqual(screen.reply_markup.inline_keyboard[0]?.map(b=>b.text),["戻る","削除"]);
  const payload=prepareSpoilerScreen(key,user,images);
  assert.ok("spoiler_guide" in payload);
  assert.equal(payload.spoiler_guide.source,images[key]);
  assert.equal(payload.spoiler_guide.filename,SPOILER_IMAGE_PROOFS[key].filename);
  assert.deepEqual(JSON.parse(payload.rich_message as string),screen.rich_message);
 }
 assert.ok(!("spoiler_guide" in prepareSpoilerScreen("menu",user,images)));
});
