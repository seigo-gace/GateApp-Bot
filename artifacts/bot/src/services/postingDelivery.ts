import { pool } from "../db/index.js";
import type {TransportButton} from "./telegramDispatcher.js";
import { assertVerifiedTopic, type PostPurpose, type VerifiedTopic } from "./topicRouting.js";

function fromRow(r:Record<string,unknown>):VerifiedTopic {
 return {
   id:Number(r.topic_id), board:r.board_key as VerifiedTopic["board"],
   purpose:r.purpose as PostPurpose, chatId:Number(r.chat_id),
   threadId:Number(r.message_thread_id), title:String(r.title),
   verifiedAt:new Date(String(r.verified_at)), enabled:r.enabled===true,
 };
}
export async function listVerifiedTopics(purpose:PostPurpose):Promise<VerifiedTopic[]> {
 const r=await pool.query(
  "SELECT * FROM posting_topics WHERE purpose=$1 AND enabled=TRUE AND verified_at IS NOT NULL AND verified_by IS NOT NULL ORDER BY board_key,title,topic_id",
  [purpose]
 );
 return r.rows.map(row=>{const t=fromRow(row);return assertVerifiedTopic(t,t.board,purpose);});
}
export async function getVerifiedTopic(id:number,purpose:PostPurpose):Promise<VerifiedTopic> {
 if(!Number.isSafeInteger(id)||id<=0)throw new Error("TOPIC_NOT_VERIFIED");
 const r=await pool.query(
  "SELECT * FROM posting_topics WHERE topic_id=$1 AND purpose=$2 AND enabled=TRUE AND verified_at IS NOT NULL AND verified_by IS NOT NULL",
  [id,purpose]
 );
 if(r.rows.length!==1)throw new Error("TOPIC_NOT_VERIFIED");
 const t=fromRow(r.rows[0]);
 return assertVerifiedTopic(t,t.board,purpose);
}
export type DeliveryState={id:number,status:string,messageId:number|null};
export async function claimDelivery(
 sourceType:PostPurpose,sourceId:string,ownerId:number,revision:number,topicId:number,
 buttons:readonly (readonly TransportButton[])[]=[]
):Promise<{claimed:boolean;delivery:DeliveryState}> {
 if(!Number.isSafeInteger(ownerId)||ownerId<=0||!Number.isSafeInteger(revision)||revision<=0)
   throw new Error("DELIVERY_INVALID");
 const op=`${sourceType}:${sourceId}:${revision}:${topicId}`;
 const cx=await pool.connect();
 try{
  await cx.query("BEGIN");
  if(sourceType==="profile"){
   // Serialize first-publication claims across revisions of this owner/topic.
   // A previous ambiguous or sent-but-unrecorded delivery cannot become a new
   // publication merely because the user saved a newer profile revision.
   await cx.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))",["profile:"+ownerId+":"+topicId]);
   const prior=await cx.query(
    "SELECT 1 FROM posting_deliveries WHERE source_type='profile' AND owner_user_id=$1 AND posting_topic_id=$2 AND operation_key<>$3 AND status IN ('sending','sent','needs_reconcile') LIMIT 1",
    [ownerId,topicId,op]);
   if(prior.rows.length)throw Error("PROFILE_PUBLICATION_NEEDS_RECONCILE");
  }
  const existing=await cx.query(
   "INSERT INTO posting_deliveries (source_type,source_id,owner_user_id,source_revision,posting_topic_id,operation_key,status,inline_buttons) VALUES ($1,$2,$3,$4,$5,$6,'pending',$7::jsonb) ON CONFLICT (operation_key) DO NOTHING RETURNING delivery_id,status,telegram_message_id",
   [sourceType,sourceId,ownerId,revision,topicId,op,JSON.stringify(buttons)]
  );
  let claimed=false;
  const claimedRow=await cx.query(
   "UPDATE posting_deliveries SET status='sending',updated_at=NOW() WHERE operation_key=$1 AND status='pending' AND owner_user_id=$2 RETURNING delivery_id,status,telegram_message_id",
   [op,ownerId]
  );
  if(claimedRow.rows.length===1)claimed=true;
  const row=claimedRow.rows[0]??(await cx.query(
   "SELECT delivery_id,status,telegram_message_id FROM posting_deliveries WHERE operation_key=$1 AND owner_user_id=$2",
   [op,ownerId])).rows[0];
  if(!row)throw new Error("DELIVERY_OWNER_MISMATCH");
  await cx.query("COMMIT");
  return {claimed,delivery:{id:Number(row.delivery_id),status:row.status,
   messageId:row.telegram_message_id===null?null:Number(row.telegram_message_id)}};
 }catch(e){await cx.query("ROLLBACK");throw e;}finally{cx.release();}
}
/** Append exact Telegram receipts immediately after each acknowledged send.
 * Partial/unknown deliveries retain the already known IDs, never guess siblings. */
export async function recordDeliveryMessages(id:number,ids:readonly number[]):Promise<void>{
 if(!Number.isSafeInteger(id)||id<=0||!ids.length||ids.some(n=>!Number.isSafeInteger(n)||n<=0)||new Set(ids).size!==ids.length)
  throw Error("DELIVERY_MESSAGE_RECEIPT_INVALID");
 const r=await pool.query(`UPDATE posting_deliveries
  SET telegram_message_ids=COALESCE(telegram_message_ids,'[]'::jsonb)||$2::jsonb,updated_at=NOW()
  WHERE delivery_id=$1 AND status='sending'
    AND NOT EXISTS(SELECT 1 FROM jsonb_array_elements(COALESCE(telegram_message_ids,'[]'::jsonb)) AS old(value)
      WHERE old.value IN (SELECT value FROM jsonb_array_elements($2::jsonb)))
  RETURNING delivery_id`,[id,JSON.stringify(ids)]);
 if(r.rows.length!==1)throw Error("DELIVERY_MESSAGE_RECEIPT_STALE");
}
export async function acknowledgeDelivery(id:number,messageId:number,renderedText:string):Promise<void>{
 if(!renderedText.trim()||renderedText.length>4096)throw new Error("MESSAGE_TEXT_INVALID");
 if(!Number.isSafeInteger(messageId)||messageId<=0)throw new Error("MESSAGE_ID_INVALID");
 const cx=await pool.connect();
 try{
  await cx.query("BEGIN");
  const update=await cx.query(
   "UPDATE posting_deliveries SET status='sent',telegram_message_id=$2,rendered_text=$3,updated_at=NOW() WHERE delivery_id=$1 AND status='sending' RETURNING delivery_id",
   [id,messageId,renderedText]
  );
  if(update.rows.length!==1)throw new Error("DELIVERY_STALE");
  // MPB owns delivery only. Source-specific profile/ROOM/announcement state
  // must be updated by their owning module after the delivery receipt.
  await cx.query("COMMIT");
 }catch(e){await cx.query("ROLLBACK");throw e;}finally{cx.release();}
}
export async function markDeliveryUnknown(id:number):Promise<void>{
 await pool.query(
  "UPDATE posting_deliveries SET status='needs_reconcile',updated_at=NOW() WHERE delivery_id=$1 AND status='sending'",[id]
 );
}
