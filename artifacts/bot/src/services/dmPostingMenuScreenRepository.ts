import { pool } from "../db/index.js";

export async function getDmPostingMenuScreenId(userId: number): Promise<number | null> {
  if (!Number.isSafeInteger(userId) || userId <= 0) throw new Error("DM_POSTING_MENU_ACTOR_INVALID");
  const r = await pool.query(
    "SELECT screen_message_id FROM dm_posting_menu_screens WHERE owner_user_id=$1",
    [userId],
  );
  if (r.rows.length !== 1) return null;
  const id = Number(r.rows[0].screen_message_id);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

export async function bindDmPostingMenuScreenId(userId: number, messageId: number): Promise<void> {
  if (!Number.isSafeInteger(userId) || userId <= 0) throw new Error("DM_POSTING_MENU_ACTOR_INVALID");
  if (!Number.isSafeInteger(messageId) || messageId <= 0) throw new Error("DM_POSTING_MENU_SCREEN_INVALID");
  await pool.query(
    `INSERT INTO dm_posting_menu_screens(owner_user_id,screen_message_id,updated_at)
     VALUES($1,$2,NOW())
     ON CONFLICT(owner_user_id) DO UPDATE SET
       screen_message_id=EXCLUDED.screen_message_id,updated_at=NOW()`,
    [userId, messageId],
  );
}