/** Owner-authorized deletion of standalone notice Topic publications.
 * Never guesses old media IDs or repeats a mutation with unknown outcome. */
import type {Telegram} from "telegraf";
import {pool} from "../db/index.js";
import {createTelegramDispatcher} from "./telegramDispatcher.js";
import {BOARD_GROUP_CHAT_IDS,type BoardKey} from "./topicRouting.js";
type Receipt={delivery_id:unknown;board_key:string;purpose:string;chat_id:unknown;message_thread_id:unknown;
 telegram_message_id:unknown;telegram_message_ids:unknown;status:string;rendered_text:unknown;owner_delete_kind?:unknown;owner_delete_expected_count?:unknown};
const valid=(n:number)=>Number.isSafeInteger(n)&&n>0;
export function noticeDeletionIds(row:Receipt,conditions:unknown):number[]{
 const board=row.board_key as BoardKey;
 if(!Object.prototype.hasOwnProperty.call(BOARD_GROUP_CHAT_IDS,board)||
  BOARD_GROUP_CHAT_IDS[board]!==Number(row.chat_id)||row.purpose!=="announcement"||
  !valid(Number(row.message_thread_id))||!valid(Number(row.telegram_message_id)))
  throw Error("NOTICE_DELETE_TARGET_INVALID");
 const anchor=Number(row.telegram_message_id),ids=row.telegram_message_ids;
 const media=conditions&&typeof conditions==="object"?(conditions as Record<string,unknown>).media:undefined;
 let expected:number;
 if(row.owner_delete_kind==="notice"){
  expected=Number(row.owner_delete_expected_count);
  if(!Number.isSafeInteger(expected)||expected<1)throw Error("NOTICE_DELETE_MEDIA_RECEIPTS_UNKNOWN");
 }else{
 if(!Array.isArray(media)||media.length>5||!media.every(x=>x&&["photo","video","sticker"].includes(x.kind)))
  throw Error("NOTICE_DELETE_MEDIA_RECEIPTS_UNKNOWN");
 if(!media.length)expected=1;
 else if(media.length>1||media[0].kind==="sticker")expected=1+media.length;
 else if(row.status==="sent"&&typeof row.rendered_text==="string")expected=row.rendered_text.length<=1024?1:2;
 else if(Array.isArray(ids))expected=ids.length;
 else throw Error("NOTICE_DELETE_MEDIA_RECEIPTS_UNKNOWN");
 }
 if(expected<1||expected>6)throw Error("NOTICE_DELETE_MEDIA_RECEIPTS_UNKNOWN");
 if(ids===null||ids===undefined){
  if(expected!==1)throw Error("NOTICE_DELETE_MEDIA_RECEIPTS_UNKNOWN");
  return [anchor];
 }
 if(!Array.isArray(ids)||ids.length!==expected||ids[0]!==anchor||
   ids.some(x=>typeof x!=="number"||!valid(x))||new Set(ids).size!==ids.length)
  throw Error("NOTICE_DELETE_MEDIA_RECEIPTS_UNKNOWN");
 return ids as number[];
}
export async function noticeDeletionAvailable(owner:number,id:number):Promise<boolean>{
 if(!valid(owner)||!valid(id))return false;
 const r=await pool.query("SELECT 1 FROM posting_deliveries d LEFT JOIN announcement_posts a ON a.announcement_id::text=d.source_id AND a.owner_user_id=d.owner_user_id "+
  "WHERE d.source_type='announcement' AND d.source_id=$1 AND d.owner_user_id=$2 AND "+
  "((a.room_id IS NULL AND a.kind IN ('announcement','preview') AND a.status IN ('published','closed','cancelled','finished','filled')) "+
  "OR (a.announcement_id IS NULL AND d.owner_delete_kind='notice' AND d.status='archived')) "+
  "AND d.status IN ('sent','archived') AND d.telegram_message_id IS NOT NULL LIMIT 1",
  [String(id),owner]);
 return r.rows.length===1;
}
export async function deletePublishedNotice(telegram:Telegram,owner:number,id:number):Promise<void>{
 if(!valid(owner)||!valid(id))throw Error("NOTICE_DELETE_OWNER_INVALID");
 const c=await pool.connect();
 let plan:{row:Receipt;ids:number[]}[]=[];
 let hasSource=false;
 try{
  await c.query("BEGIN");
  const source=await c.query("SELECT status,conditions,room_id,kind FROM announcement_posts WHERE announcement_id=$1 AND owner_user_id=$2 FOR UPDATE",[id,owner]);
  const a=source.rows[0];
  hasSource=source.rows.length===1;
  if(hasSource&&(a.room_id!==null||!["announcement","preview"].includes(a.kind)||
   !["published","closed","cancelled","finished","filled"].includes(a.status)))throw Error("NOTICE_DELETE_STALE");
  const r=await c.query("SELECT d.*,t.board_key,t.purpose,t.chat_id,t.message_thread_id FROM posting_deliveries d "+
   "JOIN posting_topics t ON t.topic_id=d.posting_topic_id WHERE d.source_type='announcement' AND d.source_id=$1 AND d.owner_user_id=$2 "+
   "ORDER BY d.delivery_id FOR UPDATE OF d",[String(id),owner]);
  if(!r.rows.length||r.rows.some(row=>!["sent","archived","deleted"].includes(row.status)))throw Error("NOTICE_DELETE_RECEIPT_STALE");
  if(!hasSource&&r.rows.some(row=>row.owner_delete_kind!=="notice"||!["archived","deleted"].includes(row.status)))throw Error("NOTICE_DELETE_STALE");
  plan=r.rows.filter(row=>row.status!=="deleted").map(row=>({row,ids:noticeDeletionIds(row,a?.conditions)}));
  if(!plan.length)throw Error("NOTICE_DELETE_ALREADY_DONE");
  if(hasSource)await c.query("UPDATE announcement_posts SET status='needs_reconcile',accept_applications=FALSE,updated_at=NOW() WHERE announcement_id=$1 AND owner_user_id=$2",[id,owner]);
  for(const {row} of plan){
   const claim=await c.query("UPDATE posting_deliveries SET status='needs_reconcile',updated_at=NOW() "+
     "WHERE delivery_id=$1 AND owner_user_id=$2 AND status IN ('sent','archived') RETURNING delivery_id",[row.delivery_id,owner]);
   if(claim.rows.length!==1)throw Error("NOTICE_DELETE_CLAIM_STALE");
  }
  await c.query("COMMIT");
 }catch(e){await c.query("ROLLBACK");throw e;}finally{c.release();}
 const dispatcher=createTelegramDispatcher(telegram);
 for(const {row,ids} of plan){
  // Remove auxiliary media first; the anchor is removed last.
  for(const messageId of [...ids].reverse()){
   await dispatcher.cancel({chatId:Number(row.chat_id),threadId:Number(row.message_thread_id)},messageId);
   const ack=await pool.query("UPDATE posting_deliveries SET telegram_deleted_message_ids=COALESCE(telegram_deleted_message_ids,'[]'::jsonb)||$3::jsonb,updated_at=NOW() "+
      "WHERE delivery_id=$1 AND owner_user_id=$2 AND status='needs_reconcile' RETURNING delivery_id",[row.delivery_id,owner,JSON.stringify([messageId])]);
   if(ack.rows.length!==1)throw Error("NOTICE_DELETE_ACK_UNKNOWN");
  }
  const done=await pool.query("UPDATE posting_deliveries SET status='deleted',updated_at=NOW() "+
   "WHERE delivery_id=$1 AND owner_user_id=$2 AND status='needs_reconcile' RETURNING delivery_id",[row.delivery_id,owner]);
  if(done.rows.length!==1)throw Error("NOTICE_DELETE_ACK_UNKNOWN");
 }
 if(!hasSource)return;
 const done=await pool.query("UPDATE announcement_posts SET status='cancelled',accept_applications=FALSE,updated_at=NOW() "+
   "WHERE announcement_id=$1 AND owner_user_id=$2 AND status='needs_reconcile' RETURNING announcement_id",[id,owner]);
 if(done.rows.length!==1)throw Error("NOTICE_DELETE_SOURCE_UNKNOWN");
}
