/** Existing users route group public buttons to an already-open Bot DM.
 * Group message bodies are never edited, replied to, deleted or reposted here.
 * A first-time user can still use Telegram's native initial Start once.
 */
import {Markup,type Telegraf} from "telegraf";
import {BOARD_GROUP_CHAT_IDS} from "../services/topicRouting.js";
import {resolvePublishedProfileView} from "../services/profilePublicView.js";
import {resolveRoomJoinLink,roomJoinDenialReason} from "../services/roomJoinLinks.js";
import {callbackStartlessPayload,isPostingMenuJumpPayload,postingMenuJumpUrl} from "../services/startlessNavigation.js";
import {startProfileViewer} from "./profileViewerHandlers.js";
import {startApplicationEditor} from "./applicationHandlers.js";
import {isNoticeApplicationLink,openNoticeApplication} from "./noticeInteractions.js";

import {isGeneralGuideSearchEntry,activateMenuOrigin} from "../services/menuOriginRepository.js";
import {startSearchEditor} from "./searchHandlers.js";

export function registerStartlessNavigationHandlers(bot:Telegraf,deps={
 isGeneralGuideSearchEntry,activateMenuOrigin,startSearchEditor,
}):void{
 bot.action(/^gdm:(.+)$/,async ctx=>{
  if(!ctx.from||!ctx.chat||!Object.values(BOARD_GROUP_CHAT_IDS).includes(ctx.chat.id)){
   await ctx.answerCbQuery("このボタンは対象の掲示板から利用してください。",{show_alert:true});
   return;
  }
  const payload=callbackStartlessPayload("gdm:"+ctx.match[1]);
  if(!payload){await ctx.answerCbQuery("このボタンは利用できません。",{show_alert:true});return;}
  const userId=ctx.from.id;
  try{
   // A public posting menu click must open the bot, not push a second DM.
   // The existing private start handler owns origin/membership validation.
   const message=ctx.callbackQuery&&"message" in ctx.callbackQuery?ctx.callbackQuery.message:undefined;
   if(message&&await deps.isGeneralGuideSearchEntry(ctx.chat.id,message.message_id,payload)){
    if(payload.startsWith("m_"))await deps.activateMenuOrigin(userId,payload);
    await deps.startSearchEditor(ctx.telegram,userId,undefined,true);
    await ctx.answerCbQuery();
    return;
   }
   if(isPostingMenuJumpPayload(payload)){
    await ctx.answerCbQuery(undefined,{url:postingMenuJumpUrl(payload),cache_time:0});
    return;
   }else if(payload.startsWith("j_")){
    const room=await resolveRoomJoinLink(userId,payload);
    if(room)await ctx.telegram.sendMessage(userId,"🔴 LIVE中｜"+room.title+"\n参加資格を確認しました。",
      Markup.inlineKeyboard([[Markup.button.url("🎥 ROOMへ参加",room.joinUrl)]]));
    else await ctx.telegram.sendMessage(userId,await roomJoinDenialReason(payload));
   }else if(payload.startsWith("a_")){
    if(await isNoticeApplicationLink(payload)){
     await openNoticeApplication(ctx.telegram,userId,payload);
     await ctx.answerCbQuery();return;
    }
    // Existing recruitment/Room route is unchanged.
    await ctx.telegram.sendMessage(userId,"📝 応募内容を確認",
     Markup.inlineKeyboard([[Markup.button.callback("応募画面を開く","gdm:application:"+payload.slice(2))]]));
   }else if(/^(?:pv|pm|pt)_/.test(payload)){
    const token=payload.slice(3);
    if(!await resolvePublishedProfileView(token))throw Error("PROFILE_UNPUBLISHED");
    await ctx.telegram.sendMessage(userId,"🪪 公開プロフィールを表示",
     Markup.inlineKeyboard([[Markup.button.callback("開く","gdm:viewer:"+payload)]]));
   }else throw Error("STARTLESS_UNKNOWN_FEATURE");
   await ctx.answerCbQuery("BotのDMに操作メニューを送りました。");
  }catch(error){
   // Telegram 403 means the user has never opened (or has blocked) this Bot.
   // The first contact requires ONE native Start; never prescribe repetitions.
   const code=(error as {response?:{error_code?:number}})?.response?.error_code;
   await ctx.answerCbQuery(code===403?
    "初回だけBotのDMを開き、Startを押してください。":
    "入口を確認できません。元の固定メニューから操作してください。",{show_alert:true});
  }
 });
 bot.action(/^gdm:application:([A-Za-z0-9_-]{16,48})$/,async ctx=>{
  if(ctx.chat?.type!=="private"||!ctx.from)return;
  await ctx.answerCbQuery();
  await startApplicationEditor(ctx,"a_"+ctx.match[1]);
 });
 bot.action(/^gdm:viewer:((?:pv|pm|pt)_[A-Za-z0-9_-]{32})$/,async ctx=>{
  if(ctx.chat?.type!=="private"||!ctx.from)return;
  await ctx.answerCbQuery();
  await startProfileViewer(ctx,ctx.match[1]);
 });
}
