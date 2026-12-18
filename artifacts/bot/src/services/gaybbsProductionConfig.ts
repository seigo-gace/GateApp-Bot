import {readFileSync} from "node:fs";

/** Verify the existing production Compose contract, without changing feature
 * gates or automatically enabling optional destructive workers. No secret
 * values or user data are returned. Mounts are verified from Linux mountinfo,
 * not inferred from an environment variable or a directory's existence. */
export function gaybbsProductionConfigIssues(
 env:Record<string,string|undefined>, mountInfo:string|null
):string[]{
 const issues:string[]=[];
 for(const name of [
  "GAYBBS_NOTIFICATION_DELIVERY_ENABLED",
  "GAYBBS_ROOM_EVENT_WORKER_ENABLED",
  "GAYBBS_ROOM_STATUS_EDIT_ENABLED",
 ])if(env[name]!=="enabled")issues.push(name+"_MISSING");
 const storage=[
  ["PROFILE_PR_STORAGE_DIR","/app/profile-pr",true],
  ["GAYBBS_MTPROTO_CONFIG_FILE","/run/secrets/gaybbs_mtproto",false],
  ["GAYBBS_MTPROTO_STORAGE_DIR","/app/mtproto",true],
 ] as const;
 const mounts=new Map<string,string[]>();
 if(mountInfo===null)issues.push("MOUNT_READBACK_UNAVAILABLE");
 else for(const line of mountInfo.split("\n")){
  const fields=line.split(" ");
  if(fields.length>=6)mounts.set(fields[4]!,fields[5]!.split(","));
 }
 for(const [key,path,writable] of storage){
  if(env[key]!==path)issues.push(key+"_MISMATCH");
  if(mountInfo!==null){
   const options=mounts.get(path);
   if(!options)issues.push(key+"_MOUNT_MISSING");
   else if(writable&&!options.includes("rw"))issues.push(key+"_MOUNT_READ_ONLY");
  }
 }
 return issues;
}

export function readGaybbsProductionConfigIssues():string[]{
 let info:string|null=null;
 try{info=readFileSync("/proc/self/mountinfo","utf8");}catch{/* Report unknown. */}
 return gaybbsProductionConfigIssues(process.env,info);
}
