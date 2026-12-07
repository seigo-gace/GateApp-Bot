/** Owner identity metadata refresh on an existing, already published card.
 * The body, snapshot, media, revision and message ID are never changed. */
import type {Telegram} from "telegraf";
import {pool} from "../db/index.js";
import {getVerifiedTopic} from "./postingDelivery.js";
import {assertFeatureReleased} from "./publishService.js";
import {observeProfileUsername} from "./profileRepository.js";
import {profilePanelRows,VIEW_TOKEN_PATTERN} from "./profilePublicView.js";
import {backfillKeyboard} from "./profileKeyboardBackfill.js";
const positive=(n:number)=>Number.isSafeInteger(n)&&n>0;
function canonical(rows:unknown):string|null{
 if(!Array.isArray(rows)||rows.some(row=>!Array.isArray(row)))return null;
 return JSON.stringify(rows.map(row=>row.map((b:any)=>[b?.text,b?.url??null,b?.callback_data??null,b?.copy_text?.text??null,b?.style??null])));
}
export async function refreshNextProfileContact(telegram:Pick<Telegram,"getChat"|"editMessageReplyMarkup">):
 Promise<"current"|"pending"|"uncertain"|null>{
 const r=await pool.query(`
  SELECT pub.owner_user_id,pub.chat_id,pub.thread_id,pub.message_id,pub.synced_revision,t.topic_id,l.token
  FROM profile_publications pub JOIN profiles p ON p.owner_user_id=pub.owner_user_id AND p.status='published'
  JOIN posting_topics t ON t.chat_id=pub.chat_id AND t.message_thread_id=pub.thread_id AND t.purpose='profile'
   AND t.enabled=TRUE AND t.verified_at IS NOT NULL AND t.verified_by IS NOT NULL
  JOIN profile_view_links l ON l.owner_user_id=pub.owner_user_id AND l.profile_revision=pub.synced_revision
   AND l.topic_id=t.topic_id AND l.enabled=TRUE
  WHERE pub.status='published' AND pub.contact_refresh_state='pending' AND pub.public_snapshot IS NOT NULL
   AND pub.message_id IS NOT NULL ORDER BY pub.contact_refresh_at,pub.owner_user_id,pub.chat_id LIMIT 1`);
 if(r.rows.length!==1)return null;
 const x=r.rows[0],owner=Number(x.owner_user_id),chat=Number(x.chat_id),thread=Number(x.thread_id),
  message=Number(x.message_id),revision=Number(x.synced_revision),topicId=Number(x.topic_id),token=String(x.token);
 if(![owner,thread,message,revision,topicId].every(positive)||!Number.isSafeInteger(chat)||chat>=0||!VIEW_TOKEN_PATTERN.test(token))
  throw Error("PROFILE_CONTACT_TARGET_INVALID");
 const key=[owner,chat,thread,message,revision];
 // Gate and verified destination precede any remote mutation. Unknown owner
 // read is not username deletion. Rotate pending work to avoid starvation.
 let username:string|null;
 try{
  await assertFeatureReleased("profile");
  const topic=await getVerifiedTopic(topicId,"profile");
  if(topic.chatId!==chat||topic.threadId!==thread)throw Error("PROFILE_CONTACT_TOPIC_CHANGED");
  const identity=await telegram.getChat(owner);
  if(Number(identity.id)!==owner||identity.type!=="private")throw Error("PROFILE_CONTACT_OWNER_MISMATCH");
  const u="username" in identity?identity.username:null;
  if(u!=null&&(typeof u!=="string"||!(/^[A-Za-z0-9_]{5,32}$/).test(u)))throw Error("PROFILE_CONTACT_USERNAME_INVALID");
  username=u??null;
  await observeProfileUsername(owner,username);
 }catch{
  await pool.query("UPDATE profile_publications SET contact_refresh_at=NOW() WHERE owner_user_id=$1 AND chat_id=$2 AND thread_id=$3 AND message_id=$4 AND synced_revision=$5 AND status='published' AND contact_refresh_state='pending'",key);
  return "pending";
 }
 // Share the source publication's state claim with normal edit/unpublish.
 const claim=await pool.query(`
  UPDATE profile_publications pub SET status='sync_error',contact_refresh_state='attempted',contact_refresh_at=NOW(),
   last_error='PROFILE_CONTACT_REFRESH_OUTCOME_UNKNOWN'
  WHERE pub.owner_user_id=$1 AND pub.chat_id=$2 AND pub.thread_id=$3 AND pub.message_id=$4 AND pub.synced_revision=$5
   AND pub.status='published' AND pub.contact_refresh_state='pending'
   AND EXISTS(SELECT 1 FROM profiles p WHERE p.owner_user_id=$1 AND p.status='published' AND p.username IS NOT DISTINCT FROM $6::text)
   AND EXISTS(SELECT 1 FROM profile_view_links l WHERE l.owner_user_id=$1 AND l.profile_revision=$5 AND l.topic_id=$7 AND l.token=$8 AND l.enabled=TRUE)
  RETURNING owner_user_id`,[...key,username,topicId,token]);
 if(claim.rows.length!==1)return "pending";
 const buttons=profilePanelRows(token,username);
 try{
  try{
   const ack=await telegram.editMessageReplyMarkup(chat,message,undefined,backfillKeyboard(token,username));
   if(!ack||typeof ack!=="object"||!("message_id" in ack)||Number(ack.message_id)!==message||
     !("chat" in ack)||Number(ack.chat.id)!==chat||!("reply_markup" in ack)||
     canonical(ack.reply_markup?.inline_keyboard)!==canonical(buttons))throw Error("PROFILE_CONTACT_RECEIPT_MISMATCH");
  }catch(e){
   const err=e as {response?:{error_code?:number;description?:string}};
   if(err?.response?.error_code!==400||!/message is not modified/i.test(err.response.description??""))throw e;
   // Telegram's definite no-op means the exact requested keyboard is present.
  }
  const c=await pool.connect();
  try{
   await c.query("BEGIN");
   const delivery=await c.query(`UPDATE posting_deliveries SET inline_buttons=$5::jsonb,updated_at=NOW()
    WHERE source_type='profile' AND source_id=$1::text AND owner_user_id=$1::bigint
      AND posting_topic_id=$2 AND telegram_message_id=$3 AND status='sent'
      AND EXISTS(SELECT 1 FROM profile_publications WHERE owner_user_id=$1::bigint AND chat_id=$4 AND message_id=$3 AND status='sync_error' AND contact_refresh_state='attempted')
    RETURNING delivery_id`,[String(owner),topicId,message,chat,JSON.stringify(buttons)]);
   if(delivery.rows.length>1)throw Error("PROFILE_CONTACT_DUPLICATE_RECEIPT");
   const done=await c.query(`UPDATE profile_publications pub SET status='published',last_error=NULL,contact_refresh_at=NOW(),
     contact_refresh_state=CASE WHEN EXISTS(SELECT 1 FROM profiles p WHERE p.owner_user_id=$1 AND p.username IS NOT DISTINCT FROM $6::text) THEN 'current' ELSE 'pending' END
    WHERE pub.owner_user_id=$1 AND pub.chat_id=$2 AND pub.thread_id=$3 AND pub.message_id=$4 AND pub.synced_revision=$5
     AND pub.status='sync_error' AND pub.contact_refresh_state='attempted' AND pub.last_error='PROFILE_CONTACT_REFRESH_OUTCOME_UNKNOWN'
    RETURNING contact_refresh_state`,[...key,username]);
   if(done.rows.length!==1)throw Error("PROFILE_CONTACT_ACK_STALE");
   await c.query("COMMIT");
   return done.rows[0].contact_refresh_state==="current"?"current":"pending";
  }catch(e){await c.query("ROLLBACK");throw e;}finally{c.release();}
 }catch{
  await pool.query(`UPDATE profile_publications SET contact_refresh_state='uncertain',contact_refresh_at=NOW()
   WHERE owner_user_id=$1 AND chat_id=$2 AND thread_id=$3 AND message_id=$4 AND synced_revision=$5
    AND status='sync_error' AND contact_refresh_state='attempted'`,key);
  return "uncertain";
 }
}
