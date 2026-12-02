import type {Telegraf,Telegram} from "telegraf";
import {pool} from "../db/index.js";
import {AREA_BBS_CHAT_ID,VIDEO_CHAT_CHAT_ID,GAY_BOARD_CHAT_ID} from "../services/areaMenuSuppression.js";

const groups=new Set([AREA_BBS_CHAT_ID,VIDEO_CHAT_CHAT_ID,GAY_BOARD_CHAT_ID]);
export const SPOILER_TTL_MS=180000;
type Sender={id:number;is_bot:boolean;first_name:string;username?:string};
type Incoming={chat:{id:number;type:string};message_id:number;date:number;message_thread_id?:number;from?:Sender;sender_chat?:unknown;photo?:unknown;video?:unknown;has_media_spoiler?:boolean;media_group_id?:string};
type Page="warning"|"menu"|"iphone"|"android"|"web"|"desktop";
const devices={iphone:"📱 iPhone",android:"📱 Android",web:"💻 Telegram web",desktop:"💻 Telegram デスクトップ"} as const;
const guide:Record<keyof typeof devices,string[]>={
 iphone:["📎 をタップして画像・動画を選択します。","添付画面の「…」をタップします。","「ネタバレを隠す（Hide With Spoiler）」を選択します。","プレビューが隠れていることを確認して送信します。"],
 android:["📎 をタップして画像・動画を選択します。","添付画面の「︙」をタップします。","「ネタバレ（スポイラー）」を隠す項目（Hide With Spoiler）を選択します。","プレビューが隠れていることを確認して送信します。"],
 web:["Telegram Web A / Web K 共通：投稿先を開き、📎から写真・動画を選択します。","送信前の添付プレビューの右上にある「…」メニューを開きます。","Web A：Enable Spoiler（ネタバレ設定）を選択します。Web K：Hide with Spoiler / Enable Spoilers（ネタバレ設定）を選択します。","画像・動画はファイルではなくメディアとして添付してください。複数ある場合はすべて隠れていることを確認して送信します。"],
 desktop:["投稿先を開き、📎から写真・動画を選択します。ドラッグ＆ドロップでも添付できます。","送信前のプレビューで写真・動画として送信する設定を選びます（ファイルとして送信しない）。","プレビューの「…」メニューで Hide with Spoiler（ネタバレで隠す）を選択します。複数の場合は全件に設定してください。","すべてのプレビューが隠れていることを確認して送信します。"],
};
const p=(text:unknown)=>({type:"paragraph",text});
const action=(text:string,page:string)=>({text,callback_data:"spoiler:"+page});
const richLink=(text:string,page:string)=>({type:"button",button:{...action(text,page),style:"link"}});
const imageFileIds:Partial<Record<keyof typeof devices,string>>={}; // Device guides: future Telegram file_ids; no placeholder media.
export function spoilerScreen(page:Page,user:Sender){
 const mention=user.username&&/^[A-Za-z0-9_]+$/.test(user.username)
  ?{type:"mention",text:"@"+user.username,username:user.username}
  :{type:"text_mention",text:user.first_name||"投稿者",user:{id:user.id,is_bot:false,first_name:user.first_name||"投稿者"}};
 const blocks:unknown[]=[];
 if(page==="warning"){
  blocks.push(p({type:"bold",text:"⚠️ 画像・動画の投稿について"}),p([mention," さん"]),p("ネタバレ（スポイラー）が設定されていなかったため、投稿を削除しました。"),p("ネタバレ（スポイラー）を設定して、もう一度投稿してください。"));
 }else if(page==="menu"){
  blocks.push(p("ネタバレ（スポイラー）の設定方法を下記から選択して確認してください。"));
  for(const [key,label] of Object.entries(devices))blocks.push(p(richLink(label,key)));
 }else{
  blocks.push(p({type:"bold",text:devices[page]+"｜ネタバレ（スポイラー）の設定方法"}));
  const image=imageFileIds[page];if(image)blocks.push({type:"photo",photo:{type:"photo",media:image}});
  guide[page].forEach((line,i)=>blocks.push(p(String(i+1)+". "+line)));
  blocks.push(p("複数の画像・動画にもすべて設定してください。"));
 }
 if(page==="warning")blocks.push(p("※このメッセージは3分後に自動削除されます。"));
 return {rich_message:{blocks},reply_markup:{inline_keyboard:[[action(page==="warning"?"📖 設定方法":"戻る",page==="warning"?"menu":page==="menu"?"warning":"menu"),action("削除","delete")]]}};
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
export function registerSpoilerModeration(bot:Telegraf){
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
 bot.action(/^spoiler:(warning|menu|iphone|android|web|desktop|delete)$/,async ctx=>{
  const msg=ctx.callbackQuery.message;
  if(!msg||!groups.has(msg.chat.id)||msg.chat.type!=="supergroup"){await ctx.answerCbQuery();return;}
  const result=await pool.query<Notice>("SELECT * FROM gaybbs_spoiler_notices WHERE chat_id=$1 AND notice_id=$2 AND expires_at>NOW()",[msg.chat.id,msg.message_id]);
  const row=result.rows[0];if(!row){await ctx.answerCbQuery("表示期限が終了しました。");return;}
  const target=ctx.match[1] as Page|"delete";
  if(target==="delete"){
   if(Number(row.owner_user_id)!==ctx.from.id){
    const member=await ctx.telegram.getChatMember(msg.chat.id,ctx.from.id);
    if(member.status!=="creator"&&member.status!=="administrator"){await ctx.answerCbQuery("投稿者または管理者のみ削除できます。",{show_alert:true});return;}
   }
   await ctx.answerCbQuery();
   await removeNotice(ctx.telegram,msg.chat.id,msg.message_id);return;
  }
  await ctx.answerCbQuery();
  try{await api(ctx.telegram)("editMessageText",{chat_id:msg.chat.id,message_id:msg.message_id,...spoilerScreen(target,row.sender)});}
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
