import { pool } from "../db/index.js";
import {assertMenuOrigin, decodeMenuStartPayload,tokenHash, type MenuOrigin} from "./menuOrigin.js";
export async function activateMenuOrigin(
 telegramUserId:number,startPayload:string
):Promise<MenuOrigin>{
 if(!Number.isSafeInteger(telegramUserId)||telegramUserId<=0)
  throw new Error("MENU_ACTOR_INVALID");
 const digest=tokenHash(decodeMenuStartPayload(startPayload));
 const c=await pool.connect();
 try{
  await c.query("BEGIN");
  const found=await c.query(
   `SELECT t.panel_id,t.feature,p.chat_id,p.message_thread_id
    FROM board_menu_entry_tokens t JOIN board_menu_panels p ON p.panel_id=t.panel_id
    WHERE t.token_hash=$1 AND t.enabled=TRUE AND t.expires_at>NOW()
      AND p.state='published'`,[digest]);
  if(found.rows.length!==1)throw new Error("MENU_ORIGIN_NOT_VERIFIED");
  const item=found.rows[0];
  if(startPayload.startsWith("r_")&&item.feature!=="announcement")
   throw new Error("RECRUITMENT_MENU_FEATURE_NOT_VERIFIED");
  const origin:MenuOrigin={
   panelId:Number(item.panel_id),feature:item.feature,
   chatId:Number(item.chat_id),threadId:Number(item.message_thread_id)
  };
  assertMenuOrigin(origin);
  await c.query(
   `INSERT INTO board_menu_sessions(owner_user_id,token_hash,feature,expires_at)
    VALUES($1,$2,$3,NOW()+INTERVAL '24 hours')
    ON CONFLICT(owner_user_id) DO UPDATE SET
      token_hash=EXCLUDED.token_hash,feature=EXCLUDED.feature,
      created_at=NOW(),expires_at=EXCLUDED.expires_at`,
   [telegramUserId,digest,origin.feature]);
  // A new validated M2 entry supersedes any earlier pinned Topic doorway.
  await c.query("DELETE FROM topic_dm_entry_sessions WHERE owner_user_id=$1",[telegramUserId]);
  await c.query("COMMIT");
  return origin;
 }catch(e){await c.query("ROLLBACK");throw e;}finally{c.release();}
}
/** Identify only the search button on a currently published L0 general guide.
 * A combined national/video/category board can share the guide panel's tokens.
 * Other posting panels and regional search buttons must keep their own routes.
 */
export async function isGeneralGuideSearchEntry(chatId:number,messageId:number,payload:string):Promise<boolean>{
 if(!Number.isSafeInteger(chatId)||chatId>=0||!Number.isSafeInteger(messageId)||messageId<=0)return false;
 const token=payload==="search"?null:/^m_[A-Za-z0-9_-]{32}$/.test(payload)?
  tokenHash(decodeMenuStartPayload(payload)):undefined;
 if(token===undefined)return false;
 const q=await pool.query(
  `SELECT 1 FROM board_menu_panels p
    WHERE p.chat_id=$1 AND p.panel_type='general_guide' AND p.state='published'
      AND (p.message_id=$2 OR EXISTS(
        SELECT 1 FROM topic_board_posts b WHERE b.chat_id=p.chat_id
          AND b.message_id=$2 AND b.state='published'
          AND b.board_key IN ('national','video','category')))
      AND ($3::text IS NULL OR EXISTS(
        SELECT 1 FROM board_menu_entry_tokens t WHERE t.panel_id=p.panel_id
          AND t.token_hash=$3 AND t.feature='search' AND t.enabled=TRUE AND t.expires_at>NOW()))`,
  [chatId,messageId,token]);
 return q.rows.length===1;
}
export async function currentMenuOrigin(userId:number):Promise<MenuOrigin|null>{
 const r=await pool.query(
  `SELECT p.panel_id,p.chat_id,p.message_thread_id,s.feature
   FROM board_menu_sessions s
   JOIN board_menu_entry_tokens t ON t.token_hash=s.token_hash
   JOIN board_menu_panels p ON p.panel_id=t.panel_id
   WHERE s.owner_user_id=$1 AND s.expires_at>NOW()
      AND t.enabled=TRUE AND t.expires_at>NOW() AND p.state='published'`,
  [userId]);
 if(r.rows.length===1){
  const x=r.rows[0];
  const origin:MenuOrigin={panelId:Number(x.panel_id),chatId:Number(x.chat_id),
   threadId:Number(x.message_thread_id),feature:x.feature};
  assertMenuOrigin(origin);
  return origin;
 }
 return null;
}

/** Return to the exact existing posting menu that opened this Bot DM.
 * Fail closed when origin or published message is absent; never invent a URL.
 */
export async function verifiedPostingMenuReturnUrl(userId:number):Promise<string|null>{
 if(!Number.isSafeInteger(userId)||userId<=0)throw new Error("MENU_ACTOR_INVALID");
 const r=await pool.query(
  `SELECT p.chat_id,p.message_thread_id,p.message_id
   FROM board_menu_sessions s
   JOIN board_menu_entry_tokens t ON t.token_hash=s.token_hash
   JOIN board_menu_panels p ON p.panel_id=t.panel_id
   WHERE s.owner_user_id=$1 AND s.expires_at>NOW()
     AND t.enabled=TRUE AND t.expires_at>NOW()
     AND p.panel_type='posting' AND p.state='published'
     AND p.message_id IS NOT NULL AND p.pinned=TRUE
     AND p.verified_at IS NOT NULL`,[userId]);
 if(r.rows.length!==1)return null;
 const row=r.rows[0];
 const chatId=String(row.chat_id);
 const messageId=Number(row.message_id);
 const threadId=Number(row.message_thread_id);
 if(!/^-100[1-9]\d+$/.test(chatId)||
    !Number.isSafeInteger(messageId)||messageId<1||
    !Number.isSafeInteger(threadId)||threadId<1)return null;
 return "https://t.me/c/"+chatId.slice(4)+"/"+messageId;
}
