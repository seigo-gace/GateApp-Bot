import {closeSync,constants,fstatSync,fsyncSync,lstatSync,openSync,writeFileSync} from "node:fs";
import {isAbsolute,join} from "node:path";
import {randomUUID} from "node:crypto";
import {gaybbsErrorDiagnostic} from "./runtimeReliability.js";

type Level="error"|"warn"|"info";
const prefixes=["GAYBBS","PROFILE","RECRUITMENT","RECRUIT","ROOM","NOTICE","ANNOUNCEMENT","LINK","POST","SEARCH","SPOILER","TUMBLR","CREATOR","BUG_REPORT","BUGREPORT","MENU","TOPIC","APPLICATION","GATE","DB"] as const;
const signals=new Set(["GAYBBS_POLLING_READY","GAYBBS_POLLING_RECOVERED","GAYBBS_WORKER_SETTLED","GAYBBS_BOT_READY"]);
const updateTypes=new Set(["callback_query","message","inline_query","chat_join_request"]);
const workers=new Set(["profile-contact-refresh","recruitment-contact-refresh","room-announcement","room-post-status","room-terminal-db-finalizer","announcement-archive","disposable-db-cleanup","announcement-notification"]);
const names=new Set(["Error","TypeError","RangeError","TimeoutError","AbortError","FetchError","TelegramError","AggregateError","DatabaseError","UnknownError"]);
const codes=new Set(["unknown","ECONNRESET","ECONNREFUSED","ETIMEDOUT","EAI_AGAIN","ENOTFOUND","EHOSTUNREACH","ENETUNREACH","EPIPE","23505","23503","23514","23502","40001","40P01","57014","55P03","42P01","42703","08006"]);
const kinds=new Set(["unknown","callback_expired","message_unchanged","edit_target_unavailable","delete_target_missing","timeout"]);
function diagnostic(args:unknown[]){
 for(const arg of args){
  const value=typeof arg==="string"?arg:arg instanceof Error?gaybbsErrorDiagnostic(arg):"";
  const m=/^name=([A-Za-z]+) code=([A-Z0-9a-z]+) kind=([a-z_]+)(?: frame=gaybbs\.mjs:(\d{1,9}):(\d{1,7}))?$/.exec(value);
  if(m&&names.has(m[1])&&(codes.has(m[2])||/^[45]\d\d$/.test(m[2]))&&kinds.has(m[3]))
   return {name:m[1],code:m[2],kind:m[3],...(m[4]?{frame:"gaybbs.mjs:"+m[4]+":"+m[5]}:{})};
  if(names.has(value))return {name:value,code:"unknown",kind:"unknown"};
 }
 return {name:"UnknownError",code:"unknown",kind:"unknown"};
}
export function archiveRecord(level:Level,args:unknown[],now=new Date(),runId=randomUUID()){
 const first=typeof args[0]==="string"?args[0]:"";
 const token=/^\[?([A-Z][A-Z_]{2,63})\]?(?=\s|=|$)/.exec(first)?.[1]??"";
 const feature=prefixes.find(p=>token===p||token.startsWith(p+"_"))??"UNCLASSIFIED";
 // Keep only bounded source-style diagnostic identifiers, not arbitrary message text.
 const marker=feature==="UNCLASSIFIED"?"UNCLASSIFIED_"+level.toUpperCase():token;
 if(level==="info"&&!signals.has(marker)&&marker!=="GAYBBS_ARCHIVE_READY"&&marker!=="GAYBBS_ARCHIVE_HEARTBEAT")return null;
 const update=args.slice(1).find(a=>typeof a==="string"&&updateTypes.has(a))??/\btype=(message|callback_query|inline_query|chat_join_request)\b/.exec(first)?.[1];
 const worker=args.slice(1).find(a=>typeof a==="string"&&workers.has(a));
 return {v:1,time:now.toISOString(),run:runId,level,feature,marker,...diagnostic(args.slice(1)),...(update?{update}:{}),...(worker?{worker}:{})};
}
export function appendArchive(directory:string,record:NonNullable<ReturnType<typeof archiveRecord>>){
 if(!isAbsolute(directory))throw Error("ARCHIVE_PATH_NOT_ABSOLUTE");
 const dir=lstatSync(directory);
 if(!dir.isDirectory()||dir.isSymbolicLink()||(dir.mode&0o077)!==0)throw Error("ARCHIVE_DIRECTORY_UNSAFE");
 const jst=new Date(Date.parse(record.time)+9*3600000).toISOString().slice(0,10);
 const fd=openSync(join(directory,jst+".jsonl"),constants.O_WRONLY|constants.O_CREAT|constants.O_APPEND|constants.O_NOFOLLOW,0o600);
 try{
  const st=fstatSync(fd);
  if(!st.isFile()||(st.mode&0o077)!==0||st.nlink!==1)throw Error("ARCHIVE_FILE_UNSAFE");
  writeFileSync(fd,JSON.stringify(record)+"\n",{encoding:"utf8"});
  fsyncSync(fd);
 }finally{closeSync(fd);}
 // Persist newly created directory entries as well as record contents.
 const dfd=openSync(directory,constants.O_RDONLY|constants.O_DIRECTORY|constants.O_NOFOLLOW);
 try{fsyncSync(dfd);}finally{closeSync(dfd);}
}
export function installGaybbsErrorArchive(directory:string|undefined){
 const noop={heartbeat:()=>{},restore:()=>{}};
 if(!directory)return noop; // test and non-Gserver environments retain their prior behavior
 const old={error:console.error,warn:console.warn,log:console.log};
 const run=randomUUID();let lastHeartbeat=0,failed=false;
 const write=(level:Level,args:unknown[])=>{
  try{
   const record=archiveRecord(level,args,new Date(),run);
   if(!record)return;
   appendArchive(directory,record);
   if(failed){failed=false;old.log("GAYBBS_ERROR_ARCHIVE_WRITE_RECOVERED");}
  }catch{
   if(!failed){failed=true;old.error("GAYBBS_ERROR_ARCHIVE_WRITE_FAILED");}
  }
 };
 // Never interfere with business handling or recursively log archive failures.
 console.error=(...args:unknown[])=>{old.error(...args);write("error",args);};
 console.warn=(...args:unknown[])=>{old.warn(...args);write("warn",args);};
 console.log=(...args:unknown[])=>{old.log(...args);write("info",args);};
 const fatal=(error:Error)=>write("error",["GAYBBS_UNCAUGHT_EXCEPTION",error]);
 process.on("uncaughtExceptionMonitor",fatal);
 write("info",["GAYBBS_ARCHIVE_READY"]);
 if(!failed)old.log("GAYBBS_ERROR_ARCHIVE_READY");
 return {
  heartbeat:()=>{if(Date.now()-lastHeartbeat>=15*60000){lastHeartbeat=Date.now();write("info",["GAYBBS_ARCHIVE_HEARTBEAT"]);}},
  restore:()=>{console.error=old.error;console.warn=old.warn;console.log=old.log;process.off("uncaughtExceptionMonitor",fatal);}
 };
}
