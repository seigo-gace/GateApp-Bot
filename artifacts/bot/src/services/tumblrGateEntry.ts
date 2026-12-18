/** Existing GayBBS owner: opaque public GATE entrance and private delivery receipts.
 * No new Bot, public HTTP service, or campaign/reward database.
 */
import {createHash} from "node:crypto";
import type {Context, Telegram} from "telegraf";
import {pool} from "../db/index.js";
import * as targetRepo from "../repositories/targetRepo.js";
import * as blacklistRepo from "../repositories/blacklistRepo.js";
import {getVerifiedTopic} from "./postingDelivery.js";
import {onlineMembership} from "./onlineGateAccess.js";
import {commonGayBbsApproval,startGayBbsAdmission} from "../modules/gaybbsApproval/handlers.js";
import {ADMISSION_BOARD_CHAT_IDS} from "../modules/gaybbsApproval/contract.js";

export type EntryBridgeInput={
 action:"campaign_capabilities"|"entry_link"|"entry_events"|"entry_join_status"|"winner_dm"|"winner_readback"|"campaign_link_dm"|"campaign_status_dm"|"notification_link"|"notification_contact"|"notification_dm"|"campaign_retire";
 destination:string;
 link_id?:string;
 link_ids?:string[];
 operation_keys?:string[];
 after?:string;
 include_revisits?:boolean;
 user_id?:string;
 operation_key?:string;
 message_id?:string;
 text?:string;
 notice?:string;
};
export type EntryBridgeOutput={
 contract?:string;
 account_link?:boolean;
 campaign_status?:boolean;
 notification_contact?:boolean;
 retirement?:boolean;
 retired_links?:number;
 retired_operations?:number;
 recipient?:{user_id:string;username:string|null;opened_at:number};
 public_url?:string;
 events?:{seq:string;user_id:string;opened_at:number;username:string|null;revisit?:true}[];
 has_next?:boolean;
 join_status?:"verified"|"existing"|"pending"|"unknown";
 joined_at?:number;
};
const linkPattern=/^[A-Za-z0-9_-]{24}$/;
const recipientPattern=/^[1-9][0-9]{0,12}$/;
const eventPattern=/^[0-9a-f]{64}$/;
export function tumblrEntryPayload(link:string):string{
 if(!linkPattern.test(link))throw Error("BRIDGE_LINK_INVALID");
 return "tc_"+link;
}
export function parseTumblrEntryPayload(payload:string):string{
 if(!payload.startsWith("tc_")||!linkPattern.test(payload.slice(3)))throw Error("BRIDGE_LINK_INVALID");
 return payload.slice(3);
}
export function tumblrEntryUrl(link:string,username:string):string{
 if(username.toLowerCase()!=="gaybbs_bot")throw Error("BRIDGE_BOT_IDENTITY");
 return "https://t.me/"+username+"?start="+tumblrEntryPayload(link);
}
export async function eligible(telegram:Telegram,chatId:number,targetId:number,user:number):Promise<boolean>{
 if((await blacklistRepo.getBlacklisted(user))?.status==="blocked")return false;
 const membership=await Promise.all([chatId,...ADMISSION_BOARD_CHAT_IDS.filter(id=>id!==chatId)].map(id=>onlineMembership(telegram,id,user)));
 return membership.includes("member") && await commonGayBbsApproval(telegram,user,targetId)===true;
}
export function communityInitialMembership(states:readonly ("member"|"not_member"|"unknown")[]):"member"|"not_member"|"unknown"{
 if(states.includes("member"))return "member";
 return states.length===ADMISSION_BOARD_CHAT_IDS.length&&states.every(s=>s==="not_member")?"not_member":"unknown";
}
export function campaignStatusUrl(link:string):string{
 if(!linkPattern.test(link))throw Error("BRIDGE_LINK_INVALID");
 return "https://tumblr.hentaigay.org/participate?link="+link;
}
/** The same private update cannot create a second visit. Original membership
 * and time are immutable; an explicit later reopen is a separate event. */
export async function recordTumblrEntryVisit(link:string,user:number,before:string,username:string,updateId:number):Promise<void>{
 if(!Number.isSafeInteger(updateId)||updateId<0)throw Error("BRIDGE_UPDATE_INVALID");
 const client=await pool.connect();
 try{
  await client.query("BEGIN");
  const active=await client.query("SELECT link_id FROM tumblr_entry_links WHERE link_id=$1 AND closed_at IS NULL FOR UPDATE",[link]);
  if(active.rowCount!==1)throw Error("BRIDGE_LINK_CLOSED");
  const initial=await client.query("INSERT INTO tumblr_entry_visits(link_id,tg_user_id,initial_membership,tg_username,first_update_id) VALUES($1,$2,$3,$4,$5) ON CONFLICT(link_id,tg_user_id) DO NOTHING RETURNING event_seq",[link,user,before,username,updateId]);
  if(initial.rowCount===0){
   await client.query("INSERT INTO tumblr_entry_revisits(link_id,tg_user_id,update_id,tg_username) SELECT link_id,tg_user_id,$3,$4 FROM tumblr_entry_visits WHERE link_id=$1 AND tg_user_id=$2 AND first_update_id IS DISTINCT FROM $3 ON CONFLICT(link_id,tg_user_id,update_id) DO NOTHING",[link,user,updateId,username]);
  }
  await client.query("COMMIT");
 }catch(error){await client.query("ROLLBACK");throw error;}finally{client.release();}
}
export async function handleTumblrEntryStart(ctx:Context,payload:string):Promise<void>{
 if(ctx.chat?.type!=="private"||!ctx.from)return;
 try{
  const link=parseTumblrEntryPayload(payload);
  const row=(await pool.query("SELECT posting_topic_id,owner_user_id,notification_only,closed_at FROM tumblr_entry_links WHERE link_id=$1",[link])).rows[0];
  if(!row)throw Error("BRIDGE_LINK_INVALID");
  if(row.closed_at){await ctx.reply("このキャンペーンの受付・結果確認期間は終了しました。");return;}
  const topic=await getVerifiedTopic(Number(row.posting_topic_id),"announcement");
  const group=await targetRepo.getTargetByChatId(topic.chatId);
  if(!group||group.target_type!=="entry_group"||String(group.owner_user_id)!==String(row.owner_user_id))
   throw Error("BRIDGE_GROUP_UNVERIFIED");
  const user=ctx.from.id;
  const username=ctx.from.username;
  if(row.notification_only===true){
   if((await blacklistRepo.getBlacklisted(user))?.status==="blocked")throw Error("BRIDGE_RECIPIENT_BLOCKED");
   await recordTumblrEntryVisit(link,user,"unknown",username??"",ctx.update.update_id);
   await ctx.reply("抽選結果のTelegram通知先を確認しました。元のTumblr応募ページへ戻り、連携を確認してください。グループ参加や追加応募は行っていません。");
   return;
  }
  if((await blacklistRepo.getBlacklisted(user))?.status==="blocked"){
   await startGayBbsAdmission(ctx,"gate_"+group.gate_code);return;
  }
  // Real Telegram private update, never a browser-submitted user ID.
  // This is an entry intent, NOT approval/membership or a reward grant.
  // Serialize sequence allocation and commits per link, so cursor reads
  // cannot skip a later-committing lower sequence.
  const beforeTarget=await onlineMembership(ctx.telegram,topic.chatId,user);
  const before=beforeTarget==="member"?"member":communityInitialMembership([beforeTarget,...await Promise.all(ADMISSION_BOARD_CHAT_IDS.filter(id=>id!==topic.chatId).map(id=>onlineMembership(ctx.telegram,id,user)))]);
  await recordTumblrEntryVisit(link,user,before,username??"",ctx.update.update_id);
  if(await eligible(ctx.telegram,topic.chatId,group.target_id,user)){
   try{await ctx.deleteMessage()}catch{}
   await ctx.reply("受付を記録しました。参加条件の確認結果が反映されます。");
  }else{
   await startGayBbsAdmission(ctx,"gate_"+group.gate_code);
  }
 }catch{
  await ctx.reply("この参加リンクを確認できません。元の案内から開き直してください。");
 }
}
/** No membership-only or unknown historical proof counts as new admission. */
export function newJoinState(initial:unknown,prior:unknown,joined:unknown,current:boolean):
 "verified"|"existing"|"pending"|"unknown"{
 if(initial==="member"||prior===true)return "existing";
 if(initial!=="not_member"||prior!==false)return "unknown";
 if(typeof joined!=="string"||!recipientPattern.test(joined)||!current)return "pending";
 return "verified";
}
/** Retire only opaque campaign identifiers supplied by the authenticated owner.
 * Preserve ordinary membership/approval records and anonymous replay tombstones.
 */
export async function retireCampaignRecords(topicId:number,ownerId:number,links:unknown,operations:unknown):Promise<EntryBridgeOutput&{verified:boolean}>{
 if(!Array.isArray(links)||!Array.isArray(operations)||links.length+operations.length<1||links.length+operations.length>50||
    links.some(x=>typeof x!=="string"||!linkPattern.test(x))||operations.some(x=>typeof x!=="string"||!eventPattern.test(x))||
    new Set(links).size!==links.length||new Set(operations).size!==operations.length)throw Error("BRIDGE_RETIRE_INVALID");
 const cx=await pool.connect();
 try{
  await cx.query("BEGIN");
  for(const link of [...links].sort()){
   await cx.query("INSERT INTO tumblr_entry_links(link_id,posting_topic_id,owner_user_id,closed_at) VALUES($1,$2,$3,NOW()) ON CONFLICT(link_id) DO NOTHING",[link,topicId,ownerId]);
   const bound=await cx.query("SELECT link_id FROM tumblr_entry_links WHERE link_id=$1 AND posting_topic_id=$2 AND owner_user_id=$3 FOR UPDATE",[link,topicId,ownerId]);
   if(bound.rowCount!==1)throw Error("BRIDGE_RETIRE_SCOPE");
   await cx.query("UPDATE tumblr_entry_links SET closed_at=COALESCE(closed_at,NOW()) WHERE link_id=$1",[link]);
   await cx.query("DELETE FROM tumblr_entry_revisits WHERE link_id=$1",[link]);
   await cx.query("DELETE FROM tumblr_entry_visits WHERE link_id=$1",[link]);
   await cx.query("UPDATE link_button_posts SET status='hidden',updated_at=NOW() WHERE request_key=$1 AND owner_user_id=$2 AND status='draft'",["campaign-share:"+link,ownerId]);
  }
  for(const op of [...operations].sort()){
   const result=await cx.query(`INSERT INTO tumblr_dm_deliveries(operation_key,posting_topic_id,owner_user_id,recipient_user_id,payload_digest,state,retired_at)
    VALUES($1,$2,$3,NULL,'retired','needs_reconcile',NOW()) ON CONFLICT(operation_key) DO UPDATE SET
    recipient_user_id=NULL,message_id=NULL,payload_digest='retired',state='needs_reconcile',retired_at=COALESCE(tumblr_dm_deliveries.retired_at,NOW())
    WHERE tumblr_dm_deliveries.posting_topic_id=$2 AND tumblr_dm_deliveries.owner_user_id=$3
      AND (tumblr_dm_deliveries.state<>'sending' OR tumblr_dm_deliveries.updated_at<NOW()-INTERVAL '5 minutes') RETURNING operation_key`,[op,topicId,ownerId]);
   if(result.rowCount!==1)throw Error("BRIDGE_RETIRE_SCOPE_OR_INFLIGHT");
  }
  await cx.query("COMMIT");
  return {verified:true,retired_links:links.length,retired_operations:operations.length};
 }catch(error){await cx.query("ROLLBACK");throw error;}finally{cx.release();}
}
export async function handleTumblrEntryBridge(
 telegram:Telegram,input:{action:string;destination:string;link_id?:string;link_ids?:string[];operation_keys?:string[];after?:string;include_revisits?:boolean;user_id?:string;operation_key?:string;message_id?:string;text?:string;notice?:string},
 topicId:number,chatId:number,targetId:number,ownerId:number,
):Promise<(EntryBridgeOutput&{verified?:boolean;message_id?:string})|null>{
 if(input.action==="campaign_capabilities")return {verified:true,contract:"tumblr-gate-v1",account_link:true,campaign_status:true,notification_contact:true,retirement:true};
 if(input.action==="campaign_retire")return retireCampaignRecords(topicId,ownerId,input.link_ids,input.operation_keys);
 if(input.action==="entry_join_status"){
  const link=input.link_id,user=input.user_id;
  if(typeof link!=="string"||!linkPattern.test(link)||typeof user!=="string"||!recipientPattern.test(user))throw Error("BRIDGE_JOIN_INVALID");
  const row=(await pool.query(
   "SELECT v.initial_membership, "+
   "EXISTS(SELECT 1 FROM invite_links i WHERE i.tg_user_id=v.tg_user_id AND i.used_at < v.created_at AND (i.target_id=$4 OR EXISTS(SELECT 1 FROM targets t WHERE t.target_id=i.target_id AND t.owner_user_id=$3 AND t.target_type='entry_group' AND t.chat_id=ANY($6::bigint[])))) AS prior, "+
   "(SELECT FLOOR(EXTRACT(EPOCH FROM MIN(i.used_at) AT TIME ZONE current_setting('TimeZone')))::bigint::text FROM invite_links i WHERE i.target_id=$4 AND i.tg_user_id=v.tg_user_id AND i.used_at >= v.created_at) AS joined "+
   "FROM tumblr_entry_visits v JOIN tumblr_entry_links l ON l.link_id=v.link_id "+
   "WHERE v.link_id=$1 AND l.posting_topic_id=$2 AND l.owner_user_id=$3 AND l.closed_at IS NULL AND v.tg_user_id=$5",
   [link,topicId,ownerId,targetId,user,[...ADMISSION_BOARD_CHAT_IDS]])).rows[0];
  if(!row)return {verified:false,join_status:"unknown"};
  const state=newJoinState(row.initial_membership,row.prior,row.joined,
   row.initial_membership==="not_member"&&!row.prior&&row.joined!==null
    ?await eligible(telegram,chatId,targetId,Number(user)):false);
  return state==="verified"?{verified:true,join_status:state,joined_at:Number(row.joined)}:{verified:false,join_status:state};
 }
 if(input.action==="entry_link"||input.action==="entry_events"||input.action==="notification_link"||input.action==="notification_contact"){
  const link=input.link_id;
  if(typeof link!=="string"||!linkPattern.test(link))throw Error("BRIDGE_LINK_INVALID");
  if(input.action==="entry_link"||input.action==="notification_link"){
   const me=await telegram.getMe();
   const url=tumblrEntryUrl(link,me.username);
   const notificationOnly=input.action==="notification_link";
   await pool.query("INSERT INTO tumblr_entry_links(link_id,posting_topic_id,owner_user_id,notification_only) VALUES($1,$2,$3,$4) ON CONFLICT(link_id) DO NOTHING",[link,topicId,ownerId,notificationOnly]);
   const match=await pool.query("SELECT 1 FROM tumblr_entry_links WHERE link_id=$1 AND posting_topic_id=$2 AND owner_user_id=$3 AND notification_only=$4 AND closed_at IS NULL",[link,topicId,ownerId,notificationOnly]);
   if(match.rowCount!==1)throw Error("BRIDGE_LINK_CONFLICT");
   return {verified:true,public_url:url};
  }
  if(input.action==="notification_contact"){
   const first=(await pool.query("SELECT v.tg_user_id::text AS user_id,NULLIF(v.tg_username,'') AS username,FLOOR(EXTRACT(EPOCH FROM v.created_at))::bigint::text AS opened FROM tumblr_entry_visits v JOIN tumblr_entry_links l ON l.link_id=v.link_id WHERE l.link_id=$1 AND l.posting_topic_id=$2 AND l.owner_user_id=$3 AND l.notification_only=TRUE AND l.closed_at IS NULL ORDER BY v.event_seq LIMIT 1",[link,topicId,ownerId])).rows[0];
   if(!first||(await blacklistRepo.getBlacklisted(Number(first.user_id)))?.status==="blocked")return {verified:false};
   return {verified:true,recipient:{user_id:first.user_id,username:first.username,opened_at:Number(first.opened)}};
  }
  const after=input.after;
  if(typeof after!=="string"||!/^(0|[1-9][0-9]{0,17})$/.test(after))throw Error("BRIDGE_CURSOR_INVALID");
  const match=await pool.query("SELECT 1 FROM tumblr_entry_links WHERE link_id=$1 AND posting_topic_id=$2 AND owner_user_id=$3 AND notification_only=FALSE AND closed_at IS NULL",[link,topicId,ownerId]);
  if(match.rowCount!==1)throw Error("BRIDGE_LINK_CONFLICT");
  if(input.include_revisits!==undefined&&typeof input.include_revisits!=="boolean")throw Error("BRIDGE_REVISITS_INVALID");
  const base="SELECT event_seq,tg_user_id,tg_username,created_at,false AS revisit FROM tumblr_entry_visits WHERE link_id=$1 AND event_seq>$2";
  const extra=" UNION ALL SELECT event_seq,tg_user_id,tg_username,created_at,true AS revisit FROM tumblr_entry_revisits WHERE link_id=$1 AND event_seq>$2";
  const result=await pool.query("SELECT event_seq::text,tg_user_id::text,tg_username,FLOOR(EXTRACT(EPOCH FROM created_at))::bigint::text AS opened,revisit FROM ("+base+(input.include_revisits===true?extra:"")+") v ORDER BY v.event_seq LIMIT 11",[link,after]);
  return {verified:true,events:result.rows.slice(0,10).map(row=>({seq:row.event_seq,user_id:row.tg_user_id,opened_at:Number(row.opened),username:row.tg_username||null,...(row.revisit?{revisit:true as const}:{})})),has_next:result.rows.length>10};
 }
 if(input.action!=="winner_dm"&&input.action!=="winner_readback"&&input.action!=="campaign_link_dm"&&input.action!=="campaign_status_dm"&&input.action!=="notification_dm")return null;
 const user=input.user_id,op=input.operation_key;
 if(typeof user!=="string"||!recipientPattern.test(user)||typeof op!=="string"||!eventPattern.test(op))throw Error("BRIDGE_DM_INVALID");
 const args=[op,topicId,ownerId,user];
 const query="SELECT state,message_id,payload_digest FROM tumblr_dm_deliveries WHERE operation_key=$1 AND posting_topic_id=$2 AND owner_user_id=$3 AND recipient_user_id=$4";
 if(input.action==="winner_readback"){
  if(input.message_id!==undefined&&(typeof input.message_id!=="string"||!/^[1-9][0-9]{0,15}$/.test(input.message_id)))throw Error("BRIDGE_MESSAGE_INVALID");
  const existing=(await pool.query(query,args)).rows[0];
  const verified=existing?.state==="sent"&&(input.message_id===undefined||String(existing.message_id)===input.message_id);
  return verified?{verified:true,message_id:String(existing.message_id)}:{verified:false};
 }
 if(typeof input.text!=="string"||!input.text.trim()||input.text.length>2000)throw Error("BRIDGE_TEXT_INVALID");
 const linking=input.action==="campaign_link_dm";
 if(linking&&!/^https:\/\/tumblr\.hentaigay\.org\/participate\?reverse=[A-Za-z0-9_-]{43}$/.test(input.text))throw Error("BRIDGE_LINK_INVALID");
 if(input.notice!==undefined&&(!linking||typeof input.notice!=="string"||!input.notice.trim()||input.notice.length>2000))throw Error("BRIDGE_TEXT_INVALID");
 const status=input.action==="campaign_status_dm";
 const statusUrl=status&&input.link_id!==undefined?campaignStatusUrl(input.link_id):undefined;
 const notification=input.action==="notification_dm";
 const digest=createHash("sha256").update((notification?"notification:"+String(input.link_id)+":":linking?"account-link:":status?"campaign-status:"+String(statusUrl??"")+":":"")+input.text+(input.notice===undefined?"":"\n"+input.notice),"utf8").digest("hex");
 const prior=(await pool.query(query,args)).rows[0];
 if(prior){
  if(prior.payload_digest!==digest)throw Error("BRIDGE_DM_CONFLICT");
  return prior.state==="sent"?{verified:true,message_id:String(prior.message_id)}:{verified:false};
 }
 // Reuse actual GATE owner admission, not a caller boolean.
 if(notification){
  const link=input.link_id;
  if(typeof link!=="string"||!linkPattern.test(link))throw Error("BRIDGE_LINK_INVALID");
  const first=(await pool.query("SELECT v.tg_user_id::text AS user_id FROM tumblr_entry_visits v JOIN tumblr_entry_links l ON l.link_id=v.link_id WHERE l.link_id=$1 AND l.posting_topic_id=$2 AND l.owner_user_id=$3 AND l.notification_only=TRUE AND l.closed_at IS NULL ORDER BY v.event_seq LIMIT 1",[link,topicId,ownerId])).rows[0];
  if(first?.user_id!==user||(await blacklistRepo.getBlacklisted(Number(user)))?.status==="blocked")return {verified:false};
 }else if(!await eligible(telegram,chatId,targetId,Number(user)))return {verified:false};
 const reserved=await pool.query("INSERT INTO tumblr_dm_deliveries(operation_key,posting_topic_id,owner_user_id,recipient_user_id,payload_digest,state) VALUES($1,$2,$3,$4,$5,'sending') ON CONFLICT(operation_key) DO NOTHING RETURNING operation_key",[...args,digest]);
 if(reserved.rowCount!==1)return {verified:false};
 try{
  const sent=linking
   ?await telegram.sendMessage(Number(user),input.notice??"🎉 Telegramの応募を受け付けました！\n\n🎁 ダブルチャンス\nTumblrでも応募する場合は、下のボタンから進んでください。アカウントをお持ちでない方も登録からご案内します。Telegram単独の応募も有効です。",{reply_markup:{inline_keyboard:[[{text:"🎁 ダブルチャンスに応募する",url:input.text}]]}})
   :await telegram.sendMessage(Number(user),input.text,statusUrl?{reply_markup:{inline_keyboard:[[{text:"Tumblr応募・結果確認",url:statusUrl}]]}}:undefined);
  if(sent.chat.id!==Number(user)||sent.chat.type!=="private"||!Number.isSafeInteger(sent.message_id)||sent.message_id<=0)throw Error("BRIDGE_DM_UNVERIFIED");
  const updated=await pool.query("UPDATE tumblr_dm_deliveries SET state='sent',message_id=$5,updated_at=NOW() WHERE operation_key=$1 AND posting_topic_id=$2 AND owner_user_id=$3 AND recipient_user_id=$4 AND state='sending'",[...args,sent.message_id]);
  if(updated.rowCount!==1)throw Error("BRIDGE_DM_UNVERIFIED");
  return {verified:true,message_id:String(sent.message_id)};
 }catch{
  await pool.query("UPDATE tumblr_dm_deliveries SET state='needs_reconcile',updated_at=NOW() WHERE operation_key=$1 AND state='sending'",[op]);
  return {verified:false};
 }
}
