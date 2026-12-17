/** Last-resort private DM guidance when every registered editor declined a text update.
 * Do not store/delete unclaimed text: it may be the user's only copy.
 * Existing owner arbitration and cancelled/saved draft guards remain authoritative.
 */
import {type Telegraf} from "telegraf";
import {bareStartPostingExtra,defaultBareStartChatId} from "../services/dmBareStartPostingMenu.js";
import {currentMenuOrigin} from "../services/menuOriginRepository.js";
import {currentTopicDmEntry} from "../services/topicDmEntry.js";

export const UNCLAIMED_DM_TEXT_NOTICE =
 "⚠️ 今送信した文章は保存・反映されていません。\n\n"+
 "入力を受け付ける編集画面が現在有効ではないか、別の画面に切り替わっています。"+
 "下の投稿メニューから目的の編集画面を開き直し、案内に沿って再送信してください。\n\n"+
 "元の文章は削除せず、このDMに残してあります。コピーして使えます。";

export async function unclaimedDmPostingMenu(userId:number){
 const origin=await currentMenuOrigin(userId);
 const topic=origin?null:await currentTopicDmEntry(userId);
 return bareStartPostingExtra(defaultBareStartChatId(origin?.chatId??topic?.chatId));
}

export function registerUnclaimedDmTextHandlers(
 bot:Telegraf, menuForUser:typeof unclaimedDmPostingMenu=unclaimedDmPostingMenu,
):void{
 // Register LAST. Only text deliberately passed through all other handlers
 // reaches this guidance; never assume it was persisted.
 bot.on("text",async(ctx,next)=>{
  if(ctx.chat.type!=="private"||!ctx.from||ctx.message.text.startsWith("/"))return next();
  let menu:Awaited<ReturnType<typeof unclaimedDmPostingMenu>>|undefined;
  try{menu=await menuForUser(ctx.from.id);}
  catch{console.warn("GAYBBS_UNCLAIMED_DM_MENU_UNAVAILABLE");}
  if(menu)await ctx.reply(UNCLAIMED_DM_TEXT_NOTICE,menu);
  else await ctx.reply(UNCLAIMED_DM_TEXT_NOTICE+
   "\n\n各掲示板の固定投稿メニューから編集画面を開き直してください。");
 });
}
