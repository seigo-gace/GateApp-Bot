import type {Telegraf,Telegram} from "telegraf";
import {createHash} from "node:crypto";
import {pool} from "../db/index.js";
import {AREA_BBS_CHAT_ID,VIDEO_CHAT_CHAT_ID,GAY_BOARD_CHAT_ID} from "../services/areaMenuSuppression.js";

const groups=new Set([AREA_BBS_CHAT_ID,VIDEO_CHAT_CHAT_ID,GAY_BOARD_CHAT_ID]);
export const SPOILER_TTL_MS=180000;
type Sender={id:number;is_bot:boolean;first_name:string;username?:string};
type Incoming={chat:{id:number;type:string};message_id:number;date:number;message_thread_id?:number;from?:Sender;sender_chat?:unknown;photo?:unknown;video?:unknown;has_media_spoiler?:boolean;media_group_id?:string};
const devices={iphone:"📱 iPhone",ipad:"📱 iPad",android:"📱 Android",web_a:"💻 Telegram Web A",web_k:"💻 Telegram Web K",desktop:"💻 Telegram デスクトップ"} as const;
export type GuideDevice=keyof typeof devices;
type Page="warning"|"menu"|GuideDevice;
export type SpoilerImages=Readonly<Record<GuideDevice,Buffer>>;
const iosGuide=["メッセージ入力欄の横にある「📎」をタップします。","投稿する画像・動画を選択します。","添付画面の「…」をタップし、「ネタバレを隠す（Hide With Spoiler）」を選択します。","画像・動画が隠された状態になったことを確認して送信します。"];
const guide:Record<GuideDevice,readonly string[]>={
 iphone:iosGuide,ipad:iosGuide,
 android:["メッセージ入力欄の横にある「📎」をタップします。","投稿する画像・動画を選択します。","添付画面右上の「︙」をタップし、ネタバレ（スポイラー）を設定する項目（Hide with spoiler）を選択します。","画像・動画が隠された状態になったことを確認して送信します。"],
 web_a:["メッセージ入力欄の横にある「📎」をクリックします。","投稿する画像・動画を選択します。","添付プレビュー画面右上の「…」をクリックし、「Enable Spoiler（ネタバレ設定）」を選択します。","画像・動画が隠された状態になったことを確認して送信します。"],
 web_k:["メッセージ入力欄の横にある「📎」をクリックします。","画像・動画の添付を選択します。","添付プレビュー画面の「…」をクリックし、「Hide with spoiler」または複数の画像・動画を隠す設定を選択します。","画像・動画が隠された状態になったことを確認して送信します。"],
 desktop:["メッセージ入力欄の横にある「📎」をクリックします。","投稿する画像・動画を選択します。","添付プレビュー画面の「…」、または送信ボタンの右クリックメニューから「Hide with Spoiler（ネタバレで隠す）」を選択します。","画像・動画が隠された状態になったことを確認して送信します。"],
};
export const SPOILER_IMAGE_PROOFS={
 iphone:{filename:"spoiler_ui_v3_01_iPhone.png",sha256:"a5e4f409179d18a4c01294e66ec537826b82ee0e63e6a5f6e9d2fba6271aa116"},
 ipad:{filename:"spoiler_ui_v3_02_iPad.png",sha256:"3c98b312c1d08c6cdecb32e803dbdaf7aa9783d5bcf436aa3fb0299466f63cc3"},
 android:{filename:"spoiler_ui_v3_03_Android.png",sha256:"256eccecaa38fb549d0d285f2c4f550820dae77aa6b854d148421d334884ffbc"},
 web_a:{filename:"spoiler_ui_v3_04_Web_A.png",sha256:"9ea7ec21d1ae801944028a20857c12b34e0533e721ced4e001cdebd8e68432e0"},
 web_k:{filename:"spoiler_ui_v3_05_Web_K.png",sha256:"1b9bf8b85b335d470dc3b301eadeef047a9e4971baec159232673fa431b19697"},
 desktop:{filename:"spoiler_ui_v3_06_Desktop.png",sha256:"fc225b2c8f33c9e8074020aa38a18ec1d6caa31001891882261f1941e6ae253b"},
} as const;
export function verifySpoilerImages(images:SpoilerImages):void{
 for(const key of Object.keys(devices) as GuideDevice[]){
  const bytes=images[key];
  if(!Buffer.isBuffer(bytes)||!bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))||
   createHash("sha256").update(bytes).digest("hex")!==SPOILER_IMAGE_PROOFS[key].sha256)
   throw Error("SPOILER_GUIDE_IMAGE_MISMATCH:"+key);
 }
}
const p=(text:unknown)=>({type:"paragraph",text});
const action=(text:string,page:string)=>({text,callback_data:"spoiler:"+page});
const richLink=(text:string,page:string)=>({type:"button",button:{...action(text,page),style:"link"}});
const isDevice=(page:Page):page is GuideDevice=>Object.hasOwn(devices,page);
const appendDeviceLinks=(blocks:unknown[])=>{for(const [key,label] of Object.entries(devices))blocks.push(p(richLink(label,key)));};
export function spoilerScreen(page:Page,user:Sender){
 const mention=user.username&&/^[A-Za-z0-9_]+$/.test(user.username)
  ?{type:"mention",text:"@"+user.username,username:user.username}
  :{type:"text_mention",text:user.first_name||"投稿者",user:{id:user.id,is_bot:false,first_name:user.first_name||"投稿者"}};
 const blocks:unknown[]=[];
 if(page==="warning"){
  blocks.push(p({type:"bold",text:"⚠️ 画像・動画の投稿について"}),p([mention," さん"]),p("ネタバレ（スポイラー）が設定されていなかったため、投稿を削除しました。"),p("ネタバレ（スポイラー）を設定して、もう一度投稿してください。"));
 }else if(page==="menu"){
  blocks.push(p("ネタバレ（スポイラー）の設定方法を下記から選択して確認してください。"));
  appendDeviceLinks(blocks);
 }else{
  blocks.push({type:"photo",photo:{type:"photo",media:"attach://spoiler_guide"}});
  blocks.push(p({type:"bold",text:devices[page]+"｜ネタバレ（スポイラー）の設定方法"}));
  guide[page].forEach((line,i)=>blocks.push(p(["①","②","③","④"][i]+" "+line)));
  if(page==="web_a"||page==="web_k"||page==="desktop")blocks.push(p("※ファイルではなく、画像・動画として添付してください。"));
  blocks.push(p("複数の画像・動画を投稿する場合は、すべてにネタバレ（スポイラー）を設定してください。"));
  blocks.push(p("設定されていない画像・動画は自動削除されます。"));
  blocks.push(p("※画像は画面再現イメージです。"));
  blocks.push({type:"divider"});
  appendDeviceLinks(blocks);
 }
 if(page==="warning")blocks.push(p("※このメッセージは3分後に自動削除されます。"));
 return {rich_message:{blocks},reply_markup:{inline_keyboard:[[action(page==="warning"?"📖 設定方法":"戻る",page==="warning"?"menu":page==="menu"?"warning":"menu"),action("削除","delete")]]}};
}
/** The existing Bot API multipart path uploads the approved image as part of
 * editing the SAME non-inline group message. No additional message or media URL. */
export function prepareSpoilerScreen(page:Page,user:Sender,images:SpoilerImages){
 const screen=spoilerScreen(page,user);
 if(!isDevice(page))return screen;
 return {rich_message:JSON.stringify(screen.rich_message),reply_markup:JSON.stringify(screen.reply_markup),
  spoiler_guide:{source:images[page],filename:SPOILER_IMAGE_PROOFS[page].filename}};
}
export function isUnspoileredMedia(m:Incoming|undefined):m is Incoming & {from:Sender}{
 return !!m&&groups.has(m.chat.id)&&m.chat.type==="supergroup"&&!!m.from&&!m.from.is_bot&&!m.sender_chat&&!!(m.photo||m.video)&&m.has_media_spoiler!==true;
}
type Call=(method:string,payload:Record<string,unknown>)=>Promise<unknown>;
const api=(telegram:Telegram)=>telegram.callApi.bind(telegram) as unknown as Call;
type Notice={chat_id:string;notice_id:string;owner_user_id:string;sender:Sender;expires_at:Date};
const missing=(error:unknown)=>/message to delete not found/i.test(error instanceof Error?error.message:String(error));
async function removeNotice(telegram:Telegram,chatId:number,id:number){
 try{if(await telegram.deleteMessage(chatId,id)!==true)throw Error("SPOILER_DELETE_NOT_CONFIRMED");}
 catch(e){if(!missing(e))throw e;}
 await pool.query("UPDATE gaybbs_spoiler_notices SET notice_id=NULL WHERE chat_id=$1 AND notice_id=$2",[chatId,id]);
}
export function registerSpoilerModeration(bot:Telegraf,images:SpoilerImages){
 verifySpoilerImages(images);
 bot.use(async(ctx,next)=>{
  const m=ctx.message as Incoming|undefined;
  if(!isUnspoileredMedia(m))return next();
  // Only received message updates, never enumerate or sweep historical posts.
  const groupKey=m.media_group_id?"album:"+m.media_group_id:"message:"+m.message_id;
  const thread=m.message_thread_id??null;
  const deleted=await ctx.telegram.deleteMessage(m.chat.id,m.message_id);
  if(deleted!==true)throw Error("SPOILER_MEDIA_DELETE_NOT_CONFIRMED");
  // One warning per album, after actual removal. No automatic re-send of uncertain writes.
  const claim=await pool.query(`INSERT INTO gaybbs_spoiler_notices(chat_id,source_key,owner_user_id,sender,expires_at)
    VALUES($1,$2,$3,$4,NOW()+interval '3 minutes') ON CONFLICT DO NOTHING RETURNING source_key`,
    [m.chat.id,groupKey,m.from.id,JSON.stringify({id:m.from.id,is_bot:false,first_name:m.from.first_name,username:m.from.username})]);
  if(!claim.rowCount)return;
  const sent=await api(ctx.telegram)("sendRichMessage",{chat_id:m.chat.id,...(thread!==null?{message_thread_id:thread}:{}),...spoilerScreen("warning",m.from)}) as {message_id?:number;date?:number};
  if(!Number.isSafeInteger(sent.message_id)||!sent.date)throw Error("SPOILER_NOTICE_RECEIPT_INVALID");
  await pool.query("UPDATE gaybbs_spoiler_notices SET notice_id=$3,expires_at=to_timestamp($4)+interval '3 minutes' WHERE chat_id=$1 AND source_key=$2",[m.chat.id,groupKey,sent.message_id,sent.date]);
 });
 bot.action(/^spoiler:(warning|menu|iphone|ipad|android|web_a|web_k|desktop|web|delete)$/,async ctx=>{
  const msg=ctx.callbackQuery.message;
  if(!msg||!groups.has(msg.chat.id)||msg.chat.type!=="supergroup"){await ctx.answerCbQuery();return;}
  const result=await pool.query<Notice>("SELECT * FROM gaybbs_spoiler_notices WHERE chat_id=$1 AND notice_id=$2 AND expires_at>NOW()",[msg.chat.id,msg.message_id]);
  const row=result.rows[0];if(!row){await ctx.answerCbQuery("表示期限が終了しました。");return;}
  const target=(ctx.match[1]==="web"?"menu":ctx.match[1]) as Page|"delete";
  if(target==="delete"){
   if(Number(row.owner_user_id)!==ctx.from.id){
    const member=await ctx.telegram.getChatMember(msg.chat.id,ctx.from.id);
    if(member.status!=="creator"&&member.status!=="administrator"){await ctx.answerCbQuery("投稿者または管理者のみ削除できます。",{show_alert:true});return;}
   }
   await ctx.answerCbQuery();
   await removeNotice(ctx.telegram,msg.chat.id,msg.message_id);return;
  }
  await ctx.answerCbQuery();
  try{await api(ctx.telegram)("editMessageText",{chat_id:msg.chat.id,message_id:msg.message_id,...prepareSpoilerScreen(target,row.sender,images)});}
  catch(e){if(!/message is not modified/i.test(e instanceof Error?e.message:String(e)))throw e;}
 });
}
export function startSpoilerNoticeCleanup(telegram:Telegram):()=>Promise<void>{
 let running:Promise<void>|undefined;
 const tick=()=>{if(running)return;running=(async()=>{
  const due=await pool.query<Notice>("SELECT * FROM gaybbs_spoiler_notices WHERE expires_at<=NOW() AND notice_id IS NOT NULL ORDER BY expires_at LIMIT 50");
  await Promise.allSettled(due.rows.map(async row=>{try{await removeNotice(telegram,Number(row.chat_id),Number(row.notice_id));}catch{console.error("SPOILER_NOTICE_CLEANUP_FAILED");}}));
  // Retain uncertain send claims briefly for dedup; never re-send them.
  await pool.query("DELETE FROM gaybbs_spoiler_notices WHERE notice_id IS NULL AND expires_at<NOW()-interval '1 day'");
 })().catch(()=>console.error("SPOILER_NOTICE_SWEEP_FAILED")).finally(()=>{running=undefined;});};
 const timer=setInterval(tick,1000);tick();
 return async()=>{clearInterval(timer);await running;};
}
