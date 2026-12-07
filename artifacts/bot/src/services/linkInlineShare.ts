/** Registered inline sharing of the existing link-button post source.
 * Same owner, data model, URL validation and Telegram IDs; no second publisher.
 */
import {randomBytes,createHash} from "node:crypto";
import {pool} from "../db/index.js";
import {approvedCampaignEntities} from "./telegramDispatcher.js";
import {validateLinkDraft,type LinkDraft} from "./linkButtonDomain.js";
import {linkRichPublication,linkUrlKeyboardRows} from "./linkRichPreview.js";

export type LinkShareReceipt={code:string;sourceId:string};
export type LinkInlinePost={ownerId:number;sourceId:string;draft:LinkDraft;campaign?:boolean};

export async function registerLinkShare(ownerId:number,revision:number,draft:LinkDraft):Promise<LinkShareReceipt>{
 return registerShare(ownerId,revision,draft);
}
export function campaignShareCode(link:string):string{
 if(!/^[A-Za-z0-9_-]{24}$/.test(link))throw Error("LINK_CAMPAIGN_INVALID");
 return createHash("sha256").update("campaign-share:"+link).digest("base64url").slice(0,24);
}
export async function registerCampaignLinkShare(ownerId:number,link:string,draft:LinkDraft):Promise<LinkShareReceipt>{
 return registerShare(ownerId,1,draft,link);
}
async function registerShare(ownerId:number,revision:number,draft:LinkDraft,campaignLink?:string):Promise<LinkShareReceipt>{
 if(!Number.isSafeInteger(ownerId)||ownerId<=0||
  !Number.isSafeInteger(revision)||revision<=0)throw Error("LINK_OWNER_REVISION_INVALID");
 validateLinkDraft(draft);
 const key=campaignLink?"campaign-share:"+campaignLink:"link:"+ownerId+":"+revision;
 const code=campaignLink?campaignShareCode(campaignLink):randomBytes(18).toString("base64url");
 const media=draft.media??null;
 const q=await pool.query(
  `INSERT INTO link_button_posts
    (request_key,owner_user_id,content,buttons,columns,media_kind,media_file_id,
     media_caption,caption_above,share_code,media_extras)
   VALUES ($1,$2,$3,$4::jsonb,$5,$6,$7,$8,$9,$10,$11::jsonb)
   ON CONFLICT(request_key) DO UPDATE SET
     request_key=EXCLUDED.request_key,
     content=CASE WHEN $12::boolean THEN EXCLUDED.content ELSE link_button_posts.content END,
     buttons=CASE WHEN $12::boolean THEN EXCLUDED.buttons ELSE link_button_posts.buttons END
   WHERE link_button_posts.owner_user_id=EXCLUDED.owner_user_id
     AND (NOT $12::boolean OR (link_button_posts.share_code=EXCLUDED.share_code AND link_button_posts.status='draft'))
   RETURNING link_post_id,owner_user_id,content,buttons,columns,media_kind,
     media_file_id,media_caption,caption_above,share_code,media_extras`,
  [key,ownerId,draft.text,JSON.stringify(draft.buttons),draft.columns,
   media?.type??null,media?.fileId??null,media?.caption??null,draft.captionAbove===true,code,
   JSON.stringify(draft.mediaExtras??[]),!!campaignLink]);
 if(q.rows.length!==1)throw Error("LINK_SHARE_REGISTER_UNCONFIRMED");
 const row=q.rows[0];
 const persisted:LinkDraft={text:String(row.content),buttons:row.buttons,
  columns:Number(row.columns) as 1|2|3,
  ...(row.media_kind?{media:{type:row.media_kind,fileId:row.media_file_id,
    ...(row.media_caption?{caption:row.media_caption}:{})}}:{}),
  mediaExtras:Array.isArray(row.media_extras)?row.media_extras:[],
  captionAbove:row.caption_above===true};
 const normal=(v:LinkDraft)=>JSON.stringify({
  text:v.text,
  buttons:v.buttons.map(b=>[b.label,b.url,b.rowStart??null,b.style??null]),
  columns:v.columns,media:v.media?[v.media.type,v.media.fileId,v.media.caption??null]:null,
  mediaExtras:(v.mediaExtras??[]).map(m=>[m.type,m.fileId,m.caption??null]),
  captionAbove:v.captionAbove===true,
 });
 // JSONB reorders object fields, so compare stable tuples, not raw JSON strings.
 if(normal(persisted)!==normal(draft))throw Error("LINK_SHARE_REGISTER_CONFLICT");
 if(!/^[A-Za-z0-9_-]{24}$/.test(row.share_code))
  throw Error("LINK_SHARE_READBACK_INVALID");
 return {sourceId:String(row.link_post_id),code:String(row.share_code)};
}

/** Replace only an owned, registered post. Keep its share code and source ID.
 * The live inline query always re-reads this single persisted record.
 * No partial edit becomes public before a successful database readback.
 */
export async function updateLinkShare(ownerId:number,code:string,draft:LinkDraft):Promise<LinkShareReceipt>{
 if(!Number.isSafeInteger(ownerId)||ownerId<=0||!/^[A-Za-z0-9_-]{24}$/.test(code))
  throw Error("LINK_SHARE_OWNER_CODE_INVALID");
 validateLinkDraft(draft);
 const media=draft.media??null;
 const q=await pool.query(
  `UPDATE link_button_posts SET content=$3,buttons=$4::jsonb,columns=$5,
     media_kind=$6,media_file_id=$7,media_caption=$8,caption_above=$9,
     media_extras=$10::jsonb,revision=revision+1,updated_at=NOW()
   WHERE owner_user_id=$1 AND share_code=$2 AND status='draft'
   RETURNING link_post_id,content,buttons,columns,media_kind,media_file_id,
     media_caption,caption_above,media_extras,share_code`,
  [ownerId,code,draft.text,JSON.stringify(draft.buttons),draft.columns,
   media?.type??null,media?.fileId??null,media?.caption??null,draft.captionAbove===true,
   JSON.stringify(draft.mediaExtras??[])]);
 if(q.rows.length!==1)throw Error("LINK_SHARE_EDIT_TARGET_MISSING");
 const row=q.rows[0];
 const stored:LinkDraft={text:String(row.content),buttons:row.buttons,
  columns:Number(row.columns) as 1|2|3,
  ...(row.media_kind?{media:{type:row.media_kind,fileId:row.media_file_id,
   ...(row.media_caption?{caption:row.media_caption}:{})}}:{}),
  mediaExtras:Array.isArray(row.media_extras)?row.media_extras:[],
  captionAbove:row.caption_above===true};
 const normalize=(d:LinkDraft)=>JSON.stringify({
  text:d.text,buttons:d.buttons.map(b=>[b.label,b.url,b.rowStart??null,b.style??null]),
  columns:d.columns,media:d.media?[d.media.type,d.media.fileId,d.media.caption??null]:null,
  mediaExtras:(d.mediaExtras??[]).map(m=>[m.type,m.fileId,m.caption??null]),
  captionAbove:d.captionAbove===true,
 });
 if(normalize(stored)!==normalize(draft)||row.share_code!==code)
  throw Error("LINK_SHARE_EDIT_READBACK_CONFLICT");
 return {sourceId:String(row.link_post_id),code};
}

export async function readLinkShare(ownerId:number,code:string):Promise<LinkInlinePost|null>{
 const isCampaign=/^cs_[A-Za-z0-9_-]{24}$/.test(code);
 if(!Number.isSafeInteger(ownerId)||ownerId<=0||(!isCampaign&&!/^[A-Za-z0-9_-]{24}$/.test(code)))return null;
 const q=await pool.query(
  `SELECT link_post_id,owner_user_id,content,buttons,columns,media_kind,
      media_file_id,media_caption,caption_above,media_extras FROM link_button_posts
    WHERE share_code=$2 AND status='draft' AND (($3=FALSE AND owner_user_id=$1 AND request_key NOT LIKE 'campaign-share:%') OR ($3=TRUE AND request_key LIKE 'campaign-share:%' AND NOT EXISTS(SELECT 1 FROM tumblr_entry_links l WHERE request_key='campaign-share:'||l.link_id AND l.closed_at IS NOT NULL)))`,[ownerId,isCampaign?code.slice(3):code,isCampaign]);
 if(q.rows.length!==1)return null;
 const row=q.rows[0];
 const draft:LinkDraft={text:row.content,buttons:row.buttons,columns:Number(row.columns) as 1|2|3,
   ...(row.media_kind?{media:{type:row.media_kind,fileId:row.media_file_id,
    ...(row.media_caption?{caption:row.media_caption}:{})}}:{}),
   mediaExtras:Array.isArray(row.media_extras)?row.media_extras:[],
   captionAbove:row.caption_above===true};
 validateLinkDraft(draft);
 return {sourceId:String(row.link_post_id),ownerId,draft,campaign:isCampaign};
}

/** The inline result is the SAME Rich Message shown in the final-preview body.
 * No parallel photo/video-only exporter: mixed Rich media and URL buttons stay intact.
 */
export function linkInlineResult(post:LinkInlinePost):Record<string,unknown>{
 const {draft,sourceId}=post;
 validateLinkDraft(draft);
 return {
  type:"article",id:"link_"+sourceId,
  title:draft.text.slice(0,80)||"🔗 リンク投稿",
  description:"登録済み投稿をそのまま共有します",
  input_message_content:post.campaign&&approvedCampaignEntities(draft.text)?{message_text:draft.text,entities:approvedCampaignEntities(draft.text)}:{rich_message:linkRichPublication(draft)},
  reply_markup:{inline_keyboard:linkUrlKeyboardRows(draft)},
 };
}
