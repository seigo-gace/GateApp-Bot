import test from "node:test";
import assert from "node:assert/strict";
import {noticeDeletionIds} from "../src/services/noticePublishedDeletion.js";
const row={delivery_id:1,board_key:"area_bbs",purpose:"announcement",chat_id:-1003847210571,message_thread_id:23,
 telegram_message_id:50,telegram_message_ids:null, status:"sent",rendered_text:"text"};
test("notice deletion uses exact media receipts and never guesses old album siblings",()=>{
 assert.deepEqual(noticeDeletionIds(row,{media:[]}),[50]);
 assert.deepEqual(noticeDeletionIds(row,{media:[{kind:"photo"}]}),[50]);
 assert.throws(()=>noticeDeletionIds(row,{media:[{kind:"sticker"}]}),/RECEIPTS_UNKNOWN/);
 const media=[{kind:"photo"},{kind:"video"}];
 assert.deepEqual(noticeDeletionIds({...row,telegram_message_ids:[50,65,70]},{media}),[50,65,70]);
 for(const ids of [[50,65],[51,65,70],[50,65,65]])assert.throws(()=>noticeDeletionIds({...row,telegram_message_ids:ids},{media}),/RECEIPTS_UNKNOWN/);
 assert.throws(()=>noticeDeletionIds({...row,chat_id:-1002373696859},{media:[]}),/TARGET_INVALID/);
});
