/** The common transport implementation is the pinned, byte-identical
 * CreateVdobot module, not a second implementation of Telegram RPCs.
 * Preserve every unverified rich/colored/media edit on the original Bot API. */
import type {Telegram} from "telegraf";
import {lstat,readFile} from "node:fs/promises";
import {isAbsolute,join} from "node:path";
import {openMtprotoMessageMutation,type Mutation} from "./mtprotoMessageMutation.mjs";

type Target={chatId:number;messageId:number};
type Api=(method:string,payload:unknown,options?:unknown)=>Promise<unknown>;
/** Route numeric message deletion before executing either transport.
 * A fresh incoming DM uses its working Bot API path, not a different permission
 * model. Ordinary updates still use Bot API until exact formatting/media
 * readback parity has been established, and have no ordinary 48h edit limit. */
export function gayBbsMutationTarget(method:string,payload:unknown,freshInput?:Target):Record<string,unknown>|null{
 if(method!=="deleteMessage"||!payload||typeof payload!=="object"||Array.isArray(payload))return null;
 const p=Object.fromEntries(Object.entries(payload).filter(([,v])=>v!==undefined));
 if(Object.keys(p).some(k=>k!=="chat_id"&&k!=="message_id")||
  typeof p.chat_id!=="number"||!Number.isSafeInteger(p.chat_id)||p.chat_id===0||
  typeof p.message_id!=="number"||!Number.isSafeInteger(p.message_id)||p.message_id<=0)return null;
 if(freshInput?.chatId===p.chat_id&&freshInput.messageId===p.message_id)return null;
 return p;
}
export function installGayBbsMessageMutation(telegram:Telegram,mutate:Mutation,freshInput?:Target){
 const original=telegram.callApi.bind(telegram) as Api;
 telegram.callApi=(async(method:string,payload:unknown,options?:{signal?:{aborted?:boolean}})=>{
  const target=gayBbsMutationTarget(method,payload,freshInput);
  if(!target)return original(method,payload,options);
  if(options?.signal?.aborted)throw Error("TELEGRAM_MUTATION_ABORTED");
  // No fallback: Telegram may have applied a mutation even if readback fails.
  return mutate(method,target);
 }) as typeof telegram.callApi;
}
export async function openGayBbsMessageMutation(token:string,env=process.env){
 const configFile=env.GAYBBS_MTPROTO_CONFIG_FILE,storage=env.GAYBBS_MTPROTO_STORAGE_DIR;
 if(configFile===undefined&&storage===undefined)return null;
 if(!configFile||!storage||!isAbsolute(configFile)||!isAbsolute(storage))
  throw Error("GAYBBS_MTPROTO_CONFIG_INVALID");
 let config:unknown;
 try{
  const dir=await lstat(storage),file=await lstat(configFile);
  if(!dir.isDirectory()||(dir.mode&0o077)!==0||!file.isFile()||file.size>4096)
   throw Error("GAYBBS_MTPROTO_PRIVATE_STORAGE_REQUIRED");
  config=JSON.parse(await readFile(configFile,"utf8"));
 }catch{throw Error("GAYBBS_MTPROTO_CONFIG_INVALID");}
 if(!config||typeof config!=="object"||Object.keys(config).sort().join(",")!=="apiHash,apiId")
  throw Error("GAYBBS_MTPROTO_CONFIG_INVALID");
 const c=config as {apiId:number;apiHash:string};
 return openMtprotoMessageMutation({token,apiId:c.apiId,apiHash:c.apiHash,
  storage:join(storage,"session.sqlite"),expectedUsername:"gaybbs_bot"});
}
