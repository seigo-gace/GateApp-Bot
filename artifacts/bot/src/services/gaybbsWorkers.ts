/** Bounded, opt-in workers for the dedicated GayBBS Gserver app.
 * Default is disabled; no external Telegram effects before release admission.
 */
import type {Telegram} from "telegraf";
import {gaybbsErrorDiagnostic} from "./runtimeReliability.js";
import {projectNextRoomEvent} from "./announcementRoomEvents.js";
import {deliverNextAnnouncementNotification} from "./announcementNotifications.js";
import {purgeDisposableAnnouncements,purgeAbandonedDrafts} from "./announcementPurge.js";
import {updateNextRoomStatusMessage} from "./roomPostStatus.js";
import {finalizeNextRoom} from "./roomTerminalFinalizer.js";
import {archiveNextTerminalAnnouncement} from "./announcementArchive.js";
import {refreshNextProfileContact} from "./profileContactRefresh.js";
import {refreshNextRecruitmentContact} from "./recruitmentContactRefresh.js";

type Worker={name:string;enabled:boolean;busy:boolean;since?:number;warned?:boolean;run:()=>Promise<unknown>};
export function startGayBbsWorkers(telegram:Telegram):()=>Promise<void>{
 let nextCleanupAt=0;
 const workers:Worker[]=[
  // Reuses the existing profile release gate; no new feature or cleanup gate.
  {name:"profile-contact-refresh",enabled:true,busy:false,run:()=>refreshNextProfileContact(telegram)},
  {name:"recruitment-contact-refresh",enabled:true,busy:false,run:()=>refreshNextRecruitmentContact(telegram)},
  {name:"room-announcement",enabled:process.env.GAYBBS_ROOM_EVENT_WORKER_ENABLED==="enabled",
   busy:false,run:()=>projectNextRoomEvent()},
  {name:"room-post-status",
   enabled:process.env.GAYBBS_ROOM_STATUS_EDIT_ENABLED==="enabled",
   busy:false,run:()=>updateNextRoomStatusMessage(telegram)},
  {name:"room-terminal-db-finalizer",
   enabled:process.env.GAYBBS_ROOM_TERMINAL_PURGE_ENABLED==="enabled",
   busy:false,run:()=>finalizeNextRoom()},
  {name:"announcement-archive",
   enabled:process.env.GAYBBS_ANNOUNCEMENT_ARCHIVE_ENABLED==="enabled",
   busy:false,run:()=>archiveNextTerminalAnnouncement(telegram)},
  {name:"disposable-db-cleanup",
   enabled:process.env.GAYBBS_DISPOSABLE_CLEANUP_ENABLED==="enabled",
   busy:false,run:async()=>{
    // No DB polling every 15 seconds when there is nothing to remove.
    const now=Date.now();
    if(now<nextCleanupAt)return null;
    nextCleanupAt=now+5*60_000;
    // One small transaction per execution; continue next tick only when full.
    const removed=await purgeDisposableAnnouncements(20);
    if(removed===20)nextCleanupAt=Date.now()+15_000;
    else await purgeAbandonedDrafts(7);
    return removed;
   }},
  {name:"announcement-notification",
   enabled:process.env.GAYBBS_NOTIFICATION_DELIVERY_ENABLED==="enabled",
   busy:false,run:()=>deliverNextAnnouncementNotification(telegram)},
 ];
 // For a non-enabled worker there is no timer or DB/Telegram access.
 const enabled=workers.filter(w=>w.enabled);
 if(!enabled.length)return async()=>{};
 let stopped=false;
 const running=new Set<Promise<void>>();
 const timer=setInterval(()=>{
  if(stopped)return;
  for(const w of enabled){
   if(w.busy){
    if(!w.warned&&w.since!==undefined&&Date.now()-w.since>=60000){w.warned=true;console.warn("GAYBBS_WORKER_STALLED",w.name);}
    continue;
   }
   w.busy=true;w.since=Date.now();w.warned=false;
   const task=Promise.resolve().then(()=>w.run()).then(()=>undefined).catch(error=>{
    // Do not print raw Telegram/DB exceptions, secrets or user payload.
    console.error("GAYBBS_WORKER_CHECK_FAILED",w.name,
      gaybbsErrorDiagnostic(error));
   }).finally(()=>{if(w.warned)console.log("GAYBBS_WORKER_SETTLED",w.name);w.busy=false;w.since=undefined;w.warned=false;running.delete(task);});
   running.add(task);
  }
 },15000);
 return async()=>{stopped=true;clearInterval(timer);await Promise.allSettled([...running]);};
}
