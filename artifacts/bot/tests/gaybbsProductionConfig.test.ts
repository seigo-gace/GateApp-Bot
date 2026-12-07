import test from "node:test";
import assert from "node:assert/strict";
import {gaybbsProductionConfigIssues} from "../src/services/gaybbsProductionConfig.js";

const env={
 GAYBBS_NOTIFICATION_DELIVERY_ENABLED:"enabled",
 GAYBBS_ROOM_EVENT_WORKER_ENABLED:"enabled",
 GAYBBS_ROOM_STATUS_EDIT_ENABLED:"enabled",
 PROFILE_PR_STORAGE_DIR:"/app/profile-pr",
 GAYBBS_MTPROTO_CONFIG_FILE:"/run/secrets/gaybbs_mtproto",
 GAYBBS_MTPROTO_STORAGE_DIR:"/app/mtproto",
};
const mount=(target:string,mode:string)=>"11 10 0:1 / "+target+" "+mode+" - ext4 /dev/fake "+mode;
const mounts=[mount("/app/profile-pr","rw"),mount("/app/mtproto","rw"),mount("/run/secrets/gaybbs_mtproto","ro")].join("\n");
test("approved config and all existing persistent mounts pass; optional workers remain optional",()=>{
 assert.deepEqual(gaybbsProductionConfigIssues(env,mounts),[]);
});
test("missing worker flags and dropped MTProto overlay are detected without leaking paths or credentials",()=>{
 const drift={...env,GAYBBS_ROOM_EVENT_WORKER_ENABLED:undefined,GAYBBS_ROOM_STATUS_EDIT_ENABLED:undefined,GAYBBS_MTPROTO_CONFIG_FILE:undefined,GAYBBS_MTPROTO_STORAGE_DIR:undefined};
 assert.deepEqual(gaybbsProductionConfigIssues(drift,mount("/app/profile-pr","rw")),[
 "GAYBBS_ROOM_EVENT_WORKER_ENABLED_MISSING","GAYBBS_ROOM_STATUS_EDIT_ENABLED_MISSING",
 "GAYBBS_MTPROTO_CONFIG_FILE_MISMATCH","GAYBBS_MTPROTO_CONFIG_FILE_MOUNT_MISSING",
 "GAYBBS_MTPROTO_STORAGE_DIR_MISMATCH","GAYBBS_MTPROTO_STORAGE_DIR_MOUNT_MISSING",
 ]);
});
test("a directory or env value alone is not a verified writable mount",()=>{
 assert.deepEqual(gaybbsProductionConfigIssues(env,mounts.replace(mount("/app/profile-pr","rw"),mount("/app/profile-pr","ro"))),["PROFILE_PR_STORAGE_DIR_MOUNT_READ_ONLY"]);
 assert.deepEqual(gaybbsProductionConfigIssues(env,mounts.replace(mount("/app/profile-pr","rw"),mount("/app/profile-pr-other","rw"))),["PROFILE_PR_STORAGE_DIR_MOUNT_MISSING"]);
 assert.deepEqual(gaybbsProductionConfigIssues(env,null),["MOUNT_READBACK_UNAVAILABLE"]);
});
