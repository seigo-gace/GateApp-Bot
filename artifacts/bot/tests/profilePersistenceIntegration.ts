import assert from "node:assert/strict";
import {mkdtemp,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {pool} from "../src/db/index.js";
import {putDraft,getDraft,getProfile,savePrivateDraft,recordProfilePublication,claimProfileRevisionUpdate,observeProfileUsername} from "../src/services/profileRepository.js";
import {makeProfileViewerButtons,resolvePublishedProfileView,verifiedProfileContact} from "../src/services/profilePublicView.js";
import {applyProfileKeyboardBackfill} from "../src/services/profileKeyboardBackfill.js";
import {hidePublishedProfile} from "../src/services/profilePublicationControl.js";
import {findPublicSearchHits} from "../src/services/searchRepository.js";
import {initialSearchFilters} from "../src/services/searchDomain.js";
import {revisePublishedProfile} from "../src/services/profilePublicationUpdate.js";
import {refreshNextProfileContact} from "../src/services/profileContactRefresh.js";

const id=900000000093;
const prior=process.env.PROFILE_PR_STORAGE_DIR;
const root=await mkdtemp(join(tmpdir(),"gace-profile-iii-"));
try{
 process.env.PROFILE_PR_STORAGE_DIR=root;
 await pool.query("DELETE FROM profile_drafts WHERE owner_user_id=$1",[id]);
 await pool.query("DELETE FROM profiles WHERE owner_user_id=$1",[id]);
 const base={nickname:"テスト",heightCm:175,weightKg:80,age:40,position:"タチ" as const,
   pr:"DB外で保持する自己PR",mediaNextId:3,media:[
    {type:"photo" as const,itemId:1,fileId:"photo-ref-1",sourceMessageId:501},
    {type:"video" as const,itemId:2,fileId:"video-ref-2",sourceMessageId:502},
   ]};
 const draft=await putDraft(id,"preview",base);
 assert.equal(draft.data.pr,base.pr);
 assert.match(draft.data.prRef??"",/^[a-f0-9]{64}$/);
 const sqlDraft=await pool.query("SELECT data FROM profile_drafts WHERE owner_user_id=$1",[id]);
 assert.equal(sqlDraft.rows[0].data.pr,undefined,"PR body must not be in JSONB");
 assert.equal(sqlDraft.rows[0].data.prRef,draft.data.prRef);
 const saved=await savePrivateDraft(id,draft.revision,"test_user_123");
 assert.equal(saved.pr,base.pr);
 const row=await pool.query("SELECT pr,pr_ref,media_next_id FROM profiles WHERE owner_user_id=$1",[id]);
 assert.equal(row.rows[0].pr,null);
 assert.equal(row.rows[0].pr_ref,draft.data.prRef);
 assert.equal(Number(row.rows[0].media_next_id),3);
 const loaded=await getProfile(id);
 assert.equal(loaded?.pr,base.pr);
 assert.deepEqual(loaded?.media?.map(x=>[x.itemId,x.sourceMessageId,x.fileId]),
  [[1,501,"photo-ref-1"],[2,502,"video-ref-2"]]);
 assert.equal(loaded?.mediaNextId,3);
 // Upgraded legacy profiles can have numbered media and a default counter=1.
 // Reload must not recycle those already assigned item numbers.
 await pool.query("UPDATE profiles SET media_next_id=1 WHERE owner_user_id=$1",[id]);
 assert.equal((await getProfile(id))?.mediaNextId,3);
 const next=await putDraft(id,"preview",{...base,mediaNextId:4,media:[
  {...base.media[1]!},
  {type:"photo",itemId:3,fileId:"photo-ref-3",sourceMessageId:503},
 ]});
 const updated=await savePrivateDraft(id,next.revision,"test_user_123");
 assert.equal(updated.mediaNextId,4);
 assert.deepEqual((await getProfile(id))?.media?.map(x=>x.itemId),[2,3]);
 const deleted=await putDraft(id,"preview",{...base,mediaNextId:4,media:[],pr:null,prRef:null});
 await savePrivateDraft(id,deleted.revision,"test_user_123");
 const final=await getProfile(id);
 assert.equal(final?.pr,null);
 assert.equal(final?.prRef,null);
 assert.deepEqual(final?.media,[]);
 assert.equal(final?.mediaNextId,4);
 const sql=await pool.query("SELECT pr,pr_ref FROM profiles WHERE owner_user_id=$1",[id]);
 assert.equal(sql.rows[0].pr,null);
 assert.equal(sql.rows[0].pr_ref,null);
 // Profile tags are a distinct purpose-scoped relation; no public posts are written.
 const tags=[{category:"パーツ",tag:"乳首"},{category:"性感帯",tag:"乳首"}];
 const legacyCategory="旧データ互換",legacyTag="旧タグ保持";
 await pool.query("INSERT INTO profile_tag_catalog(category,tag,ordinal) VALUES($1,$2,1) ON CONFLICT DO NOTHING",
  [legacyCategory,legacyTag]);
 await pool.query("INSERT INTO profile_tags(owner_user_id,purpose,category,tag) VALUES($1,'like',$2,$3) ON CONFLICT DO NOTHING",
  [id,legacyCategory,legacyTag]);
 const withTags=await putDraft(id,"like-items",{...base,likeTags:tags,loveTags:[{category:"パーツ",tag:"乳首"}]});
 await savePrivateDraft(id,withTags.revision,"test_user_123");
 const savedTags=await getProfile(id);
 assert.deepEqual(savedTags?.likeTags,tags);
 assert.deepEqual(savedTags?.loveTags,[{category:"パーツ",tag:"乳首"}]);
 const changed=await putDraft(id,"like-categories",{...base,likeTags:[tags[0]!],loveTags:savedTags?.loveTags});
 await savePrivateDraft(id,changed.revision,"test_user_123");
 const all=await pool.query("SELECT purpose,category,tag FROM profile_tags WHERE owner_user_id=$1",[id]);
 assert.ok(all.rows.some(x=>x.purpose==="like"&&x.category===legacyCategory&&x.tag===legacyTag));
 assert.ok(all.rows.some(x=>x.purpose==="love"&&x.category==="パーツ"&&x.tag==="乳首"));
 assert.ok(!all.rows.some(x=>x.purpose==="like"&&x.category==="性感帯"&&x.tag==="乳首"));
 assert.deepEqual((await getProfile(id))?.likeTags,[tags[0]!]);
 process.stdout.write("PROFILE_LIKE_LOVE_SQL_ROUNDTRIP=PASS\\n");

 // Cross-section contract: any optional screen must commit the entire
 // five-part profile, rather than saving only its own fields.
 const full={
  ...base,hair:"短髪",body:"ガチムチ",region:"東京",area:"新宿",purposeCodes:["サシ"],
  likeTags:[{category:"パーツ",tag:"乳首"}],
  loveTags:[{category:"性感帯",tag:"耳"}],
 };
 for(const step of ["preview","appearance","hair","body","area-blocks","area-children",
                    "media","like-categories","like-items"] as const){
  const pending=await putDraft(id,step,full);
  const saved=await savePrivateDraft(id,pending.revision,"test_user_123");
  assert.equal(saved.status,"private",step);
  const actual=await getProfile(id);
  assert.ok(actual,step);
  for(const key of ["nickname","heightCm","weightKg","age","position",
                    "hair","body","region","area","pr","mediaNextId"] as const)
    assert.deepEqual(actual[key],full[key],step+":"+key);
  assert.deepEqual(actual.media,full.media,step+":media");
  assert.deepEqual(actual.likeTags,full.likeTags,step+":like");
  assert.deepEqual(actual.loveTags,full.loveTags,step+":love");
 }
 process.stdout.write("PROFILE_ALL_SECTION_SQL_ROUNDTRIP=PASS\\n");
 const keepPr=await getProfile(id);
 const hairOnly=await putDraft(id,"hair",{
  nickname:keepPr!.nickname,heightCm:keepPr!.heightCm,weightKg:keepPr!.weightKg,
  age:keepPr!.age,position:keepPr!.position,hair:"七分刈り",
 });
 const afterHair=await savePrivateDraft(id,hairOnly.revision,"test_user_123");
 assert.equal(afterHair.pr,base.pr,"appearance-only saves must not erase stored PR");
 process.stdout.write("PROFILE_PR_PRESERVED_ON_PARTIAL_SAVE=PASS\\n");
 // Public deep-links are stable for a single publication and invisible before
 // actual published state + revision + verified Topic publication evidence.
 const current=await getProfile(id);
 assert.ok(current);
 const topic=await pool.query(
  `INSERT INTO posting_topics(board_key,purpose,chat_id,message_thread_id,title,verified_by,verified_at,enabled)
   VALUES('area_bbs','profile',-1009876543210,110,'プロフィール検証',1,NOW(),TRUE)
   RETURNING topic_id`);
 const topicId=Number(topic.rows[0].topic_id);
 try{
  const buttons=await makeProfileViewerButtons(id,current.revision,topicId);
  const again=await makeProfileViewerButtons(id,current.revision,topicId);
  assert.deepEqual(again,buttons,"publication retry must reuse stable URLs");
  const token=buttons[0][0].callback_data!.split(":")[2]!;
  assert.match(token,/^[A-Za-z0-9_-]{32}$/);
  assert.equal(await resolvePublishedProfileView(token),null,"private profile must not be viewable");
  await pool.query(
   "UPDATE profiles SET status='published' WHERE owner_user_id=$1",[id]);
  assert.equal(await resolvePublishedProfileView(token),null,"publication receipt required");
  await recordProfilePublication(id,current.revision,-1009876543210,110,777,current);
  assert.equal((await resolvePublishedProfileView(token))?.nickname,"テスト");
  // Keyboard-only update of the SAME Telegram message ID; no sends/deletes.
  let markupEdits=0;
  const onlyMarkupTelegram={
   async getChat(userId:number){assert.equal(userId,id);return {id:userId,type:"private",username:"test_user_123"};},
   async editMessageReplyMarkup(chat:number,message:number,_inline:unknown,markup:any){
    assert.equal(chat,-1009876543210);assert.equal(message,777);
    assert.deepEqual(markup.inline_keyboard[0].map((b:any)=>b.text),
      ["🪪","🖼️","🎞️","💖","💘"]);
    assert.equal(markup.inline_keyboard[1][0].text,"連絡する");
    markupEdits++;
    return {chat:{id:chat},message_id:message};
   },
   async sendMessage(){throw Error("FORBIDDEN_REPOST")},
   async deleteMessage(){throw Error("FORBIDDEN_DELETE")},
  } as any;
  const dry=await applyProfileKeyboardBackfill(onlyMarkupTelegram,{dryRun:true});
  assert.equal(dry.selected,1);assert.equal(markupEdits,0);
  const migrated=await applyProfileKeyboardBackfill(onlyMarkupTelegram,{limit:100});
  assert.equal(migrated.applied,1);assert.equal(migrated.uncertain,0);
  assert.equal(markupEdits,1);
  const retry=await applyProfileKeyboardBackfill(onlyMarkupTelegram,{limit:100});
  assert.equal(retry.selected,0,"no duplicate edits on published message");
  assert.equal(markupEdits,1);
  // Identity changes are independent of the profile revision and approval.
  const beforeIdentity=await getProfile(id);
  const oldPublic=await resolvePublishedProfileView(token);
  assert.ok(beforeIdentity&&oldPublic);
  assert.equal(await observeProfileUsername(id,"new_owner_handle"),true);
  assert.equal(await observeProfileUsername(id,"new_owner_handle"),false);
  assert.deepEqual(await getProfile(id),{...beforeIdentity,username:"new_owner_handle"});
  assert.deepEqual(await resolvePublishedProfileView(token),{...oldPublic,username:"new_owner_handle"});
  assert.equal(await verifiedProfileContact({getChat:async()=>({id:id+1,type:"private",username:"wrong_person"})} as any,id),null);
  assert.equal((await getProfile(id))?.username,"new_owner_handle");
  assert.equal(await verifiedProfileContact({getChat:async()=>{throw Error("timeout")}} as any,id),null);
  assert.equal((await getProfile(id))?.username,"new_owner_handle");
  assert.equal(await verifiedProfileContact({getChat:async()=>({id,type:"private"})} as any,id),null);
  assert.equal((await getProfile(id))?.username,null);
  assert.equal(await observeProfileUsername(id,"test_user_123"),true);
  assert.equal(await observeProfileUsername(id+1,"other_owner"),false);
  await assert.rejects(observeProfileUsername(id,"https://t.me/wrong"),/PROFILE_USERNAME_INVALID/);
  assert.deepEqual(await getProfile(id),beforeIdentity);
  console.log("PROFILE_USERNAME_METADATA_ONLY_AND_FRESH_CONTACT=PASS");

  const find=async (filters:Partial<ReturnType<typeof initialSearchFilters>>={})=>
   (await findPublicSearchHits({...initialSearchFilters(),...filters},0,5,[-1009876543210])).hits;
  assert.deepEqual((await find({keyword:"テスト",purpose:"サシ",like:full.likeTags[0]!,love:full.loveTags[0]!})).map(x=>x.title),["テスト"]);
  assert.deepEqual(await findPublicSearchHits(initialSearchFilters(),0,5,[]),{hits:[],hasNext:false});
  // Saving edits leaves the original published snapshot untouched.
  const edit=await putDraft(id,"appearance",{...full,nickname:"改訂テスト",age:41,purposeCodes:["旅行"],likeTags:[],loveTags:[]});
  const updated=await savePrivateDraft(id,edit.revision,"test_user_123");
  assert.equal(updated.status,"published");
  assert.equal((await resolvePublishedProfileView(token))?.nickname,"テスト");
  assert.deepEqual((await find({keyword:"テスト",ageMin:40,ageMax:40,purpose:"サシ",like:full.likeTags[0]!,love:full.loveTags[0]!})).map(x=>x.title),["テスト"]);
  assert.deepEqual(await find({keyword:"改訂テスト"}),[]);
  assert.deepEqual(await find({purpose:"旅行"}),[]);
  assert.deepEqual(await find({ageMin:41,ageMax:41}),[]);
  const nextLinks=await makeProfileViewerButtons(id,updated.revision,topicId);
  const nextToken=nextLinks[0][0].callback_data!.split(":")[2]!;
  assert.equal(await resolvePublishedProfileView(nextToken),null,"unconfirmed edit not public");
  // Test-only gate in ephemeral PostgreSQL; not real Telegram E2E evidence.
  await pool.query(
   "INSERT INTO gaybbs_feature_release_gates (feature,source_commit,ci_evidence,gserver_runtime_evidence,telegram_e2e_evidence,approved_by,enabled) VALUES ($1,$2,$3,$4,$5,$6,TRUE) ON CONFLICT(feature) DO UPDATE SET enabled=TRUE,ci_evidence=EXCLUDED.ci_evidence,gserver_runtime_evidence=EXCLUDED.gserver_runtime_evidence,telegram_e2e_evidence=EXCLUDED.telegram_e2e_evidence",
   ["profile","0".repeat(40),"CI_TEST_ONLY","CI_TEST_ONLY","CI_TEST_ONLY",1]);
  // Real PostgreSQL publication-state transitions, with a deterministic Telegram
  // transport: only existing keyboard edits, no body rewrite or new posts.
  const oldSnapshot=(await pool.query("SELECT public_snapshot,synced_revision,message_id FROM profile_publications WHERE owner_user_id=$1",[id])).rows[0];
  let contactEdits=0,liveUsername:string|null="contact_new_handle";
  const contactBot={
   getChat:async(owner:number)=>{assert.equal(owner,id);return {id:owner,type:"private",...(liveUsername?{username:liveUsername}:{})};},
   editMessageReplyMarkup:async(chat:number,msg:number,_inline:unknown,markup:any)=>{
    assert.equal(chat,-1009876543210);assert.equal(msg,777);contactEdits++;
    assert.deepEqual(markup.inline_keyboard.map((row:any)=>row.map((b:any)=>b.text)),[["🪪","🖼️","🎞️","💖","💘"],["連絡する"]]);
    assert.equal(markup.inline_keyboard[1][0].url,liveUsername?"https://t.me/"+liveUsername:undefined);
    return {chat:{id:chat},message_id:msg,reply_markup:markup};
   },sendMessage:async()=>{throw Error("NO_SEND")},deleteMessage:async()=>{throw Error("NO_DELETE")}
  } as any;
  await observeProfileUsername(id,liveUsername);
  assert.equal(await refreshNextProfileContact(contactBot),"current");
  assert.equal(contactEdits,1);
  assert.equal(await refreshNextProfileContact(contactBot),null);
  liveUsername=null;
  await observeProfileUsername(id,null);
  assert.equal(await refreshNextProfileContact(contactBot),"current");
  assert.equal(contactEdits,2);
  assert.deepEqual((await pool.query("SELECT public_snapshot,synced_revision,message_id FROM profile_publications WHERE owner_user_id=$1",[id])).rows[0],oldSnapshot);
  assert.equal((await resolvePublishedProfileView(token))?.nickname,"テスト");
  liveUsername="test_user_123";
  await observeProfileUsername(id,liveUsername);
  assert.equal(await refreshNextProfileContact({...contactBot,getChat:async()=>{throw Error("timeout")}}),"pending");
  assert.equal(contactEdits,2);
  assert.equal(await refreshNextProfileContact(contactBot),"current");
  assert.equal(contactEdits,3);
  // Ambiguous Telegram write stays separate from normal content revision.
  liveUsername="uncertain_handle";
  await observeProfileUsername(id,liveUsername);
  assert.equal(await refreshNextProfileContact({...contactBot,editMessageReplyMarkup:async()=>{throw Error("timeout")}}),"uncertain");
  assert.equal(await refreshNextProfileContact(contactBot),null);
  assert.equal((await pool.query("SELECT status,contact_refresh_state FROM profile_publications WHERE owner_user_id=$1",[id])).rows[0].status,"sync_error");
  // Disposable fixture only: explicitly restore the verified starting state
  // before the existing revision/delete tests. Production never auto-resets.
  await pool.query("UPDATE profile_publications SET status='published',contact_refresh_state='current',last_error=NULL WHERE owner_user_id=$1",[id]);
  await observeProfileUsername(id,"test_user_123");
  liveUsername="test_user_123";
  assert.equal(await refreshNextProfileContact(contactBot),"current");
  console.log("PROFILE_EXISTING_CONTACT_REFRESH_EXACT_ID_AND_UNCERTAIN=PASS");
  let revisions=0;
  const fakeUpdateTelegram={
   async getChat(chat:number){return {id:chat,type:"supergroup"}},
   async getMe(){return {id:55}},
   async getChatMember(){return {status:"administrator"}},
   async editMessageText(chat:number,msg:number,_inline:unknown,text:string,opts:any){
    assert.equal(chat,-1009876543210);assert.equal(msg,777);
    assert.match(text,/改訂テスト/);
    assert.equal(opts.reply_markup.inline_keyboard[0].length,5);
     assert.equal(opts.reply_markup.inline_keyboard[1][0].text,"連絡する");
    revisions++;return {message_id:msg,chat:{id:chat},reply_markup:opts.reply_markup};
   },
  } as any;
  const changed=await revisePublishedProfile(fakeUpdateTelegram,id,updated,topicId);
  assert.equal(changed?.updated,true);
  assert.equal(changed?.messageId,777,"original ID must be reused");
  assert.equal(revisions,1);
  assert.equal((await revisePublishedProfile(fakeUpdateTelegram,id,updated,topicId))?.updated,false);
  assert.equal(revisions,1,"unchanged revision must not edit twice");
  assert.equal((await resolvePublishedProfileView(nextToken))?.nickname,"改訂テスト");
  assert.equal(await resolvePublishedProfileView(token),null,"old revision link retired");
  assert.deepEqual((await find({keyword:"改訂テスト",purpose:"旅行",ageMin:41,ageMax:41})).map(x=>x.title),["改訂テスト"]);
  assert.deepEqual(await find({purpose:"サシ"}),[]);
  assert.deepEqual(await find({like:full.likeTags[0]!}),[]);
  assert.deepEqual(await find({love:full.loveTags[0]!}),[]);
  await pool.query("UPDATE profile_publications SET public_snapshot=NULL WHERE owner_user_id=$1",[id]);
  assert.deepEqual(await find(),[],"missing public snapshot must never fall back to owner data");
  await recordProfilePublication(id,updated.revision,-1009876543210,110,777,updated);
  process.stdout.write("PROFILE_SEARCH_PUBLIC_SNAPSHOT_ONLY=PASS\n");
  await pool.query("UPDATE profiles SET status='private' WHERE owner_user_id=$1",[id]);
  assert.equal(await resolvePublishedProfileView(nextToken),null,"hidden owner cannot be viewed");
  assert.deepEqual(await find(),[],"non-public owner excluded");
  // The DM owner-only action redacts or deletes the original post before
  // confirming private state. Transport is a deterministic Telegram stub.
  let edited=0,deleted=0;
  const fakeTelegram={
   async editMessageText(chat:number,msg:number,_inline:unknown,text:string,extra:any){
    assert.equal(chat,-1009876543210);assert.equal(msg,777);
    assert.deepEqual(extra.reply_markup,{inline_keyboard:[]});
    assert.match(text,/非公開/);edited++;return {message_id:msg,chat:{id:chat}};
   },
   async deleteMessage(chat:number,msg:number){
    assert.equal(chat,-1009876543210);assert.equal(msg,777);
    deleted++;return true;
   },
  } as any;
  const hidden=await hidePublishedProfile(fakeTelegram,id,-1009876543210,110,"unpublish");
  assert.equal(hidden.state,"hidden");
  assert.equal(edited,1);assert.equal(deleted,0);
  const state=await pool.query(
   "SELECT status FROM profile_publications WHERE owner_user_id=$1 AND chat_id=-1009876543210",[id]);
  assert.equal(state.rows[0].status,"hidden");
  assert.equal((await getProfile(id))?.status,"private");
  // Explicit republish restores the same redacted post, even without a revision change.
  const fresh=await getProfile(id);
  assert.ok(fresh);
  assert.deepEqual(await find(),[]);
  const republished=await revisePublishedProfile(fakeUpdateTelegram,id,fresh,topicId);
  assert.deepEqual(republished,{updated:true,chatId:-1009876543210,threadId:110,messageId:777});
  assert.equal(revisions,2);
  assert.equal((await resolvePublishedProfileView(nextToken))?.nickname,"改訂テスト");
  assert.equal((await find({keyword:"改訂テスト"})).length,1);
  assert.equal((await revisePublishedProfile(fakeUpdateTelegram,id,fresh,topicId))?.updated,false);
  assert.equal(revisions,2);
  process.stdout.write("PROFILE_REPUBLISH_SAME_MESSAGE=PASS\n");
  // A new explicit publication can be removed by its original message ID.
  await hidePublishedProfile(fakeTelegram,id,-1009876543210,110,"delete");
  assert.equal(deleted,1);
  assert.equal((await getProfile(id))?.status,"private");
  const failed=await getProfile(id);assert.ok(failed);
  await recordProfilePublication(id,failed.revision,-1009876543210,110,777,failed);
  const throwsTelegram={...fakeTelegram,async deleteMessage(){throw Error("telegram timeout")}} as any;
  await assert.rejects(
   ()=>hidePublishedProfile(throwsTelegram,id,-1009876543210,110,"delete"),
   /NEEDS_RECONCILE/);
  const ambiguous=await pool.query(
   "SELECT status FROM profile_publications WHERE owner_user_id=$1 AND chat_id=-1009876543210",[id]);
  assert.equal(ambiguous.rows[0].status,"delete_error");
  assert.equal(await resolvePublishedProfileView(nextToken),null,"ambiguous deletion hidden");
  await pool.query("DELETE FROM gaybbs_feature_release_gates WHERE feature=$1 AND source_commit=$2",["profile","0".repeat(40)]);
  process.stdout.write("PROFILE_PUBLICATION_CONTROL_SQL=PASS\\n");

 }finally{
  await pool.query("DELETE FROM posting_topics WHERE topic_id=$1",[topicId]);
 }
 process.stdout.write("PROFILE_PUBLIC_VIEW_SQL_GUARD=PASS\\n");
 process.stdout.write("PROFILE_III_SQL_OBJECT_ROUNDTRIP=PASS\n");
}finally{
 await pool.query("DELETE FROM profile_drafts WHERE owner_user_id=$1",[id]);
 await pool.query("DELETE FROM profiles WHERE owner_user_id=$1",[id]);
 if(prior===undefined)delete process.env.PROFILE_PR_STORAGE_DIR;
 else process.env.PROFILE_PR_STORAGE_DIR=prior;
 await rm(root,{recursive:true,force:true});
 await pool.end();
}
