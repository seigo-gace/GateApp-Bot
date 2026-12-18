/** Owner-only registration of the three adopted General announcement routes.
 * General is logical thread 1 in an existing Telegram forum. The owner bridge
 * may bind only these three forums after live owner and Bot admin checks.
 * Ordinary topic bindings and feature release gates remain unchanged.
 */
import type {Telegram} from "telegraf";
import {pool} from "../db/index.js";
import * as targetRepo from "../repositories/targetRepo.js";
import {BOARD_KEYS,BOARD_GROUP_CHAT_IDS,type BoardKey} from "./topicRouting.js";
import {commonAdmissionAnchor} from "../modules/gaybbsApproval/handlers.js";

type Target={target_id:number;target_type:string;owner_user_id:number|string;chat_id:number|string|null};
type GeneralRoute={board:BoardKey;chatId:number;ownerId:number;targetId:number};
export async function verifyGeneralBoards(telegram:Telegram,
 getTarget:(chatId:number)=>Promise<Target|undefined>=targetRepo.getTargetByChatId,
 anchor:(targetId:number)=>Promise<number|null>=commonAdmissionAnchor
):Promise<{routes:GeneralRoute[];anchorId:number}>{
 const bot=await telegram.getMe();
 if(!bot.is_bot||bot.username?.toLowerCase()!=="gaybbs_bot")throw Error("BRIDGE_BOT_IDENTITY");
 const routes:GeneralRoute[]=[];
 for(const board of BOARD_KEYS){
  const chatId=BOARD_GROUP_CHAT_IDS[board];
  const group=await getTarget(chatId);
  const ownerId=Number(group?.owner_user_id);
  if(!group||group.target_type!=="entry_group"||Number(group.chat_id)!==chatId||
   !Number.isSafeInteger(ownerId)||ownerId<=0||!Number.isSafeInteger(group.target_id)||group.target_id<=0)
   throw Error("BRIDGE_GROUP_UNVERIFIED");
  const [chat,owner,member]=await Promise.all([
   telegram.getChat(chatId),telegram.getChatMember(chatId,ownerId),telegram.getChatMember(chatId,bot.id)]);
  if(chat.id!==chatId||chat.type!=="supergroup"||chat.is_forum!==true||
   owner.user.id!==ownerId||owner.user.is_bot||!["administrator","creator"].includes(owner.status)||
   member.user.id!==bot.id||!["administrator","creator"].includes(member.status))
   throw Error("BRIDGE_GENERAL_ADMIN_UNVERIFIED");
  routes.push({board,chatId,ownerId,targetId:group.target_id});
 }
 // Each adopted group has its own registered owner. Preserve independent
 // live human/Bot admin proof; common GATE does not require equal owners.
 if(new Set(routes.map(r=>r.targetId)).size!==3)
  throw Error("BRIDGE_GENERAL_TARGET_MISMATCH");
 const anchorId=await anchor(routes[0]!.targetId);
 if(anchorId===null||!routes.some(r=>r.targetId===anchorId))throw Error("BRIDGE_COMMON_GATE_UNVERIFIED");
 return {routes,anchorId};
}
export async function bindGeneralAnnouncements(telegram:Telegram){
 const {routes,anchorId}=await verifyGeneralBoards(telegram);
 const cx=await pool.connect();
 try{
  await cx.query("BEGIN");
  const destinations:Record<string,string>={};
  let gate_topic_id:string|undefined;
  for(const r of routes){
   // Do not overwrite a verified existing registration; only create or
   // repair the exact General row. The actor is the checked registered owner.
   const row=await cx.query<{topic_id:string|number}>(
    `INSERT INTO posting_topics(board_key,purpose,chat_id,message_thread_id,title,verified_by,verified_at,enabled)
      VALUES($1,'announcement',$2,1,'運営からのお知らせ',$3,NOW(),TRUE)
      ON CONFLICT(board_key,purpose,chat_id,message_thread_id)
      DO UPDATE SET enabled=TRUE,verified_by=EXCLUDED.verified_by,verified_at=NOW()
      RETURNING topic_id`,[r.board,r.chatId,r.ownerId]);
   const id=String(row.rows[0]?.topic_id??"");
   if(!/^[1-9][0-9]{0,12}$/.test(id))throw Error("BRIDGE_GENERAL_BIND_UNVERIFIED");
   destinations[r.board]=id;
   if(r.targetId===anchorId)gate_topic_id=id;
  }
  if(!gate_topic_id||new Set(Object.values(destinations)).size!==3)throw Error("BRIDGE_GENERAL_BIND_UNVERIFIED");
  await cx.query("COMMIT");
  return {verified:true,destinations,gate_topic_id};
 }catch(error){await cx.query("ROLLBACK");throw error;}finally{cx.release();}
}
