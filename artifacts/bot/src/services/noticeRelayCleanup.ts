/** Both terminal cleanup owners must honor the same DM relay receipt boundary.
 * Called only within the existing cleanup transaction with source rows locked.
 * Never delete an active input session or an uncertain Telegram send receipt. */
import type {PoolClient} from "pg";
export async function purgeConfirmedNoticeRelay(client:PoolClient,ids:number[]):Promise<void>{
 if(!ids.length)return;
 const check=await client.query(`SELECT
  EXISTS(SELECT 1 FROM notice_dm_sessions WHERE announcement_id=ANY($1::bigint[]) AND expires_at>NOW()) AS active,
  EXISTS(SELECT 1 FROM notice_direct_messages WHERE announcement_id=ANY($1::bigint[]) AND state<>'sent') AS unresolved`,[ids]);
 if(check.rows[0]?.active||check.rows[0]?.unresolved)throw Error("NOTICE_RELAY_NOT_SETTLED");
 await client.query("DELETE FROM notice_dm_sessions WHERE announcement_id=ANY($1::bigint[]) AND expires_at<=NOW()",[ids]);
 await client.query("DELETE FROM notice_direct_messages WHERE announcement_id=ANY($1::bigint[]) AND state='sent'",[ids]);
 // A concurrent unconfirmed child must force the parent transaction to roll
 // back, not be silently erased. Parent FK also enforces this invariant.
}
