/** Edit a confirmed standalone notice, never create a second publication.
 * The existing source, receipt, application link and media IDs remain authoritative.
 */
import type {Telegram} from "telegraf";
import {pool} from "../db/index.js";
import {getVerifiedTopic} from "./postingDelivery.js";
import {assertFeatureReleased} from "./publishService.js";
import {noticeDeletionIds} from "./noticePublishedDeletion.js";
import {noticeCard,noticeParts,noticeText,noticeJoin,noticeMedia,noticeUrlButton,validateNotice,type NoticeDraft} from "./noticeEditor.js";
import {createTelegramDispatcher,publicationAnchorKind,sameTransportButtons,type TransportButton} from "./telegramDispatcher.js";
import {publicNavigationButton,startlessPayload} from "./startlessNavigation.js";
import {applicationTokenHash} from "./applicationLinks.js";
import {adaptiveChoiceRows} from "./inlineSelection.js";
import {BOARD_TITLES} from "./topicRouting.js";

export async function loadPublishedNotice(owner:number,id:number){
 if(![owner,id].every(n=>Number.isSafeInteger(n)&&n>0))throw Error("NOTICE_EDIT_OWNER_INVALID");
 const q=await pool.query(`SELECT a.revision,a.kind,a.text,a.event_at,a.deadline_at,a.conditions,a.accept_applications,
 d.*,t.board_key,t.purpose,t.chat_id,t.message_thread_id
 FROM announcement_posts a JOIN posting_deliveries d ON d.source_type='announcement'
 AND d.source_id=a.announcement_id::text AND d.owner_user_id=a.owner_user_id
 JOIN posting_topics t ON t.topic_id=d.posting_topic_id
 WHERE a.announcement_id=$1 AND a.owner_user_id=$2 AND a.room_id IS NULL
 AND a.kind IN ('announcement','preview') AND a.status='published' AND d.status='sent'`,[id,owner]);
 if(q.rows.length!==1)throw Error("NOTICE_EDIT_RECEIPT_UNVERIFIED");
 const r=q.rows[0];
 const ids=noticeDeletionIds(r,r.conditions);
 const topic=await getVerifiedTopic(Number(r.posting_topic_id),"announcement");
 if(topic.chatId!==Number(r.chat_id)||topic.threadId!==Number(r.message_thread_id))
  throw Error("NOTICE_EDIT_TOPIC_CHANGED");
 const data:NoticeDraft={kind:r.kind,text:r.text,
  ...(typeof r.conditions.title==="string"&&typeof r.conditions.body==="string"?{title:r.conditions.title,body:r.conditions.body}:{}),
  participation:r.conditions.participation,
  media:r.conditions.media,linkLabel:r.conditions.linkLabel??null,linkUrl:r.conditions.linkUrl??null,
  eventAt:r.event_at?new Date(r.event_at).toISOString():null,deadlineAt:r.deadline_at?new Date(r.deadline_at).toISOString():null,
  topicId:topic.id,destinationLabel:BOARD_TITLES[topic.board]+" / "+topic.title};
 return {revision:Number(r.revision),data,topic,ids,row:r};
}
export async function noticeEditAvailable(owner:number,id:number):Promise<boolean>{
 try{await loadPublishedNotice(owner,id);return true;}catch{return false;}
}
/** Reuse the exact existing application token from the sent receipt. */
async function existingEntry(owner:number,id:number,rows:unknown):Promise<string>{
 if(!Array.isArray(rows)||rows.some(r=>!Array.isArray(r)))throw Error("NOTICE_EDIT_BUTTON_RECEIPT_INVALID");
 const tokens=new Set<string>();
 for(const button of rows.flat()){
  if(!button||typeof button!=="object")continue;
  if(!["✉️ 質問する","✅ 参加する","📝 応募する"].includes(button.text))continue;
  const payload=typeof button.url==="string"?startlessPayload(button.url):
   typeof button.callback_data==="string"&&button.callback_data.startsWith("gdm:")?button.callback_data.slice(4):null;
  if(payload&&/^a_[A-Za-z0-9_-]{32}$/.test(payload))tokens.add(payload);
 }
 if(tokens.size!==1)throw Error("NOTICE_EDIT_ENTRY_UNVERIFIED");
 const token=[...tokens][0]!;
 const r=await pool.query("SELECT 1 FROM announcement_application_entries e JOIN announcement_posts a ON a.announcement_id=e.announcement_id WHERE e.token_hash=$1 AND e.announcement_id=$2 AND a.owner_user_id=$3 AND e.enabled=TRUE AND e.expires_at>NOW()",
 [applicationTokenHash(token.slice(2)),id,owner]);
 if(r.rows.length!==1)throw Error("NOTICE_EDIT_ENTRY_UNVERIFIED");
 return "https://t.me/GayBBS_bot?start="+token;
}
export async function applyPublishedNoticeEdit(telegram:Telegram,owner:number,id:number,expected:number,data:NoticeDraft){
 const p=await loadPublishedNotice(owner,id);
 if(p.revision!==expected)throw Error("NOTICE_EDIT_STALE");
 if(data.kind!==p.data.kind||Number(data.topicId)!==p.topic.id)throw Error("NOTICE_EDIT_TARGET_CHANGED");
 validateNotice(data,owner);
 const text=noticeCard(data,owner),oldText=String(p.row.rendered_text);
 if(text.length>4096)throw Error("NOTICE_EDIT_TEXT_LIMIT");
 // Preserve every confirmed message ID. Bot API supports photo/video
 // replacement and text -> media, but not removing a caption's media or
 // editing native stickers. Unsupported topology changes never send/delete.
 const oldMedia=noticeMedia(p.data),newMedia=noticeMedia(data);
 const anchor=publicationAnchorKind(oldText,oldMedia),nextAnchor=publicationAnchorKind(text,newMedia);
 const addToText=anchor==="text"&&oldMedia.length===0&&nextAnchor==="caption"&&newMedia.length===1;
 if(!addToText&&oldMedia.length!==newMedia.length)throw Error("NOTICE_EDIT_MEDIA_CHANGE_UNSUPPORTED");
 if(!addToText&&anchor!==nextAnchor)throw Error("NOTICE_EDIT_ANCHOR_CHANGE_UNSUPPORTED");
 const mediaEdits:{index:number;messageId:number;kind:"photo"|"video";fileId:string;fileUniqueId:string}[]=[];
 for(const [index,m] of newMedia.entries()){
  const previous=oldMedia[index];
  if(previous?.kind===m.kind&&previous.fileId===m.fileId)continue;
  if(m.kind==="sticker"||previous?.kind==="sticker")throw Error("NOTICE_EDIT_MEDIA_CHANGE_UNSUPPORTED");
  const messageId=p.ids[addToText||anchor==="caption"?0:index+1];
  if(!messageId)throw Error("NOTICE_EDIT_RECEIPT_STALE");
  mediaEdits.push({index,messageId,kind:m.kind,fileId:m.fileId,fileUniqueId:""});
 }
 await assertFeatureReleased("announcement");
 const entry=await existingEntry(owner,id,p.row.inline_buttons);
 const join=noticeJoin(data),oldJoin=noticeJoin(p.data);
 const actions:TransportButton[]=[];
 if(join==="public")actions.push({text:"✅ 参加する",url:entry});
 else if(join==="approved_only")actions.push({text:"📝 応募する",url:entry});
 actions.push({text:"✉️ 質問する",url:entry});
 const link=noticeUrlButton(data);if(link)actions.push(link);
 const buttons=adaptiveChoiceRows(actions).map(row=>row.map(publicNavigationButton));
 const oldButtons=(p.row.inline_buttons as TransportButton[][]).map(row=>row.map(publicNavigationButton));
 // All desired files are resolved before the first public effect.
 for(const change of mediaEdits){
  const file=await telegram.getFile(change.fileId);
  if(typeof file.file_unique_id!=="string"||!file.file_unique_id)throw Error("NOTICE_EDIT_MEDIA_FILE_UNVERIFIED");
  change.fileUniqueId=file.file_unique_id;
 }
 const claim=await pool.query("UPDATE announcement_posts SET status='publishing',updated_at=NOW() WHERE announcement_id=$1 AND owner_user_id=$2 AND revision=$3 AND status='published' RETURNING announcement_id",[id,owner,expected]);
 if(claim.rows.length!==1)throw Error("NOTICE_EDIT_CONFLICT");
 let attempted=false;
 try{
  // The published receipt and source are checked again after the source claim.
  const check=await pool.query("SELECT 1 FROM posting_deliveries WHERE delivery_id=$1 AND owner_user_id=$2 AND status='sent' AND telegram_message_id=$3",[p.row.delivery_id,owner,p.ids[0]]);
  if(check.rows.length!==1)throw Error("NOTICE_EDIT_RECEIPT_STALE");
  const transport=createTelegramDispatcher(telegram),target={chatId:p.topic.chatId,threadId:p.topic.threadId};
  const message={text,parseMode:"HTML" as const,buttons,expectedPlainText:noticeCard(data,owner,false)};
  const anchorEdit=mediaEdits.find(change=>change.messageId===p.ids[0]);
  // Auxiliary album slots retain their exact IDs and captionless layout.
  for(const change of mediaEdits.filter(change=>change.messageId!==p.ids[0])){
   attempted=true;
   await transport.reviseMedia(target,change.messageId,change,{text:"",expectedPlainText:"",buttons:[]});
  }
  if(anchorEdit){
   attempted=true;
   await transport.reviseMedia(target,anchorEdit.messageId,anchorEdit,message);
  }else if(text!==oldText||!sameTransportButtons(oldButtons,buttons)){
   attempted=true;
   if(anchor==="caption")await transport.reviseCaption(target,p.ids[0]!,message);
   else await transport.revise(target,p.ids[0]!,message);
  }
  const c=await pool.connect();
  try{
   await c.query("BEGIN");
   const conditions={...p.row.conditions,...noticeParts(data),participation:join,deadlineAt:data.deadlineAt??null,
    linkLabel:data.linkLabel??null,linkUrl:data.linkUrl??null,media:noticeMedia(data)};
   const accept=join!=="none"&&(oldJoin==="none"||p.row.accept_applications===true);
   const done=await c.query("UPDATE announcement_posts SET text=$4,event_at=$5,deadline_at=$6,conditions=$7::jsonb,accept_applications=$8,revision=revision+1,status='published',updated_at=NOW() WHERE announcement_id=$1 AND owner_user_id=$2 AND revision=$3 AND status='publishing' RETURNING revision",
    [id,owner,expected,noticeText(data),data.eventAt??null,data.deadlineAt??null,JSON.stringify(conditions),accept]);
   if(done.rows.length!==1)throw Error("NOTICE_EDIT_SOURCE_STALE");
   const receipt=await c.query("UPDATE posting_deliveries SET rendered_text=$4,inline_buttons=$5::jsonb,updated_at=NOW() WHERE delivery_id=$1 AND owner_user_id=$2 AND telegram_message_id=$3 AND status='sent' RETURNING delivery_id",
    [p.row.delivery_id,owner,p.ids[0],text,JSON.stringify(buttons)]);
   if(receipt.rows.length!==1)throw Error("NOTICE_EDIT_RECEIPT_STALE");
   await c.query("COMMIT");
  }catch(e){await c.query("ROLLBACK");throw e;}finally{c.release();}
 }catch(error){
  await pool.query("UPDATE announcement_posts SET status=$4,updated_at=NOW() WHERE announcement_id=$1 AND owner_user_id=$2 AND revision=$3 AND status='publishing'",[id,owner,expected,attempted?"sync_error":"published"]).catch(()=>{});
  throw error;
 }
 return {messageId:p.ids[0],sourceId:id,revision:expected+1};
}
