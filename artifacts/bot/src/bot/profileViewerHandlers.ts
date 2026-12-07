import {Markup,type Context,type Telegraf} from "telegraf";
import {renderPublicProfile,escapeProfileHtml} from "../services/profileCore.js";
import {LIKE_CATEGORIES} from "../services/profileLike.js";
import {parseProfileViewerPayload,profileViewerUrl,resolvePublishedProfileView,resolvePublishedProfilePanel,profilePanelRows,verifiedProfileContact,
 type ViewerPurpose} from "../services/profilePublicView.js";
import type {SavedProfile} from "../services/profileRepository.js";
import {PROFILE_ALBUM_LIMIT} from "../services/profileMedia.js";
import {resolveRecruitmentPanel,recruitmentViewRows,verifiedRecruitmentUsername} from "../services/recruitmentPublicView.js";
import {renderRecruitmentCard} from "../services/recruitmentCompose.js";
import {profileSearchHashtag} from "../services/profileHashtag.js";
export {profileSearchHashtag} from "../services/profileHashtag.js";

type ProfileMedia={itemId?:number;fileId:string;type:"photo"|"video"};
function availableMedia(profile:Pick<SavedProfile,"media">):ProfileMedia[]{
 // Keep older references in storage untouched; display at most the adopted five.
 return (profile.media??[]).slice(0,PROFILE_ALBUM_LIMIT);
}
/** A Telegram media album is a group of 2-5 original file references. */
export async function sendProfileAlbum(
 telegram:Context["telegram"],userId:number,profile:Pick<SavedProfile,"media">
):Promise<number>{
 const items=availableMedia(profile);
 if(!Number.isSafeInteger(userId)||userId<=0)throw Error("PROFILE_ALBUM_ACTOR_INVALID");
 if(!items.length)return 0;
 if(items.length===1){
  const entry=items[0]!;
  if(entry.type==="photo")await telegram.sendPhoto(userId,entry.fileId);
  else await telegram.sendVideo(userId,entry.fileId);
 }else{
  const album=items.map(entry=>entry.type==="photo"?
   {type:"photo" as const,media:entry.fileId}:
   {type:"video" as const,media:entry.fileId});
  await telegram.sendMediaGroup(userId,album);
 }
 return items.length;
}
export function renderPublishedTagDetail(profile:SavedProfile):string{
 const render=(purpose:"like"|"love")=>{
  const tags=purpose==="like"?profile.likeTags??[]:profile.loveTags??[];
  return [
   purpose==="like"?"💖 #Like｜自分について":"💘 #Love｜相手に求めること",
   ...LIKE_CATEGORIES.map(c=>{
    const values=tags.filter(t=>t.category===c.name).map(t=>profileSearchHashtag(t.tag));
    return c.name+"："+values.join(" ");
   }),
  ].join("\n");
 };
 return render("like")+"\n\n"+render("love");
}
function mediaKeyboard(token:string,profile:SavedProfile,page:number){
 const media=availableMedia(profile);
 const total=Math.max(1,Math.ceil(media.length/12));
 if(!Number.isInteger(page)||page<0||page>=total)throw Error("PROFILE_MEDIA_VIEW_PAGE_INVALID");
 const buttons=media.slice(page*12,page*12+12).map(item=>[
  Markup.button.callback("No."+item.itemId+" "+(item.type==="photo"?"🖼️画像":"🎬動画"),
   "pfv:media:"+token+":item:"+item.itemId),
 ]);
 const nav=[];
 if(page>0)nav.push(Markup.button.callback("◀ 前へ","pfv:media:"+token+":page:"+(page-1)));
 if(page+1<total)nav.push(Markup.button.callback("次へ ▶","pfv:media:"+token+":page:"+(page+1)));
 if(nav.length)buttons.push(nav);
 return Markup.inlineKeyboard(buttons);
}
function mediaSummary(profile:SavedProfile,page:number){
 return "🖼️ 画像・動画の一覧\n公開プロフィールの媒体は選択したものだけ表示します。"+
  "\n表示したい番号を押してください。\n"+(page+1)+"/"+
  Math.max(1,Math.ceil(availableMedia(profile).length/12))+"ページ";
}
export async function startProfileViewer(ctx:Context,payload:string):Promise<void>{
 if(ctx.chat?.type!=="private"||!ctx.from)return;
 const parsed=parseProfileViewerPayload(payload);
 if(!parsed){await ctx.reply("このプロフィールリンクは無効です。");return;}
 const profile=await resolvePublishedProfileView(parsed.token);
 if(!profile){await ctx.reply("このプロフィールは現在公開されていません。");return;}
 if(parsed.purpose==="profile"){
  const buttons:ReadonlyArray<{text:string;url:string}>=[
   {text:"🖼️画像/動画",url:profileViewerUrl("media",parsed.token)},
   {text:"#Love & Like",url:profileViewerUrl("tags",parsed.token)},
  ];
  await ctx.reply(renderPublicProfile(profile),{
   parse_mode:"HTML",...Markup.inlineKeyboard([
    buttons.map(x=>Markup.button.url(x.text,x.url)),
    ...(profile.pr&&profile.pr.length>180?[[Markup.button.callback("自己PR全文",
      "pfv:pr:"+parsed.token)]]:[]),
   ]),
  });
 }else if(parsed.purpose==="tags"){
  await ctx.reply(renderPublishedTagDetail(profile));
 }else{
  if(!availableMedia(profile).length){
   await ctx.reply("このプロフィールに公開対象の画像・動画はありません。");
   return;
  }
  try{
   await sendProfileAlbum(ctx.telegram,ctx.from.id,profile);
  }catch{
   await ctx.reply("アルバムの表示に失敗しました。あとで再度お試しください。");
  }
 }
}
/** Media display never edits or forwards the owner's original upload. */
export function registerProfileViewerHandlers(bot:Telegraf):void{
 registerPublicProfilePanelHandlers(bot);
 registerPublicRecruitmentPanelHandlers(bot);
 bot.action(/^pfv:pr:([A-Za-z0-9_-]{32})$/,async ctx=>{
  if(ctx.chat?.type!=="private")return;
  const profile=await resolvePublishedProfileView(ctx.match[1]!);
  if(!profile){await ctx.answerCbQuery("このプロフィールは非公開です");return;}
  if(!profile.pr){await ctx.answerCbQuery("自己PRはありません");return;}
  await ctx.answerCbQuery();
  await ctx.reply("📝 自己PR全文\n"+profile.pr.slice(0,10000));
 });
 bot.action(/^pfv:media:([A-Za-z0-9_-]{32}):page:(\d{1,3})$/,async ctx=>{
  if(ctx.chat?.type!=="private")return;
  const token=ctx.match[1]!,page=Number(ctx.match[2]);
  const profile=await resolvePublishedProfileView(token);
  if(!profile||page>=Math.ceil(availableMedia(profile).length/12)){
   await ctx.answerCbQuery("このプロフィールを表示できません");return;
  }
  await ctx.answerCbQuery();
  await ctx.editMessageText(mediaSummary(profile,page),mediaKeyboard(token,profile,page));
 });
 bot.action(/^pfv:media:([A-Za-z0-9_-]{32}):item:(\d{1,12})$/,async ctx=>{
  if(ctx.chat?.type!=="private")return;
  const profile=await resolvePublishedProfileView(ctx.match[1]!);
  const id=Number(ctx.match[2]);
  const item=profile?availableMedia(profile).find(x=>x.itemId===id):undefined;
  if(!item){await ctx.answerCbQuery("この画像・動画は表示できません");return;}
  await ctx.answerCbQuery();
  try{
   if(item.type==="photo")await ctx.replyWithPhoto(item.fileId);
   else await ctx.replyWithVideo(item.fileId);
  }catch{
   await ctx.reply("このメディアは現在表示できません。");
  }
 });
}

/** Telegram Bot API 10.3 ephemeral rich panels.
 * No group card edits and no Bot DM. Every viewer receives their own in-place
 * replacement of the original message, then edits only that viewer's panel.
 */
export function profilePanelRich(profile:SavedProfile,mode:"profile"|"photo"|"video"|"like"|"love"){
 const esc=(s:string)=>escapeProfileHtml(s);
 if(mode==="profile")return {html:renderPublicProfile(profile).replace(/\n/g,"<br/>")};
 if(mode==="like"||mode==="love"){
  const tags=mode==="like"?profile.likeTags??[]:profile.loveTags??[];
  const heading=mode==="like"?"💖 #Like｜自分について":"💘 #Love｜相手に求めること";
  const rows=LIKE_CATEGORIES.map(c=>{
   const selected=tags.filter(t=>t.category===c.name).map(t=>esc(profileSearchHashtag(t.tag)));
   return esc(c.name)+"："+selected.join(" ");
  });
  return {html:esc(heading)+"<br/>"+rows.join("<br/>")};
 }
 const items=availableMedia(profile).filter(x=>x.type===(mode==="photo"?"photo":"video"));
 const heading=mode==="photo"?"🖼️ 画像":"🎞️ 動画";
 if(!items.length)return {html:heading+"<br/>登録されていません。"};
 const media=items.map((m,i)=>({
  id:"media"+i,media:{type:m.type,media:m.fileId},
 }));
 const tags=items.map((m,i)=>m.type==="photo"?
  '<img src="tg://photo?id=media'+i+'"/>':
  '<video src="tg://video?id=media'+i+'"></video>');
 // Telegram's actual Rich Message collage, not unrelated individual blocks.
 // The one-item case is a direct media element; never manufacture empty slots.
 return {html:heading+"<br/>"+(tags.length===1?tags[0]:"<tg-collage>"+tags.join("")+"</tg-collage>"),media};
}
function profilePanelKeyboard(token:string,username:string|null){
 return Markup.inlineKeyboard(profilePanelRows(token,username).map(row=>row.map(b=>
  b.url?Markup.button.url(b.text,b.url):Markup.button.callback(b.text,b.callback_data!)
 ))).reply_markup;
}
type BotApiCaller={callApi:(method:string,params:Record<string,unknown>)=>Promise<unknown>};
export function registerPublicProfilePanelHandlers(bot:Telegraf):void{
 bot.action(/^pfv:contact:([A-Za-z0-9_-]{32})$/,async ctx=>{
  await ctx.answerCbQuery("投稿者にTelegram usernameが設定されていません。",{show_alert:true});
 });
 bot.action(/^pfv:show:([A-Za-z0-9_-]{32}):(profile|photo|video|like|love)$/,async ctx=>{
  const msg=ctx.callbackQuery.message;
  if(!msg||!ctx.chat||ctx.chat.type!=="supergroup"){
   await ctx.answerCbQuery("公開プロフィールから操作してください");return;
  }
  const token=ctx.match[1]!,mode=ctx.match[2] as "profile"|"photo"|"video"|"like"|"love";
  const ephemeralId=(msg as typeof msg & {ephemeral_message_id?:number}).ephemeral_message_id;
  const profile=ephemeralId?
   await resolvePublishedProfileView(token):
   await resolvePublishedProfilePanel(token,ctx.chat.id,msg.message_id);
  if(!profile){await ctx.answerCbQuery("公開状態を確認できません");return;}
  const rich_message=profilePanelRich(profile,mode);
  const username=await verifiedProfileContact(ctx.telegram,profile.ownerId);
  const reply_markup=profilePanelKeyboard(token,username);
  const api=ctx.telegram as unknown as BotApiCaller;
  try{
   if(ephemeralId){
    if(!Number.isSafeInteger(ephemeralId)||ephemeralId<=0)throw Error("EPHEMERAL_ID_INVALID");
    await api.callApi("editEphemeralMessageText",{
     chat_id:ctx.chat.id,receiver_user_id:ctx.from.id,
     ephemeral_message_id:ephemeralId,rich_message,reply_markup,
    });
   }else{
    await api.callApi("sendRichMessage",{
     chat_id:ctx.chat.id,rich_message,reply_markup,
     ephemeral_message_parameters:{
      callback_query_id:ctx.callbackQuery.id,replace_callback_query_message:true,
     },
    });
   }
   await ctx.answerCbQuery();
  }catch{
   // Never replace or broadcast-edit the shared group post as a fallback.
   await ctx.answerCbQuery("表示できません。Telegramの更新状態をご確認ください。",{show_alert:true});
  }
 });
}

/** Same ephemeral transport and panel presentation as profiles. The source
 * resolver is recruitment-specific and cannot expose private profile media. */
export function registerPublicRecruitmentPanelHandlers(bot:Telegraf):void{
 bot.action(/^rv:contact:([A-Za-z0-9_-]{32})$/,async ctx=>{
  await ctx.answerCbQuery("投稿者にTelegram usernameが設定されていません。",{show_alert:true});
 });
 bot.action(/^rv:show:([A-Za-z0-9_-]{32}):(profile|photo|video|like|love)$/,async ctx=>{
  const msg=ctx.callbackQuery.message;
  if(!msg||!ctx.chat||ctx.chat.type!=="supergroup"){await ctx.answerCbQuery("公開募集から操作してください");return;}
  const token=ctx.match[1]!,mode=ctx.match[2] as "profile"|"photo"|"video"|"like"|"love";
  const ephemeralId=(msg as typeof msg & {ephemeral_message_id?:number}).ephemeral_message_id;
  try{
   if(ephemeralId!==undefined&&(!Number.isSafeInteger(ephemeralId)||ephemeralId<=0))throw Error("EPHEMERAL_ID_INVALID");
   const source=await resolveRecruitmentPanel(token,ctx.chat.id,ephemeralId?undefined:msg.message_id);
   if(!source){await ctx.answerCbQuery("公開状態を確認できません");return;}
   const username=await verifiedRecruitmentUsername(ctx.telegram,source.ownerId).catch(()=>null);
   const rich_message=mode==="profile"?
    {html:renderRecruitmentCard(source.input,source.basic).replace(/\n/g,"<br/>")}:
    profilePanelRich(source.profile,mode);
   const reply_markup=Markup.inlineKeyboard(recruitmentViewRows(token,username).map(row=>row.map(v=>
    v.url?Markup.button.url(v.text,v.url):Markup.button.callback(v.text,v.callback_data!)
   ))).reply_markup;
   const api=ctx.telegram as unknown as BotApiCaller;
   if(ephemeralId)await api.callApi("editEphemeralMessageText",{
    chat_id:ctx.chat.id,receiver_user_id:ctx.from.id,ephemeral_message_id:ephemeralId,rich_message,reply_markup,
   });
   else await api.callApi("sendRichMessage",{
    chat_id:ctx.chat.id,rich_message,reply_markup,ephemeral_message_parameters:{
     callback_query_id:ctx.callbackQuery.id,replace_callback_query_message:true,
    },
   });
   await ctx.answerCbQuery();
  }catch{
   await ctx.answerCbQuery("表示できません。Telegramの更新状態をご確認ください。",{show_alert:true}).catch(()=>undefined);
  }
 });
}
