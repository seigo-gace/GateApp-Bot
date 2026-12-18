import test from "node:test";
import assert from "node:assert/strict";
import {mkdtempSync,readFileSync,readdirSync,rmSync,statSync,symlinkSync,chmodSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {archiveRecord,appendArchive,installGaybbsErrorArchive} from "../src/services/gaybbsErrorArchive.js";
const dir=()=>mkdtempSync(join(tmpdir(),"gaybbs-archive-"));
test("errors retain UTC timestamp, JST day, marker and safe classification across writer instances",()=>{
 const d=dir();try{
  const a=archiveRecord("error",["GAYBBS_POLLING_FAILURE count=4","name=FetchError code=ECONNRESET kind=unknown"],new Date("2026-12-07T14:59:59Z"),"first")!;
  const b=archiveRecord("error",["[GAYBBS_ERROR]","callback_query","name=DatabaseError code=23514 kind=unknown"],new Date("2026-12-07T15:00:01Z"),"second")!;
  appendArchive(d,a);appendArchive(d,b);appendArchive(d,{...b,run:"third"});
  assert.deepEqual(readdirSync(d).sort(),["2026-12-07.jsonl","2026-12-08.jsonl"]);
  const rows=readFileSync(join(d,"2026-12-08.jsonl"),"utf8").trim().split("\n").map(x=>JSON.parse(x));
  assert.deepEqual(rows.map(x=>x.run),["second","third"]);
  assert.equal(rows[0].code,"23514");assert.equal(rows[0].update,"callback_query");
  assert.equal(statSync(join(d,"2026-12-08.jsonl")).mode&0o777,0o600);
 }finally{rmSync(d,{recursive:true,force:true});}
});
test("never archive arbitrary messages, object payloads, URLs, tokens, IDs or arbitrary diagnostic strings",()=>{
 const a=archiveRecord("error",["[ROOM_ACTION_FAILED]",{reason:"SECRET private 123456789 https://example.org"}, "name=Private code=SECRET kind=unknown"])!;
 assert.equal(a.marker,"ROOM_ACTION_FAILED");assert.equal(a.code,"unknown");
 assert.doesNotMatch(JSON.stringify(a),/SECRET|private|123456789|example/);
 const b=archiveRecord("warn",["arbitrary private message 12345"])!;
 assert.equal(b.marker,"UNCLASSIFIED_WARN");assert.doesNotMatch(JSON.stringify(b),/12345|private/);
 assert.equal(archiveRecord("info",["GAYBBS_UPDATE_COMPLETED type=message"]),null);
});
test("private directory and regular non-symlink files are required",()=>{
 const d=dir();try{
  const a=archiveRecord("error",["GAYBBS_ERROR"],new Date("2026-12-07T00:00:00Z"))!;
  chmodSync(d,0o755);assert.throws(()=>appendArchive(d,a),/ARCHIVE_DIRECTORY_UNSAFE/);chmodSync(d,0o700);
  symlinkSync("/dev/null",join(d,"2026-12-07.jsonl"));assert.throws(()=>appendArchive(d,a));
 }finally{rmSync(d,{recursive:true,force:true});}
});
test("installed console keeps previous logging and stores errors and health across reinstall",()=>{
 const d=dir();const prior=console.error;let installed=installGaybbsErrorArchive(d);
 try{console.error("[PROFILE_SAVE_FAILED]","name=DatabaseError code=23505 kind=unknown");installed.heartbeat();installed.restore();installed=installGaybbsErrorArchive(d);console.warn("[NOTICE_EDITOR_ERROR_EDIT_FAILED]");}finally{installed.restore();}
 try{
  assert.equal(console.error,prior);
  const rows=readdirSync(d).flatMap(f=>readFileSync(join(d,f),"utf8").trim().split("\n").map(x=>JSON.parse(x)));
  assert.equal(rows.filter(x=>x.marker==="GAYBBS_ARCHIVE_READY").length,2);
  assert.equal(rows.filter(x=>x.level==="error")[0].code,"23505");
  assert.equal(rows.filter(x=>x.marker==="GAYBBS_ARCHIVE_HEARTBEAT").length,1);
  assert.equal(rows.filter(x=>x.level==="warn").length,1);
 }finally{rmSync(d,{recursive:true,force:true});}
});
