/** Adapter of existing -AdminSystem/multipost/dispatcher.ts.
 * Owns Telegram delivery mechanics only; business state stays with Source.
 * Bot API ambiguity is NOT retried here.
 */
import type {Telegram} from "telegraf";
import {Markup} from "telegraf";
import {assertTelegramInlineKeyboard} from "./telegramClientCompatibility.js";
import {publicNavigationButton} from "./startlessNavigation.js";
export type TransportTarget={chatId:number;threadId:number};
export type TransportButton={text:string;url?:string;callback_data?:string;copy_text?:{text:string};style?:"primary"|"success"|"danger"};
export type CampaignBoldEntity={type:"bold";offset:number;length:number};
/** Reusable owner-approved two-channel notice emphasis.
 * Telegram entity offsets count UTF-16 code units, as do JS string indices. */
export function approvedCampaignEntities(text:string):CampaignBoldEntity[]|undefined{
 const paragraphs=text.split("\n\n");
 const title=paragraphs[0];
 const totals=paragraphs.filter(p=>/^合計[1-9][0-9]*個プレゼントします！$/.test(p));
 if(!title?.trim()||title.includes("\n")||totals.length!==1||
    !paragraphs.some(p=>/^🎁 Telegram応募枠：抽選で[1-9][0-9]*名様$/.test(p))||
    !paragraphs.some(p=>/^🎁 Tumblr応募枠：抽選で[1-9][0-9]*名様$/.test(p)))return undefined;
 const lines=[title,"🎊 さらにダブルチャンス！",totals[0]!];
 const found=lines.map(line=>({type:"bold" as const,offset:text.indexOf(line),length:line.length}));
 if(found.some((e,i)=>e.offset<0||text.indexOf(lines[i]!,e.offset+e.length)>=0||
    (e.offset!==0&&text[e.offset-1]!=="\n")||
    (e.offset+e.length!==text.length&&text[e.offset+e.length]!=="\n")))return undefined;
 return found;
}
export type TransportMessage={text:string;expectedPlainText?:string;entities?:CampaignBoldEntity[];parseMode?:"HTML"|"MarkdownV2";media?:readonly {kind:"photo"|"video"|"sticker";fileId:string}[];buttons?:readonly (readonly TransportButton[])[]};
/** Same anchor selection for sending and later editing a confirmed receipt. */
export function publicationAnchorKind(text:string,media:readonly {kind:string}[]):"caption"|"text"{
 return media.length===1&&(media[0]!.kind==="photo"||media[0]!.kind==="video")&&text.length<=1024?"caption":"text";
}
function assertTarget(t:TransportTarget):void{
 if(!Number.isSafeInteger(t.chatId)||t.chatId>=0||
    !Number.isSafeInteger(t.threadId)||t.threadId<=0)
  throw new Error("MPB_TARGET_UNVERIFIED");
}
function markup(buttons:TransportMessage["buttons"]){
 if(!buttons?.length)return undefined;
 const rows=buttons.map(row=>row.map(raw=>{
  const x=publicNavigationButton(raw);
  return ({
  text:x.text,
  ...(x.copy_text?{copy_text:x.copy_text}:x.callback_data?{callback_data:x.callback_data}:{url:x.url}),
  ...(x.style?{style:x.style}:{})
 });
 }));
 const keyboard=Markup.inlineKeyboard(rows as unknown as Parameters<typeof Markup.inlineKeyboard>[0]);
 assertTelegramInlineKeyboard(keyboard);
 return keyboard;
}
/** Compare ordered actual keyboard content, not JSONB key order. */
export function sameTransportButtons(a:unknown,b:unknown):boolean{
 const canonical=(value:unknown)=>{
  if(!Array.isArray(value)||value.some(row=>!Array.isArray(row)))return null;
  return JSON.stringify(value.map(row=>row.map((x:TransportButton|null)=>x&&typeof x==="object"?
   [x.text,x.url??null,x.callback_data??null,x.copy_text?.text??null,x.style??null]:null)));
 };
 const left=canonical(a);
 return left!==null&&left===canonical(b);
}
/** A non-inline Telegram edit must return the original chat and message.
 * A boolean is only a documented inline-message acknowledgement. */
export function assertOriginalEditReceipt(ack:unknown,chatId:number,messageId:number):void{
 if(!ack||typeof ack!=="object"||!("message_id" in ack)||ack.message_id!==messageId||
    !("chat" in ack)||!ack.chat||typeof ack.chat!=="object"||!("id" in ack.chat)||ack.chat.id!==chatId)
  throw Error("MPB_EDIT_RECEIPT_MISMATCH");
}
export function telegramEditAlreadyMatches(error:unknown):boolean{
 const e=error as {response?:{error_code?:number;description?:string}}|null;
 return e?.response?.error_code===400&&typeof e.response.description==="string"&&
  /message is not modified/i.test(e.response.description);
}
/** Existing source ID only; exact returned keyboard or definite server no-op. */
export async function editConfirmedKeyboard(telegram:Pick<Telegram,"editMessageReplyMarkup">,target:TransportTarget,messageId:number,buttons:readonly (readonly TransportButton[])[]){
 assertTarget(target);
 if(!Number.isSafeInteger(messageId)||messageId<=0)throw Error("MPB_MESSAGE_ID_INVALID");
 const expected=markup(buttons)?.reply_markup;
 if(!expected)throw Error("MPB_KEYBOARD_REQUIRED");
 try{
  const ack=await telegram.editMessageReplyMarkup(target.chatId,messageId,undefined,expected);
  if(!ack||typeof ack!=="object"||!("message_id" in ack)||Number(ack.message_id)!==messageId||
    !("chat" in ack)||Number(ack.chat.id)!==target.chatId||!("reply_markup" in ack)||
    !sameTransportButtons(ack.reply_markup?.inline_keyboard,expected.inline_keyboard))
   throw Error("MPB_KEYBOARD_RECEIPT_MISMATCH");
 }catch(e){
  const err=e as {response?:{error_code?:number;description?:string}};
  if(err?.response?.error_code!==400||!/message is not modified/i.test(err.response.description??""))throw e;
 }
}
export function createTelegramDispatcher(telegram:Telegram){
 return {
  async publish(t:TransportTarget,message:TransportMessage,onMessages?:(ids:number[])=>Promise<void>):Promise<number>{
   const record=async(messages:readonly {message_id:number}[])=>{
    if(!onMessages)return;
    const ids=messages.map(m=>m.message_id);
    if(!ids.length||ids.some(id=>!Number.isSafeInteger(id)||id<=0)||new Set(ids).size!==ids.length)
     throw Error("MPB_MESSAGE_RECEIPT_INVALID");
    await onMessages(ids);
   };
   assertTarget(t);
   // Verified General route uses the forum root; Telegram's send APIs omit
   // message_thread_id for General. Keep every other topic explicit.
   const threadOptions=t.threadId===1?{}:{message_thread_id:t.threadId};
   const media=message.media??[];
   if(message.entities&&(message.parseMode||media.length))throw Error("CAMPAIGN_ENTITIES_TRANSPORT_INVALID");
   if(media.length>5)throw Error("ANNOUNCEMENT_MEDIA_LIMIT");
   if(publicationAnchorKind(message.text,media)==="caption"){
    const one=media[0]!;
    const opts={...threadOptions,caption:message.text,
     ...(message.parseMode?{parse_mode:message.parseMode}:{}),
     ...(markup(message.buttons)||{})};
    const sent=one.kind==="photo"?
      await telegram.sendPhoto(t.chatId,one.fileId,opts):
      await telegram.sendVideo(t.chatId,one.fileId,opts);
    await record([sent]);
    return sent.message_id;
   }
   const sent=await telegram.sendMessage(t.chatId,message.text,{
    ...threadOptions,
    ...(message.parseMode?{parse_mode:message.parseMode}:{}),
    ...(message.entities?{entities:message.entities}:{}),
    ...(markup(message.buttons)||{}),
   });
   await record([sent]);
   if(message.entities){
    if(sent.text!==message.text||JSON.stringify((sent.entities??[]).filter(e=>e.type==="bold").map(e=>[e.offset,e.length]))!==JSON.stringify(message.entities.map(e=>[e.offset,e.length])))
     throw Error("MPB_PUBLISH_CAMPAIGN_ENTITIES_MISMATCH");
   }
   // Native stickers are not valid album members and cannot carry captions.
   // Preserve their file type and sequence; only contiguous photos/videos form albums.
   for(let i=0;i<media.length;){
    const one=media[i]!;
    if(one.kind==="sticker"){
     await record([await telegram.sendSticker(t.chatId,one.fileId,threadOptions)]);
     i++;continue;
    }
    let end=i+1;
    while(end<media.length&&media[end]!.kind!=="sticker")end++;
    const batch=media.slice(i,end);
    if(batch.length===1){
     const item=one.kind==="photo"?await telegram.sendPhoto(t.chatId,one.fileId,threadOptions):
      await telegram.sendVideo(t.chatId,one.fileId,threadOptions);
     await record([item]);
    }else{
     const items=await telegram.sendMediaGroup(t.chatId,
      batch.map(x=>({type:x.kind,media:x.fileId})) as Parameters<typeof telegram.sendMediaGroup>[1],
      threadOptions);
     if(onMessages&&items.length!==batch.length)throw Error("MPB_ALBUM_RECEIPT_INCOMPLETE");
     await record(items);
    }
    i=end;
   }
   return sent.message_id;
  },
  async revise(t:TransportTarget,messageId:number,message:TransportMessage,verifyPlainText=false):Promise<void>{
   assertTarget(t);
   if(!Number.isSafeInteger(messageId)||messageId<=0)throw new Error("MPB_MESSAGE_ID_INVALID");
   const keyboard=message.buttons===undefined?undefined:
    markup(message.buttons)??{reply_markup:{inline_keyboard:[]}};
   try{
    const ack=await telegram.editMessageText(t.chatId,messageId,undefined,message.text,{
     ...(message.parseMode?{parse_mode:message.parseMode}:{}),
     ...(message.entities?{entities:message.entities}:{}),
     ...keyboard,
    });
    assertOriginalEditReceipt(ack,t.chatId,messageId);
    if(verifyPlainText&&(message.parseMode||typeof ack!=="object"||!("text" in ack)||ack.text!==message.text))
     throw Error("MPB_EDIT_TEXT_RECEIPT_MISMATCH");
    if(message.expectedPlainText!==undefined&&(typeof ack!=="object"||!("text" in ack)||ack.text!==message.expectedPlainText))
     throw Error("MPB_EDIT_TEXT_RECEIPT_MISMATCH");
    if(message.entities){
     const returned=(ack as {entities?:Array<{type:string;offset:number;length:number}>}).entities??[];
     const bold=returned.filter(e=>e.type==="bold").map(e=>[e.offset,e.length]);
     if(JSON.stringify(bold)!==JSON.stringify(message.entities.map(e=>[e.offset,e.length])))
      throw Error("MPB_EDIT_ENTITIES_RECEIPT_MISMATCH");
    }
    if(keyboard){
     const returned=ack as {reply_markup?:{inline_keyboard?:unknown}};
     if(!sameTransportButtons(returned.reply_markup?.inline_keyboard??[],keyboard.reply_markup.inline_keyboard))
      throw Error("MPB_EDIT_KEYBOARD_RECEIPT_MISMATCH");
    }
   }catch(error){
    // Only a definite server 400 no-op is acknowledgement. A generic error
    // string or mismatched message/keyboard cannot commit a source revision.
    if(telegramEditAlreadyMatches(error))return;
    throw error;
   }
  },
  async reviseCaption(t:TransportTarget,messageId:number,message:TransportMessage):Promise<void>{
   assertTarget(t);
   if(!Number.isSafeInteger(messageId)||messageId<=0||message.text.length>1024)
    throw Error("MPB_CAPTION_EDIT_INVALID");
   const keyboard=message.buttons===undefined?undefined:
    markup(message.buttons)??{reply_markup:{inline_keyboard:[]}};
   try{
    const ack=await telegram.editMessageCaption(t.chatId,messageId,undefined,message.text,{
     ...(message.parseMode?{parse_mode:message.parseMode}:{}),...keyboard});
    assertOriginalEditReceipt(ack,t.chatId,messageId);
    if(message.expectedPlainText!==undefined&&(typeof ack!=="object"||!("caption" in ack)||ack.caption!==message.expectedPlainText))
     throw Error("MPB_EDIT_CAPTION_RECEIPT_MISMATCH");
    if(keyboard&&!sameTransportButtons((ack as {reply_markup?:{inline_keyboard?:unknown}}).reply_markup?.inline_keyboard??[],keyboard.reply_markup.inline_keyboard))
     throw Error("MPB_EDIT_KEYBOARD_RECEIPT_MISMATCH");
   }catch(error){if(!telegramEditAlreadyMatches(error))throw error;}
  },
  /** Telegram Bot API editMessageMedia can replace an existing photo/video,
   * or turn a text anchor into media. It cannot remove a caption anchor's
   * media or replace a native sticker. No send/delete fallback is permitted. */
  async reviseMedia(t:TransportTarget,messageId:number,media:{kind:"photo"|"video";fileId:string;fileUniqueId:string},message:TransportMessage):Promise<void>{
   assertTarget(t);
   if(!Number.isSafeInteger(messageId)||messageId<=0||!media.fileId||!media.fileUniqueId||message.text.length>1024)
    throw Error("MPB_MEDIA_EDIT_INVALID");
   const keyboard=markup(message.buttons)??{reply_markup:{inline_keyboard:[]}};
   const ack=await telegram.editMessageMedia(t.chatId,messageId,undefined,
    {type:media.kind,media:media.fileId,caption:message.text,...(message.parseMode?{parse_mode:message.parseMode}:{})},keyboard);
   assertOriginalEditReceipt(ack,t.chatId,messageId);
   const result=ack as {photo?:{file_unique_id:string}[];video?:{file_unique_id:string};caption?:string;reply_markup?:{inline_keyboard?:unknown}};
   const exactMedia=media.kind==="photo"?result.photo?.some(x=>x.file_unique_id===media.fileUniqueId):result.video?.file_unique_id===media.fileUniqueId;
   if(!exactMedia)throw Error("MPB_EDIT_MEDIA_RECEIPT_MISMATCH");
   if(message.expectedPlainText!==undefined&&(result.caption??"")!==message.expectedPlainText)throw Error("MPB_EDIT_CAPTION_RECEIPT_MISMATCH");
   if(!sameTransportButtons(result.reply_markup?.inline_keyboard??[],keyboard.reply_markup.inline_keyboard))
    throw Error("MPB_EDIT_KEYBOARD_RECEIPT_MISMATCH");
  },
  async cancel(t:TransportTarget,messageId:number):Promise<void>{
   assertTarget(t);
   if(!Number.isSafeInteger(messageId)||messageId<=0)throw new Error("MPB_MESSAGE_ID_INVALID");
   if(await telegram.deleteMessage(t.chatId,messageId)!==true)throw Error("MPB_DELETE_UNCONFIRMED");
  },
 };
}
