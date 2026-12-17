/** Isolated PostgreSQL integration test: never connect to a production DB.
 * CI assigns temporary Postgres 16 and a dedicated test database.
 */
import assert from "node:assert/strict";
import {backfillRecruitmentCards} from "../src/services/recruitmentCardBackfill.js";
import {renderRecruitmentPreview,renderRecruitmentCard,type RecruitmentInput} from "../src/services/recruitmentCompose.js";
import {resolveRecruitmentPanel} from "../src/services/recruitmentPublicView.js";
import {runMigrations} from "../src/db/migrate.js";
import {loadPublishedNotice,applyPublishedNoticeEdit} from "../src/services/noticePublishedEdit.js";
import {applyPublishedRecruitmentEdit,deletePublishedRecruitment} from "../src/services/recruitmentPublishedEdit.js";
import {observeRecruitmentContact,refreshNextRecruitmentContact} from "../src/services/recruitmentContactRefresh.js";
import {pool,closePool,configureGaybbsDatabaseWaits} from "../src/db/index.js";
import {submitApplication,decideApplication} from "../src/services/announcementApplications.js";
import {updateRoomState,changeRoomVisibility} from "../src/services/roomLifecycle.js";
import {projectNextRoomEvent} from "../src/services/announcementRoomEvents.js";
import {deliverNextAnnouncementNotification} from "../src/services/announcementNotifications.js";
import type {Telegram} from "telegraf";
import {handleTumblrEntryBridge,recordTumblrEntryVisit} from "../src/services/tumblrGateEntry.js";
import {getAuthorizedRoom,listAuthorizedRooms} from "../src/services/roomAccess.js";
import {createRoom,createAnnouncement,markPostSourcePublished,beginDraft,getDraft,activatePostDraft} from "../src/services/publicPostRepository.js";
import {registerPostingHandlers} from "../src/bot/postingHandlers.js";
import {purgeDisposableAnnouncements,purgeAbandonedDrafts} from "../src/services/announcementPurge.js";
import {roomStatusMessage,updateNextRoomStatusMessage} from "../src/services/roomPostStatus.js";
import {finalizeNextRoom} from "../src/services/roomTerminalFinalizer.js";
import {purgeRoomTerminal} from "../src/services/roomPurge.js";
import {archiveNextTerminalAnnouncement} from "../src/services/announcementArchive.js";
import {currentDmTextOwner} from "../src/services/dmInputOwner.js";
import {claimDelivery,markDeliveryUnknown} from "../src/services/postingDelivery.js";
import {makeNoticeApplicationLink,makeApplicationLink} from "../src/services/applicationLinks.js";
import {isNoticeApplicationLink,registerNoticeInteractionHandlers} from "../src/bot/noticeInteractions.js";
import {registerStartlessNavigationHandlers} from "../src/bot/startlessNavigationHandlers.js";
import {activateMenuOrigin} from "../src/services/menuOriginRepository.js";
import {tokenHash} from "../src/services/menuOrigin.js";
import {startSearchEditor,registerSearchHandlers} from "../src/bot/searchHandlers.js";
import {getSearchSession} from "../src/services/searchRepository.js";
if(!process.env.DATABASE_URL?.endsWith("/gaybbs_test"))
 throw new Error("INTEGRATION_MUST_USE_GAYBBS_TEST_DB");

try{
 configureGaybbsDatabaseWaits();
 const lock=await pool.connect();
 const waiting=await pool.connect();
 try{
  assert.equal((await waiting.query("SHOW lock_timeout")).rows[0].lock_timeout,"5s");
  assert.equal((await waiting.query("SHOW statement_timeout")).rows[0].statement_timeout,"1min");
  await lock.query("BEGIN");
  await lock.query("SELECT pg_advisory_xact_lock(187631)");
  await waiting.query("BEGIN");
  await waiting.query("SET LOCAL lock_timeout = '100ms'");
  await assert.rejects(waiting.query("SELECT pg_advisory_xact_lock(187631)"),{code:"55P03"});
  await waiting.query("ROLLBACK");
  await lock.query("ROLLBACK");
  await waiting.query("BEGIN");
  await waiting.query("SET LOCAL statement_timeout = '100ms'");
  await assert.rejects(waiting.query("SELECT pg_sleep(1)"),{code:"57014"});
  await waiting.query("ROLLBACK");
  assert.equal((await waiting.query("SELECT 1 AS ok")).rows[0].ok,1);
  console.log("GAYBBS_DB_WAIT_LIMITS_AND_RECOVERY=PASS");
 }finally{await lock.query("ROLLBACK").catch(()=>{});await waiting.query("ROLLBACK").catch(()=>{});lock.release();waiting.release();}
 await runMigrations();
 await runMigrations(); // idempotency when a container is restarted.
 for(const table of ["profiles","profile_tags","profile_media","profile_publications",
  "posting_topics","posting_deliveries","public_post_drafts",
  "room_posts","announcement_posts","announcement_applications",
  "announcement_notifications","announcement_application_entries",
  "announcement_room_dispatches","room_source_events","room_host_sessions",
  "link_button_posts","general_guide_topics","general_guide_documents",
  "board_menu_panels","board_menu_entry_tokens","gaybbs_feature_release_gates"]){
  const found=await pool.query("SELECT to_regclass($1)::text AS reg",[table]);
  assert.ok(found.rows[0]?.reg,table);
 }
 const draft=await pool.query(
  `INSERT INTO announcement_posts
    (request_key,owner_user_id,kind,text,status,capacity,accept_applications)
   VALUES('db-int-1',111001,'recruitment','テスト募集','published',1,TRUE)
   RETURNING announcement_id`);
 const id=Number(draft.rows[0].announcement_id);
 const a=await submitApplication(id,222001,null);
 const b=await submitApplication(id,222002,null);
 assert.equal(a.duplicate,false);
 assert.equal((await submitApplication(id,222001,null)).duplicate,true);
 assert.equal(b.duplicate,false);
 const decisions=await Promise.allSettled([
  decideApplication(111001,id,a.applicationId,"accepted"),
  decideApplication(111001,id,b.applicationId,"accepted"),
 ]);
 assert.equal(decisions.filter(x=>x.status==="fulfilled").length,1,
  "capacity=1 concurrent decisions must commit one only");
 assert.equal(decisions.filter(x=>x.status==="rejected").length,1);
 const posts=await pool.query(
  "SELECT status,accept_applications FROM announcement_posts WHERE announcement_id=$1",[id]);
 assert.equal(posts.rows[0].status,"filled");
 assert.equal(posts.rows[0].accept_applications,false);
 const count=await pool.query(
  `SELECT count(*)::int AS n FROM announcement_applications
   WHERE announcement_id=$1 AND status='accepted'`,[id]);
 assert.equal(Number(count.rows[0].n),1);
 const notify=await pool.query(
  "SELECT count(*)::int AS n FROM announcement_notifications WHERE announcement_id=$1",[id]);
 assert.equal(Number(notify.rows[0].n),3,
  "two submitted notifications and one owner decision notification");
 // Integration: ROOM is state owner. Announcement receives immutable events
 // and queues a separate MPB edit; no raw join URL enters notification payload.
 const room=await pool.query(
  `INSERT INTO room_posts(request_key,owner_user_id,title,mode,join_url,status)
   VALUES('db-room-1',111001,'test room','jitsi','https://meet.jit.si/PRIVATE','ready')
   RETURNING room_id,revision`);
 const roomId=Number(room.rows[0].room_id);
 const linked=await pool.query(
  `INSERT INTO announcement_posts(request_key,owner_user_id,kind,text,status,room_id)
   VALUES('db-room-ann-1',111001,'announcement','ROOM案内','published',$1)
   RETURNING announcement_id`,[roomId]);
 const linkedId=Number(linked.rows[0].announcement_id);
 const deliveryTopic=await pool.query(
  `INSERT INTO posting_topics(board_key,purpose,chat_id,message_thread_id,
    title,verified_by,verified_at,enabled)
   VALUES('video_chat','announcement',-1002373696859,987,'Room purge test',111001,NOW(),TRUE)
   RETURNING topic_id`);
 await pool.query(
  `INSERT INTO posting_deliveries
   (source_type,source_id,owner_user_id,source_revision,posting_topic_id,
     operation_key,status,telegram_message_id,inline_buttons,rendered_text)
   VALUES('announcement',$1,111001,1,$2,'db-room-delivery','sent',87654,
     '[]'::jsonb,'🎬 <b>元の公開ROOM告知</b>・保持する詳細')`,
  [String(linkedId),deliveryTopic.rows[0].topic_id]);
 // Use only the disposable CI database and synthetic identities.
 const testLink="GateJoinProof0123456789x";
 const proofTopic=Number(deliveryTopic.rows[0].topic_id);
 await pool.query("INSERT INTO tumblr_entry_links(link_id,posting_topic_id,owner_user_id) VALUES($1,$2,111001)",[testLink,proofTopic]);
 await pool.query("INSERT INTO tumblr_entry_visits(link_id,tg_user_id,initial_membership) VALUES($1,333001,'member'),($1,333002,'unknown'),($1,333003,'not_member')",[testLink]);
 await pool.query("UPDATE tumblr_entry_visits SET tg_username='ExampleMember' WHERE link_id=$1 AND tg_user_id=333001",[testLink]);
  const gateProofTelegram={} as Telegram; // these cases never call Telegram
  const visits=await handleTumblrEntryBridge(gateProofTelegram,
   {action:"entry_events",destination:String(proofTopic),link_id:testLink,after:"0"},
   proofTopic,-1002373696859,987654,111001);
  assert.equal(visits?.verified,true);
  assert.deepEqual(visits?.events?.map(e=>[e.user_id,e.username]),[["333001","ExampleMember"],["333002",null],["333003",null]]);
 const readProof=(user:string)=>handleTumblrEntryBridge(gateProofTelegram,
  {action:"entry_join_status",destination:String(proofTopic),link_id:testLink,user_id:user},
  proofTopic,-1002373696859,987654,111001);
 assert.deepEqual(await readProof("333001"),{verified:false,join_status:"existing"});
 assert.deepEqual(await readProof("333002"),{verified:false,join_status:"unknown"});
 assert.deepEqual(await readProof("333003"),{verified:false,join_status:"pending"});
 assert.deepEqual(await readProof("333004"),{verified:false,join_status:"unknown"});
 await pool.query("INSERT INTO invite_links(target_id,tg_user_id,invite_link,expire_at,used_at) VALUES(987654,333003,'ci-only',NOW()+INTERVAL '1 hour',NOW()-INTERVAL '1 hour')");
 assert.deepEqual(await readProof("333003"),{verified:false,join_status:"existing"});
 await pool.query("DELETE FROM invite_links WHERE target_id=987654 AND tg_user_id=333003");
 await recordTumblrEntryVisit(testLink,333005,"not_member","FirstName",100);
 await recordTumblrEntryVisit(testLink,333005,"member","Changed",100);
 await recordTumblrEntryVisit(testLink,333005,"member","Changed",101);
 await recordTumblrEntryVisit(testLink,333005,"member","Changed",101);
 const replay=await handleTumblrEntryBridge(gateProofTelegram,
  {action:"entry_events",destination:String(proofTopic),link_id:testLink,after:"0",include_revisits:true},
  proofTopic,-1002373696859,987654,111001);
 assert.deepEqual(replay?.events?.filter(e=>e.user_id==="333005").map(e=>[e.username,e.revisit??false]),[["FirstName",false],["Changed",true]]);
 const first=(await pool.query("SELECT initial_membership,tg_username FROM tumblr_entry_visits WHERE link_id=$1 AND tg_user_id=333005",[testLink])).rows[0];
 assert.deepEqual(first,{initial_membership:"not_member",tg_username:"FirstName"});
 const original=await handleTumblrEntryBridge(gateProofTelegram,
  {action:"entry_events",destination:String(proofTopic),link_id:testLink,after:"0"},
  proofTopic,-1002373696859,987654,111001);
 assert.equal(original?.events?.filter(e=>e.user_id==="333005").length,1);
 const retiredOp="ab".repeat(32);
 await pool.query("INSERT INTO tumblr_dm_deliveries(operation_key,posting_topic_id,owner_user_id,recipient_user_id,payload_digest,state,message_id) VALUES($1,$2,111001,333005,'fixture','sent',123)",[retiredOp,proofTopic]);
 const retire={action:"campaign_retire",destination:String(proofTopic),link_ids:[testLink],operation_keys:[retiredOp]};
 await assert.rejects(handleTumblrEntryBridge(gateProofTelegram,retire,proofTopic,-1002373696859,987654,111002),/BRIDGE_RETIRE_SCOPE/);
 assert.deepEqual(await handleTumblrEntryBridge(gateProofTelegram,retire,proofTopic,-1002373696859,987654,111001),{verified:true,retired_links:1,retired_operations:1});
 assert.deepEqual(await handleTumblrEntryBridge(gateProofTelegram,retire,proofTopic,-1002373696859,987654,111001),{verified:true,retired_links:1,retired_operations:1});
 assert.equal((await pool.query("SELECT count(*)::int AS n FROM tumblr_entry_visits WHERE link_id=$1",[testLink])).rows[0].n,0);
 assert.deepEqual((await pool.query("SELECT recipient_user_id,message_id,payload_digest FROM tumblr_dm_deliveries WHERE operation_key=$1",[retiredOp])).rows[0],{recipient_user_id:null,message_id:null,payload_digest:"retired"});
 await assert.rejects(recordTumblrEntryVisit(testLink,333005,"member","Example",987654),/BRIDGE_LINK_CLOSED/);
 await pool.query("DELETE FROM tumblr_dm_deliveries WHERE operation_key=$1",[retiredOp]);
 await pool.query("DELETE FROM tumblr_entry_revisits WHERE link_id=$1",[testLink]);
 await pool.query("DELETE FROM tumblr_entry_visits WHERE link_id=$1",[testLink]);
 await pool.query("DELETE FROM tumblr_entry_links WHERE link_id=$1",[testLink]);
 console.log("TUMBLR_GATE_NEW_JOIN_POSTGRES_PROOF=PASS");
 const source=await updateRoomState(111001,roomId,1,"start");
 assert.equal(source.state,"live");
 const consumed=await projectNextRoomEvent();
 assert.equal(consumed?.eventId,source.eventId);
 assert.deepEqual(consumed?.announcementIds,[linkedId]);
 assert.equal(await projectNextRoomEvent(),null);
 const once=await pool.query(
  `SELECT count(*)::int AS n FROM announcement_room_dispatches
   WHERE announcement_id=$1 AND room_event_id=$2`,[linkedId,source.eventId]);
 assert.equal(once.rows[0].n,1);
 const ownerNotice=await pool.query(
  `SELECT payload::text AS payload FROM announcement_notifications
   WHERE announcement_id=$1 AND event_key=$2`,
  [linkedId,"room-event:"+source.eventId+":owner:"+linkedId]);
 assert.equal(ownerNotice.rows.length,1);
 assert.ok(!ownerNotice.rows[0].payload.includes("meet.jit.si"));
 console.log("GAYBBS_DB_ROOM_ANNOUNCEMENT_OUTBOX=PASS");
 // Entirely disposable CI database; no feature gate is enabled in production.
 await pool.query(
  `INSERT INTO gaybbs_feature_release_gates
  (feature,source_commit,ci_evidence,gserver_runtime_evidence,
    telegram_e2e_evidence,approved_by,enabled)
  VALUES('announcement',repeat('a',40),'CI_TEST_ONLY',
    'DB_TEST_ONLY','FAKE_TELEGRAM_TEST_ONLY',111001,TRUE)`);
 await pool.query("UPDATE announcement_notifications SET state='sent' WHERE state='pending'");
 await pool.query(
  `INSERT INTO announcement_notifications
    (announcement_id,recipient_user_id,event_key,payload)
  VALUES($1,222001,'db-notify-success','{"action":"accepted"}'::jsonb)`,
  [linkedId]);
 const calls:string[]=[];
 const fake={sendMessage:async(_user:number,message:string)=>{
  calls.push(message);return {message_id:9001};
 }} as unknown as Telegram;
 process.env.GAYBBS_NOTIFICATION_DELIVERY_ENABLED="enabled";
 const sent=await deliverNextAnnouncementNotification(fake);
 assert.equal(sent?.state,"sent");
 assert.equal(calls.length,1);
 assert.equal(await deliverNextAnnouncementNotification(fake),null);
 // Exercise the actual projector payload through the actual outbox worker.
 await pool.query("UPDATE announcement_notifications SET state='pending',sent_at=NULL WHERE event_key=$1",
  ["room-event:"+source.eventId+":owner:"+linkedId]);
 const roomNotices:Array<{text:string;extra:unknown}>=[];
 const roomNoticeBot={sendMessage:async(_user:number,text:string,extra:unknown)=>{
  roomNotices.push({text,extra});return {message_id:9002};
 }} as unknown as Telegram;
 assert.equal((await deliverNextAnnouncementNotification(roomNoticeBot))?.state,"sent");
 assert.equal(roomNotices.length,1);
 assert.match(roomNotices[0]!.text,/ROOMが開始/);
 const keyboard=roomNotices[0]!.extra as {reply_markup:{inline_keyboard:{text:string;callback_data:string;hide?:boolean}[][]}};
 assert.deepEqual(keyboard.reply_markup.inline_keyboard,[[{text:"🔗 ROOMへ参加",callback_data:"room:join:"+roomId,hide:false}]]);
 assert.equal(await deliverNextAnnouncementNotification(roomNoticeBot),null);
 console.log("GAYBBS_ROOM_START_NOTIFICATION_ACTUAL_OUTBOX=PASS");
 await pool.query(
  `INSERT INTO announcement_notifications
    (announcement_id,recipient_user_id,event_key,payload)
   VALUES($1,222001,'db-notify-ambiguous','{"action":"accepted"}'::jsonb)`,
  [linkedId]);
 const ambiguous={sendMessage:async()=>{throw new Error("SIMULATED_TIMEOUT")}} as unknown as Telegram;
 const uncertain=await deliverNextAnnouncementNotification(ambiguous);
 assert.equal(uncertain?.state,"needs_reconcile");
 assert.equal(await deliverNextAnnouncementNotification(fake),null,
  "Unknown Telegram outcome must never be auto-sent again");
 delete process.env.GAYBBS_NOTIFICATION_DELIVERY_ENABLED;
 console.log("GAYBBS_DB_NOTIFICATION_UNKNOWN_NEVER_RETRY=PASS");
 // Simulate all auxiliary meeting records to detect forgotten cleanup paths.
 await pool.query(
  `INSERT INTO room_participation_reports(room_id,reporter_user_id,report_type)
   VALUES($1,222001,'join_failed')`,[roomId]);
 await pool.query(
  `INSERT INTO room_host_sessions
     (owner_user_id,room_id,expected_revision,requested_action,expires_at)
   VALUES(111001,$1,$2,'postpone',NOW()+INTERVAL '20 minutes')`,
  [roomId,source.revision]);
 await pool.query(
  `INSERT INTO public_post_drafts(owner_user_id,module,step,data)
   VALUES(111001,'room','saved',$1::jsonb)`,
  [JSON.stringify({roomId})]);
 await pool.query(
  `INSERT INTO announcement_application_entries(token_hash,announcement_id,expires_at)
   VALUES('db-room-entry',$1,NOW()+INTERVAL '1 day')`,[linkedId]);
 await pool.query(
  `INSERT INTO announcement_application_sessions(applicant_user_id,token_hash,expires_at)
   VALUES(222001,'db-room-entry',NOW()+INTERVAL '1 hour')`);
 const ended=await updateRoomState(111001,roomId,source.revision,"finish");
 assert.equal(ended.state,"finished");
 assert.ok(ended.eventId);
 assert.equal((await pool.query(
   "SELECT count(*)::int AS n FROM room_posts WHERE room_id=$1",[roomId]
 )).rows[0].n,1,"ROOM DB must remain until Telegram end badge confirmed");
 await projectNextRoomEvent();
 // Terminal reconciliation and actual DB disposal are verified in a
 // separate, fully-gated scenario below.

 const joinRoom=await pool.query(
  `INSERT INTO room_posts(request_key,owner_user_id,title,mode,join_url,status)
   VALUES('db-approved-room',111001,'承認制ROOM','jitsi',
      'https://meet.jit.si/PRIVATE_ACCEPTED_ONLY','ready')
   RETURNING room_id`);
 const privateRoomId=Number(joinRoom.rows[0].room_id);
 const recruitment=await pool.query(
  `INSERT INTO announcement_posts
    (request_key,owner_user_id,kind,text,status,room_id,capacity,accept_applications)
   VALUES('db-approved-room-recruit',111001,'recruitment',
      '承認制テスト','published',$1,2,TRUE)
   RETURNING announcement_id`,[privateRoomId]);
 const recruitmentId=Number(recruitment.rows[0].announcement_id);
 const accepted=await submitApplication(recruitmentId,333001,null);
 await submitApplication(recruitmentId,333002,null);
 assert.equal(await getAuthorizedRoom(111001,privateRoomId),null,
  "Owner must not expose ROOM URL before LIVE");
 assert.equal(await getAuthorizedRoom(333001,privateRoomId),null,
  "Pending applicant must not receive the URL");
 await decideApplication(111001,recruitmentId,accepted.applicationId,"accepted");
 assert.equal(await getAuthorizedRoom(333001,privateRoomId),null,
  "Accepted applicant must not get ROOM URL while ready");
 const startedPrivate=await updateRoomState(111001,privateRoomId,1,"start");
 assert.equal(startedPrivate.state,"live");
 assert.ok(await getAuthorizedRoom(111001,privateRoomId),
  "Host receives ROOM URL once LIVE");
 assert.ok((await getAuthorizedRoom(333001,privateRoomId))?.joinUrl.includes("PRIVATE_ACCEPTED_ONLY"));
 assert.equal(await getAuthorizedRoom(333002,privateRoomId),null,
  "Another pending applicant must not gain URL access");
 assert.equal(await getAuthorizedRoom(444001,privateRoomId),null,
  "Unrelated user must never obtain ROOM URL");
 assert.equal((await listAuthorizedRooms(333001)).some(r=>r.id===privateRoomId),true);
 const cancelled=await updateRoomState(111001,privateRoomId,startedPrivate.revision,"cancel");
 assert.equal(cancelled.state,"cancelled");
 assert.equal(await getAuthorizedRoom(333001,privateRoomId),null,
  "Cancelled ROOM must remove join URL and user records");
 assert.equal((await pool.query(
  "SELECT status FROM room_posts WHERE room_id=$1",[privateRoomId]
 )).rows[0].status,"cancelled","cancelled ROOM retained only pending status/notification sync");
 console.log("GAYBBS_DB_ROOM_JOIN_AUTHORIZATION=PASS");
 // Separate private creation is idempotent and has no MPB send.
 const privateSaved=await createRoom(555001,1,"プライベート作成");
 const privateSame=await createRoom(555001,1,"プライベート作成");
 assert.equal(privateSaved.sourceId,privateSame.sourceId);
 assert.equal(privateSaved.joinUrl,privateSame.joinUrl);
 const status=await pool.query(
  "SELECT status,join_visibility FROM room_posts WHERE room_id=$1",
  [privateSaved.sourceId]);
 assert.equal(status.rows[0].status,"draft");
 assert.equal(status.rows[0].join_visibility,"approved_only");
 const linkedDraft=await createAnnouncement(555001,1,"announcement",
  "ROOM作成のお知らせ（非公開）",undefined,[],[],
  Number(privateSaved.sourceId));
 const linkedSame=await createAnnouncement(555001,1,"announcement",
  "ROOM作成のお知らせ（非公開）",undefined,[],[],
  Number(privateSaved.sourceId));
 assert.equal(linkedDraft.sourceId,linkedSame.sourceId);
 const linkState=await pool.query(
  "SELECT status,room_id FROM announcement_posts WHERE announcement_id=$1",
  [linkedDraft.sourceId]);
 assert.equal(linkState.rows[0].status,"draft");
 assert.equal(Number(linkState.rows[0].room_id),Number(privateSaved.sourceId));
 const actualPosts=await pool.query(
  "SELECT count(*)::int AS n FROM posting_deliveries WHERE source_type='announcement' AND source_id=$1",
  [linkedDraft.sourceId]);
 assert.equal(actualPosts.rows[0].n,0,"private save cannot publish Telegram");
 console.log("GAYBBS_DB_ROOM_PRIVATE_SAVE_IDEMPOTENT=PASS");
 // Free joining requires both explicit host choice AND an actually published
 // matching Announcement; no default grant and no URL in public message data.
 const chosen=await changeRoomVisibility(555001,Number(privateSaved.sourceId),1,"public");
 assert.equal(chosen.visibility,"public");
 assert.equal(await getAuthorizedRoom(666001,Number(privateSaved.sourceId)),null,
  "Unready room can never distribute the URL");
 const prepared=await updateRoomState(555001,Number(privateSaved.sourceId),
  chosen.revision,"prepare");
 assert.equal(prepared.state,"ready");
 assert.equal(await getAuthorizedRoom(666001,Number(privateSaved.sourceId)),null,
  "Even a prepared public-mode room requires published Announcement");
 await pool.query(
  "UPDATE announcement_posts SET status='published' WHERE announcement_id=$1",
  [linkedDraft.sourceId]);
 assert.equal(await getAuthorizedRoom(666001,Number(privateSaved.sourceId)),null,
  "Business status alone must never grant public join access without Telegram delivery");
 const topic=await pool.query(
  `INSERT INTO posting_topics
    (board_key,purpose,chat_id,message_thread_id,title,verified_by,verified_at,enabled)
    VALUES('video_chat','announcement',-1002373696859,123,'CI-only topic',
      111001,NOW(),TRUE) RETURNING topic_id`);
 await pool.query(
  `INSERT INTO posting_deliveries
    (source_type,source_id,owner_user_id,source_revision,posting_topic_id,
      operation_key,status,telegram_message_id)
    VALUES('announcement',$1,555001,1,$2,$3,'sent',10001)`,
  [linkedDraft.sourceId,topic.rows[0].topic_id,
   "db-test-published-room:"+linkedDraft.sourceId]);
 assert.equal(await getAuthorizedRoom(666001,Number(privateSaved.sourceId)),null,
  "Published but not LIVE ROOM must not leak join URL");
 const reverted=await changeRoomVisibility(
  555001,Number(privateSaved.sourceId),prepared.revision,"approved_only");
 assert.equal(reverted.visibility,"approved_only");
 await assert.rejects(
  ()=>changeRoomVisibility(999999,Number(privateSaved.sourceId),
    reverted.revision,"public"),/ROOM_NOT_OWNED/);
 const reopened=await changeRoomVisibility(
  555001,Number(privateSaved.sourceId),reverted.revision,"public");
 const startedPublic=await updateRoomState(
  555001,Number(privateSaved.sourceId),reopened.revision,"start");
 const guest=await getAuthorizedRoom(666001,Number(privateSaved.sourceId));
 assert.equal(guest?.id,Number(privateSaved.sourceId),
  "Public applicant can get URL only after explicitly starting LIVE");
 const stoppedPublic=await updateRoomState(
  555001,Number(privateSaved.sourceId),startedPublic.revision,"cancel");
 assert.equal(stoppedPublic.state,"cancelled");
 assert.equal(await getAuthorizedRoom(666001,Number(privateSaved.sourceId)),null,
  "Cancelled ROOM must revoke URL even when previously public");
 console.log("GAYBBS_DB_ROOM_EXPLICIT_PUBLIC_MODE_AND_REVOCATION=PASS");




 // Disposable standalone Announcement: terminal/expired rows disappear with
 // application snapshots, notification payloads, tokens and MPB delivery ID.
 const ephemeral=await pool.query(
  `INSERT INTO announcement_posts(request_key,owner_user_id,kind,text,status,conditions)
   VALUES('db-purge-standalone',888001,'announcement','PRIVATE_ONCE','closed','{"media":[]}'::jsonb)
   RETURNING announcement_id`);
 const obsolete=Number(ephemeral.rows[0].announcement_id);
 const active=await pool.query(
  `INSERT INTO announcement_posts(request_key,owner_user_id,kind,text,status)
   VALUES('db-purge-active',888002,'announcement','ACTIVE_KEEP','published')
   RETURNING announcement_id`);
 const keepId=Number(active.rows[0].announcement_id);
 const expired=await pool.query(
  `INSERT INTO announcement_posts
    (request_key,owner_user_id,kind,text,status,expires_at)
   VALUES('db-purge-time',888003,'preview','TIME_OUT','published',
      NOW()-INTERVAL '1 minute') RETURNING announcement_id`);
 const expiredId=Number(expired.rows[0].announcement_id);
 await pool.query(
  `INSERT INTO announcement_applications(announcement_id,applicant_user_id,consented_profile)
    VALUES($1,888010,'{"private":"remove"}'::jsonb)`,[obsolete]);
 await pool.query(
  `INSERT INTO announcement_notifications
    (announcement_id,recipient_user_id,event_key,payload)
   VALUES($1,888010,'purge-notif','{"text":"remove"}'::jsonb)`,[obsolete]);
 await pool.query(
  `INSERT INTO announcement_application_entries(token_hash,announcement_id,expires_at)
   VALUES('purge-application-token',$1,NOW()+INTERVAL '1 day')`,[obsolete]);
 await pool.query(
  `INSERT INTO announcement_application_sessions(applicant_user_id,token_hash,expires_at)
   VALUES(888010,'purge-application-token',NOW()+INTERVAL '1 day')`);
 await pool.query(
  `INSERT INTO posting_deliveries(source_type,source_id,owner_user_id,
    source_revision,posting_topic_id,operation_key,status,telegram_message_id,rendered_text)
   VALUES('announcement',$1,888001,1,$2,'purge-delivery','sent',5678,
     '📣 <b>元の募集投稿</b>・公開した本文')`,
  [String(obsolete),topic.rows[0].topic_id]);
 const abandoned=await pool.query(
  `INSERT INTO announcement_posts(request_key,owner_user_id,kind,text,
    status,created_at)
   VALUES('db-purge-no-expiry',888004,'announcement','STALE',
    'published',NOW()-INTERVAL '8 days') RETURNING announcement_id`);
 const abandonedId=Number(abandoned.rows[0].announcement_id);
 const future=await pool.query(
  `INSERT INTO announcement_posts(request_key,owner_user_id,kind,text,
    status,created_at,event_at)
   VALUES('db-purge-future',888005,'preview','FUTURE_EVENT',
    'published',NOW()-INTERVAL '8 days',NOW()+INTERVAL '10 days')
   RETURNING announcement_id`);
 const futureId=Number(future.rows[0].announcement_id);
 // The actual Telegram post must first show a terminal status. The DB
 // may be deleted only after both the post edit and recipient notices finish.
 // The fake API below never sends a real Telegram message.
 const deferred=await purgeDisposableAnnouncements();
 assert.ok(deferred>=1,"independent expired item may still be purged");
 assert.equal((await pool.query(
  "SELECT count(*)::int AS n FROM announcement_posts WHERE announcement_id=$1",
  [obsolete])).rows[0].n,1,"sent Telegram message blocks destructive DB purge");
 // Keep the historical Telegram announcement and visibly mark its end.
 // A *fake* Telegram edit proves the exact transport request without touching
 // any real group (deleteMessage and sendMessage remain forbidden).
 const announcedEdits:Array<{messageId:number;text:string;method?:string}>=[];
 const archiveBot={
  editMessageText:async(_chat:number,messageId:number,_inline:unknown,text:string)=>{
   announcedEdits.push({messageId,text});return {message_id:messageId,chat:{id:_chat}};
  },
  editMessageCaption:async(_chat:number,messageId:number,_inline:unknown,text:string)=>{
   announcedEdits.push({messageId,text,method:"caption"});return {message_id:messageId,chat:{id:_chat}};
  },
  deleteMessage:async()=>{throw new Error("HISTORY_POST_DELETE_FORBIDDEN")},
  sendMessage:async()=>{throw new Error("DUPLICATE_POST_FORBIDDEN")},
 } as unknown as Telegram;
 process.env.GAYBBS_ANNOUNCEMENT_ARCHIVE_ENABLED="enabled";
 const receipt=await archiveNextTerminalAnnouncement(archiveBot);
 assert.equal(receipt?.status,"archived");
 assert.deepEqual(announcedEdits.map(x=>x.messageId),[5678]);
 assert.match(announcedEdits[0]!.text,/📌 掲載終了/);
 assert.match(announcedEdits[0]!.text,/元の募集投稿/);
 assert.equal(await archiveNextTerminalAnnouncement(archiveBot),null);
 delete process.env.GAYBBS_ANNOUNCEMENT_ARCHIVE_ENABLED;
 await purgeDisposableAnnouncements();
 assert.equal((await pool.query(
  "SELECT count(*)::int AS n FROM announcement_posts WHERE announcement_id=$1",
  [obsolete])).rows[0].n,1,
  "Do not delete applicant notification content just because Telegram archive succeeded");
 // Simulate a confirmed notification delivery ACK in this disposable fixture.
 // Real Telegram notification delivery is tested separately.
 await pool.query(
  "UPDATE announcement_notifications SET state='sent' WHERE announcement_id=$1",
  [obsolete]);
 const removed=await purgeDisposableAnnouncements();
 assert.ok(removed>=1,"terminal entry may be purged only after Telegram edit and notification ACK");
 for(const id of [obsolete,expiredId]){
  assert.equal((await pool.query(
   "SELECT count(*)::int AS n FROM announcement_posts WHERE announcement_id=$1",
   [id])).rows[0].n,0);
 }
 assert.equal((await pool.query(
   "SELECT count(*)::int AS n FROM announcement_posts WHERE announcement_id=$1",
   [keepId])).rows[0].n,1);
 assert.equal((await pool.query(
  "SELECT count(*)::int AS n FROM announcement_posts WHERE announcement_id=$1",
  [abandonedId])).rows[0].n,1,"active post without expiry must not be deleted just because it is old");
 assert.equal((await pool.query(
  "SELECT count(*)::int AS n FROM announcement_posts WHERE announcement_id=$1",
  [futureId])).rows[0].n,1,"future event must survive idle TTL");
 assert.equal((await pool.query(
   "SELECT count(*)::int AS n FROM announcement_application_sessions WHERE applicant_user_id=888010"
  )).rows[0].n,0);
 assert.equal((await pool.query(
   "SELECT count(*)::int AS n FROM posting_deliveries WHERE operation_key='purge-delivery' AND status='archived' AND owner_delete_kind='notice' AND rendered_text IS NULL AND inline_buttons IS NULL AND telegram_message_id=5678"
  )).rows[0].n,1);
 assert.equal(await purgeDisposableAnnouncements(),0);
 // Terminal notice DM children used to prevent the parent DELETE via FK.
 // Pending delivery and active input must survive; settled children may go.
 const relayNotice=await pool.query("INSERT INTO announcement_posts(request_key,owner_user_id,kind,text,status) VALUES('debug-relay-purge',888051,'announcement','relay','closed') RETURNING announcement_id");
 const relayId=Number(relayNotice.rows[0].announcement_id);
 await pool.query("INSERT INTO notice_dm_sessions(owner_user_id,announcement_id,scope,expires_at) VALUES(888051,$1,'all',NOW()+INTERVAL '30 minutes')",[relayId]);
 await pool.query("INSERT INTO notice_direct_messages(announcement_id,sender_user_id,recipient_user_id,content,state) VALUES($1,888051,888052,'fixture','needs_reconcile')",[relayId]);
 await purgeDisposableAnnouncements();
 assert.equal((await pool.query("SELECT 1 FROM announcement_posts WHERE announcement_id=$1",[relayId])).rows.length,1);
 await pool.query("UPDATE notice_direct_messages SET state='sent' WHERE announcement_id=$1",[relayId]);
 await purgeDisposableAnnouncements();
 assert.equal((await pool.query("SELECT 1 FROM announcement_posts WHERE announcement_id=$1",[relayId])).rows.length,1);
 await pool.query("UPDATE notice_dm_sessions SET expires_at=NOW()-INTERVAL '1 minute' WHERE announcement_id=$1",[relayId]);
 await purgeDisposableAnnouncements();
 for(const table of ["announcement_posts","notice_dm_sessions","notice_direct_messages"])
  assert.equal((await pool.query("SELECT 1 FROM "+table+" WHERE announcement_id=$1",[relayId])).rows.length,0,table);
 console.log("NOTICE_RELAY_CLEANUP_WAIT_AND_SETTLED_FK=PASS");
 // The original anchor and complete media receipt determine the API method.
 // No synthetic replacement message, media deletion or guessed legacy format.
 process.env.GAYBBS_ANNOUNCEMENT_ARCHIVE_ENABLED="enabled";
 for(const [suffix,media,body,ids,method] of [
  ["photo",[{kind:"photo",fileId:"fixture"}],"画像告知",[6781],"caption"],
  ["video",[{kind:"video",fileId:"fixture"}],"動画告知",[6782],"caption"],
  ["album",[{kind:"photo",fileId:"fixture"},{kind:"video",fileId:"fixture"}],"アルバム告知",[6783,6784,6785],"text"],
  ["long",[{kind:"photo",fileId:"fixture"}],"長".repeat(1025),[6786,6787],"text"],
  ["unknown",[{kind:"photo",fileId:"fixture"}],"不明な旧告知",[6788,6789],null],
 ] as const){
  const source=await pool.query(
   `INSERT INTO announcement_posts(request_key,owner_user_id,kind,text,status,conditions)
    VALUES($1,888001,'announcement',$2,'closed',$3::jsonb) RETURNING announcement_id`,
   ["archive-media-"+suffix,body,JSON.stringify({media})]);
  await pool.query(
   `INSERT INTO posting_deliveries(source_type,source_id,owner_user_id,source_revision,posting_topic_id,
     operation_key,status,telegram_message_id,telegram_message_ids,rendered_text)
    VALUES('announcement',$1,888001,1,$2,$3,'sent',$4,$5::jsonb,$6)`,
   [String(source.rows[0].announcement_id),topic.rows[0].topic_id,"archive-media-"+suffix,ids[0],JSON.stringify(ids),body]);
  const before=announcedEdits.length;
  const archived=await archiveNextTerminalAnnouncement(archiveBot);
  assert.equal(archived?.status,method?"archived":"needs_reconcile");
  assert.equal(announcedEdits.length,before+(method?1:0));
  if(method){
   const actual=announcedEdits.at(-1)!;
   assert.equal(actual.messageId,ids[0]);
   assert.equal(actual.method??"text",method);
   assert.equal(actual.text,body+"\\n状態：📌 掲載終了".replace("\\n","\n"));
  }
 }
 // An expired but actively publishing source must not be archived.
 const addArchiveDebug=async(key:string,status:string,body:string,media:unknown[],msg:number)=>{
  const source=await pool.query(`INSERT INTO announcement_posts(request_key,owner_user_id,kind,text,status,conditions,expires_at)
   VALUES($1,888001,'announcement',$2,$3,$4::jsonb,NOW()-INTERVAL '1 minute') RETURNING announcement_id`,
   [key,body,status,JSON.stringify({media})]);
  await pool.query(`INSERT INTO posting_deliveries(source_type,source_id,owner_user_id,source_revision,posting_topic_id,
   operation_key,status,telegram_message_id,telegram_message_ids,rendered_text)
   VALUES('announcement',$1,888001,1,$2,$3,'sent',$4,$5::jsonb,$6)`,
   [String(source.rows[0].announcement_id),topic.rows[0].topic_id,key,msg,JSON.stringify([msg]),body]);
 };
 await addArchiveDebug("debug-archive-publishing","publishing","公開処理中",[],6790);
 await addArchiveDebug("debug-archive-overlong","closed","長".repeat(1024),[{kind:"photo",fileId:"fixture"}],6791);
 await addArchiveDebug("debug-archive-wrong-ack","closed","確認失敗",[],6792);
 await addArchiveDebug("debug-archive-noop","closed","既に終了",[],6793);
 const beforeDebug=announcedEdits.length;
 assert.equal((await archiveNextTerminalAnnouncement(archiveBot))?.status,"needs_reconcile");
 assert.equal(announcedEdits.length,beforeDebug,"caption overflow must not call Telegram");
 const wrongAck={...archiveBot,editMessageText:async()=>({message_id:9999,chat:{id:-1002373696859}})} as unknown as Telegram;
 assert.equal((await archiveNextTerminalAnnouncement(wrongAck))?.status,"needs_reconcile");
 const noopArchive={...archiveBot,editMessageText:async()=>{throw {response:{error_code:400,description:"Bad Request: message is not modified"}};}} as unknown as Telegram;
 assert.equal((await archiveNextTerminalAnnouncement(noopArchive))?.status,"archived");
 assert.equal(await archiveNextTerminalAnnouncement(archiveBot),null);
 assert.equal((await pool.query("SELECT status FROM posting_deliveries WHERE operation_key='debug-archive-publishing'")).rows[0].status,"sent");
 delete process.env.GAYBBS_ANNOUNCEMENT_ARCHIVE_ENABLED;
 console.log("GAYBBS_DB_ARCHIVE_ORIGINAL_TEXT_CAPTION_AND_UNKNOWN_RECEIPT=PASS");
 console.log("ARCHIVE_INFLIGHT_CAPTION_OVERFLOW_AND_ACK_DEBUG=PASS");
 // Obsolete draft purging is bounded; a live draft is never removed.
 await pool.query(
  `INSERT INTO public_post_drafts(owner_user_id,module,step,data,updated_at)
    VALUES(899001,'announcement','awaiting_text','{"text":"old"}'::jsonb,
    NOW()-INTERVAL '9 days')`);
 await pool.query(
  `INSERT INTO public_post_drafts(owner_user_id,module,step,data,updated_at)
    VALUES(899002,'announcement','awaiting_text','{"text":"active"}'::jsonb,NOW())`);
 assert.equal(await purgeAbandonedDrafts(7),1);
 assert.equal((await pool.query(
  "SELECT count(*)::int AS n FROM public_post_drafts WHERE owner_user_id=899002"
 )).rows[0].n,1);
 console.log("GAYBBS_DB_DISPOSABLE_PURGE_NO_RESIDUE_AND_ACTIVE_PROTECTION=PASS");
 // ROOM historical post is updated twice in place; no Telegram delete
 // call, no duplicate send, no private join URL in the message.
 await pool.query(
  `INSERT INTO gaybbs_feature_release_gates
    (feature,source_commit,ci_evidence,gserver_runtime_evidence,
     telegram_e2e_evidence,approved_by,enabled)
   VALUES('room',repeat('a',40),'CI_TEST_ONLY','FAKE_DB_ONLY',
     'FAKE_TELEGRAM_ONLY',111001,TRUE)`);
 const edits:Array<{chatId:number;messageId:number;text:string}>=[];
 const historicalBot={
  editMessageText:async(chatId:number,messageId:number,_inline:unknown,
    text:string,_options:unknown)=>{
   edits.push({chatId,messageId,text});return {message_id:messageId,chat:{id:chatId}};
  },
  deleteMessage:async()=>{throw new Error("HISTORY_DELETE_FORBIDDEN")},
  sendMessage:async()=>{throw new Error("DUPLICATE_PUBLIC_POST_FORBIDDEN")},
 } as unknown as Telegram;
 process.env.GAYBBS_ROOM_STATUS_EDIT_ENABLED="enabled";
 // The ROOM is already terminal in the source DB. The terminal edit
 // must supersede an unconfirmed older LIVE event rather than briefly
 // showing a stale LIVE badge and join button to real users.
 const endEdit=await updateNextRoomStatusMessage(historicalBot);
 assert.equal(endEdit?.state,"confirmed");
 assert.match(edits[0]!.text,/✅ 終了/);
 assert.match(edits[0]!.text,/元の公開ROOM告知/);
 assert.equal(edits[0]!.messageId,87654);
 const staleLive=await updateNextRoomStatusMessage(historicalBot);
 assert.equal(staleLive,null,"older LIVE event must be skipped after terminal confirmation");
 assert.equal(edits.length,1);
 delete process.env.GAYBBS_ROOM_STATUS_EDIT_ENABLED;
 // An unresolved DM is explicitly reconciled here in the isolated fixture.
 await pool.query(
  `UPDATE announcement_notifications SET state='sent'
   WHERE announcement_id=$1 AND state IN ('pending','needs_reconcile')`,[linkedId]);
 process.env.GAYBBS_ROOM_TERMINAL_PURGE_ENABLED="enabled";
 await pool.query("INSERT INTO notice_dm_sessions(owner_user_id,announcement_id,scope,expires_at) VALUES(111001,$1,'all',NOW()+INTERVAL '30 minutes')",[linkedId]);
 await pool.query("INSERT INTO notice_direct_messages(announcement_id,sender_user_id,recipient_user_id,content,state) VALUES($1,111001,222001,'fixture','needs_reconcile')",[linkedId]);
 const terminalRev=Number((await pool.query("SELECT revision FROM room_posts WHERE room_id=$1",[roomId])).rows[0].revision);
 await assert.rejects(purgeRoomTerminal(111001,roomId,terminalRev,"finish"),/NOTICE_RELAY_NOT_SETTLED/);
 assert.equal(await finalizeNextRoom(),null,"active relay must defer terminal cleanup");
 await pool.query("UPDATE notice_direct_messages SET state='sent' WHERE announcement_id=$1",[linkedId]);
 await pool.query("UPDATE notice_dm_sessions SET expires_at=NOW()-INTERVAL '1 minute' WHERE announcement_id=$1",[linkedId]);
 const purged=await finalizeNextRoom();
 assert.equal(purged,roomId);
 delete process.env.GAYBBS_ROOM_TERMINAL_PURGE_ENABLED;
 for(const [query,params] of [
  ["SELECT 1 FROM room_posts WHERE room_id=$1",[roomId]],
  ["SELECT 1 FROM room_source_events WHERE room_id=$1",[roomId]],
  ["SELECT 1 FROM room_status_message_edits WHERE edit_id=$1",[endEdit!.editId]],
  ["SELECT 1 FROM announcement_posts WHERE announcement_id=$1",[linkedId]],
  ["SELECT 1 FROM notice_dm_sessions WHERE announcement_id=$1",[linkedId]],
  ["SELECT 1 FROM notice_direct_messages WHERE announcement_id=$1",[linkedId]],

 ] as const){
  assert.equal((await pool.query(query,[...params])).rows.length,0,query);
 }
 const retained=await pool.query("SELECT owner_user_id,telegram_message_id,status,owner_delete_kind,rendered_text,inline_buttons FROM posting_deliveries WHERE operation_key=$1",["db-room-delivery"]);
 assert.equal(retained.rows.length,1);
 assert.equal(Number(retained.rows[0].telegram_message_id),87654);
 assert.equal(retained.rows[0].status,"archived");
 assert.equal(retained.rows[0].owner_delete_kind,"room");
 assert.equal(retained.rows[0].rendered_text,null);
 assert.equal(retained.rows[0].inline_buttons,null);
 assert.equal(edits.length,1,"Telegram terminal edit must remain, no deletion calls");
 console.log("GAYBBS_DB_ROOM_LIVE_END_BADGES_POST_KEPT_DB_PURGED=PASS");
 // Regression: a recruitment may be full before ROOM starts. Its public
 // message must still receive LIVE and final status rather than being skipped.
 const fullRoom=await pool.query(
  `INSERT INTO room_posts(request_key,owner_user_id,title,mode,join_url,status)
   VALUES('db-room-filled',777001,'満員ROOM','jitsi',
    'https://meet.jit.si/PRIVATE_FULL','ready') RETURNING room_id`);
 const fullRoomId=Number(fullRoom.rows[0].room_id);
 const fullAnnouncement=await pool.query(
  `INSERT INTO announcement_posts(request_key,owner_user_id,kind,text,
    status,room_id,capacity,accept_applications)
   VALUES('db-room-filled-ann',777001,'recruitment','満員募集',
     'filled',$1,1,FALSE) RETURNING announcement_id`,[fullRoomId]);
 const fullAnnouncementId=Number(fullAnnouncement.rows[0].announcement_id);
 await pool.query(
  `INSERT INTO posting_deliveries
    (source_type,source_id,owner_user_id,source_revision,posting_topic_id,
    operation_key,status,telegram_message_id,inline_buttons,rendered_text)
   VALUES('announcement',$1,777001,1,$2,'db-room-filled-message','sent',
    34567,'[]'::jsonb,'📢 <b>満員の募集本文</b>')`,
  [String(fullAnnouncementId),deliveryTopic.rows[0].topic_id]);
 const fullStarted=await updateRoomState(777001,fullRoomId,1,"start");
 // The same isolated DB holds unrelated earlier ROOM events. Process the
 // bounded queue in order, then assert by the intended event ID.
 let fullProjected:Awaited<ReturnType<typeof projectNextRoomEvent>>=null;
 for(let attempt=0;attempt<30;attempt++){
  const next=await projectNextRoomEvent();
  if(!next)break;
  if(next.eventId===fullStarted.eventId){fullProjected=next;break;}
 }
 assert.equal(fullProjected?.eventId,fullStarted.eventId);
 assert.deepEqual(fullProjected?.announcementIds,[fullAnnouncementId],
  "filled Announcement must still receive ROOM LIVE event");
 const fullEdit=await pool.query(
  `SELECT q.state FROM room_status_message_edits q
   WHERE q.room_event_id=$1`,[fullStarted.eventId]);
 assert.equal(fullEdit.rows.length,1,
  "filled Announcement must queue existing message edit");
 console.log("GAYBBS_DB_FILLED_RECRUITMENT_ROOM_STATUS=PASS");
 // Malformed first row must be quarantined rather than rolling back forever.
 await pool.query("UPDATE posting_deliveries SET inline_buttons='{}'::jsonb WHERE operation_key='db-room-filled-message'");
 process.env.GAYBBS_ROOM_STATUS_EDIT_ENABLED="enabled";
 // Isolate this regression from previously queued synthetic fixtures. The
 // oldest event in the shared integration database is not necessarily this one.
 const intended=await pool.query("SELECT edit_id FROM room_status_message_edits WHERE room_event_id=$1",[fullStarted.eventId]);
 assert.equal(intended.rows.length,1);
 const intendedId=Number(intended.rows[0].edit_id);
 const otherPending=await pool.query("UPDATE room_status_message_edits SET state='skipped' WHERE state='pending' AND edit_id<>$1 RETURNING edit_id",[intendedId]);
 try{
  const badRoomEdit=await updateNextRoomStatusMessage(historicalBot);
  assert.deepEqual(badRoomEdit,{editId:intendedId,state:"needs_reconcile"});
  assert.equal((await pool.query("SELECT state FROM room_status_message_edits WHERE edit_id=$1",[intendedId])).rows[0].state,"needs_reconcile");
  assert.equal(await updateNextRoomStatusMessage(historicalBot),null,"the malformed item cannot be selected repeatedly");
  assert.equal(edits.length,1,"invalid keyboard must never mutate Telegram");
 }finally{
  await pool.query("UPDATE room_status_message_edits SET state='pending' WHERE edit_id=ANY($1::bigint[]) AND state='skipped'",[otherPending.rows.map(x=>x.edit_id)]);
 }
 delete process.env.GAYBBS_ROOM_STATUS_EDIT_ENABLED;
 console.log("ROOM_MALFORMED_QUEUE_ITEM_ISOLATED=PASS");
 // Six-function shared DM: one text input has exactly one most-recent owner.
 // Older drafts are retained for explicit resume, but cannot steal a reply.
 await pool.query(
  `INSERT INTO profile_drafts(owner_user_id,step,data,updated_at)
   VALUES(777501,'awaiting_basic','{}'::jsonb,NOW()-INTERVAL '10 minutes')`);
 assert.equal(await currentDmTextOwner(777501),"profile");
 await pool.query(
  `INSERT INTO public_post_drafts(owner_user_id,module,step,data,updated_at)
   VALUES(777501,'announcement','awaiting_text','{}'::jsonb,NOW()-INTERVAL '5 minutes')`);
 assert.equal(await currentDmTextOwner(777501),"announcement");
 // Explicit re-entry must win over the intervening editor while preserving
 // the exact draft revision, payload and publication identity.
 const resumedOwner=777509;
 const oldRoom=await beginDraft(resumedOwner,"room","awaiting_text",{title:"CI-only retained draft"});
 await pool.query("UPDATE public_post_drafts SET updated_at=NOW()-INTERVAL '5 minutes' WHERE owner_user_id=$1 AND module='room'",[resumedOwner]);
 await beginDraft(resumedOwner,"announcement","awaiting_text",{kind:"announcement",editField:"title"});
 assert.equal(await currentDmTextOwner(resumedOwner),"announcement");
 await activatePostDraft(resumedOwner,"room",oldRoom.revision);
 assert.equal(await currentDmTextOwner(resumedOwner),"room");
 assert.deepEqual(await getDraft(resumedOwner,"room"),oldRoom);
 await assert.rejects(()=>activatePostDraft(resumedOwner,"room",oldRoom.revision+1),/POST_DRAFT_STALE/);
 const oldNotice=(await getDraft(resumedOwner,"announcement"))!;
 await activatePostDraft(resumedOwner,"announcement",oldNotice.revision);
 assert.equal(await currentDmTextOwner(resumedOwner),"announcement");
 assert.deepEqual(await getDraft(resumedOwner,"announcement"),oldNotice);
 const oldLink=await beginDraft(resumedOwner,"link","awaiting_text",{linkStage:"button",text:"CI-only link draft",buttons:[]});
 await pool.query("UPDATE public_post_drafts SET updated_at=NOW()-INTERVAL '5 minutes' WHERE owner_user_id=$1 AND module='link'",[resumedOwner]);
 assert.equal(await currentDmTextOwner(resumedOwner),"announcement");
 await activatePostDraft(resumedOwner,"link",oldLink.revision);
 assert.equal(await currentDmTextOwner(resumedOwner),"link");
 assert.deepEqual(await getDraft(resumedOwner,"link"),oldLink);
 console.log("LINK_REENTRY_OWNER_AND_REVISION=PASS");
 await pool.query(
  `INSERT INTO room_host_sessions
    (owner_user_id,room_id,expected_revision,requested_action,expires_at,updated_at)
   VALUES(777501,$1,1,'postpone',NOW()+INTERVAL '20 minutes',NOW())`,
  [fullRoomId]);
 assert.equal(await currentDmTextOwner(777501),"room_host");
 await pool.query(
  `UPDATE profile_drafts SET updated_at=NOW()+INTERVAL '1 second'
   WHERE owner_user_id=777501`);
 assert.equal(await currentDmTextOwner(777501),"profile");
 assert.equal(await currentDmTextOwner(777502),null);
 // Report, search and help use the same arbitration; terminal drafts
 // prevent older pending reports from being silently reactivated.
 await pool.query("INSERT INTO gaybbs_bug_reports(owner_user_id,state,prompt_message_id,updated_at) VALUES(777501,'pending',1234,NOW()+INTERVAL '2 seconds')");
 assert.equal(await currentDmTextOwner(777501),"bug_report");
 await pool.query("UPDATE profile_drafts SET updated_at=NOW()+INTERVAL '3 seconds' WHERE owner_user_id=777501");
 assert.equal(await currentDmTextOwner(777501),"profile");
 await pool.query("UPDATE profile_drafts SET step='cancelled',updated_at=NOW()+INTERVAL '4 seconds' WHERE owner_user_id=777501");
 assert.equal(await currentDmTextOwner(777501),null);
 await pool.query("INSERT INTO gaybbs_search_sessions(owner_user_id,step,updated_at) VALUES(777501,'keyword',NOW()+INTERVAL '5 seconds')");
 assert.equal(await currentDmTextOwner(777501),"search");
 await pool.query("INSERT INTO gaybbs_help_sessions(owner_user_id,section,updated_at) VALUES(777501,'home',NOW()+INTERVAL '6 seconds')");
 assert.equal(await currentDmTextOwner(777501),"help");
 // Reproduce report #43 without using the reporter's identity or messages:
 // a newer cancelled profile masks the older button-only help session.
 // We must not silently revive the cancelled profile or older report.
 await pool.query("UPDATE profile_drafts SET step='cancelled',updated_at=NOW()+INTERVAL '7 seconds' WHERE owner_user_id=777501");
 assert.equal(await currentDmTextOwner(777501),null);
 // Explicitly reopening a profile refreshes its owner generation. The
 // new last-resort DM handler guides the user to that normal entry path.
 await pool.query("UPDATE profile_drafts SET step='compact',updated_at=NOW()+INTERVAL '8 seconds' WHERE owner_user_id=777501");
 assert.equal(await currentDmTextOwner(777501),"profile");
 console.log("GAYBBS_DB_CANCELLED_PROFILE_HELP_MASK_RECOVERY=PASS");
 const profileTopic=await pool.query(
  "INSERT INTO posting_topics(board_key,purpose,chat_id,message_thread_id,title,verified_by,verified_at,enabled) VALUES('area_bbs','profile',-1003847210571,987654,'みんなのプロフ テスト',1,NOW(),TRUE) RETURNING topic_id");
 const profileTopicId=Number(profileTopic.rows[0].topic_id);
 const firstDelivery=await claimDelivery("profile","777503",777503,1,profileTopicId);
 assert.equal(firstDelivery.claimed,true);
 await markDeliveryUnknown(firstDelivery.delivery.id);
 await assert.rejects(claimDelivery("profile","777503",777503,2,profileTopicId),/PROFILE_PUBLICATION_NEEDS_RECONCILE/);
 const same=await claimDelivery("profile","777503",777503,1,profileTopicId);
 assert.equal(same.claimed,false);
 assert.equal(same.delivery.status,"needs_reconcile");
 console.log("PROFILE_CROSS_REVISION_DUPLICATE_GUARD=PASS");
 console.log("GAYBBS_DB_DM_INPUT_OWNER_NO_CROSS_MODULE_CAPTURE=PASS");

 // Standalone notice participation uses the actual repository and row-locked
 // application transactions. Run after existing outbox/purge fixtures so these
 // notifications cannot alter their queue ordering or expected counts.
 const noticeOwner=991810,noticeApplicant=991811,noticeOther=991812;
 let noticeRevision=8100;
 async function makeNotice(kind:"announcement"|"preview",participation:string,deadlineAt?:string,linkedRoomId?:number){
  const {sourceId}=await createAnnouncement(noticeOwner,++noticeRevision,kind,"CI notice participation",
   undefined,[],[],linkedRoomId,{conditions:{participation,...(deadlineAt?{deadlineAt}:{})}});
  await markPostSourcePublished(noticeOwner,"announcement",sourceId);
  return Number(sourceId);
 }
 async function noticeState(id:number,status:string,accept:boolean){
  const r=await pool.query("SELECT status,accept_applications FROM announcement_posts WHERE announcement_id=$1",[id]);
  assert.deepEqual(r.rows,[{status,accept_applications:accept}]);
 }
 async function noticeCounts(id:number,applications:number,notifications:number){
  const a=await pool.query("SELECT count(*)::int AS n FROM announcement_applications WHERE announcement_id=$1",[id]);
  const n=await pool.query("SELECT count(*)::int AS n FROM announcement_notifications WHERE announcement_id=$1",[id]);
  assert.equal(a.rows[0].n,applications);
  assert.equal(n.rows[0].n,notifications);
 }
 async function noticeApplicationState(id:number,applicant:number,appId:number,status:string){
  const r=await pool.query("SELECT application_id,status FROM announcement_applications WHERE announcement_id=$1 AND applicant_user_id=$2",[id,applicant]);
  assert.equal(r.rows.length,1);
  assert.equal(Number(r.rows[0].application_id),appId);
  assert.equal(r.rows[0].status,status);
 }
 for(const kind of ["announcement","preview"] as const){
  const open=await makeNotice(kind,"public");
  await noticeState(open,"published",true);
  const link=await makeNoticeApplicationLink(noticeOwner,open);
  const payload=new URL(link).searchParams.get("start")!;
  assert.equal(await isNoticeApplicationLink(payload),true);
  await assert.rejects(makeNoticeApplicationLink(noticeOther,open),/NOTICE_SOURCE_NOT_OWNED/);
  await assert.rejects(makeApplicationLink(noticeOwner,open),/APPLICATION_SOURCE_NOT_OWNED/);
  await assert.rejects(submitApplication(open,noticeOwner,null),/SELF_APPLICATION_REFUSED/);
  const joined=await submitApplication(open,noticeApplicant,{source:"notice"});
  assert.equal(joined.status,"accepted");
  assert.equal(joined.duplicate,false);
  const again=await submitApplication(open,noticeApplicant,{source:"notice"},12345);
  assert.equal(again.applicationId,joined.applicationId);
  assert.equal(again.status,"accepted");
  assert.equal(again.duplicate,true);
  assert.equal(again.resubmitted,false);
  await assert.rejects(decideApplication(noticeOwner,open,joined.applicationId,"declined"),/APPLICATIONS_CLOSED/);
  await noticeApplicationState(open,noticeApplicant,joined.applicationId,"accepted");
  await noticeCounts(open,1,1);
  const joinedNotice=await pool.query(
   "SELECT recipient_user_id,payload,event_key FROM announcement_notifications WHERE announcement_id=$1",[open]);
  assert.equal(joinedNotice.rows.length,1);
  assert.equal(Number(joinedNotice.rows[0].recipient_user_id),noticeOwner);
  assert.deepEqual(joinedNotice.rows[0].payload,{applicationId:joined.applicationId,action:"notice_joined"});
  assert.equal(joinedNotice.rows[0].event_key,"application:"+joined.applicationId+":notice_joined");
  await noticeState(open,"published",true);
  const approval=await makeNotice(kind,"approved_only");
  await noticeState(approval,"published",true);
  const waiting=await submitApplication(approval,noticeApplicant,null);
  const waitingOther=await submitApplication(approval,noticeOther,null);
  assert.equal(waiting.status,"submitted");
  assert.equal(waitingOther.status,"submitted");
  const repeated=await submitApplication(approval,noticeApplicant,null,12346);
  assert.equal(repeated.applicationId,waiting.applicationId);
  assert.equal(repeated.duplicate,true);
  assert.equal(repeated.resubmitted,false);
  await noticeApplicationState(approval,noticeApplicant,waiting.applicationId,"submitted");
  await noticeCounts(approval,2,2);
  await assert.rejects(decideApplication(noticeOther,approval,waiting.applicationId,"accepted"),/APPLICATION_OWNER_MISMATCH/);
  await assert.rejects(decideApplication(noticeOwner,approval,waiting.applicationId,"held"),/APPLICATION_DECISION_INVALID/);
  assert.equal((await decideApplication(noticeOwner,approval,waiting.applicationId,"accepted")).status,"accepted");
  assert.equal((await decideApplication(noticeOwner,approval,waitingOther.applicationId,"declined")).status,"declined");
  await assert.rejects(decideApplication(noticeOwner,approval,waiting.applicationId,"declined"),/APPLICATION_ALREADY_DECIDED/);
  await noticeApplicationState(approval,noticeApplicant,waiting.applicationId,"accepted");
  await noticeApplicationState(approval,noticeOther,waitingOther.applicationId,"declined");
  await noticeCounts(approval,2,4);
  const approvedNotice=await pool.query(
   "SELECT recipient_user_id,payload FROM announcement_notifications WHERE announcement_id=$1 AND payload->>'action'='accepted'",[approval]);
  assert.equal(approvedNotice.rows.length,1);
  assert.equal(Number(approvedNotice.rows[0].recipient_user_id),noticeApplicant);
  assert.deepEqual(approvedNotice.rows[0].payload,{applicationId:waiting.applicationId,action:"accepted"});
  await noticeState(approval,"published",true);
  for(const mode of ["none","unknown"]){
   const closed=await makeNotice(kind,mode);
   await noticeState(closed,"published",false);
   await assert.rejects(submitApplication(closed,noticeApplicant,null),/APPLICATIONS_CLOSED/);
   await noticeCounts(closed,0,0);
  }
  for(const mode of ["public","approved_only"]){
   const expired=await makeNotice(kind,mode,new Date(Date.now()-3600000).toISOString());
   await noticeState(expired,"published",true);
   await assert.rejects(submitApplication(expired,noticeApplicant,null),/APPLICATION_DEADLINE_PASSED/);
   await noticeCounts(expired,0,0);
  }
 }
 const noticeRoom=await createRoom(noticeOwner,++noticeRevision,"CI notice linked Room",undefined,{visibility:"public"});
 const roomNotice=await makeNotice("announcement","public",undefined,Number(noticeRoom.sourceId));
 await noticeState(roomNotice,"published",false);
 await assert.rejects(submitApplication(roomNotice,noticeApplicant,null),/APPLICATIONS_CLOSED/);
 // Even if Room ownership opens its shared flag, the standalone notice
 // participation branch must still reject a Room-linked announcement.
 const approvedNoticeRoom=await createRoom(noticeOwner,++noticeRevision,"CI approval linked Room",undefined,{visibility:"approved_only"});
 const roomApprovalNotice=await makeNotice("announcement","approved_only",undefined,Number(approvedNoticeRoom.sourceId));
 await noticeState(roomApprovalNotice,"published",true);
 await assert.rejects(submitApplication(roomApprovalNotice,noticeApplicant,null),/APPLICATIONS_CLOSED/);
 await noticeCounts(roomNotice,0,0);
 await noticeCounts(roomApprovalNotice,0,0);
 await assert.rejects(makeNoticeApplicationLink(noticeOwner,roomNotice),/NOTICE_SOURCE_NOT_OWNED/);
 // Full registered publish callback, real isolated DB and fake Telegram only.
 // The earlier unit fixture intentionally kept release closed; exercise the
 // actual successful route, including repeat publication after draft deletion.
 const publicationOwner=991820;
 const publicationTopic=Number(topic.rows[0].topic_id);
 const callbacks:Array<{pattern:RegExp;handler:Function}>=[];
 let postingTextHandler:Function|undefined;
 const fakeBot={command(){},on(event:string,handler:Function){if(event==="text")postingTextHandler=handler;},action(pattern:unknown,handler:Function){
  if(pattern instanceof RegExp)callbacks.push({pattern,handler});
 }};
 registerPostingHandlers(fakeBot as any);
 const sentNotices:Array<{text:string;thread:number;buttons:any}>=[];
 const sentStickers:string[]=[];
 let ownerPanels=0;
 const fakeTelegram={
  async getChat(chatId:number){assert.equal(chatId,-1002373696859);return {id:chatId,type:"supergroup"};},
  async getMe(){return {id:123456};},
  async getChatMember(chatId:number,botId:number){assert.equal(chatId,-1002373696859);assert.equal(botId,123456);return {status:"administrator"};},
  async sendMessage(chatId:number,text:string,extra:any){
   assert.equal(chatId,-1002373696859);assert.equal(extra.message_thread_id,123);
   sentNotices.push({text,thread:extra.message_thread_id,buttons:extra.reply_markup.inline_keyboard});
   return {message_id:90000+sentNotices.length};
  },
  async sendSticker(chatId:number,fileId:string,extra:any){
   assert.equal(chatId,-1002373696859);assert.equal(extra.message_thread_id,123);
   sentStickers.push(fileId);return {message_id:91000+sentStickers.length};
  },
  async editMessageText(chatId:number,id:number,_inline:unknown,text:string){
   assert.equal(chatId,publicationOwner);assert.ok(id>=100);assert.match(text,/告知\/予告 管理/);
   ownerPanels++;return true;
  },
  async callApi(){throw Error("PUBLISH_MUST_NOT_REUPLOAD_PREVIEW");},
  async deleteMessage(){throw Error("UNEXPECTED_DELETE");}
 };
 const publications:string[]=[];
 for(let i=1;i<=2;i++){
  const draft=await beginDraft(publicationOwner,"announcement","preview",{
   kind:"announcement",title:"CI notice "+i,body:"test only",participation:"public",
   topicId:publicationTopic,noticeDestinationExplicit:true,destinationLabel:"old label",
   screenMessageId:100+i,media:[{kind:"sticker",fileId:"ci_sticker_"+i}],
   linkLabel:"詳細",linkUrl:"https://example.com/"
  });
  const data="post:announce:publish:"+draft.revision;
  const action=callbacks.find(x=>x.pattern.test(data));assert.ok(action);
  const replies:string[]=[];
  await action.handler({from:{id:publicationOwner},chat:{id:publicationOwner,type:"private"},
   match:action.pattern.exec(data),callbackQuery:{data,message:{message_id:100+i,chat:{id:publicationOwner,type:"private"}}},
   telegram:fakeTelegram,answerCbQuery:async()=>{},reply:async(text:string)=>{replies.push(text);}});
  assert.deepEqual(replies,[]);
  assert.equal(await getDraft(publicationOwner,"announcement"),null);
  const sources=await pool.query(
   "SELECT announcement_id,status,text,accept_applications FROM announcement_posts WHERE owner_user_id=$1 ORDER BY announcement_id",
   [publicationOwner]);
  assert.equal(sources.rows.length,i);
  const source=sources.rows.at(-1)!;
  assert.equal(source.status,"published");assert.equal(source.accept_applications,true);
  assert.equal(source.text,"CI notice "+i+"\ntest only");
  publications.push(String(source.announcement_id));
  const delivery=await pool.query(
   "SELECT status,telegram_message_id,posting_topic_id FROM posting_deliveries WHERE source_type='announcement' AND source_id=$1",
   [publications.at(-1)]);
  assert.equal(delivery.rows.length,1);assert.equal(delivery.rows[0].status,"sent");
  assert.equal(Number(delivery.rows[0].telegram_message_id),90000+i);
  assert.equal(Number(delivery.rows[0].posting_topic_id),publicationTopic);
  assert.equal(sentNotices.length,i);assert.equal(ownerPanels,i);
  assert.ok(sentNotices.at(-1)!.buttons.flat().some((x:any)=>x.callback_data?.startsWith("gdm:a_")));
  assert.ok(sentNotices.at(-1)!.buttons.flat().some((x:any)=>x.url==="https://example.com/"));
 }
 assert.notEqual(publications[0],publications[1]);
 assert.deepEqual(sentStickers,["ci_sticker_1","ci_sticker_2"]);
 {
 const editNoticeId=Number(publications[0]);
 const originalNotice=await loadPublishedNotice(publicationOwner,editNoticeId);
 let noticeEditCalls=0;
 const noticeEditTelegram={
  editMessageText:async(chat:number,msg:number,_inline:unknown,body:string,extra:any)=>{
   assert.equal(chat,-1002373696859);assert.equal(msg,90001);assert.match(body,/CI notice edited/);noticeEditCalls++;
   return {chat:{id:chat},message_id:msg,text:body,reply_markup:extra.reply_markup};
  },sendMessage:async()=>{throw Error("NOTICE_EDIT_MUST_NOT_SEND");},deleteMessage:async()=>{throw Error("NOTICE_EDIT_MUST_NOT_DELETE");}
 } as unknown as Telegram;
 await assert.rejects(loadPublishedNotice(publicationOwner+1,editNoticeId),/NOTICE_EDIT_RECEIPT_UNVERIFIED/);
 await assert.rejects(applyPublishedNoticeEdit(noticeEditTelegram,publicationOwner,editNoticeId,originalNotice.revision+1,originalNotice.data),/NOTICE_EDIT_STALE/);
 await assert.rejects(applyPublishedNoticeEdit(noticeEditTelegram,publicationOwner,editNoticeId,originalNotice.revision,{...originalNotice.data,media:[]}),/NOTICE_EDIT_MEDIA_CHANGE_UNSUPPORTED/);
 assert.equal(noticeEditCalls,0);
 const edited=await applyPublishedNoticeEdit(noticeEditTelegram,publicationOwner,editNoticeId,originalNotice.revision,{...originalNotice.data,title:"CI notice edited",body:"changed",participation:"none"});
 assert.equal(edited.messageId,90001);assert.equal(noticeEditCalls,1);
 const afterNotice=await loadPublishedNotice(publicationOwner,editNoticeId);
 assert.deepEqual(afterNotice.ids,originalNotice.ids);assert.equal(afterNotice.revision,originalNotice.revision+1);
 assert.equal(afterNotice.data.text,"CI notice edited\nchanged");assert.equal(afterNotice.row.accept_applications,false);
 assert.deepEqual(afterNotice.data.media,originalNotice.data.media);
 assert.equal((await pool.query("SELECT count(*)::int AS n FROM posting_deliveries WHERE source_type='announcement' AND source_id=$1",[String(editNoticeId)])).rows[0].n,1);
 // Real registered DM handlers with isolated DB and captured Telegram transport.
 const secondNoticeId=Number(publications[1]),screenId=102;
 const privateRows:any[]=[];
 const removedNoticeInputs:number[]=[];
 let actualEdit=0;
 const telegramForEdit={
  async callApi(method:string,args:any){assert.equal(method,"editMessageText");assert.equal(args.chat_id,publicationOwner);assert.equal(args.message_id,screenId);privateRows.push(args.reply_markup.inline_keyboard);return {message_id:screenId};},
  async editMessageText(chat:number,msg:number,_inline:unknown,body:string,extra:any){
   if(chat===publicationOwner){assert.equal(msg,screenId);privateRows.push(extra.reply_markup.inline_keyboard);return {message_id:msg};}
   assert.equal(chat,-1002373696859);assert.equal(msg,90002);assert.match(body,/CI edited through callback/);actualEdit++;
   return {chat:{id:chat},message_id:msg,text:body,reply_markup:extra.reply_markup};
  },
  async sendMessage(){throw Error("NOTICE_CALLBACK_NO_SEND");},
  async deleteMessage(chat:number,msg:number){assert.equal(chat,publicationOwner);assert.equal(msg,44444);removedNoticeInputs.push(msg);return true;}
 };
 async function invokeNotice(data:string,id=screenId){
  const handler=callbacks.find(x=>x.pattern.test(data));assert.ok(handler,data);
  const answers:unknown[]=[];
  await handler.handler({from:{id:publicationOwner},chat:{id:publicationOwner,type:"private"},match:handler.pattern.exec(data),
   callbackQuery:{data,message:{message_id:id,chat:{id:publicationOwner,type:"private"}}},telegram:telegramForEdit,
   answerCbQuery:async(...v:unknown[])=>{answers.push(v);},reply:async()=>{throw Error("NOTICE_UNEXPECTED_REPLY");}});
  return answers;
 }
 const privateDraft=await beginDraft(publicationOwner,"announcement","saved",{kind:"announcement",text:"unrelated saved fixture"});
 await invokeNotice("notice:owner:edit:"+secondNoticeId);
 assert.deepEqual(await getDraft(publicationOwner,"announcement"),privateDraft);
 await pool.query("DELETE FROM public_post_drafts WHERE owner_user_id=$1 AND module='announcement'",[publicationOwner]);
 await invokeNotice("notice:owner:edit:"+secondNoticeId);
 let editDraft=(await getDraft(publicationOwner,"announcement"))!;
 assert.equal(editDraft.data.noticeEditSourceId,secondNoticeId);
 assert.deepEqual(privateRows.at(-1).map((r:any)=>r.map((x:any)=>x.text)),[["変更を反映","キャンセル"]]);
 await invokeNotice("post:announce:title:"+editDraft.revision);
 editDraft=(await getDraft(publicationOwner,"announcement"))!;
 assert.equal(editDraft.step,"awaiting_text");
 await invokeNotice("post:announce:back:"+editDraft.revision);
 editDraft=(await getDraft(publicationOwner,"announcement"))!;
 assert.equal(editDraft.step,"preview");
 assert.deepEqual(privateRows.at(-1).map((r:any)=>r.map((x:any)=>x.text)),[["変更を反映","キャンセル"]]);
 await invokeNotice("post:announce:publish:"+editDraft.revision);
 assert.equal(actualEdit,0);assert.equal((await getDraft(publicationOwner,"announcement"))!.revision,editDraft.revision);
 await invokeNotice("post:announce:cancel:"+editDraft.revision,999);
 assert.equal((await getDraft(publicationOwner,"announcement"))!.revision,editDraft.revision);
 await invokeNotice("post:announce:cancel:"+editDraft.revision);
 assert.equal((await getDraft(publicationOwner,"announcement"))!.step,"cancelled");
 assert.ok(privateRows.at(-1).flat().some((x:any)=>x.text==="✏️ 編集"));
 await invokeNotice("notice:owner:edit:"+secondNoticeId);
 editDraft=(await getDraft(publicationOwner,"announcement"))!;
 // Exercise the actual registered text receiver rather than injecting the
 // desired result into the draft table.
 await invokeNotice("post:announce:title:"+editDraft.revision);
 const awaiting=(await getDraft(publicationOwner,"announcement"))!;
 assert.equal(awaiting.step,"awaiting_text");
 assert.ok(postingTextHandler);
 await postingTextHandler({chat:{type:"private",id:publicationOwner},from:{id:publicationOwner},
  message:{text:"CI edited through callback",message_id:44444},telegram:telegramForEdit,
  reply:async()=>{throw Error("NOTICE_INPUT_UNEXPECTED_REPLY");}},async()=>{throw Error("NOTICE_INPUT_NOT_HANDLED");});
 editDraft=(await getDraft(publicationOwner,"announcement"))!;
 assert.equal(editDraft.step,"preview");assert.equal(editDraft.revision,awaiting.revision+1);
 assert.equal(editDraft.data.title,"CI edited through callback");
 assert.deepEqual(removedNoticeInputs,[44444]);
 assert.deepEqual(privateRows.at(-1).map((r:any)=>r.map((x:any)=>x.text)),[["変更を反映","キャンセル"]]);
 await invokeNotice("notice:owner:apply:"+editDraft.revision,999);
 assert.equal(actualEdit,0);
 await invokeNotice("notice:owner:apply:"+editDraft.revision);
 assert.equal(actualEdit,1);
 const tombstone=(await getDraft(publicationOwner,"announcement"))!;
 assert.equal(tombstone.step,"published");assert.deepEqual(tombstone.data,{noticeEditRevisionTombstone:true});
 await invokeNotice("notice:owner:apply:"+editDraft.revision);
 assert.equal(actualEdit,1);
 await invokeNotice("notice:owner:edit:"+secondNoticeId);
 const reopened=(await getDraft(publicationOwner,"announcement"))!;
 assert.ok(reopened.revision>editDraft.revision);
 await invokeNotice("notice:owner:apply:"+editDraft.revision);
 assert.equal(actualEdit,1);
 await invokeNotice("post:announce:cancel:"+reopened.revision);
 assert.deepEqual((await loadPublishedNotice(publicationOwner,secondNoticeId)).ids,[90002,91002]);
 assert.ok(privateRows.at(-1).flat().some((x:any)=>x.text==="✏️ 編集"));
 // Cross-editor DM routing: actual notice handler must not forward text
 // belonging to a newer announcement editor, even when its DM session exists.
 const dmOwner=publicationOwner+10;
 const otherDraft=await beginDraft(dmOwner,"announcement","awaiting_text",{kind:"announcement",editField:"title"});
 await pool.query("UPDATE public_post_drafts SET updated_at=NOW()-INTERVAL '5 minutes' WHERE owner_user_id=$1",[dmOwner]);
 await pool.query("INSERT INTO notice_dm_sessions(owner_user_id,announcement_id,recipient_user_id,scope,screen_message_id,expires_at) VALUES($1,$2,$3,'individual',222,NOW()+INTERVAL '30 minutes')",[dmOwner,secondNoticeId,publicationOwner]);
 assert.equal(await currentDmTextOwner(dmOwner),"notice_dm");
 await activatePostDraft(dmOwner,"announcement",otherDraft.revision);
 assert.equal(await currentDmTextOwner(dmOwner),"announcement");
 let noticeTextHandler:Function|undefined;
 registerNoticeInteractionHandlers({action(){},on(event:string,handler:Function){if(event==="text")noticeTextHandler=handler;}} as any);
 assert.ok(noticeTextHandler);
 let passed=0;
 await noticeTextHandler({chat:{type:"private",id:dmOwner},from:{id:dmOwner},message:{text:"unrelated editor title",message_id:555},telegram:{
  sendMessage:async()=>{throw Error("STALE_NOTICE_DM_MUST_NOT_SEND");},deleteMessage:async()=>{throw Error("STALE_NOTICE_DM_MUST_NOT_DELETE");}
 }},async()=>{passed++;});
 assert.equal(passed,1);
 assert.deepEqual(await getDraft(dmOwner,"announcement"),otherDraft);
 assert.equal((await pool.query("SELECT count(*)::int AS n FROM notice_direct_messages WHERE sender_user_id=$1",[dmOwner])).rows[0].n,0);
 await pool.query("UPDATE notice_dm_sessions SET updated_at=NOW(),expires_at=NOW()-INTERVAL '1 second' WHERE owner_user_id=$1",[dmOwner]);
 assert.equal(await currentDmTextOwner(dmOwner),"announcement");
 console.log("GAYBBS_DB_NOTICE_DM_OWNER_ISOLATION=PASS");
 console.log("GAYBBS_DB_NOTICE_EDIT_CALLBACK_BACK_CANCEL_APPLY=PASS");
 // Use a confirmed standalone text receipt to test supported conversion and
 // replacement through the actual edit service. Never send a new message.
 const mediaOwner=publicationOwner+11;
 const newMediaSource=await createAnnouncement(mediaOwner,1,"announcement","CI media edit",undefined,[],[],undefined,{conditions:{title:"CI media edit",body:"",participation:"none",media:[]}});
 const mediaSourceId=Number(newMediaSource.sourceId);
 const mediaLink=await makeNoticeApplicationLink(mediaOwner,mediaSourceId);
 await pool.query("INSERT INTO posting_deliveries(source_type,source_id,owner_user_id,source_revision,posting_topic_id,operation_key,status,telegram_message_id,telegram_message_ids,rendered_text,inline_buttons) VALUES('announcement',$1,$2,1,$3,'ci-notice-media-edit','sent',94000,'[94000]'::jsonb,$4,$5::jsonb)",
 [String(mediaSourceId),mediaOwner,publicationTopic,"📢 告知\nCI media edit",JSON.stringify([[{text:"✉️ 質問する",url:mediaLink}]])]);
 await markPostSourcePublished(mediaOwner,"announcement",String(mediaSourceId));
 let mediaCalls=0;
 const mediaTelegram={
  getFile:async(fileId:string)=>({file_unique_id:"unique-"+fileId}),
  editMessageMedia:async(chat:number,msg:number,_inline:unknown,media:any,extra:any)=>{
   assert.equal(chat,-1002373696859);assert.equal(msg,94000);mediaCalls++;
   return {chat:{id:chat},message_id:msg,caption:media.caption,
    ...(media.type==="photo"?{photo:[{file_unique_id:"unique-"+media.media}]}:{video:{file_unique_id:"unique-"+media.media}}),
    reply_markup:extra.reply_markup};
  },
  sendMessage:async()=>{throw Error("NOTICE_MEDIA_EDIT_MUST_NOT_SEND");},
  deleteMessage:async()=>{throw Error("NOTICE_MEDIA_EDIT_MUST_NOT_DELETE");}
 } as unknown as Telegram;
 let mediaCurrent=await loadPublishedNotice(mediaOwner,mediaSourceId);
 await applyPublishedNoticeEdit(mediaTelegram,mediaOwner,mediaSourceId,mediaCurrent.revision,{...mediaCurrent.data,media:[{kind:"photo",fileId:"photo-new"}]});
 mediaCurrent=await loadPublishedNotice(mediaOwner,mediaSourceId);
 assert.deepEqual(mediaCurrent.ids,[94000]);assert.deepEqual(mediaCurrent.data.media,[{kind:"photo",fileId:"photo-new"}]);
 await applyPublishedNoticeEdit(mediaTelegram,mediaOwner,mediaSourceId,mediaCurrent.revision,{...mediaCurrent.data,media:[{kind:"video",fileId:"video-new"}]});
 mediaCurrent=await loadPublishedNotice(mediaOwner,mediaSourceId);
 assert.deepEqual(mediaCurrent.ids,[94000]);assert.deepEqual(mediaCurrent.data.media,[{kind:"video",fileId:"video-new"}]);
 assert.equal(mediaCalls,2);
 await assert.rejects(applyPublishedNoticeEdit(mediaTelegram,mediaOwner,mediaSourceId,mediaCurrent.revision,{...mediaCurrent.data,media:[]}),/NOTICE_EDIT_MEDIA_CHANGE_UNSUPPORTED/);
 assert.equal(mediaCalls,2);
 console.log("GAYBBS_DB_NOTICE_MEDIA_REPLACE_SAME_ID=PASS");
 console.log("GAYBBS_DB_NOTICE_EDIT_SAME_ORIGINAL_RECEIPT=PASS");
 }
 console.log("GAYBBS_DB_NOTICE_REAL_CALLBACK_REPEAT_PUBLICATION=PASS");
 console.log("GAYBBS_DB_NOTICE_ENTRY_OWNER_AND_KIND=PASS");
 console.log("GAYBBS_DB_STANDALONE_NOTICE_PARTICIPATION=PASS");
 // Migration on real isolated PostgreSQL with fake Telegram: preserve message ID,
 // full published identity and body, and do not send or delete anything.
 const legacyInput:RecruitmentInput={mode:"manual",title:"Legacy CI recruitment",body:"body\nsecond line",nickname:"CI user",heightCm:175,weightKg:80,age:40,position:"リバ",purposeCodes:[],placeCodes:[],likeTags:[],loveTags:[]};
 const legacySource=await pool.query(
  `INSERT INTO announcement_posts(request_key,owner_user_id,kind,text,status,conditions,purpose_codes,place_codes)
    VALUES('ci-recruit-backfill',991821,'recruitment',$1,'published',$2::jsonb,'{}','{}') RETURNING announcement_id,revision`,
  [legacyInput.body,JSON.stringify({...legacyInput,inputMode:"manual"})]);
 const legacyId=String(legacySource.rows[0].announcement_id);
 await pool.query(
  `INSERT INTO posting_deliveries(source_type,source_id,owner_user_id,source_revision,posting_topic_id,operation_key,status,telegram_message_id,inline_buttons,rendered_text)
    VALUES('announcement',$1,991821,$2,$3,'ci-recruit-backfill-delivery','sent',987654,'[]'::jsonb,$4)`,
  [legacyId,legacySource.rows[0].revision,publicationTopic,renderRecruitmentPreview(legacyInput)]);
 let migrated=0;
 const legacyTelegram={
  async getChat(id:number){assert.equal(id,991821);return {id,username:"ci_recruitment_owner"};},
  async editMessageText(chatId:number,messageId:number,_inline:unknown,body:string,extra:any){
   assert.equal(chatId,-1002373696859);assert.equal(messageId,987654);
   assert.equal(body,renderRecruitmentCard(legacyInput));assert.equal(extra.parse_mode,"HTML");
   assert.deepEqual(extra.reply_markup.inline_keyboard.map((r:any)=>r.map((x:any)=>x.text)),[["🪪","🖼️","🎞️","💖","💘"],["連絡する"]]);
   migrated++;return {message_id:messageId,chat:{id:chatId},reply_markup:extra.reply_markup};
  },
  async sendMessage(){throw Error("BACKFILL_MUST_NOT_SEND");},
  async deleteMessage(){throw Error("BACKFILL_MUST_NOT_DELETE");}
 } as unknown as Telegram;
 const dry=await backfillRecruitmentCards(legacyTelegram,true);
 assert.ok(dry.eligibleReceipts>=1);assert.equal(migrated,0);
 const changed=await backfillRecruitmentCards(legacyTelegram,false);
 assert.equal(changed.updatedReceipts,1);assert.equal(migrated,1);
 const legacyRow=(await pool.query("SELECT conditions,status FROM announcement_posts WHERE announcement_id=$1",[legacyId])).rows[0];
 assert.equal(legacyRow.status,"published");
 const resolved=await resolveRecruitmentPanel(legacyRow.conditions.viewToken,-1002373696859,987654);
 assert.equal(resolved?.basic.nickname,"CI user");
 assert.equal(resolved?.input.body,legacyInput.body);
 assert.equal(await resolveRecruitmentPanel(legacyRow.conditions.viewToken,-1002373696859,987655),null);
 const readback=await backfillRecruitmentCards(legacyTelegram,true);
 assert.ok(readback.alreadyCurrent>=1);
 assert.equal((await backfillRecruitmentCards(legacyTelegram,false)).updatedReceipts,0);
 assert.equal(migrated,1);
 console.log("GAYBBS_DB_RECRUITMENT_BACKFILL_SAME_MESSAGE_ID_AND_VIEW=PASS");
 // Use the existing migrated public receipt to test edit/no-effect/uncertain
 // outcomes. No real Telegram operations or third-party records.
 const recruitmentOwner=991821,sourceId=Number(legacyId);
 const recruitmentState=async()=> (await pool.query("SELECT status,revision,text,conditions FROM announcement_posts WHERE announcement_id=$1",[sourceId])).rows[0]!;
 const priorState=await recruitmentState();
 const nextRecruitment={...legacyInput,purposeCodes:["サシ"],body:"CI changed body"};
 let editCalls=0;
 const editBot={getChat:async(id:number)=>({id,username:"ci_recruitment_owner"}),
  editMessageText:async(chat:number,msg:number,_inline:unknown,_text:string,extra:any)=>{editCalls++;return {message_id:msg,chat:{id:chat},reply_markup:extra.reply_markup};},
  sendMessage:async()=>{throw Error("RECRUITMENT_EDIT_MUST_NOT_SEND");}} as unknown as Telegram;
 await pool.query("UPDATE announcement_posts SET conditions=jsonb_set(conditions,'{viewToken}','\"invalid\"'::jsonb) WHERE announcement_id=$1",[sourceId]);
 await assert.rejects(applyPublishedRecruitmentEdit(editBot,recruitmentOwner,sourceId,Number(priorState.revision),nextRecruitment),/RECRUITMENT_VIEW_TOKEN_INVALID/);
 assert.equal((await recruitmentState()).status,"published");
 assert.equal((await recruitmentState()).revision,priorState.revision);
 assert.equal(editCalls,0);
 await pool.query("UPDATE announcement_posts SET conditions=$2::jsonb WHERE announcement_id=$1",[sourceId,JSON.stringify(priorState.conditions)]);
 const updatedRecruitment=await applyPublishedRecruitmentEdit(editBot,recruitmentOwner,sourceId,Number(priorState.revision),nextRecruitment);
 assert.equal(updatedRecruitment.messageId,987654);
 assert.equal(editCalls,1);
 // The exact same rendered card and buttons need no Telegram edit even when JSONB reorders keys.
 const unchangedRecruitment=await applyPublishedRecruitmentEdit(editBot,recruitmentOwner,sourceId,updatedRecruitment.sourceRevision,nextRecruitment);
 assert.equal(editCalls,1);
 assert.equal((await recruitmentState()).status,"published");
 // Existing manual/linked recruitment receipt, not the owner's private profile.
 const beforeContact=await recruitmentState();
 let actualContact:string|null="ci_new_contact",contactEdits=0;
 const contactBot={getChat:async(owner:number)=>{assert.equal(owner,recruitmentOwner);return {id:owner,username:actualContact};},
  editMessageReplyMarkup:async(chat:number,msg:number,_inline:unknown,markup:any)=>{
   assert.equal(chat,-1002373696859);assert.equal(msg,987654);contactEdits++;
   assert.deepEqual(markup.inline_keyboard.map((row:any)=>row.map((b:any)=>b.text)),[["🪪","🖼️","🎞️","💖","💘"],["連絡する"]]);
   assert.equal(markup.inline_keyboard[1][0].url,actualContact?"https://t.me/"+actualContact:undefined);
   return {chat:{id:chat},message_id:msg,reply_markup:markup};
  },sendMessage:async()=>{throw Error("NO_SEND")},deleteMessage:async()=>{throw Error("NO_DELETE")}
 } as unknown as Telegram;
 assert.equal(await observeRecruitmentContact(recruitmentOwner,actualContact),1);
 assert.equal(await refreshNextRecruitmentContact(contactBot),"current");
 assert.equal(contactEdits,1);
 assert.equal(await observeRecruitmentContact(recruitmentOwner,actualContact),0);
 assert.equal(await refreshNextRecruitmentContact(contactBot),null);
 actualContact=null;
 await observeRecruitmentContact(recruitmentOwner,null);
 assert.equal(await refreshNextRecruitmentContact(contactBot),"current");
 assert.equal(contactEdits,2);
 actualContact="ci_recruitment_owner";
 await observeRecruitmentContact(recruitmentOwner,actualContact);
 assert.equal(await refreshNextRecruitmentContact({...contactBot,getChat:async()=>{throw Error("timeout")}}),"pending");
 assert.equal(contactEdits,2);
 assert.equal(await refreshNextRecruitmentContact(contactBot),"current");
 assert.deepEqual(await recruitmentState(),beforeContact);
 actualContact="ci_uncertain_contact";
 await observeRecruitmentContact(recruitmentOwner,actualContact);
 assert.equal(await refreshNextRecruitmentContact({...contactBot,editMessageReplyMarkup:async()=>{throw Error("timeout")}}),"uncertain");
 assert.equal(await refreshNextRecruitmentContact(contactBot),null);
 assert.equal((await recruitmentState()).status,"sync_error");
 assert.equal((await recruitmentState()).revision,beforeContact.revision);
 assert.equal((await recruitmentState()).text,beforeContact.text);
 // Disposable fixture restoration: known mocked edit had no external effect.
 await pool.query("UPDATE announcement_posts SET status='published',contact_refresh_state='current' WHERE announcement_id=$1",[sourceId]);
 console.log("RECRUITMENT_EXISTING_CONTACT_SAME_MESSAGE_AND_BODY=PASS");
 const ambiguousEdit={getChat:async(id:number)=>({id,username:"ci_recruitment_owner"}),
  editMessageText:async()=>{editCalls++;throw Error("ETIMEDOUT");}} as unknown as Telegram;
 await assert.rejects(applyPublishedRecruitmentEdit(ambiguousEdit,recruitmentOwner,sourceId,unchangedRecruitment.sourceRevision,{...nextRecruitment,body:"uncertain"}),/ETIMEDOUT/);
 assert.equal((await recruitmentState()).status,"sync_error");
 assert.equal((await recruitmentState()).text,nextRecruitment.body);
 assert.equal(editCalls,2);
 console.log("RECRUITMENT_EDIT_PRE_EFFECT_AND_UNCERTAIN_STATE=PASS");
 // Synthetic fixture only: simulate the receipt being altered while a delete
 // is in flight. A confirmed source cancellation must not survive a missing ACK.
 await pool.query("UPDATE announcement_posts SET status='published' WHERE announcement_id=$1",[sourceId]);
 let deleteCalls=0;
 const changedReceiptBot={deleteMessage:async(chatId:number,messageId:number)=>{
  assert.equal(chatId,-1002373696859);assert.equal(messageId,987654);deleteCalls++;
  await pool.query("UPDATE posting_deliveries SET status='needs_reconcile' WHERE source_type='announcement' AND source_id=$1",[legacyId]);
  return true;
 }} as unknown as Telegram;
 await assert.rejects(deletePublishedRecruitment(changedReceiptBot,recruitmentOwner,sourceId),/RECRUITMENT_DELETE_RECEIPT_STALE/);
 assert.equal((await recruitmentState()).status,"sync_error");
 assert.equal(deleteCalls,1);
 // Fresh isolated fixture reset, never a production recovery action.
 await pool.query("UPDATE posting_deliveries SET status='sent' WHERE source_type='announcement' AND source_id=$1",[legacyId]);
 await pool.query("UPDATE announcement_posts SET status='published' WHERE announcement_id=$1",[sourceId]);
 const confirmedDeleteBot={deleteMessage:async(chatId:number,messageId:number)=>{
  assert.equal(chatId,-1002373696859);assert.equal(messageId,987654);deleteCalls++;return true;
 }} as unknown as Telegram;
 await deletePublishedRecruitment(confirmedDeleteBot,recruitmentOwner,sourceId);
 assert.equal((await recruitmentState()).status,"cancelled");
 assert.equal((await pool.query("SELECT status FROM posting_deliveries WHERE source_type='announcement' AND source_id=$1",[legacyId])).rows[0].status,"deleted");
 assert.equal(deleteCalls,2);
 console.log("RECRUITMENT_DELETE_EXACT_ACK=PASS");
 // Actual L0 search callback + isolated database + shared search wizard.
 const guideActions:Array<{pattern:RegExp;handler:Function}>=[];
 registerStartlessNavigationHandlers({action(pattern:RegExp,handler:Function){guideActions.push({pattern,handler});}} as any);
 const guideAction=guideActions.find(x=>x.pattern.test("gdm:search"))!;
 const guideUser=991888;
 let mid=80000;
 const guideSent:Array<{text:string;rows:any[][]}>=[];
 const guideTelegram={
  async sendMessage(chatId:number,text:string,extra:any){
   assert.equal(chatId,guideUser);guideSent.push({text,rows:extra.reply_markup.inline_keyboard});
   return {message_id:++mid};
  },
  async editMessageText(){throw Error("GUIDE_MUST_DELIVER_NEW_DM");},
  async editMessageReplyMarkup(){throw Error("GUIDE_MUST_NOT_EDIT_PUBLIC");},
  async deleteMessage(){throw Error("GUIDE_MUST_NOT_DELETE");}
 } as unknown as Telegram;
 const press=async(chatId:number,messageId:number,payload:string)=>{
  const data="gdm:"+payload;const replies:any[][]=[];
  await guideAction.handler({from:{id:guideUser},chat:{id:chatId,type:"supergroup"},
   match:guideAction.pattern.exec(data),callbackQuery:{data,message:{message_id:messageId}},
   telegram:guideTelegram,answerCbQuery:async(...args:any[])=>{replies.push(args);}});
  return replies;
 };
 const groups=[[-1003847210571,"national"],[-1002373696859,"video"],[-1003770334893,"category"]] as const;
 let baseRows:string[][]|undefined;
 for(const [i,[chatId,boardKey]] of groups.entries()){
  const panel=(await pool.query(`INSERT INTO board_menu_panels(chat_id,message_thread_id,panel_type,message_id,state,pinned,verified_by,verified_at)
    VALUES($1,8801,'general_guide',8811,'published',TRUE,123,NOW()) RETURNING panel_id`,[chatId])).rows[0].panel_id;
  const posting=(await pool.query(`INSERT INTO board_menu_panels(chat_id,message_thread_id,panel_type,message_id,state,pinned,verified_by,verified_at)
    VALUES($1,8802,'posting',8812,'published',TRUE,123,NOW()) RETURNING panel_id`,[chatId])).rows[0].panel_id;
  await pool.query(`INSERT INTO topic_board_posts(board_key,chat_id,message_thread_id,message_id,state,verified_by)
    VALUES($1,$2,8801,8813,'published',123)`,[boardKey,chatId]);
  const searchToken="m_"+String(i+1).repeat(32),helpToken="m_"+String(i+4).repeat(32),postToken="m_"+String(i+7).repeat(32);
  for(const [token,id,feature] of [[searchToken,panel,"search"],[helpToken,panel,"help"],[postToken,posting,"search"]]){
   await pool.query("INSERT INTO board_menu_entry_tokens(token_hash,panel_id,feature,expires_at) VALUES($1,$2,$3,NOW()+INTERVAL '1 day')",[tokenHash(String(token).slice(2)),id,feature]);
  }
  const before=guideSent.length;
  for(const [message,payload] of [[8811,searchToken],[8813,searchToken],[8813,"search"],[8812,postToken],[8811,helpToken],[8812,"search"]] as const){
   assert.deepEqual(await press(chatId,message,payload),[[undefined,{url:"https://t.me/GayBBS_bot?start="+payload,cache_time:0}]]);
  }
  assert.equal(guideSent.length,before,"public callback must jump, never push a DM");
  // Simulate the subsequent private deep-link entry using the real token authority and search editor.
  for(const payload of [searchToken,postToken,"search"]){
   if(payload.startsWith("m_")){
    const origin=await activateMenuOrigin(guideUser,payload);
    assert.equal(origin.feature,"search");assert.equal(origin.chatId,chatId);
   }
   await startSearchEditor(guideTelegram,guideUser,undefined,true);
   const sent=guideSent.at(-1)!;
   assert.match(sent.text,/^🔍 検索\/フィルター/);
   const labels=sent.rows.map(row=>row.map(x=>x.text));
   baseRows??=labels;assert.deepEqual(labels,baseRows);
   assert.equal((await getSearchSession(guideUser))?.screenMessageId,mid);
  }
  assert.equal(guideSent.length,before+3);
 }
 // Compare actual shared DM entry with the guide's rendered editor.
 await startSearchEditor(guideTelegram,guideUser,undefined,true);
 assert.deepEqual(guideSent.at(-1)!.rows.map(row=>row.map(x=>x.text)),baseRows);
 // Registered search callback flow: changing page invalidates the old
 // callback generation without changing filter values or layout.
 {
 const actions:Array<{pattern:RegExp;handler:Function}>=[];
 registerSearchHandlers({command(){},on(){},action(pattern:RegExp,handler:Function){actions.push({pattern,handler});}} as any);
 let displayed:any[][]=[];
 let displayedText="";
 const telegram={
  async editMessageText(chat:number,id:number,_inline:unknown,text:string,extra:any){
   assert.equal(chat,guideUser);assert.equal(id,mid);displayed=extra.reply_markup.inline_keyboard;displayedText=text;return true;
  },
  async sendMessage(){throw Error("SEARCH_MUST_REUSE_SCREEN");}
 } as unknown as Telegram;
 async function click(data:string,messageId=mid){
  const action=actions.find(x=>x.pattern.test(data));assert.ok(action,data);
  const replies:unknown[]=[];
  await action.handler({from:{id:guideUser},chat:{type:"private",id:guideUser},match:action.pattern.exec(data),
   callbackQuery:{data,message:{message_id:messageId,chat:{id:guideUser,type:"private"}}},telegram,answerCbQuery:async(...args:unknown[])=>{replies.push(args);}});
  return replies;
 }
 let session=(await getSearchSession(guideUser))!;
 const homeRev=session.revision;
 await click("search:filter:"+homeRev,mid-1);
 assert.equal((await getSearchSession(guideUser))!.revision,homeRev);
 await click("search:filter:"+homeRev);
 session=(await getSearchSession(guideUser))!;
 await click("search:panel:"+session.revision+":hair");
 session=(await getSearchSession(guideUser))!;
 assert.match(displayedText,/髪型を選択/);
 await click("search:pick:"+session.revision+":hair:0");
 session=(await getSearchSession(guideUser))!;
 assert.equal(session.filters.hair,"坊主");
 await click("search:pick:"+session.revision+":hair:0");
 session=(await getSearchSession(guideUser))!;
 assert.equal(session.filters.hair,null);
 await click("search:filter:"+session.revision);
 session=(await getSearchSession(guideUser))!;
 await click("search:tag:"+session.revision+":like");
 session=(await getSearchSession(guideUser))!;
 await click("search:tagpage:"+session.revision+":like:2:0");
 session=(await getSearchSession(guideUser))!;
 const page0Rev=session.revision;
 const page0Rows=displayed.map(r=>r.map(x=>x.text));
 await click("search:tagpage:"+page0Rev+":like:2:1");
 session=(await getSearchSession(guideUser))!;
 assert.equal(session.revision,page0Rev+1);
 assert.notDeepEqual(displayed.map(r=>r.map(x=>x.text)),page0Rows);
 await click("search:tagpick:"+page0Rev+":like:2:0");
 assert.equal((await getSearchSession(guideUser))!.filters.like,null);
 await click("search:tagpage:"+session.revision+":like:2:99");
 assert.equal((await getSearchSession(guideUser))!.revision,session.revision);
 await click("search:tagpick:"+session.revision+":like:2:12");
 session=(await getSearchSession(guideUser))!;
 assert.ok(session.filters.like);
 await click("search:tagpick:"+session.revision+":like:2:12");
 session=(await getSearchSession(guideUser))!;
 assert.equal(session.filters.like,null);
 await click("search:tagpage:"+session.revision+":like:2:0");
 assert.deepEqual(displayed.map(r=>r.map(x=>x.text)),page0Rows);
 console.log("GAYBBS_DB_SEARCH_PAGE_GENERATION_AND_SCREEN_OWNER=PASS");
 }
 console.log("GAYBBS_DB_GENERAL_GUIDE_SEARCH_JUMP_AND_PRIVATE_EDITOR=PASS");
 console.log("GAYBBS_DB_MIGRATION_AND_APPLICATION_CONCURRENCY=PASS");
}finally{await closePool();}
