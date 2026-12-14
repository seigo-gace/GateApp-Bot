/** Common recruitment-style profile editor.
 * It uses the canonical Room selector/tag panels and the existing profile
 * repository/media store. Sources are copied only after an explicit tap.
 */
import {Markup,type Telegraf,type Context,type Telegram} from "telegraf";
import {createHash} from "node:crypto";
import {hidePublishedProfile} from "../services/profilePublicationControl.js";
import * as profiles from "../services/profileRepository.js";
import {getDraft as getPostDraft} from "../services/publicPostRepository.js";
import {pool} from "../db/index.js";
import {getProfile} from "../services/profileRepository.js";
import {recruitmentCompactSelectorRows,recruitmentSelectionRows} from "../services/recruitmentButtonLayout.js";
import {styledInlineButton as button} from "../services/inlineButtonStyle.js";
import {roomRecruitmentCategoryRows,roomRecruitmentTagRows,roomRecruitmentTagHeading} from "../services/roomRecruitmentTagPanels.js";
import {PROFILE_POSITIONS,isProfilePosition,parseProfileBasic,renderProfileBasicPreview,escapeProfileHtml} from "../services/profileCore.js";
import {parseRecruitmentMessage} from "../services/recruitmentCompose.js";
import {PURPOSE_TAGS,PLACE_TAGS,normalizePlaceCodes} from "../services/announcementTags.js";
import {LIKE_CATEGORIES,likePageBounds,toggleLike,validLikeTags,type LikeTag} from "../services/profileLike.js";
import {PROFILE_ALBUM_LIMIT,compactAlbumText,compactAlbumRows,updateCompactAlbumText,updateCompactAlbumMedia,type ProfileMediaItem} from "../services/profileMedia.js";
import {sendProfileAlbum} from "./profileViewerHandlers.js";
import {publishProfileToAllBoards} from "../services/profileBoardPublication.js";
import {startCompactRecruitmentEditor} from "./recruitmentHandlers.js";
import {startRoomEditor} from "./postingHandlers.js";
import {resumeApplicationEditor} from "./applicationHandlers.js";
import {currentDmTextOwner} from "../services/dmInputOwner.js";
import {appearanceKeyboard,appearanceText} from "../services/profileAppearancePanel.js";
import {showWizardScreen,removeUserWizardInput} from "../services/dmWizardScreen.js";
import {editMessageToDmPostingMenu} from "../services/dmPostingMenuRestore.js";
import type {ProfileDraft} from "../services/profileRepository.js";

type Origin="profile"|"recruit"|"room"|"application";
type Panel="position"|"like"|"love"|"purpose"|"place";
const origins=new Set<Origin>(["profile","recruit","room","application"]);
const validPanel=(v:unknown):v is Panel=>
 v==="position"||v==="like"||v==="love"||v==="purpose"||v==="place";
const tags=(d:ProfileDraft["data"],purpose:"like"|"love"):LikeTag[] =>
 validLikeTags(purpose==="like"?(d.likeTags??[]):(d.loveTags??[]));
const active=(d:ProfileDraft|null,revision:number):d is ProfileDraft=>
 !!d&&d.revision===revision&&
 ["compact","compact_panel","compact_media"].includes(d.step);

export function compactProfileRows(d:ProfileDraft,publicationDigest?:string){
 const r=d.revision,x=d.data;
 const selector=recruitmentCompactSelectorRows("manual",!!x.position,{
  like:(x.likeTags??[]).length>0,love:(x.loveTags??[]).length>0,
  purpose:(x.purposeCodes??[]).length>0,place:(x.placeCodes??[]).length>0
 },{
  position:"pc:"+r+":open:position",like:"pc:"+r+":open:like",
  love:"pc:"+r+":open:love",purpose:"pc:"+r+":open:purpose",
  place:"pc:"+r+":open:place",
 });
 return Markup.inlineKeyboard([
  ...selector,
  [button("🖼️🎬 アルバム "+(x.media?.length??0)+"/"+PROFILE_ALBUM_LIMIT,
    "pc:"+r+":media","primary"),
   button("容姿/エリア","pc:"+r+":appearance","primary")],
  [button("✅ 保存・3掲示板へ投稿","pc:"+r+":save","success"),
   button("キャンセル","pc:"+r+":cancel","danger")],
  ...(publicationDigest?[[button("🗑 投稿を削除","pc:"+r+":deleteposts:"+publicationDigest,"danger")]]:[])
 ]);
}
function intro(d:ProfileDraft):string{
 const x=d.data;
 const guidance=[
  "🪪 プロフィール｜相手募集と共通入力",
  "保存を確定すると、3グループの「みんなのプロフ」へ投稿・更新します。",
  "",
  "【入力方法】このBotとのチャット画面の下にある通常のメッセージ入力欄に、下記の例のように改行して入力し、1通にまとめて送信してください。",
  "入力後は内容がこの画面に反映されます。修正するときは同じ形式で送り直してください。",
  "",
  "1行目：タイトル",
  "2行目：ニックネーム",
  "3行目：身長 体重 年齢",
  "4行目以降：自己PR（任意・改行自由）",
  "",
  "例：",
  "自己紹介",
  "ゼロ",
  "175 80 40",
  "趣味や好きなことを書きます。",
  "",
  "ポジション・#Like・#Love・目的・場所はボタンで選択。選択中は✅で表示されます。選択画面の［戻る］でここへ戻ります。",
  "🖼️🎬 アルバムから写真・動画を合計5件まで登録できます。",
  "投稿や応募中に作成した場合も、元の募集・応募はそのまま残ります。",
 ];
 if(x.nickname&&x.heightCm&&x.weightKg&&x.age){
  const selected=[
   "タイトル："+(x.title||"未設定"),
   "ニックネーム："+x.nickname,
   x.heightCm+"cm | "+x.weightKg+"kg | "+x.age+"歳 | "+(x.position??"未選択"),
   "自己PR："+(x.pr?.slice(0,250)||"未設定"),
   "#Like："+(x.likeTags??[]).map(t=>"#"+t.tag).join(" "),
   "#Love："+(x.loveTags??[]).map(t=>"#"+t.tag).join(" "),
   "目的："+(x.purposeCodes??[]).join("、"),
   "場所："+(x.placeCodes??[]).join("、"),
  ];
  return guidance.join("\n")+"\n\n【入力済みプレビュー】\n"+selected.join("\n");
 }
 return guidance.join("\n");
}
function panelKeyboard(d:ProfileDraft){
 const r=d.revision,x=d.data,p=x.compactPanel;
 if(!validPanel(p))throw Error("PROFILE_COMPACT_PANEL_MISSING");
 const cb={
  openCategory:(i:number)=>"pc:"+r+":cat:"+i,
  selectItem:(_c:number,i:number)=>"pc:"+r+":pick:"+i,
  changePage:(_c:number,i:number)=>"pc:"+r+":page:"+i,
  save:"pc:"+r+":savepanel",back:"pc:"+r+":back",cancel:"pc:"+r+":cancel"
 };
 if(p==="like"||p==="love"){
  const cat=x.compactCategory;
  if(typeof cat==="number")return Markup.inlineKeyboard(
   roomRecruitmentTagRows(cat,x.compactPage??0,tags(x,p),cb,p));
  return Markup.inlineKeyboard(roomRecruitmentCategoryRows(cb,p));
 }
 const values:readonly string[]=p==="position"?PROFILE_POSITIONS:p==="purpose"?PURPOSE_TAGS:PLACE_TAGS;
 const selected:readonly string[]=p==="position"?(x.position?[x.position]:[]):
  p==="purpose"?(x.purposeCodes??[]):(x.placeCodes??[]);
 const rows=recruitmentSelectionRows(values,true).map(group=>
  group.map(value=>button((selected.includes(value)?"✅ ":"▫️ ")+value,
   "pc:"+r+":pick:"+values.indexOf(value),"primary")));
 return Markup.inlineKeyboard([...rows,[
  button("↩ 戻る","pc:"+r+":back"),
  button("✅ 保存","pc:"+r+":back","success"),
  button("キャンセル","pc:"+r+":cancel","danger")
 ]]);
}
function panelText(d:ProfileDraft):string{
 const p=d.data.compactPanel;
 if(!validPanel(p))throw Error("PROFILE_COMPACT_PANEL_MISSING");
 if(p==="like"||p==="love")
  return roomRecruitmentTagHeading(p,
   typeof d.data.compactCategory==="number"?d.data.compactCategory:undefined)+
   "\n選択中："+tags(d.data,p).length+"件";
 return p==="position"?"ポジションを選んでください。":
  p==="purpose"?"🎯 目的を選んでください（複数選択可）。":
  "📍 場所あり/なしは択一、足ありは独立して選択できます。";
}
function mediaText(d:ProfileDraft):string{
 return compactAlbumText("プロフィール",d.data);
}
function mediaKeyboard(d:ProfileDraft){
 const r=d.revision,p="pc:"+r+":";
 return Markup.inlineKeyboard(compactAlbumRows({album:p+"album",back:p+"back",save:p+"save",cancel:p+"cancel"})
  .map(row=>row.map(v=>button(v.text,v.callback,v.style))));
}
type PublishedProfileTarget=Awaited<ReturnType<typeof profiles.listProfilePublications>>[number];
export function compactProfilePublicationDigest(rows:readonly PublishedProfileTarget[]):string|undefined{
 const ids=rows.filter(p=>p.status==="published"&&Number.isSafeInteger(p.messageId)&&p.messageId>0)
  .map(p=>[p.chatId,p.threadId,p.messageId,p.syncedRevision].join(":")).sort();
 return ids.length?createHash("sha256").update(JSON.stringify(ids)).digest("hex").slice(0,24):undefined;
}
async function render(telegram:Telegram,id:number,d:ProfileDraft,notice=""){
 const markup=d.step==="compact_panel"?panelKeyboard(d):
  d.step==="compact_media"?mediaKeyboard(d):compactProfileRows(d,
   compactProfilePublicationDigest(await profiles.listProfilePublications(id)));
 const body=(notice?notice+"\n\n":"")+
  (d.step==="compact_panel"?panelText(d):
   d.step==="compact_media"?mediaText(d):intro(d));
 const old=d.data.screenMessageId;
 const result=await showWizardScreen(telegram,id,old,body,markup);
 if(result.messageId!==old)await profiles.bindScreenMessage(id,d.revision,result.messageId);
}
/** Refresh a bound compact screen without changing selection or saving a profile. */
export async function refreshCompactProfileScreen(ctx:Context,draft:ProfileDraft):Promise<void>{
 if(ctx.chat?.type!=="private"||!ctx.from)return;
 const clicked=ctx.callbackQuery&&"message" in ctx.callbackQuery?ctx.callbackQuery.message?.message_id:undefined;
 if(!Number.isSafeInteger(clicked)||clicked!==draft.data.screenMessageId||!active(draft,draft.revision))return;
 await render(ctx.telegram,ctx.from.id,draft);
}
function seedExisting(profile:Awaited<ReturnType<typeof getProfile>>):ProfileDraft["data"]{
 if(!profile)return {};
 return {
  title:profile.title||"プロフィール",nickname:profile.nickname,
  heightCm:profile.heightCm,weightKg:profile.weightKg,age:profile.age,
  position:profile.position,pr:profile.pr,prRef:profile.prRef,
  hair:profile.hair,body:profile.body,region:profile.region,area:profile.area,
  media:profile.media,mediaNextId:profile.mediaNextId,
  likeTags:profile.likeTags,loveTags:profile.loveTags,
  purposeCodes:profile.purposeCodes??[],placeCodes:profile.placeCodes??[]
 };
}
export async function startCompactProfileEditor(
 ctx:Context,origin:Origin="profile",source:ProfileDraft["data"]={}
):Promise<void>{
 if(ctx.chat?.type!=="private"||!ctx.from)return;
 if(!ctx.from.username){
  await ctx.reply("プロフィール登録にはTelegramのusernameが必要です。");return;
 }
 if(!origins.has(origin))throw Error("PROFILE_COMPACT_ORIGIN_INVALID");
 // A menu callback must replace the exact menu message the user tapped.
 // Reusing an old draft's screenMessageId silently edits a message elsewhere
 // in DM, making this menu button appear unresponsive.
 const tapped=ctx.callbackQuery&&"message" in ctx.callbackQuery?
  ctx.callbackQuery.message?.message_id:undefined;
 const menuScreenId=Number.isSafeInteger(tapped)&&Number(tapped)>0?
  Number(tapped):undefined;
 const existingDraft=await profiles.getDraft(ctx.from.id);
 if(existingDraft){
  // A legacy partial draft must not erase fields from an existing original.
  const existing=await profiles.getProfile(ctx.from.id);
  const next=await profiles.putDraft(ctx.from.id,"compact",{
   ...seedExisting(existing),...existingDraft.data,compactOrigin:origin,
   screenMessageId:menuScreenId??existingDraft.data.screenMessageId
  },existingDraft.revision);
  await render(ctx.telegram,ctx.from.id,next);return;
 }
 const existing=await profiles.getProfile(ctx.from.id);
 // Never allow a recruitment draft to silently overwrite an existing original.
 const base=existing?seedExisting(existing):source;
 const data={...base,compactOrigin:origin,purposeCodes:base.purposeCodes??[],
  placeCodes:base.placeCodes??[],likeTags:base.likeTags??[],loveTags:base.loveTags??[],
  media:base.media??[],mediaNextId:base.mediaNextId??1,
  ...(menuScreenId?{screenMessageId:menuScreenId}:{})};
 const draft=await profiles.putDraft(ctx.from.id,"compact",data);
 await render(ctx.telegram,ctx.from.id,draft,
  existing&&origin!=="profile"?"登録済みプロフィールを開きました。今回の募集・応募内容で自動上書きしていません。":"");
}
/** Restore the current editor after a shared appearance section.
 * Section Save remains private; only the final compact Save publishes.
 */
export async function returnFromCompactAppearance(ctx:Context,draft:ProfileDraft,save:boolean):Promise<void>{
 if(ctx.chat?.type!=="private"||!ctx.from)return;
 const id=ctx.from.id,legacy=draft.data.compactOrigin===undefined;
 const origin=(legacy?"profile":draft.data.compactOrigin) as Origin;
 if(!origins.has(origin))throw Error("PROFILE_COMPACT_ORIGIN_INVALID");
 const data={...draft.data,compactOrigin:origin,pendingRegion:null,compactPanel:undefined,compactCategory:null,compactPage:0};
 let acknowledged=false;
 let persisted=false;
 try{
  let next:ProfileDraft;
  if(save){
   if(!ctx.from.username||!data.title?.trim()||!data.nickname||!data.position||
      !data.heightCm||!data.weightKg||!data.age||!isProfilePosition(data.position)){
    if(legacy){
     const migrated=await profiles.putDraft(id,"compact",data,draft.revision);
     await ctx.answerCbQuery().catch(()=>undefined);acknowledged=true;
     await render(ctx.telegram,id,migrated,"旧下書きの入力を引き継ぎました。未保存です。タイトル・基本情報・ポジションを確認してから保存してください。");
     return;
    }
    await ctx.answerCbQuery("先にタイトル・基本情報・ポジションを入力してください。",{show_alert:true});return;
   }
   const current=legacy?await profiles.putDraft(id,"compact",data,draft.revision):draft;
   await profiles.savePrivateDraft(id,current.revision,ctx.from.username,true);
   persisted=true;
   const restored=await profiles.getDraft(id);
   if(!restored||restored.revision!==current.revision+1||restored.step!=="compact")
    throw Error("PROFILE_SAVED_SCREEN_CHANGED");
   next=restored;
  }else{
   next=await profiles.putDraft(id,"compact",data,draft.revision);
  }
  await ctx.answerCbQuery().catch(()=>console.warn("[PROFILE_NAVIGATION_ACK_FAILED]"));acknowledged=true;
  await render(ctx.telegram,id,next,save?"✅ 保存しました。公開内容を更新するには「保存・3掲示板へ投稿」を押してください。":"");
 }catch{
  const message=persisted?"保存は完了しました。画面を開き直してください。":
   "操作を完了できませんでした。プロフィールを開き直して保存状態を確認してください。";
  if(!acknowledged)await ctx.answerCbQuery(message,{show_alert:true}).catch(()=>undefined);
  else await ctx.reply(message);
 }
}
async function resumeOrigin(ctx:Context,origin:Origin):Promise<void>{
 if(!ctx.from)return;
 if(origin==="recruit")await startCompactRecruitmentEditor(ctx.telegram,ctx.from.id);
 else if(origin==="room")await startRoomEditor(ctx.telegram,ctx.from.id);
 else if(origin==="application")await resumeApplicationEditor(ctx.telegram,ctx.from.id);
 else await editMessageToDmPostingMenu(ctx,ctx.from.id);
}
function assertSourceScreen(d:any,ctx:Context):void{
 const bound=Number(d?.data?.screenMessageId);
 const clicked=ctx.callbackQuery && "message" in ctx.callbackQuery?
  ctx.callbackQuery.message?.message_id:undefined;
 if(Number.isSafeInteger(bound)&&bound>0&&clicked!==bound)
  throw Error("PROFILE_SOURCE_SCREEN_STALE");
}
export function sourceData(d:Record<string,unknown>):ProfileDraft["data"]{
 const nickname=typeof d.nickname==="string"?d.nickname:undefined;
 const title=typeof d.title==="string"?d.title:undefined;
 const h=Number(d.heightCm),w=Number(d.weightKg),a=Number(d.age);
 const identity=nickname&&[h,w,a].every(x=>Number.isSafeInteger(x)&&x>0)?
  {nickname,heightCm:h,weightKg:w,age:a}:{};
 return {
  ...identity,title,position:isProfilePosition(String(d.position??""))?String(d.position) as typeof PROFILE_POSITIONS[number]:undefined,
  pr:typeof d.body==="string"?d.body:typeof d.description==="string"?d.description:undefined,
  purposeCodes:Array.isArray(d.purposeCodes)?d.purposeCodes as string[]:[],
  placeCodes:Array.isArray(d.placeCodes)?d.placeCodes as string[]:[],
  likeTags:validLikeTags(Array.isArray(d.likeTags)?d.likeTags as LikeTag[]:[]),
  loveTags:validLikeTags(Array.isArray(d.loveTags)?d.loveTags as LikeTag[]:[])
 };
}
export function registerCompactProfileHandlers(bot:Telegraf):void{
 const rejectOrRefresh=async(ctx:Context,d:ProfileDraft|null,rev:number,message:string)=>{
  const clicked=ctx.callbackQuery&&"message" in ctx.callbackQuery?ctx.callbackQuery.message?.message_id:undefined;
  const refresh=!!d&&rev<d.revision&&active(d,d.revision)&&
   Number.isSafeInteger(clicked)&&clicked===d.data.screenMessageId;
  await ctx.answerCbQuery(refresh?"現在の画面に更新します。もう一度操作してください。":message)
   .catch(()=>console.warn("[PROFILE_NAVIGATION_ACK_FAILED]"));
  if(refresh&&d)await refreshCompactProfileScreen(ctx,d);
 };
 bot.action(/^pc:(\d+):(deleteposts|deletepostsconfirm|deletepostsback):([a-f0-9]{24})$/,async ctx=>{
  if(ctx.chat?.type!=="private")return;
  const id=ctx.from.id,revision=Number(ctx.match[1]);
  const d=await profiles.getDraft(id);
  if(!active(d,revision)||d.step!=="compact"||d.data.screenMessageId!==ctx.callbackQuery.message?.message_id){
   await ctx.answerCbQuery("古い操作です");return;
  }
  const rows=await profiles.listProfilePublications(id),digest=compactProfilePublicationDigest(rows);
  if(ctx.match[2]==="deletepostsback"){
   await ctx.answerCbQuery();await render(ctx.telegram,id,d);return;
  }
  if(!digest||digest!==ctx.match[3]){
   await ctx.answerCbQuery("投稿状態が変更されています");await render(ctx.telegram,id,d);return;
  }
  if(ctx.match[2]==="deleteposts"){
   await ctx.answerCbQuery();
   await ctx.editMessageText("公開済みプロフィール投稿を削除します。保存済みプロフィールは保持します。削除しますか？",Markup.inlineKeyboard([
    [button("🗑 削除する",`pc:${revision}:deletepostsconfirm:${digest}`,"danger")],
    [button("↩ 戻る",`pc:${revision}:deletepostsback:${digest}`)]
   ]));return;
  }
  await ctx.answerCbQuery("投稿を削除しています");
  const targets=rows.filter(p=>p.status==="published"&&Number.isSafeInteger(p.messageId)&&p.messageId>0);
  let confirmed=0;
  for(const p of targets){
   try{await hidePublishedProfile(ctx.telegram,id,p.chatId,p.threadId,"delete");confirmed++;}
   catch{break;}
  }
  await render(ctx.telegram,id,d,confirmed===targets.length?"✅ 公開済みプロフィール投稿を削除しました。保存済みプロフィールは保持しています。":`削除確認済み：${confirmed}/${targets.length}件。未確認の投稿は自動再実行しません。`);
 });
 bot.action(/^pc:from:(recruit|room|application)$/,async ctx=>{
  if(ctx.chat?.type!=="private")return;
  const source=ctx.match[1] as Origin;
  let acknowledged=false;
  try{
   let seed:ProfileDraft["data"]={};
   if(source==="application"){
    const row=await pool.query(
     "SELECT draft,screen_message_id FROM announcement_application_sessions WHERE applicant_user_id=$1 AND draft_step IN ('preview','awaiting_text') AND expires_at>NOW()",
     [ctx.from.id]);
    if(row.rows.length!==1||Number(row.rows[0].screen_message_id)!==ctx.callbackQuery.message?.message_id)
     throw Error("PROFILE_SOURCE_SCREEN_STALE");
    seed=sourceData(row.rows[0].draft as Record<string,unknown>);
   }else{
    const d=await getPostDraft(ctx.from.id,source==="room"?"room":"announcement");
    if(!d||(source==="recruit"&&d.data.recruitmentFlow!=="compact"))
     throw Error("PROFILE_SOURCE_DRAFT_MISSING");
    assertSourceScreen(d,ctx);
    seed=sourceData(d.data);
   }
   await ctx.answerCbQuery();
   acknowledged=true;
   await startCompactProfileEditor(ctx,source,seed);
  }catch{
   // Telegram rejects a second answerCallbackQuery after it has been
   // acknowledged. Previously this swallowed all errors from opening the
   // profile, making the button appear to do nothing.
   if(!acknowledged){
    await ctx.answerCbQuery("元の入力画面を確認できません。開き直してください。",{show_alert:true}).catch(()=>undefined);
   }else{
    await ctx.reply("プロフィール画面を開けませんでした。元の募集・応募の入力内容は保持されています。もう一度「プロフ登録」を押してください。");
   }
  }
 });
 bot.action(/^pc:(\d+):open:(position|like|love|purpose|place)$/,async ctx=>{
  if(ctx.chat?.type!=="private")return;
  const d=await profiles.getDraft(ctx.from.id),r=Number(ctx.match[1]);
  if(!active(d,r)||d.step!=="compact"){await rejectOrRefresh(ctx,d,r,"古い操作です");return;}
  const next=await profiles.putDraft(ctx.from.id,"compact_panel",{
   ...d.data,compactPanel:ctx.match[2] as Panel,compactCategory:null,compactPage:0},r);
  await ctx.answerCbQuery().catch(()=>console.warn("[PROFILE_NAVIGATION_ACK_FAILED]"));await render(ctx.telegram,ctx.from.id,next);
 });
 bot.action(/^pc:(\d+):cat:(\d+)$/,async ctx=>{
  if(ctx.chat?.type!=="private")return;
  const r=Number(ctx.match[1]),cat=Number(ctx.match[2]);
  const d=await profiles.getDraft(ctx.from.id);
  if(!active(d,r)||d.step!=="compact_panel"||
    !["like","love"].includes(String(d.data.compactPanel))||
    typeof d.data.compactCategory==="number"||!LIKE_CATEGORIES[cat]){
   await ctx.answerCbQuery("古い分類です");return;
  }
  const next=await profiles.putDraft(ctx.from.id,"compact_panel",{
   ...d.data,compactCategory:cat,compactPage:0},r);
  await ctx.answerCbQuery().catch(()=>console.warn("[PROFILE_NAVIGATION_ACK_FAILED]"));await render(ctx.telegram,ctx.from.id,next);
 });
 bot.action(/^pc:(\d+):page:(\d+)$/,async ctx=>{
  if(ctx.chat?.type!=="private")return;
  const r=Number(ctx.match[1]),page=Number(ctx.match[2]);
  const d=await profiles.getDraft(ctx.from.id);
  if(!active(d,r)||d.step!=="compact_panel"||
    !["like","love"].includes(String(d.data.compactPanel))||
    typeof d.data.compactCategory!=="number"){
   await ctx.answerCbQuery("古いページです");return;
  }
  try{likePageBounds(d.data.compactCategory,page);}catch{await ctx.answerCbQuery("無効なページです");return;}
  const next=await profiles.putDraft(ctx.from.id,"compact_panel",{...d.data,compactPage:page},r);
  await ctx.answerCbQuery().catch(()=>console.warn("[PROFILE_NAVIGATION_ACK_FAILED]"));await render(ctx.telegram,ctx.from.id,next);
 });
 bot.action(/^pc:(\d+):savepanel$/,async ctx=>{
  if(ctx.chat?.type!=="private")return;
  const rev=Number(ctx.match[1]),d=await profiles.getDraft(ctx.from.id);
  if(!active(d,rev)||d.step!=="compact_panel"||
     !["like","love"].includes(String(d.data.compactPanel))){
   await ctx.answerCbQuery("古い操作です");return;
  }
  const next=await profiles.putDraft(ctx.from.id,"compact",{
   ...d.data,compactPanel:undefined,compactCategory:null,compactPage:0},rev);
  await ctx.answerCbQuery().catch(()=>console.warn("[PROFILE_NAVIGATION_ACK_FAILED]"));await render(ctx.telegram,ctx.from.id,next);
 });
 bot.action(/^pc:(\d+):pick:(\d+)$/,async ctx=>{
  if(ctx.chat?.type!=="private")return;
  const r=Number(ctx.match[1]),index=Number(ctx.match[2]),d=await profiles.getDraft(ctx.from.id);
  if(!active(d,r)||d.step!=="compact_panel"||!validPanel(d.data.compactPanel)){
   await rejectOrRefresh(ctx,d,r,"古い選択です");return;
  }
  const p=d.data.compactPanel,x=d.data;
  let updated:ProfileDraft["data"]={...x};
  if(p==="position"){
   if(!PROFILE_POSITIONS[index]){await ctx.answerCbQuery("無効です");return;}
   updated.position=PROFILE_POSITIONS[index];
  }else if(p==="purpose"){
   const value=PURPOSE_TAGS[index];
   if(!value){await ctx.answerCbQuery("無効です");return;}
   const old=x.purposeCodes??[];
   updated.purposeCodes=old.includes(value)?old.filter(t=>t!==value):[...old,value];
  }else if(p==="place"){
   const value=PLACE_TAGS[index];
   if(!value){await ctx.answerCbQuery("無効です");return;}
   const old=x.placeCodes??[];
   const location=value==="足あり"?
    old.includes("場所あり")?"場所あり":old.includes("場所なし")?"場所なし":null:
    old.includes(value)?null:value;
   const transport=value==="足あり"?!old.includes("足あり"):old.includes("足あり");
   updated.placeCodes=normalizePlaceCodes(location,transport);
  }else{
   const category=x.compactCategory,page=x.compactPage??0;
   if(typeof category!=="number"){await ctx.answerCbQuery("分類を選択してください");return;}
   const bounds=likePageBounds(category,page);
   if(index<bounds.start||index>=bounds.end){await ctx.answerCbQuery("古い選択です");return;}
   const field=p==="like"?"likeTags":"loveTags";
   updated={...x,[field]:toggleLike(tags(x,p),category,index)};
  }
  const next=await profiles.putDraft(ctx.from.id,"compact_panel",updated,r);
  await ctx.answerCbQuery().catch(()=>console.warn("[PROFILE_NAVIGATION_ACK_FAILED]"));await render(ctx.telegram,ctx.from.id,next);
 });
 bot.action(/^pc:(\d+):(back|media|appearance|save|cancel|album)$/,async ctx=>{
  if(ctx.chat?.type!=="private")return;
  const r=Number(ctx.match[1]),action=ctx.match[2];
  const d=await profiles.getDraft(ctx.from.id);
  if(!active(d,r)){
   if(action==="back"||action==="appearance"||action==="media")await rejectOrRefresh(ctx,d,r,"古い画面です");
   else await ctx.answerCbQuery("古い画面です");
   return;
  }
  if(action==="album"){
   await ctx.answerCbQuery();
   const album=d.data.media??[];
   if(!album.length){await ctx.telegram.sendMessage(ctx.from.id,"アルバムはまだ空です。");return;}
   const profile={...d.data,media:album} as Awaited<ReturnType<typeof getProfile>>;
   try{await sendProfileAlbum(ctx.telegram,ctx.from.id,profile!);}
   catch{await ctx.telegram.sendMessage(ctx.from.id,"アルバムを表示できませんでした。");}
   return;
  }
  if(action==="cancel"){
   const origin=origins.has(d.data.compactOrigin as Origin)?d.data.compactOrigin as Origin:"profile";
   await profiles.discardDraft(ctx.from.id,r);
   await ctx.answerCbQuery();await resumeOrigin(ctx,origin);return;
  }
  if(action==="save"){
   if(!ctx.from.username){await ctx.answerCbQuery("usernameを登録してください。",{show_alert:true});return;}
   if(!d.data.title?.trim()||!d.data.nickname||!d.data.position||!d.data.heightCm||
      !d.data.weightKg||!d.data.age||!isProfilePosition(d.data.position)){
    await ctx.answerCbQuery("タイトル・基本情報・ポジションを入力してください。",{show_alert:true});
    return;
   }
   let profile:Awaited<ReturnType<typeof profiles.savePrivateDraft>>;
   try{profile=await profiles.savePrivateDraft(ctx.from.id,r,ctx.from.username??null);}
   catch{
    await ctx.answerCbQuery("保存できませんでした。入力内容を確認して再度お試しください。",{show_alert:true}).catch(()=>undefined);
    return;
   }
   // An expired callback acknowledgement must not stop publication after DB save.
   await ctx.answerCbQuery("保存しました。公開先を確認しています").catch(()=>undefined);
   const origin=origins.has(d.data.compactOrigin as Origin)?d.data.compactOrigin as Origin:"profile";
   // Saving the owner's original must survive any incomplete Telegram delivery.
   // Each board uses its existing delivery/publication ledger for safe retry.
   let notice:string;
   try{
    const result=await publishProfileToAllBoards(ctx.telegram,ctx.from.id,profile);
    const incomplete=result.unconfirmed+result.blocked;
    notice=(incomplete?"⚠️ プロフィールは保存済みです。一部の掲示板は反映未確認です。":
     "✅ プロフィールを3掲示板の「みんなのプロフ」に反映しました。")+
     "（新規"+result.published+"・更新"+result.updated+"・変更なし"+result.unchanged+
     "・未確認"+result.unconfirmed+"・保留"+result.blocked+"）";
   }catch{
    notice="⚠️ プロフィールは保存しましたが、3掲示板への投稿完了は確認できません。"+
     "一部が投稿済みの可能性があるため、自動再送はしません。";
   }
   try{
    await showWizardScreen(ctx.telegram,ctx.from.id,d.data.screenMessageId,
     notice+"\n"+renderProfileBasicPreview(profile,ctx.from.username??""),
     Markup.inlineKeyboard([[button("↩ 元の操作へ戻る","pc:return:"+origin)]]),"HTML");
   }catch{
    await ctx.reply("保存は完了しました。表示を更新できなかったため、プロフィールを開き直してください。").catch(()=>undefined);
   }
   return;
  }
  if(action==="appearance"){
   const next=await profiles.putDraft(ctx.from.id,"appearance",d.data,r);
   await ctx.answerCbQuery().catch(()=>console.warn("[PROFILE_APPEARANCE_ACK_FAILED]"));
   // Existing appearance handler owns the adopted hair/body/area screens.
   await ctx.editMessageText(appearanceText(next.data),appearanceKeyboard(next.revision));
   return;
  }
  if(action==="media"){
   const next=await profiles.putDraft(ctx.from.id,"compact_media",d.data,r);
   await ctx.answerCbQuery().catch(()=>console.warn("[PROFILE_NAVIGATION_ACK_FAILED]"));await render(ctx.telegram,ctx.from.id,next);return;
  }
  if(d.step==="compact_panel"&&
     ["like","love"].includes(String(d.data.compactPanel))&&
     typeof d.data.compactCategory==="number"){
   const next=await profiles.putDraft(ctx.from.id,"compact_panel",{
    ...d.data,compactCategory:null,compactPage:0},r);
   await ctx.answerCbQuery().catch(()=>console.warn("[PROFILE_NAVIGATION_ACK_FAILED]"));await render(ctx.telegram,ctx.from.id,next);return;
  }
  const next=await profiles.putDraft(ctx.from.id,"compact",{
   ...d.data,compactPanel:undefined,compactCategory:null,replaceMediaId:undefined},r);
  await ctx.answerCbQuery().catch(()=>console.warn("[PROFILE_NAVIGATION_ACK_FAILED]"));await render(ctx.telegram,ctx.from.id,next);
 });
 bot.action(/^pc:return:(profile|recruit|room|application)$/,async ctx=>{
  if(ctx.chat?.type!=="private")return;
  await ctx.answerCbQuery();await resumeOrigin(ctx,ctx.match[1] as Origin);
 });
 bot.on("text",async(ctx,next)=>{
  if(ctx.chat.type!=="private"||ctx.message.text.startsWith("/")||
    await currentDmTextOwner(ctx.from.id)!=="profile")return next();
  const d=await profiles.getDraft(ctx.from.id);
  if(!d||!["compact","compact_media"].includes(d.step))return next();
  const deleted=await removeUserWizardInput(ctx.telegram,ctx.chat.id,ctx.message.message_id);
  const notice=deleted?"":"⚠️ 送信メッセージを自動削除できませんでした。手動で削除してください。";
  let committed:ProfileDraft|undefined;
  try{
   if(d.step==="compact"){
    const text=ctx.message.text;
    let parsed:Partial<ProfileDraft["data"]>;
    if(text.trim().split(/\r?\n/).length===2){
     parsed=parseProfileBasic(text);
    }else{
     const input=parseRecruitmentMessage(text,false);
     parsed={title:input.title,nickname:input.nickname,heightCm:input.heightCm,
      weightKg:input.weightKg,age:input.age,pr:input.body||null};
    }
    committed=await profiles.putDraft(ctx.from.id,"compact",{...d.data,...parsed},d.revision);
    await render(ctx.telegram,ctx.from.id,committed,notice);
   }else{
    const data=updateCompactAlbumText(d.data,ctx.message.text);
    committed=await profiles.putDraft(ctx.from.id,"compact_media",data,d.revision);
    await render(ctx.telegram,ctx.from.id,committed,notice);
   }
  }catch(e){
   if(committed)throw e; // stored input is authoritative; never render the older revision
   await render(ctx.telegram,ctx.from.id,d,
    "⚠️ "+(e instanceof Error?e.message:"入力を確認してください。")+(notice?"\n"+notice:""));
  }
 });
 const mediaInput=async(ctx:Context,next:()=>Promise<unknown>,kind:"photo"|"video")=>{
  if(ctx.chat?.type!=="private"||!ctx.from||
    await currentDmTextOwner(ctx.from.id)!=="profile")return next();
  const d=await profiles.getDraft(ctx.from.id);
  if(!d||d.step!=="compact_media")return next();
  const message=ctx.message;
  if(!message)return next();
  const photo=kind==="photo"&&"photo" in message?message.photo.at(-1):undefined;
  const video=kind==="video"&&"video" in message?message.video:undefined;
  const fileId=photo?.file_id??video?.file_id;
  if(!fileId)return next();
  const entry:ProfileMediaItem={
   type:kind,fileId,sourceMessageId:message.message_id,
   ...("media_group_id" in message&&typeof message.media_group_id==="string"?
    {mediaGroupId:message.media_group_id}:{})
  };
  const deleted=await removeUserWizardInput(ctx.telegram,ctx.chat.id,message.message_id);
  const notice=deleted?"":"⚠️ 媒体メッセージを削除できません。手動で削除してください。";
  try{
   const data=updateCompactAlbumMedia(d.data,entry);
   const next=await profiles.putDraft(ctx.from.id,"compact_media",data,d.revision);
   await render(ctx.telegram,ctx.from.id,next,notice);
  }catch(e){
   await render(ctx.telegram,ctx.from.id,d,
    "⚠️ "+(e instanceof Error&&e.message==="PROFILE_ALBUM_FULL"?
     "アルバムは5件までです。差し替えるか、既存の項目を削除してください。":
     "アルバムへの登録に失敗しました。")+(notice?"\n"+notice:""));
  }
  return;
 };
 bot.on("photo",async(ctx,next)=>mediaInput(ctx,next,"photo"));
 bot.on("video",async(ctx,next)=>mediaInput(ctx,next,"video"));
}
