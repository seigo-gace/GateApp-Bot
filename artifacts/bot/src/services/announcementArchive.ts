/** History-preserving terminal Announcement/Recruitment cleanup.
 * Keep original Telegram messages (do not call deleteMessage); remove their
 * live action buttons, change the visible status, then allow DB disposal.
 * Explicitly requested post deletion uses a separate owner-authorized flow.
 */
import type {Telegram} from "telegraf";
import {pool} from "../db/index.js";
import {publicationAnchorKind,assertOriginalEditReceipt,telegramEditAlreadyMatches} from "./telegramDispatcher.js";
export type AnnouncementArchiveState="closed"|"cancelled"|"finished"|"expired";
export function archiveAnnouncementText(original:string,kind:string,state:AnnouncementArchiveState):string{
 if(!original.trim()||original.length>3700)throw new Error("ARCHIVE_BODY_INVALID");
 const label=state==="cancelled"?"🚫 中止":kind==="recruitment"?"✅ 募集終了":"📌 掲載終了";
 const base=original.replace(/^状態：[^\r\n]*$/mu,"").trimEnd();
 const text=base+"\n状態："+label;
 if(text.length>4096)throw new Error("ARCHIVE_BODY_TOO_LONG");
 return text;
}
/** Never guess whether a historical publication was text or media-caption.
 * The source attachment list and recorded delivery IDs must agree with
 * the same transport rule used by the publisher. */
export function confirmedArchiveAnchor(text:string,conditions:unknown,anchorId:number,ids:unknown):"caption"|"text"|null{
 const media=conditions&&typeof conditions==="object"?(conditions as Record<string,unknown>).media:undefined;
 if(!Array.isArray(media)||media.length>5||!media.every(x=>x&&typeof x==="object"&&["photo","video","sticker"].includes(x.kind)))return null;
 const anchor=publicationAnchorKind(text,media);
 const expected=anchor==="caption"?1:1+media.length;
 if(ids===null||ids===undefined)return media.length===0&&expected===1?"text":null;
 if(!Array.isArray(ids)||ids.length!==expected||ids[0]!==anchorId||
   ids.some(x=>typeof x!=="number"||!Number.isSafeInteger(x)||x<=0)||new Set(ids).size!==ids.length)return null;
 return anchor;
}
export async function archiveNextTerminalAnnouncement(telegram:Telegram):Promise<{
 deliveryId:number;status:"archived"|"needs_reconcile";
}|null>{
 if(process.env.GAYBBS_ANNOUNCEMENT_ARCHIVE_ENABLED!=="enabled")
  throw new Error("ANNOUNCEMENT_ARCHIVE_NOT_RELEASED");
 const gate=await pool.query(
  `SELECT 1 FROM gaybbs_feature_release_gates
     WHERE feature='announcement' AND enabled=TRUE
       AND length(source_commit)=40
       AND length(trim(ci_evidence))>0
       AND length(trim(gserver_runtime_evidence))>0
       AND length(trim(telegram_e2e_evidence))>0`);
 if(gate.rows.length!==1)throw new Error("ANNOUNCEMENT_ARCHIVE_GATE_UNVERIFIED");
 const client=await pool.connect();
 let job:null|{id:number;chatId:number;messageId:number;text:string;
  kind:string;state:AnnouncementArchiveState;anchor:"caption"|"text"}=null;
 try{
  await client.query("BEGIN");
  const result=await client.query(
   `SELECT d.delivery_id,t.chat_id,d.telegram_message_id,d.rendered_text,a.kind,
           a.status,a.expires_at,a.conditions,d.telegram_message_ids
      FROM posting_deliveries d
      JOIN posting_topics t ON t.topic_id=d.posting_topic_id
      JOIN announcement_posts a ON a.announcement_id::text=d.source_id AND a.owner_user_id=d.owner_user_id
     WHERE d.source_type='announcement' AND d.status='sent'
       AND d.telegram_message_id IS NOT NULL AND t.enabled=TRUE
       AND t.verified_at IS NOT NULL AND t.verified_by IS NOT NULL
       AND a.room_id IS NULL AND a.expiry_action='close'
       -- Recruitment has no Master-approved automatic close/expiry policy.
       AND a.kind <> 'recruitment'
       AND (a.status IN ('closed','cancelled','finished')
         OR (a.status IN ('published','filled') AND a.expires_at IS NOT NULL AND a.expires_at<=NOW()))
     ORDER BY d.delivery_id LIMIT 1 FOR UPDATE OF d SKIP LOCKED`);
  if(!result.rows.length){await client.query("COMMIT");return null;}
  const row=result.rows[0];
  const id=Number(row.delivery_id),chatId=Number(row.chat_id),
   messageId=Number(row.telegram_message_id);
  if(!Number.isSafeInteger(id)||id<=0||
     !Number.isSafeInteger(chatId)||chatId>=0||
     !Number.isSafeInteger(messageId)||messageId<=0)
   throw new Error("ANNOUNCEMENT_ARCHIVE_RECEIPT_INVALID");
  const anchor=typeof row.rendered_text==="string"?confirmedArchiveAnchor(row.rendered_text,row.conditions,messageId,row.telegram_message_ids):null;
  if(anchor===null){
   await client.query(
    "UPDATE posting_deliveries SET status='needs_reconcile',updated_at=NOW() WHERE delivery_id=$1 AND status='sent'",
    [id]);
   await client.query("COMMIT");
   return {deliveryId:id,status:"needs_reconcile"};
  }
  job={id,chatId,messageId,text:String(row.rendered_text),kind:String(row.kind),anchor,
   state:row.status==="cancelled"?"cancelled":
    row.status==="closed"?"closed":row.status==="finished"?"finished":"expired"};
  await client.query(
   `UPDATE posting_deliveries SET status='needs_reconcile',updated_at=NOW()
    WHERE delivery_id=$1 AND status='sent'`,[id]);
  await client.query("COMMIT");
 }catch(e){await client.query("ROLLBACK");throw e;}
 finally{client.release();}
 if(!job)return null;
 try{
  const text=archiveAnnouncementText(job.text,job.kind,job.state);
  const extra={parse_mode:"HTML" as const,reply_markup:{inline_keyboard:[]}};
  // Never truncate the original body or republish a media post to fit.
  if(job.anchor==="caption"&&text.length>1024)throw Error("ARCHIVE_CAPTION_TOO_LONG");
  try{
   const ack=job.anchor==="caption"?
    await telegram.editMessageCaption(job.chatId,job.messageId,undefined,text,extra):
    await telegram.editMessageText(job.chatId,job.messageId,undefined,text,extra);
   assertOriginalEditReceipt(ack,job.chatId,job.messageId);
  }catch(e){
   if(!telegramEditAlreadyMatches(e))throw e;
  }
  const ack=await pool.query(
   `UPDATE posting_deliveries SET status='archived',inline_buttons=NULL,
      updated_at=NOW() WHERE delivery_id=$1 AND status='needs_reconcile'
    RETURNING delivery_id`,[job.id]);
  if(ack.rows.length!==1)throw new Error("ARCHIVE_ACK_UNCERTAIN");
  return {deliveryId:job.id,status:"archived"};
 }catch{
  // Telegram may have accepted the edit. Keep message ID for reconciliation;
  // never send duplicates or erase the last handle.
  return {deliveryId:job.id,status:"needs_reconcile"};
 }
}
