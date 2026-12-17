import { pool } from "../db/index.js";
import type { ProfileBasicDraft, ProfilePosition } from "./profileCore.js";
import {validateAppearance,type AppearanceValues} from "./profileAppearance.js";
import {validateProfileArea,type ProfileAreaValues} from "./profileArea.js";
import {validateProfileMedia,numberProfileMedia,type ProfileMediaItem} from "./profileMedia.js";
import {storeProfilePr,readProfilePr} from "./profilePrStorage.js";
import {validLikeTags,LIKE_CATEGORIES,type LikeTag} from "./profileLike.js";
import {captureProfileSnapshot} from "./profilePublicSnapshot.js";
import {validateAnnouncementTags} from "./announcementTags.js";

export type ProfileDraft = {
  step: "awaiting_basic" | "awaiting_position" | "preview" | "appearance" | "hair" | "body" | "area-blocks" | "area-children" | "media" | "like-categories" | "like-items" | "compact" | "compact_media" | "compact_panel" | "cancelled";
  data: Partial<ProfileBasicDraft> & AppearanceValues & ProfileAreaValues & { screenMessageId?: number;pr?:string|null;prRef?:string|null;media?:ProfileMediaItem[];replaceMediaId?:number;mediaNextId?:number;mediaPage?:number;likeTags?:LikeTag[];likeCategory?:number;likePage?:number;loveTags?:LikeTag[];tagPurpose?:"like"|"love";title?:string;purposeCodes?:string[];placeCodes?:string[];compactPanel?:"position"|"like"|"love"|"purpose"|"place";compactCategory?:number|null;compactPage?:number;compactOrigin?:string };
  revision: number;
};
export type SavedProfile = ProfileBasicDraft & AppearanceValues & ProfileAreaValues & {pr?:string|null;prRef?:string|null;media?:ProfileMediaItem[];mediaNextId?:number;likeTags?:LikeTag[];loveTags?:LikeTag[];title?:string;purposeCodes?:string[];placeCodes?:string[]} & {
  position: ProfilePosition;
  username: string | null;
  status: string;
  revision: number;
};
function ownerId(id: number): number {
  if (!Number.isSafeInteger(id) || id <= 0) throw new Error("INVALID_PROFILE_OWNER");
  return id;
}
/** Resolve the durable PR reference for save. Partial section saves must not
 * erase a previously stored PR when the draft JSON omits pr/prRef entirely. */
async function resolveDraftPrReference(
  id:number,
  p:{pr?:string|null;prRef?:string|null},
  existingPrRef:string|null|undefined,
):Promise<string|null>{
 if(p.prRef!==undefined) return p.prRef;
 if(p.pr===null) return null;
 if(typeof p.pr==="string"&&p.pr.trim()) return storeProfilePr(id,p.pr.trim());
 if(p.pr===undefined&&p.prRef===undefined&&existingPrRef) return existingPrRef;
 return null;
}
/** Username is mutable identity metadata, not a profile content revision.
 * An authenticated Telegram actor can update only its own existing record. */
export async function observeProfileUsername(id:number,username:unknown):Promise<boolean>{
 ownerId(id);
 if(username!==null&&username!==undefined&&(typeof username!=="string"||!(/^[A-Za-z0-9_]{5,32}$/).test(username)))
  throw Error("PROFILE_USERNAME_INVALID");
 const result=await pool.query(
  `WITH changed AS (
    UPDATE profiles SET username=$2 WHERE owner_user_id=$1 AND status IN ('private','published')
      AND username IS DISTINCT FROM $2 RETURNING owner_user_id
   ), queued AS (
    UPDATE profile_publications pub SET contact_refresh_state='pending',contact_refresh_at=NOW()
    FROM changed WHERE pub.owner_user_id=changed.owner_user_id AND pub.status='published'
      AND pub.contact_refresh_state IN ('current','pending') RETURNING pub.owner_user_id
   ) SELECT owner_user_id FROM changed`,[id,username??null]);
 return result.rows.length===1;
}
/** Cancel only the active draft; never delete the saved profile. */
export async function discardDraft(id: number, expectedRevision: number): Promise<boolean> {
  if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 1) throw new Error("PROFILE_DRAFT_STALE");
  // Keep a versioned tombstone. Deleting the row would reset revision to 1
  // on restart, allowing a stale mobile callback to cancel the new draft.
  const r = await pool.query(
    "UPDATE profile_drafts SET step='cancelled',data=jsonb_build_object('screenMessageId',data->'screenMessageId'),revision=revision+1,updated_at=NOW() WHERE owner_user_id=$1 AND revision=$2 AND step <> 'cancelled' RETURNING owner_user_id",
    [ownerId(id), expectedRevision],
  );
  return r.rows.length === 1;
}
/** Track the single Bot-owned wizard screen, without changing the callback revision. */
export async function bindScreenMessage(id: number, revision: number, messageId: number): Promise<void> {
  ownerId(id);
  if (!Number.isSafeInteger(revision) || revision < 1 ||
      !Number.isSafeInteger(messageId) || messageId < 1) throw new Error("PROFILE_SCREEN_INVALID");
  const r = await pool.query(
    "UPDATE profile_drafts SET data=jsonb_set(data,'{screenMessageId}',to_jsonb($3::integer),true) WHERE owner_user_id=$1 AND revision=$2 AND step <> 'cancelled' RETURNING owner_user_id",
    [id, revision, messageId]
  );
  if (!r.rows.length) throw new Error("PROFILE_DRAFT_STALE");
}
/** Only the prior Bot screen ID survives completion/cancel, never profile text. */
export async function getLastScreenMessageId(id:number):Promise<number|null>{
 const r=await pool.query(
  "SELECT data->>'screenMessageId' AS screen_id FROM profile_drafts WHERE owner_user_id=$1",
  [ownerId(id)]);
 const value=Number(r.rows[0]?.screen_id);
 return Number.isSafeInteger(value)&&value>0?value:null;
}
export async function getDraft(id: number): Promise<ProfileDraft | null> {
  const r = await pool.query(
    "SELECT step, data, revision FROM profile_drafts WHERE owner_user_id = $1",
    [ownerId(id)]
  );
  if (!r.rows.length || r.rows[0].step === "cancelled") return null;
  const data=r.rows[0].data as ProfileDraft["data"];
  if(data.likeTags!==undefined)data.likeTags=validLikeTags(data.likeTags);
  if(data.loveTags!==undefined)data.loveTags=validLikeTags(data.loveTags);
  if(data.prRef){
    data.pr=await readProfilePr(id,data.prRef);
  }else if(data.prRef===null){
    data.pr=null;
  }
  return {step:r.rows[0].step, data, revision:r.rows[0].revision};
}
export async function putDraft(id: number, step: ProfileDraft["step"],
    data: ProfileDraft["data"], expectedRevision?: number): Promise<ProfileDraft> {
  ownerId(id);
  // No new PR body enters the PostgreSQL JSON draft. The text is stored
  // in a separately mounted, durable, verified object store first.
  const serialized={...data};
  if(serialized.likeTags!==undefined)serialized.likeTags=validLikeTags(serialized.likeTags);
  if(serialized.loveTags!==undefined)serialized.loveTags=validLikeTags(serialized.loveTags);
  if(serialized.media)serialized.media=numberProfileMedia(serialized.media);
  if(typeof serialized.pr==="string"&&serialized.pr.length){
    serialized.prRef=await storeProfilePr(id,serialized.pr);
  }else if(serialized.pr===null){
    serialized.prRef=null;
  }
  delete serialized.pr;
  const r = expectedRevision === undefined
    ? await pool.query(
      "INSERT INTO profile_drafts (owner_user_id,step,data) VALUES ($1,$2,$3::jsonb) ON CONFLICT (owner_user_id) DO UPDATE SET step=EXCLUDED.step,data=EXCLUDED.data,revision=profile_drafts.revision+1,updated_at=NOW() RETURNING step,data,revision",
      [id,step,JSON.stringify(serialized)]
    )
    : await pool.query(
      "UPDATE profile_drafts SET step=$2,data=$3::jsonb,revision=revision+1,updated_at=NOW() WHERE owner_user_id=$1 AND revision=$4 RETURNING step,data,revision",
      [id,step,JSON.stringify(serialized),expectedRevision]
    );
  if (!r.rows.length) throw new Error("PROFILE_DRAFT_STALE");
  const returned=r.rows[0].data as ProfileDraft["data"];
  if(returned.prRef)returned.pr=await readProfilePr(id,returned.prRef);
  else if(returned.prRef===null)returned.pr=null;
  return {step:r.rows[0].step,data:returned,revision:r.rows[0].revision};
}
export async function getProfile(id: number): Promise<SavedProfile | null> {
  const r = await pool.query(
    "SELECT nickname,username,height_cm,weight_kg,age,position,hair,body,region,area,pr,pr_ref,media_next_id,profile_context,status,revision FROM profiles WHERE owner_user_id=$1",
    [ownerId(id)]
  );
  if (!r.rows.length) return null;
  const p = r.rows[0];
  const tagRows=await pool.query(
    "SELECT purpose,category,tag FROM profile_tags WHERE owner_user_id=$1 AND purpose IN ('like','love') ORDER BY purpose,category,tag",[id]);
  const isCurrentTag=(category:string,tag:string)=>LIKE_CATEGORIES.some(c=>c.name===category&&(c.items as readonly string[]).includes(tag));
  // Unknown historical tags remain in SQL; the current UI only edits adopted candidates.
  const likeTags=tagRows.rows.filter((x:{purpose:string;category:string;tag:string})=>x.purpose==="like"&&isCurrentTag(x.category,x.tag))
    .map((x:{category:string;tag:string})=>({category:x.category,tag:x.tag}));
  const loveTags=tagRows.rows.filter((x:{purpose:string;category:string;tag:string})=>x.purpose==="love"&&isCurrentTag(x.category,x.tag))
    .map((x:{category:string;tag:string})=>({category:x.category,tag:x.tag}));
  const mediaRows=await pool.query("SELECT id,item_id,file_id,media_type,source_message_id,media_group_id FROM profile_media WHERE owner_user_id=$1 ORDER BY id",[id]);
  const media:ProfileMediaItem[]=mediaRows.rows.map((m:{id:string|number;item_id:string|number|null;file_id:string;media_type:"photo"|"video";source_message_id:string|number|null;media_group_id:string|null})=>{
    // PostgreSQL BIGINT values arrive as strings with node-postgres.
    const itemId=Number(m.item_id??m.id);
    const sourceMessageId=Number(m.source_message_id??(Number(m.id)+2147483647));
    if(!Number.isSafeInteger(itemId)||itemId<=0||
       !Number.isSafeInteger(sourceMessageId)||sourceMessageId<=0)
      throw Error("PROFILE_MEDIA_PERSISTED_ID_INVALID");
    return {type:m.media_type,itemId,fileId:m.file_id,sourceMessageId,
      ...(m.media_group_id?{mediaGroupId:m.media_group_id}:{})};
  });
  const mediaNextId=Math.max(Number(p.media_next_id),1,...media.map(item=>(item.itemId??0)+1));
  if(!Number.isSafeInteger(mediaNextId)||mediaNextId<1)
    throw Error("PROFILE_MEDIA_COUNTER_INVALID");
  return {nickname:p.nickname, username:p.username,heightCm:p.height_cm,
    weightKg:p.weight_kg,age:p.age,position:p.position,hair:p.hair,body:p.body,region:p.region,area:p.area,
    pr:p.pr_ref?await readProfilePr(id,p.pr_ref):p.pr,prRef:p.pr_ref,media,mediaNextId,likeTags,loveTags,
    title:typeof p.profile_context?.title==="string"?p.profile_context.title:"",
    purposeCodes:Array.isArray(p.profile_context?.purposeCodes)?p.profile_context.purposeCodes:[],
    placeCodes:Array.isArray(p.profile_context?.placeCodes)?p.profile_context.placeCodes:[],
    status:p.status,revision:p.revision};
}
export async function savePrivateDraft(id: number, revision: number,
    username: string | null, keepCompactDraft=false): Promise<SavedProfile> {
  ownerId(id);
  if (!Number.isSafeInteger(revision) || revision < 1) throw new Error("PROFILE_DRAFT_STALE");
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const draft = await client.query(
      "SELECT step,data,revision FROM profile_drafts WHERE owner_user_id=$1 FOR UPDATE",[id]);
    if (!draft.rows.length || draft.rows[0].revision !== revision ||
        !["preview","like-categories","like-items","compact","compact_media","compact_panel",
          "appearance","hair","body","area-blocks","area-children","media"].includes(draft.rows[0].step)) throw new Error("PROFILE_DRAFT_STALE");
    const p = draft.rows[0].data as ProfileBasicDraft & AppearanceValues & ProfileAreaValues & {pr?:string|null;prRef?:string|null;media?:ProfileMediaItem[];mediaNextId?:number;likeTags?:LikeTag[];loveTags?:LikeTag[];title?:string;purposeCodes?:string[];placeCodes?:string[]};
    if (!p || !p.position) throw new Error("PROFILE_INCOMPLETE");
    validateAppearance(p);
    validateProfileArea(p);
    validateProfileMedia(p.media);
    validateAnnouncementTags({purposeCodes:p.purposeCodes??[],placeCodes:p.placeCodes??[]});
    if((p.title??"").length>100)throw Error("PROFILE_TITLE_TOO_LONG");
    const contextProvided=p.title!==undefined||p.purposeCodes!==undefined||p.placeCodes!==undefined;
    const context=JSON.stringify({title:p.title??"",purposeCodes:p.purposeCodes??[],placeCodes:p.placeCodes??[]});
    const numberedMedia=numberProfileMedia(p.media);
    const nextMediaId=Math.max(p.mediaNextId??1,...numberedMedia.map(item=>(item.itemId??0)+1),1);
    if(!Number.isSafeInteger(nextMediaId))throw Error("PROFILE_MEDIA_ID_INVALID");
    const priorIdentity=await client.query("SELECT username,pr_ref FROM profiles WHERE owner_user_id=$1 FOR UPDATE",[id]);
    const prRef=await resolveDraftPrReference(id,p,priorIdentity.rows[0]?.pr_ref??null);
    const saved = await client.query(
      `INSERT INTO profiles (owner_user_id,nickname,username,height_cm,weight_kg,age,position,hair,body,region,area,pr,pr_ref,media_next_id,profile_context,status)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,NULL,$12,$13,$14::jsonb,'private')
       ON CONFLICT (owner_user_id) DO UPDATE SET
         nickname=EXCLUDED.nickname,username=EXCLUDED.username,
         height_cm=EXCLUDED.height_cm,weight_kg=EXCLUDED.weight_kg,
         age=EXCLUDED.age,position=EXCLUDED.position,
         hair=EXCLUDED.hair,body=EXCLUDED.body,
         region=EXCLUDED.region,area=EXCLUDED.area,pr=EXCLUDED.pr,pr_ref=EXCLUDED.pr_ref,media_next_id=EXCLUDED.media_next_id,profile_context=CASE WHEN $15::boolean THEN EXCLUDED.profile_context ELSE profiles.profile_context END,
         revision=profiles.revision+1,updated_at=NOW()
       WHERE profiles.status IN ('private','published')
       RETURNING nickname,username,height_cm,weight_kg,age,position,hair,body,region,area,pr,pr_ref,media_next_id,profile_context,status,revision`,
      [id,p.nickname,username,p.heightCm,p.weightKg,p.age,p.position,p.hair??null,p.body??null,p.region??null,p.area??null,prRef,nextMediaId,context,contextProvided]
    );
    if (!saved.rows.length) throw new Error("PROFILE_SAVE_NOT_ALLOWED");
    if(priorIdentity.rows.length===1&&priorIdentity.rows[0].username!==username)
     await client.query("UPDATE profile_publications SET contact_refresh_state='pending',contact_refresh_at=NOW() WHERE owner_user_id=$1 AND status='published' AND contact_refresh_state IN ('current','pending')",[id]);
    if(p.likeTags!==undefined||p.loveTags!==undefined){
      const catalog=LIKE_CATEGORIES.flatMap(category=>category.items.map((tag,i)=>({
        category:category.name,tag,ordinal:i+1,
      })));
      const catalogCategories=catalog.map(t=>t.category);
      const catalogTags=catalog.map(t=>t.tag);
      await client.query(
        `INSERT INTO profile_tag_catalog(category,tag,ordinal)
         SELECT category,tag,ordinal FROM UNNEST($1::text[],$2::text[],$3::int[])
         AS rows(category,tag,ordinal) ON CONFLICT(category,tag) DO NOTHING`,
        [catalogCategories,catalogTags,catalog.map(t=>t.ordinal)]);
      for(const purpose of ["like","love"] as const){
        const selection=purpose==="like"?p.likeTags:p.loveTags;
        if(selection===undefined)continue;
        const tags=validLikeTags(selection);
        // Delete only recognized keys for this purpose. Unknown historical rows
        // and the opposite purpose are deliberately left untouched.
        await client.query(
          `DELETE FROM profile_tags AS p WHERE p.owner_user_id=$1 AND p.purpose=$2
           AND (p.category,p.tag) IN (
             SELECT category,tag FROM UNNEST($3::text[],$4::text[]) AS t(category,tag)
           )`,
          [id,purpose,catalogCategories,catalogTags]);
        if(tags.length){
          await client.query(
            `INSERT INTO profile_tags(owner_user_id,purpose,category,tag)
             SELECT $1,$2,category,tag FROM UNNEST($3::text[],$4::text[]) AS t(category,tag)
             ON CONFLICT DO NOTHING`,
            [id,purpose,tags.map(t=>t.category),tags.map(t=>t.tag)]);
        }
      }
    }
    if(p.media!==undefined){
      await client.query("DELETE FROM profile_media WHERE owner_user_id=$1",[id]);
      for(const item of numberedMedia){
        await client.query("INSERT INTO profile_media (owner_user_id,item_id,file_id,media_type,source_message_id,media_group_id,public_allowed) VALUES ($1,$2,$3,$4,$5,$6,FALSE)",
         [id,item.itemId,item.fileId,item.type,item.sourceMessageId,item.mediaGroupId??null]);
      }
    }
    if(keepCompactDraft){
      // Save and return to the current editor in the SAME transaction.
      await client.query("UPDATE profile_drafts SET step='compact',data=data - ARRAY['pendingRegion','compactPanel','compactCategory','compactPage','replaceMediaId']::text[],revision=revision+1,updated_at=NOW() WHERE owner_user_id=$1",[id]);
    }else{
      await client.query("UPDATE profile_drafts SET step='cancelled',data=jsonb_build_object('screenMessageId',data->'screenMessageId'),revision=revision+1,updated_at=NOW() WHERE owner_user_id=$1",[id]);
    }
    const x=saved.rows[0];
    // Read referenced text before COMMIT so a storage read failure cannot be
    // misreported as a failed save after the original has already changed.
    const savedPr=x.pr_ref?await readProfilePr(id,x.pr_ref):x.pr;
    await client.query("COMMIT");
    return {nickname:x.nickname,username:x.username,heightCm:x.height_cm,
      weightKg:x.weight_kg,age:x.age,position:x.position,hair:x.hair,body:x.body,region:x.region,area:x.area,pr:savedPr,prRef:x.pr_ref,media:numberedMedia,mediaNextId:Number(x.media_next_id),likeTags:p.likeTags,loveTags:p.loveTags,
      title:x.profile_context?.title??"",purposeCodes:x.profile_context?.purposeCodes??[],placeCodes:x.profile_context?.placeCodes??[],status:x.status,revision:x.revision};
  } catch(e) {
    await client.query("ROLLBACK");
    throw e;
  } finally { client.release(); }
}

/** Profile source owns public-state transitions. MPB only owns delivery.
 * A Telegram success with a DB failure must be reconciled using delivery rows;
 * publishing again is NOT a recovery action.
 */
export type ProfilePublicationRow={
 chatId:number;threadId:number;messageId:number;status:string;syncedRevision:number;removedByDelete?:boolean;
};
export async function listProfilePublications(id:number):Promise<ProfilePublicationRow[]>{
 const r=await pool.query(
  "SELECT chat_id,thread_id,message_id,status,synced_revision,removed_by_delete FROM profile_publications WHERE owner_user_id=$1 ORDER BY chat_id,thread_id",
  [ownerId(id)]);
 return r.rows.map(x=>({chatId:Number(x.chat_id),threadId:Number(x.thread_id),
  messageId:Number(x.message_id),status:String(x.status),syncedRevision:Number(x.synced_revision),removedByDelete:x.removed_by_delete===true}));
}
export async function recordProfilePublication(
 id:number,revision:number,chatId:number,threadId:number,messageId:number,
 profile?:SavedProfile
):Promise<void>{
 ownerId(id);
 if(![revision,threadId,messageId].every(n=>Number.isSafeInteger(n)&&n>0)||
    !Number.isSafeInteger(chatId)||chatId>=0)
  throw new Error("PROFILE_PUBLICATION_INVALID");
 const current=profile??await getProfile(id);
 if(!current||current.revision!==revision)throw new Error("PROFILE_REVISION_CHANGED_AFTER_SEND");
 const snapshot=captureProfileSnapshot(current);
 const c=await pool.connect();
 try{
  await c.query("BEGIN");
  const p=await c.query(
   `UPDATE profiles SET status='published',updated_at=NOW()
    WHERE owner_user_id=$1 AND revision=$2 AND status IN ('private','published')
    RETURNING owner_user_id,username`,[id,revision]);
  if(p.rows.length!==1)throw new Error("PROFILE_REVISION_CHANGED_AFTER_SEND");
  const updated=await c.query(
   `INSERT INTO profile_publications
      (owner_user_id,chat_id,thread_id,message_id,status,synced_revision,
       public_snapshot,pending_revision,updated_at,contact_refresh_state,contact_refresh_at)
    VALUES($1,$2,$3,$4,'published',$5,$6::jsonb,NULL,NOW(),$7,NOW())
    ON CONFLICT(owner_user_id,chat_id,thread_id) DO UPDATE SET
      message_id=EXCLUDED.message_id,status='published',
      synced_revision=EXCLUDED.synced_revision,public_snapshot=EXCLUDED.public_snapshot,
      pending_revision=NULL,last_error=NULL,removed_by_delete=FALSE,updated_at=NOW(),
      contact_refresh_state=EXCLUDED.contact_refresh_state,contact_refresh_at=NOW()
    WHERE profile_publications.synced_revision IS NULL OR
      profile_publications.synced_revision<=EXCLUDED.synced_revision
    RETURNING owner_user_id`,
   [id,chatId,threadId,messageId,revision,JSON.stringify(snapshot),p.rows[0].username===current.username?'current':'pending']);
  if(updated.rows.length!==1)throw Error("PROFILE_PUBLICATION_STALE");
  // Public media is permitted only after explicit source+destination consent,
  // never merely because the profile was privately saved.
  if(snapshot.media?.length){
    await c.query(
      "UPDATE profile_media SET public_allowed=TRUE WHERE owner_user_id=$1 AND item_id=ANY($2::bigint[])",
      [id,snapshot.media.map(item=>item.itemId)]);
  }
  await c.query("COMMIT");
 }catch(e){await c.query("ROLLBACK");throw e;}finally{c.release();}
}
/** Reserve an existing publication for edit-in-place. A Telegram timeout
 * leaves status sync_error; no automatic resend is permitted.
 */
export async function claimProfileRevisionUpdate(
 id:number,revision:number,chatId:number,threadId:number
):Promise<number>{
 ownerId(id);
 if(![revision,threadId].every(x=>Number.isSafeInteger(x)&&x>0)||
    !Number.isSafeInteger(chatId)||chatId>=0)throw Error("PROFILE_PUBLICATION_INVALID");
 const r=await pool.query(
  `UPDATE profile_publications SET status='sync_error',pending_revision=$4,
   last_error='RECONCILE_REQUIRED_IF_AMBIGUOUS',updated_at=NOW()
   WHERE owner_user_id=$1 AND chat_id=$2 AND thread_id=$3
     AND ((status='published' AND synced_revision<$4)
       OR (status='hidden' AND removed_by_delete=FALSE AND synced_revision<=$4))
     AND message_id IS NOT NULL
     AND EXISTS(SELECT 1 FROM profiles WHERE owner_user_id=$1 AND revision=$4)
   RETURNING message_id`,
  [id,chatId,threadId,revision]);
 if(r.rows.length!==1)throw Error("PROFILE_PUBLICATION_UPDATE_NEEDS_RECONCILE");
 return Number(r.rows[0].message_id);
}
