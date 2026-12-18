/** Minimal, loopback-only Tumblr -> existing GayBBS/GATE/MPB integration.
 * Same Bot token, existing approval tables, posting topic registry, delivery
 * ledger, and Telegram dispatcher. No second Bot or queue.
 */
import { createServer, type Server } from "node:http";
import { existsSync, readFileSync } from "node:fs";
import { timingSafeEqual,createHash } from "node:crypto";
import {approvedCampaignEntities,createTelegramDispatcher,sameTransportButtons} from "./telegramDispatcher.js";
import type { Telegram } from "telegraf";
import * as targetRepo from "../repositories/targetRepo.js";
import { getVerifiedTopic } from "./postingDelivery.js";
import {bindGeneralAnnouncements} from "./tumblrGeneralRouting.js";
import {campaignShareCode,registerCampaignLinkShare} from "./linkInlineShare.js";
import {tumblrEntryUrl} from "./tumblrGateEntry.js";
import { assertFeatureReleased, publishPost } from "./publishService.js";
import { escapeProfileHtml } from "./profileCore.js";
import { pool } from "../db/index.js";
import { eligible, handleTumblrEntryBridge, type EntryBridgeInput, type EntryBridgeOutput } from "./tumblrGateEntry.js";

export type TumblrBridgeInput = {
  action: "authorize"|"member"|"publish"|"lookup"|"readback"|"bind_general"|"revise_campaign"|"campaign_share"|EntryBridgeInput["action"];
  destination: string;
  user_id?: string;
  operation_key?: string;
  message_id?: string;
  text?: string;
  notice?:string;
  link_id?: string;
  link_ids?: string[];
  operation_keys?: string[];
  after?: string;
  include_revisits?: boolean;
  buttons?: unknown;
  cm_buttons?: unknown;
  expected_digest?:string;
};
export type TumblrBridgeOutput = {
  verified?: boolean; authorized?: boolean; message_id?: string;
  inline_keyboard?: {text:string;url:string}[][];
  destinations?:Record<string,string>; gate_topic_id?:string; share_url?:string;
} & EntryBridgeOutput;

/** Only URL rows belong to this owner contract; never accept callback/copy actions. */
export function tumblrUrlRows(value:unknown):{text:string;url:string}[][]{
 if(!Array.isArray(value)||value.length>50)throw Error("BRIDGE_BUTTONS_INVALID");
 let count=0;
 return value.map(row=>{
  if(!Array.isArray(row)||row.length<1||row.length>8)throw Error("BRIDGE_BUTTONS_INVALID");
  return row.map((button:unknown)=>{
   if(!button||typeof button!=="object"||Array.isArray(button))throw Error("BRIDGE_BUTTONS_INVALID");
   const b=button as Record<string,unknown>;
   if(Object.keys(b).length!==2||typeof b.text!=="string"||!b.text.trim()||b.text.length>64||
      typeof b.url!=="string"||b.url.length>2048||/\s/.test(b.url)||++count>50)throw Error("BRIDGE_BUTTONS_INVALID");
   let url:URL;
   try{url=new URL(b.url);}catch{throw Error("BRIDGE_BUTTONS_INVALID");}
   if(url.protocol!=="https:"||!url.hostname||url.username||url.password)throw Error("BRIDGE_BUTTONS_INVALID");
   return {text:b.text,url:b.url};
  });
 });
}

export async function handleTumblrBridge(
 telegram: Telegram, input: TumblrBridgeInput
): Promise<TumblrBridgeOutput> {
 if(input?.action==="bind_general"){
   if(input.destination!=="general"||Object.keys(input).length!==2)throw Error("BRIDGE_TARGET_INVALID");
   return bindGeneralAnnouncements(telegram);
 }
 if (typeof input?.destination!=="string"||
     !/^[1-9][0-9]{0,12}$/.test(input.destination))
   throw new Error("BRIDGE_TARGET_INVALID");
 const topicId=Number(input.destination);
 const topic=await getVerifiedTopic(topicId,"announcement");
 const group=await targetRepo.getTargetByChatId(topic.chatId);
 const ownerId=Number(group?.owner_user_id);
 if(!group||group.target_type!=="entry_group"||
    !Number.isSafeInteger(ownerId)||ownerId<=0)
   throw new Error("BRIDGE_GROUP_UNVERIFIED");
 const entry=await handleTumblrEntryBridge(telegram,input,topicId,topic.chatId,group.target_id,ownerId);
 if(entry!==null)return entry;
 if(input.action==="campaign_share"){
   const link=input.link_id;
   if(typeof link!=="string"||! /^[A-Za-z0-9_-]{24}$/.test(link)||typeof input.text!=="string"||!input.text.trim()||input.text.length>3500)throw Error("BRIDGE_CAMPAIGN_SHARE_INVALID");
   await assertFeatureReleased("announcement");
   const bound=await pool.query("SELECT 1 FROM tumblr_entry_links WHERE link_id=$1 AND posting_topic_id=$2 AND owner_user_id=$3 AND notification_only=FALSE AND closed_at IS NULL",[link,topicId,ownerId]);
   if(bound.rowCount!==1)throw Error("BRIDGE_LINK_CONFLICT");
   const bot=await telegram.getMe();
   const apply=tumblrEntryUrl(link,bot.username);
   const code=campaignShareCode(link);
   const share="https://t.me/"+bot.username+"?start=cs_"+code;
   const receipt=await registerCampaignLinkShare(ownerId,link,{text:input.text,columns:1,buttons:[{label:"🎁 Telegramから応募する",url:apply},{label:"📢 キャンペーンを紹介する",url:share}]});
   if(receipt.code!==code)throw Error("BRIDGE_CAMPAIGN_SHARE_INVALID");
   return {verified:true,public_url:apply,share_url:share};
 }
 if(input.action==="authorize"){
   await assertFeatureReleased("announcement");
   return {authorized:true};
 }
 if(input.action==="member"){
   const user=Number(input.user_id);
   if(!Number.isSafeInteger(user)||user<=0)throw new Error("BRIDGE_MEMBER_INVALID");
   return {verified:await eligible(telegram,topic.chatId,group.target_id,user)};
 }
 // Existing MPB ledger is authoritative; readback does not repost.
 if(input.action==="readback"){
   if(!input.message_id || !/^[1-9][0-9]{0,15}$/.test(input.message_id))
     throw new Error("BRIDGE_MESSAGE_INVALID");
   const r=await pool.query<{status:string;telegram_message_id:string|null;inline_buttons:unknown}>(
    "SELECT status,telegram_message_id,inline_buttons FROM posting_deliveries WHERE telegram_message_id=$1 AND owner_user_id=$2 AND posting_topic_id=$3 AND source_type='announcement' AND status='sent'",
    [input.message_id,ownerId,topicId]);
   if(r.rows.length!==1||r.rows[0].inline_buttons===null)return {verified:false};
   return {verified:true,inline_keyboard:tumblrUrlRows(r.rows[0].inline_buttons)};
 }
 const op=input.operation_key;
 if(typeof op!=="string"||! /^[a-zA-Z0-9_-]{1,80}$/.test(op))
   throw new Error("BRIDGE_OPERATION_INVALID");
 const key="announcement:"+op+":1:"+topicId;
 if(input.action==="revise_campaign"){
   if(topic.threadId!==1||!/^campaign_[0-9a-f]{64}$/.test(op)||typeof input.message_id!=="string"||! /^[1-9][0-9]{0,15}$/.test(input.message_id)||typeof input.expected_digest!=="string"||! /^[0-9a-f]{64}$/.test(input.expected_digest)||typeof input.text!=="string"||!input.text.trim()||input.text.length>3500)throw Error("BRIDGE_CAMPAIGN_REVISION_INVALID");
   const buttons=tumblrUrlRows(input.buttons);
   await assertFeatureReleased("announcement");
   const chat=await telegram.getChat(topic.chatId);const bot=await telegram.getMe();
   const [owner,member]=await Promise.all([telegram.getChatMember(topic.chatId,ownerId),telegram.getChatMember(topic.chatId,bot.id)]);
   if(chat.id!==topic.chatId||chat.type!=="supergroup"||chat.is_forum!==true||!["administrator","creator"].includes(owner.status)||owner.user.id!==ownerId||owner.user.is_bot||!["administrator","creator"].includes(member.status)||member.user.id!==bot.id)throw Error("BRIDGE_GENERAL_ADMIN_UNVERIFIED");
   const cx=await pool.connect();
   try{
    await cx.query("BEGIN");
    const args=[key,ownerId,topicId,input.message_id];
    const found=await cx.query("SELECT rendered_text,inline_buttons FROM posting_deliveries WHERE operation_key=$1 AND owner_user_id=$2 AND posting_topic_id=$3 AND telegram_message_id=$4 AND source_type='announcement' AND status='sent' FOR UPDATE",args);
    if(found.rows.length!==1)throw Error("BRIDGE_CAMPAIGN_RECEIPT_MISSING");
    const row=found.rows[0];const rendered=escapeProfileHtml(input.text);
    const desired=row.rendered_text===rendered&&sameTransportButtons(row.inline_buttons,buttons);
    if(!desired&&createHash("sha256").update(row.rendered_text??"","utf8").digest("hex")!==input.expected_digest)throw Error("BRIDGE_CAMPAIGN_REVISION_CONFLICT");
    // Same exact message and desired content; a definite already-matches response
    // reconciles an interrupted edit, never publishes another message.
    await createTelegramDispatcher(telegram).revise({chatId:topic.chatId,threadId:topic.threadId},Number(input.message_id),{text:input.text,buttons,entities:approvedCampaignEntities(input.text)},true);
    const updated=await cx.query("UPDATE posting_deliveries SET rendered_text=$5,inline_buttons=$6::jsonb,updated_at=NOW() WHERE operation_key=$1 AND owner_user_id=$2 AND posting_topic_id=$3 AND telegram_message_id=$4 AND status='sent'",[...args,rendered,JSON.stringify(buttons)]);
    if(updated.rowCount!==1)throw Error("BRIDGE_CAMPAIGN_REVISION_STALE");
    await cx.query("COMMIT");return {verified:true,message_id:input.message_id,inline_keyboard:buttons};
   }catch(error){await cx.query("ROLLBACK");throw error;}finally{cx.release();}
 }
 if(input.action==="lookup"){
   const r=await pool.query<{status:string;telegram_message_id:string|null}>(
    "SELECT status,telegram_message_id FROM posting_deliveries WHERE operation_key=$1 AND owner_user_id=$2 AND posting_topic_id=$3",
    [key,ownerId,topicId]);
   const row=r.rows[0];
   if(!row||row.status!=="sent"||!row.telegram_message_id)return {verified:false};
   const messageId=String(row.telegram_message_id);
   return {verified:true,message_id:messageId};
 }
 if(input.action==="publish"){
   if(typeof input.text!=="string"||!input.text.trim()||input.text.length>3500)
     throw new Error("BRIDGE_TEXT_INVALID");
   const buttons=tumblrUrlRows([...tumblrUrlRows(input.buttons??[]),...tumblrUrlRows(input.cm_buttons??[])]);
   const result=await publishPost(telegram,{
     sourceType:"announcement",destinationPurpose:"announcement",
     sourceId:op,ownerId,revision:1,topicId,text:escapeProfileHtml(input.text),
     ...(/^campaign_[0-9a-f]{64}$/.test(op)&&approvedCampaignEntities(input.text)?{plainCampaignText:input.text}:{}),
     buttons,approved:true,
   });
   return {verified:true,message_id:String(result.messageId)};
 }
 throw new Error("BRIDGE_ACTION_INVALID");
}

export function startTumblrBridge(telegram: Telegram): Server|null {
 const file=process.env.TUMBLR_BRIDGE_KEY_FILE || "/run/secrets/tumblr_bridge_key";
 if(!existsSync(file))return null; // Existing Bot remains unchanged until configured.
 const key=readFileSync(file,"utf8").trim();
 if(key.length<32)throw new Error("BRIDGE_KEY_INVALID");
 const port=Number(process.env.TUMBLR_BRIDGE_PORT || "8876");
 if(!Number.isSafeInteger(port)||port<1024||port>65535)throw new Error("BRIDGE_PORT_INVALID");
 const server=createServer(async(req,res)=>{
   const respond=(status:number,data:Record<string,unknown>)=>{
     res.writeHead(status,{"content-type":"application/json; charset=utf-8",
       "cache-control":"no-store"});
     res.end(JSON.stringify(data));
   };
   if(req.method!=="POST"||req.url!=="/internal/tumblr"){
     respond(404,{ok:false});return;
   }
   const bearer=req.headers.authorization?.startsWith("Bearer ")
     ?req.headers.authorization.slice(7):"";
   const a=Buffer.from(bearer),b=Buffer.from(key);
   if(a.length!==b.length||!timingSafeEqual(a,b)){
     respond(401,{ok:false});return;
   }
   let size=0,body="";
   try{
     for await(const chunk of req){
       size+=Buffer.byteLength(chunk);
       if(size>8192){respond(413,{ok:false});return}
       body+=String(chunk);
     }
     const input=JSON.parse(body) as TumblrBridgeInput;
     const value=await handleTumblrBridge(telegram,input);
     respond(200,{ok:true,...value});
   }catch(error){
     const message=error instanceof Error?error.message:"BRIDGE_ERROR";
     const known=/^(BRIDGE_|TOPIC_NOT_VERIFIED|FEATURE_RELEASE_NOT_VERIFIED|PUBLISH_)/.test(message);
     respond(known?400:503,{ok:false,error:known?message:"BRIDGE_UNAVAILABLE"});
   }
 });
 server.listen(port,"127.0.0.1");
 return server;
}
