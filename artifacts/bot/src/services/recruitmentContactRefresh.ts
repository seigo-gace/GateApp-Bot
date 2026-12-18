/** Existing recruitment card identity refresh; no private profile dependency,
 * no content rewrite, new publication, or deletion. */
import type {Telegram} from "telegraf";
import {pool} from "../db/index.js";
import {getVerifiedTopic} from "./postingDelivery.js";
import {assertFeatureReleased} from "./publishService.js";
import {recruitmentViewRows,RECRUITMENT_UI_VERSION,verifiedRecruitmentUsername} from "./recruitmentPublicView.js";
import {VIEW_TOKEN_PATTERN} from "./profilePublicView.js";
import {editConfirmedKeyboard,sameTransportButtons} from "./telegramDispatcher.js";
const valid=(n:number)=>Number.isSafeInteger(n)&&n>0;
export async function observeRecruitmentContact(owner:number,username:string|null):Promise<number>{
 if(!valid(owner)||(username!==null&&!/^[A-Za-z0-9_]{5,32}$/.test(username)))throw Error("RECRUITMENT_CONTACT_IDENTITY_INVALID");
 // Compare only the known existing contact row; actual full shape and
 // destination are validated again before any Telegram side effect.
 const r=await pool.query(`
 UPDATE announcement_posts a SET contact_desired_username=$2,
  contact_refresh_state=CASE WHEN contact_refresh_state='attempted' THEN 'attempted' ELSE 'pending' END,
  contact_refresh_at=NOW()
 WHERE a.owner_user_id=$1 AND a.kind='recruitment' AND a.room_id IS NULL
  AND a.conditions->>'recruitmentUiVersion'=$3
  AND ((a.status='published' AND a.contact_refresh_state IN ('current','pending')
    AND (a.contact_refresh_state='current' OR a.contact_desired_username IS DISTINCT FROM $2)
    AND EXISTS(SELECT 1 FROM posting_deliveries d WHERE d.source_type='announcement' AND d.source_id=a.announcement_id::text
      AND d.owner_user_id=a.owner_user_id AND d.status='sent'
      AND d.inline_buttons->-1->0->>'text'='連絡する'
      AND (CASE WHEN $2::text IS NULL THEN d.inline_buttons->-1->0->>'callback_data' IS DISTINCT FROM 'rv:contact:'||(a.conditions->>'viewToken')
            ELSE d.inline_buttons->-1->0->>'url' IS DISTINCT FROM 'https://t.me/'||$2 END)))
   OR (a.status='publishing' AND a.contact_refresh_state='attempted' AND a.contact_desired_username IS DISTINCT FROM $2))
 RETURNING announcement_id`,[owner,username,String(RECRUITMENT_UI_VERSION)]);
 return r.rows.length;
}
function priorUsername(rows:any,token:string):string|null|undefined{
 const contact=rows?.[1]?.[0];
 const match=typeof contact?.url==="string"?/^https:\/\/t\.me\/([A-Za-z0-9_]{5,32})$/.exec(contact.url):null;
 const username=match?match[1]!:null;
 if(!sameTransportButtons(rows,recruitmentViewRows(token,username)))return undefined;
 return username;
}
export async function refreshNextRecruitmentContact(telegram:Pick<Telegram,"getChat"|"editMessageReplyMarkup">):
 Promise<"current"|"pending"|"blocked"|"uncertain"|null>{
 const r=await pool.query(`SELECT announcement_id,owner_user_id,revision,conditions->>'viewToken' AS token,
  contact_refresh_at::text AS stamp FROM announcement_posts WHERE kind='recruitment' AND room_id IS NULL
  AND status='published' AND contact_refresh_state='pending' AND conditions->>'recruitmentUiVersion'=$1
  ORDER BY contact_refresh_at,announcement_id LIMIT 1`,[String(RECRUITMENT_UI_VERSION)]);
 if(r.rows.length!==1)return null;
 const row=r.rows[0],id=Number(row.announcement_id),owner=Number(row.owner_user_id),rev=Number(row.revision),token=String(row.token),stamp=String(row.stamp);
 const key=[id,owner,rev,stamp];
 const defer=async(state:"pending"|"blocked")=>{
  await pool.query("UPDATE announcement_posts SET contact_refresh_state=$5,contact_refresh_at=NOW() WHERE announcement_id=$1 AND owner_user_id=$2 AND revision=$3 AND contact_refresh_at=$4::timestamptz AND status='published' AND contact_refresh_state='pending'",[...key,state]);
  return state;
 };
 if(![id,owner,rev].every(valid)||!VIEW_TOKEN_PATTERN.test(token))return defer("blocked");
 let username:string|null;
 try{
  await assertFeatureReleased("announcement");
  username=await verifiedRecruitmentUsername(telegram,owner);
 }catch{return defer("pending");}
 const rows=await pool.query(`SELECT d.delivery_id,d.posting_topic_id,d.telegram_message_id,d.inline_buttons,d.status,t.chat_id,t.message_thread_id
  FROM posting_deliveries d JOIN posting_topics t ON t.topic_id=d.posting_topic_id
  WHERE d.source_type='announcement' AND d.source_id=$1 AND d.owner_user_id=$2 ORDER BY d.delivery_id`,[String(id),owner]);
 if(!rows.rows.length)return defer("blocked");
 const expected=recruitmentViewRows(token,username);
 const plan:{id:number;chatId:number;threadId:number;messageId:number;topicId:number}[]=[];
 try{
  for(const d of rows.rows){
   if(d.status!=="sent"||priorUsername(d.inline_buttons,token)===undefined)throw Error("RECRUITMENT_CONTACT_RECEIPT_INVALID");
   const topic=await getVerifiedTopic(Number(d.posting_topic_id),"announcement");
   const item={id:Number(d.delivery_id),chatId:Number(d.chat_id),threadId:Number(d.message_thread_id),messageId:Number(d.telegram_message_id),topicId:topic.id};
   if(!valid(item.id)||!valid(item.messageId)||item.chatId!==topic.chatId||item.threadId!==topic.threadId)throw Error("RECRUITMENT_CONTACT_TARGET_INVALID");
   if(!sameTransportButtons(d.inline_buttons,expected))plan.push(item);
  }
 }catch{return defer("blocked");}
 if(!plan.length){
  const noChange=await pool.query("UPDATE announcement_posts SET contact_desired_username=$5,contact_refresh_state='current',contact_refresh_at=NOW() WHERE announcement_id=$1 AND owner_user_id=$2 AND revision=$3 AND contact_refresh_at=$4::timestamptz AND status='published' AND contact_refresh_state='pending' RETURNING announcement_id",[...key,username]);
  return noChange.rows.length===1?"current":"pending";
 }
 const claim=await pool.query("UPDATE announcement_posts SET status='publishing',contact_refresh_state='attempted',contact_desired_username=$5,contact_refresh_at=NOW() WHERE announcement_id=$1 AND owner_user_id=$2 AND revision=$3 AND contact_refresh_at=$4::timestamptz AND status='published' AND contact_refresh_state='pending' RETURNING announcement_id",[...key,username]);
 if(claim.rows.length!==1)return "pending";
 try{
  for(const item of plan){
   await editConfirmedKeyboard(telegram,item,item.messageId,expected);
   const ack=await pool.query(`UPDATE posting_deliveries SET inline_buttons=$5::jsonb,updated_at=NOW()
     WHERE delivery_id=$1 AND posting_topic_id=$2 AND telegram_message_id=$3 AND owner_user_id=$4 AND source_type='announcement' AND source_id=$6::text AND status='sent'
     AND EXISTS(SELECT 1 FROM announcement_posts WHERE announcement_id=$6::bigint AND owner_user_id=$4 AND revision=$7 AND status='publishing' AND contact_refresh_state='attempted')
     RETURNING delivery_id`,[item.id,item.topicId,item.messageId,owner,JSON.stringify(expected),String(id),rev]);
   if(ack.rows.length!==1)throw Error("RECRUITMENT_CONTACT_ACK_STALE");
  }
  const done=await pool.query(`UPDATE announcement_posts SET status='published',contact_refresh_state=CASE WHEN contact_desired_username IS NOT DISTINCT FROM $4::text THEN 'current' ELSE 'pending' END,contact_refresh_at=NOW()
   WHERE announcement_id=$1 AND owner_user_id=$2 AND revision=$3 AND status='publishing' AND contact_refresh_state='attempted' RETURNING contact_refresh_state`,[id,owner,rev,username]);
  if(done.rows.length!==1)throw Error("RECRUITMENT_CONTACT_SOURCE_STALE");
  return done.rows[0].contact_refresh_state==="current"?"current":"pending";
 }catch{
  await pool.query("UPDATE announcement_posts SET status='sync_error',contact_refresh_state='uncertain',contact_refresh_at=NOW() WHERE announcement_id=$1 AND owner_user_id=$2 AND revision=$3 AND status='publishing' AND contact_refresh_state='attempted'",[id,owner,rev]);
  return "uncertain";
 }
}
