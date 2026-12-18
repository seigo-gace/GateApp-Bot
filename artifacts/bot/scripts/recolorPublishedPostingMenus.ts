/** Recolor only allowed existing posting entrances; exclude links and general guides.
 * No new Telegram messages, no new topics, and no replacement of working Room UI.
 * Existing posted message IDs must be present and verified before editing.
 */
import "dotenv/config";
import https from "node:https";
import {Telegraf} from "telegraf";
import {readConfiguredBotToken} from "../src/config/botToken.js";
import {pool,closePool} from "../src/db/index.js";
import {refreshPublishedTopicDmEntry} from "../src/services/topicDmEntry.js";
import {publishExistingMenuPanel} from "../src/services/menuPanelPublisher.js";
import {BOARD_GROUP_CHAT_IDS} from "../src/services/topicRouting.js";

const CHATS=new Set<number>(Object.values(BOARD_GROUP_CHAT_IDS));
type Pin={chat_id:string;message_thread_id:string;message_id:string;verified_by:string};
type Panel={chat_id:string;message_thread_id:string;message_id:string;verified_by:string};
async function main(){
 if(process.env.GAYBBS_PUBLIC_MENU_RELEASE!=="enabled")throw Error("PUBLIC_MENUS_NOT_RELEASED");
 if(!process.env.DATABASE_URL)throw Error("DATABASE_URL_REQUIRED");
 const mode=process.argv[2]??"dry-run";
 const direct=mode==="--direct-dm-repair";
 const apply=mode==="--apply"||mode==="--resume"||direct;
 const resume=mode==="--resume";
 if((direct?process.argv.length!==4:process.argv.length>3)||!["dry-run","--apply","--resume","--direct-dm-repair"].includes(mode))
  throw Error("USAGE_DRY_RUN_OR_APPLY_OR_RESUME_OR_DIRECT_DM_REPAIR");
 // Only an independently audited list of exact existing message IDs is accepted.
 const selected:unknown=direct?JSON.parse(process.argv[3]!):[];
 if(!Array.isArray(selected)||selected.length>30||selected.some(x=>!Array.isArray(x)||x.length!==3||
    !x.every(Number.isSafeInteger)||!CHATS.has(x[0])||x[1]<=0||x[2]<=0))
  throw Error("DIRECT_DM_TARGETS_INVALID");
 const wanted=new Set(selected.map(x=>x.join(":")));
 if(wanted.size!==selected.length)throw Error("DIRECT_DM_TARGET_DUPLICATED");
 const pins=await pool.query<Pin>(`
  SELECT chat_id,message_thread_id,message_id,verified_by
  FROM topic_dm_entry_pins
  WHERE state='published' AND pinned=TRUE AND message_id IS NOT NULL
    AND NOT EXISTS(
      SELECT 1 FROM posting_topics t WHERE
      t.chat_id=topic_dm_entry_pins.chat_id AND
      t.message_thread_id=topic_dm_entry_pins.message_thread_id
      AND t.purpose='link')
    AND NOT EXISTS(
      SELECT 1 FROM board_menu_panels g WHERE
      g.chat_id=topic_dm_entry_pins.chat_id AND
      g.message_thread_id=topic_dm_entry_pins.message_thread_id
      AND g.panel_type='general_guide')
    AND title !~ '(総合案内|コミュニテーリング|相互リング|ﾘﾝｸ|コミュニティリンク|🔗)'
    AND ($1::boolean=FALSE OR updated_at<'2026-11-13T15:23:00Z'::timestamptz)
  ORDER BY chat_id,message_thread_id
  LIMIT CASE WHEN $1::boolean THEN 12 ELSE 10000 END`,[resume]);
 const panels=await pool.query<Panel>(`
  SELECT chat_id,message_thread_id,message_id,verified_by
  FROM board_menu_panels
  WHERE panel_type='posting' AND state='published' AND pinned=TRUE
    AND message_id IS NOT NULL AND verified_at IS NOT NULL
    AND $1::boolean=FALSE
  ORDER BY chat_id,message_thread_id`,[resume]);
 const selectedPins=direct?pins.rows.filter(p=>wanted.has([Number(p.chat_id),Number(p.message_thread_id),Number(p.message_id)].join(":"))):pins.rows;
 const selectedPanels=direct?[]:panels.rows;
 if(direct&&selectedPins.length!==wanted.size)throw Error("DIRECT_DM_TARGET_NOT_VERIFIED");
 if(direct)for(const p of selectedPins){
  const owner=await pool.query("SELECT 1 FROM board_menu_panels WHERE chat_id=$1 AND message_id=$2 UNION ALL SELECT 1 FROM topic_board_posts WHERE chat_id=$1 AND message_id=$2",[p.chat_id,p.message_id]);
  if(owner.rows.length)throw Error("DIRECT_DM_SHARED_POST_OWNER");
 }
 const validate=(a:Pin|Panel)=>{
  const chat=Number(a.chat_id),thread=Number(a.message_thread_id);
  if(!CHATS.has(chat)||!Number.isSafeInteger(thread)||thread<=0||
     !Number.isSafeInteger(Number(a.message_id))||Number(a.message_id)<=0)
   throw Error("PIN_INVENTORY_INVALID");
 };
 for(const x of [...selectedPins,...selectedPanels])validate(x);
 console.log("POSTING_MENU_INVENTORY "+JSON.stringify({
  existingTopicPins:selectedPins.length,existingPostingPanels:selectedPanels.length,apply,resume,
 }));
 if(!apply)return;
 if(!selectedPins.length&&!selectedPanels.length){if(direct)return;throw Error("NO_EXISTING_POSTING_MENU_MESSAGES");}
 const bot=new Telegraf(readConfiguredBotToken(),{telegram:{agent:new https.Agent({keepAlive:true,family:4})}});
 const identity=await bot.telegram.getMe();
 if(identity.username?.toLowerCase()!=="gaybbs_bot")throw Error("WRONG_BOT_IDENTITY");
 let changed=0,failed=0;
 const failureCodes:Record<string,number>={};
 for(const pin of selectedPins){
  const chat=Number(pin.chat_id),thread=Number(pin.message_thread_id);
  try{
   const result=await refreshPublishedTopicDmEntry(bot.telegram,chat,thread);
   if(result.messageId!==Number(pin.message_id)||!result.updatedExisting)throw Error("PIN_CHANGED");
   console.log("TOPIC_MENU_EDITED "+chat+":"+thread);
   changed++;
  }catch(error){
   failed++;
   const detail=(error as {response?:{error_code?:number;parameters?:{retry_after?:number}}});
   const code=detail?.response?.error_code?String(detail.response.error_code):
    error instanceof Error?error.name:"UNKNOWN";
   failureCodes[code]=(failureCodes[code]??0)+1;
   console.error("TOPIC_MENU_EDIT_FAILED "+chat+":"+thread+
    " code="+code+" retry_after="+(detail?.response?.parameters?.retry_after??0));
  }
  await new Promise(resolve=>setTimeout(resolve,resume?2300:520));
 }
 for(const panel of selectedPanels){
  const chat=Number(panel.chat_id),thread=Number(panel.message_thread_id);
  try{
   const result=await publishExistingMenuPanel(
    bot.telegram,chat,thread,Number(panel.verified_by));
   if(result.messageId!==Number(panel.message_id)||!result.updatedExisting)throw Error("PANEL_REPLACED");
   console.log("POSTING_PANEL_EDITED "+chat+":"+thread);
   changed++;
  }catch(error){
   failed++;
   console.error("POSTING_PANEL_EDIT_FAILED "+chat+":"+thread+" "+
    (error instanceof Error?error.message:"UNKNOWN"));
  }
  await new Promise(resolve=>setTimeout(resolve,520));
 }
 console.log("POSTING_MENU_EDIT_SUMMARY "+
  JSON.stringify({existing:selectedPins.length+selectedPanels.length,changed,failed,newMessages:0,failureCodes,resume}));
 if(failed)process.exitCode=1;
}
main().catch(error=>{
 console.error("POSTING_MENU_EDIT_PREFLIGHT_FAILED",
  error instanceof Error?error.message:"UNKNOWN");
 process.exitCode=1;
}).finally(async()=>{await closePool();});
