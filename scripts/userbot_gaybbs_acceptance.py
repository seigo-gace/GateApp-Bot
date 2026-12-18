#!/usr/bin/env python3
"""Sequential, resumable private GayBBS acceptance through the existing IPC.
No session client, public publication, arbitrary action, or credential output.
Each execution records redacted steps; a missing/failed case never becomes PASS.
"""
from __future__ import annotations
import argparse
import asyncio
import datetime
import json
import os
from pathlib import Path
import re
import stat
import subprocess
import tempfile
import uuid
from userbot_gaybbs_navigation_smoke import TAG_CASES,CHOICE_CASES,HELP_OPEN_CASES,SEARCH_CHOICE_CASES,SEARCH_TAG_CASES,choice_required,search_choice_required,search_tag_required
from userbot_gaybbs_public_acceptance import PUBLIC_CASES, REQUIRED_STEPS as PUBLIC_REQUIRED

ROOT=Path(__file__).resolve().parents[1]
PRIVATE_ACTIONS=(
    "bot_start_menu","help_button_burst_smoke",
    "gaybbs_help_navigation_smoke","gaybbs_utilities_navigation_smoke",
    "gaybbs_search_navigation_smoke","gaybbs_profile_navigation_smoke",
    "gaybbs_recruit_navigation_smoke","gaybbs_notice_private_smoke",
    "gaybbs_report43_smoke",
)
FIXTURE_ACTIONS=("gaybbs_profile_fixture_smoke",)+tuple(
    "gaybbs_"+case+"_smoke" for case in sorted(TAG_CASES|CHOICE_CASES))
PUBLIC_ACTIONS=tuple("gaybbs_public_"+k+"_smoke" for k in sorted(PUBLIC_CASES))
EXISTING_ACTIONS=tuple("gaybbs_existing_"+k+"_smoke" for k in ("room","link_text","link_photo","link_video","link_rich","bug_report"))
HELP_OPEN_ACTIONS=tuple("gaybbs_"+k+"_smoke" for k in sorted(HELP_OPEN_CASES))
SEARCH_CHOICE_ACTIONS=tuple("gaybbs_"+k+"_smoke" for k in sorted(SEARCH_CHOICE_CASES))
SEARCH_TAG_ACTIONS=tuple("gaybbs_"+k+"_smoke" for k in sorted(SEARCH_TAG_CASES))
ALL_ACTIONS=PRIVATE_ACTIONS+FIXTURE_ACTIONS+PUBLIC_ACTIONS+EXISTING_ACTIONS+HELP_OPEN_ACTIONS+SEARCH_CHOICE_ACTIONS+SEARCH_TAG_ACTIONS
REQUIRED={
    "gaybbs_help_navigation_smoke": {"menu_exact_11","help_home","help_back_posting"} |
        {"help_"+s for s in ("profile","room","announcement","link","search")} |
        {"help_back_"+s for s in ("profile","room","announcement","link","search")},
    "gaybbs_utilities_navigation_smoke":{"menu_exact_11","talk_menu","talk_back","invite_native_copy_observed","creator_url_observed"},
    "gaybbs_search_navigation_smoke":{"menu_exact_11","search_home","search_filter","search_age_input",
        "search_age_input_input_deleted","search_keyword_input","search_keyword_input_input_deleted",
        "search_results","search_result_back","search_posting_back","search_final_clear"} |
        {prefix+key for prefix in ("search_pick_","search_unpick_","search_back_")
         for key in ("region","position","purpose","hair","body")} |
        {prefix+key for prefix in ("search_tag_pick_","search_tag_unpick_","search_tag_back_","search_tags_back_")
         for key in ("like","love")},
    "gaybbs_profile_navigation_smoke":{"menu_exact_11","profile_home","profile_appearance_back","profile_album_back",
        "profile_back_h","profile_back_b","profile_area_back"} |
        {"profile_region_back_"+str(i) for i in range(11)} |
        {"profile_back_"+k for k in ("position","like","love","purpose","place")},
    "gaybbs_recruit_navigation_smoke":{"menu_exact_11","recruit_editor","recruit_cancel",
        "recruit_appearance_back","recruit_album_back","recruit_back_like","recruit_back_love",
        "recruit_back_purpose","recruit_back_place","recruit_tag_category_back_like","recruit_tag_category_back_love"},
    "gaybbs_profile_fixture_smoke":{"menu_exact_11","profile_private_save","profile_position_save"} |
        {"profile_position_"+str(i) for i in range(7)},
    "gaybbs_notice_private_smoke":{"three_footer_seven_real_body_actions","exact_title_field_reentry_and_input_deleted",
        "participation_select_reset","rich_photo_and_input_deleted","rich_photo_video_and_input_deleted","cancel_menu_restored"},
    "gaybbs_report43_smoke":{"menu_exact_11","report43_profile_input","report43_profile_input_input_deleted",
        "report43_unclaimed_preserved","report43_input","report43_input_input_deleted","report43_back"},
}

def safe_steps(result):
    raw=result.get("steps",[])
    if not isinstance(raw,list) or len(raw)>200 or any(not isinstance(x,str) or not re.fullmatch(r"[a-zA-Z0-9_]{1,96}",x) for x in raw):
        raise RuntimeError("TEST_STEPS_INVALID")
    return raw

def valid_result(action,result):
    if result.get("status")!="PASS" or result.get("action")!=action:return False
    steps=set(safe_steps(result))
    if action=="bot_start_menu":
        return result.get("menu_matches_contract") is True and result.get("row_sizes")==[3,2,2,3,1]
    if action=="help_button_burst_smoke":
        return result.get("presses")==5 and result.get("same_screen") is True and result.get("screen_count")==1
    if action=="gaybbs_notice_private_smoke":
        return result.get("published") is False and REQUIRED[action]<=steps and bool(
            {"initial_input_deleted","existing_fixture_resumed"}&steps)
    if action in EXISTING_ACTIONS:
        case=action.removeprefix("gaybbs_existing_").removesuffix("_smoke")
        if case=="room":return {"start_menu","room_method","room_input_preview","room_input_deleted","cancel_menu_restored"}<=steps
        required={"link_text":("link_editor_opened","two_line_button_accepted","blue_selected","preview_present","registration_receipt","input_deleted"),
                  "link_photo":("photo_received","photo_registration_receipt","registered_edit_preview","registered_code_preserved"),
                  "link_video":("video_received","caption_sent","real_url_button","registration_receipt"),
                  "link_rich":("rich_add","rich_delete","rich_field_select","rich_text_change","registered_code_created","registered_edit_reopened","registered_code_preserved","real_url_button_visible","share_before_verified","share_after_edit_verified","no_public_post"),
                  "bug_report":("userbot_inbox_received","receipt_visible","input_deleted")}[case]
        return all(result.get(k) is True for k in required)
    if action in PUBLIC_ACTIONS:
        case=action.removeprefix("gaybbs_public_").removesuffix("_smoke")
        return result.get("published") is True and result.get("same_original_messages") is True and result.get("destination_count")=={"profile":3,"room":2,"notice":1,"recruit":1}[case] and PUBLIC_REQUIRED[case]<=steps and len(steps&{"public_entry_url_verified","public_entry_callback_verified"})==1
    if result.get("no_public_post") is not True:return False
    if action in REQUIRED:
        if not REQUIRED[action]<=steps:return False
        if action=="gaybbs_recruit_navigation_smoke":
            return "recruit_fixture_resumed" in steps or {"recruit_input","recruit_input_input_deleted"}<=steps
        if action=="gaybbs_profile_fixture_smoke":
            return "profile_fixture_resumed" in steps or {"profile_fixture_input","profile_fixture_input_input_deleted"}<=steps
        return True
    case=action.removeprefix("gaybbs_").removesuffix("_smoke")
    if case in SEARCH_TAG_CASES:return search_tag_required(case)<=steps
    if case in SEARCH_CHOICE_CASES:return search_choice_required(case)<=steps
    if case in HELP_OPEN_CASES:return {"menu_exact_11","help_open_home","help_open_detail","help_open_actual_destination","help_open_previous_screen_retired"}<=steps
    if case in CHOICE_CASES:return choice_required(case)<=steps
    if case not in TAG_CASES:return False
    _,_,_,cat,page=case.split("_")
    cat,page=int(cat),int(page)
    count=min(12,(11,22,54,25,16,12)[cat]-page*12)
    if cat==3 and page==1:count=11
    if cat==3 and page==2:count=2
    required={"menu_exact_11","profile_tags_fixture","tag_categories","tag_category","tag_back_profile"}|{"tag_page_"+str(i+1) for i in range(page)}
    required|={prefix+str(i) for prefix in ("tag_toggle_","tag_restore_") for i in range(count)}
    return required<=steps

def runtime_check():
    def output(args):
        return subprocess.check_output(args,text=True,timeout=10).strip()
    unit="gace-userbot-verify.service"
    if output(["systemctl","--user","is-active",unit])!="active":raise RuntimeError("RESIDENT_INACTIVE")
    if output(["systemctl","--user","is-enabled",unit])!="enabled":raise RuntimeError("RESIDENT_DISABLED")
    if output(["loginctl","show-user",output(["id","-un"]),"-p","Linger","--value"])!="yes":raise RuntimeError("RESIDENT_LINGER_DISABLED")
    p=ROOT/"deploy/secrets/userbot_verify.session"
    if p.is_symlink() or not p.is_file() or stat.S_IMODE(p.stat().st_mode)!=0o600:raise RuntimeError("RESIDENT_SESSION_MODE_INVALID")
    return (p.stat().st_dev,p.stat().st_ino)

async def health(invoke):
    r=await invoke("health")
    if r.get("status")!="PASS" or r.get("authorized") is not True or r.get("connected") is not True:
        raise RuntimeError("RESIDENT_HEALTH_NOT_VERIFIED")
    fp=r.get("account_fingerprint","")
    if not isinstance(fp,str) or not re.fullmatch("[a-f0-9]{16}",fp):raise RuntimeError("RESIDENT_IDENTITY_READBACK_MISSING")
    if r.get("gaybbs_acceptance_protocol")!=1 or r.get("gaybbs_action_count")!=len(ALL_ACTIONS)-2:
        raise RuntimeError("RESIDENT_ACCEPTANCE_VERSION_MISMATCH")
    return fp

def safe_error(result):
    value=result.get("error","TEST_RESULT_INVALID")
    return value if isinstance(value,str) and re.fullmatch(r"[A-Z0-9_]{1,128}",value) else "TEST_RESULT_INVALID"

async def execute(actions,invoke,check,record):
    if not actions or len(set(actions))!=len(actions) or any(a not in ALL_ACTIONS for a in actions) or (any(a in PUBLIC_ACTIONS+EXISTING_ACTIONS+HELP_OPEN_ACTIONS+SEARCH_CHOICE_ACTIONS+SEARCH_TAG_ACTIONS for a in actions) and len(actions)!=1):
        raise ValueError("ACTION_SCOPE_INVALID")
    report={a:{"status":"NOT_RUN"} for a in actions}
    record(report)
    # The fingerprint is compared locally, never persisted.
    try:
        inode=check()
        fingerprint=await health(invoke)
    except Exception:
        for a in actions:report[a]={"status":"BLOCKED","reason":"RESIDENT_PREFLIGHT_FAILED"}
        record(report);return report
    for action in actions:
        try:
            if check()!=inode or await health(invoke)!=fingerprint:
                raise RuntimeError("RESIDENT_IDENTITY_CHANGED")
        except Exception:
            for a in actions:
                if report[a]["status"]=="NOT_RUN":report[a]={"status":"BLOCKED","reason":"RESIDENT_PREFLIGHT_FAILED"}
            record(report);break
        report[action]={"status":"RUNNING"}
        record(report)
        try:
            r=await invoke(action)
            row={"status":"PASS" if valid_result(action,r) else "FAIL","steps":safe_steps(r)}
            if row["status"]!="PASS":row["reason"]=safe_error(r)
        except Exception:
            row={"status":"FAIL","reason":"IPC_OR_RESULT_INVALID"}
        try:
            if check()!=inode or await health(invoke)!=fingerprint:
                raise RuntimeError("RESIDENT_IDENTITY_CHANGED")
        except Exception:
            row["status"]="NOT_VERIFIED"
            row["reason"]="RESIDENT_POSTFLIGHT_FAILED"
            report[action]=row
            for a in actions:
                if report[a]["status"]=="NOT_RUN":report[a]={"status":"BLOCKED","reason":"RESIDENT_POSTFLIGHT_FAILED"}
            record(report);break
        report[action]=row
        record(report)
        # A failed mutating/private flow may leave a draft at an ambiguous step.
        # Do not blindly proceed into the next flow or repeat an unknown effect.
        if row["status"]!="PASS":
            for a in actions:
                if report[a]["status"]=="NOT_RUN":report[a]={"status":"BLOCKED","reason":"PREVIOUS_CASE_NOT_RECONCILED"}
            record(report);break
    return report

def main():
    p=argparse.ArgumentParser(description="Fixed GayBBS private acceptance suite")
    p.add_argument("--suite",choices=("private","fixture","all"),default="private")
    p.add_argument("--case",choices=ALL_ACTIONS)
    p.add_argument("--source-sha",required=True)
    p.add_argument("--bundle-sha256",required=True)
    a=p.parse_args()
    if not re.fullmatch("[a-f0-9]{40}",a.source_sha) or not re.fullmatch("[a-f0-9]{64}",a.bundle_sha256):raise RuntimeError("SOURCE_ID_INVALID")
    actual=subprocess.check_output(["docker","exec","deploy-gaybbs-1","sha256sum","/app/gaybbs.mjs"],text=True,timeout=15).split()[0]
    if actual!=a.bundle_sha256:raise RuntimeError("BUNDLE_ID_MISMATCH")
    # Refuse a stale/mixed verification runtime source, not only a stale Bot.
    names=("scripts/userbot_gaybbs_acceptance.py","scripts/userbot_gaybbs_navigation_smoke.py","scripts/userbot_resident_ipc.py",
           "scripts/userbot_test_client.py","scripts/userbot_notice_rich_smoke.py","scripts/userbot_room_smoke.py","scripts/userbot_gaybbs_public_acceptance.py","scripts/userbot_topic_entry_audit.py")
    for name in names:
        original=subprocess.check_output(["git","show",a.source_sha+":"+name],cwd=ROOT,timeout=15)
        if (ROOT/name).read_bytes()!=original:raise RuntimeError("TEST_SOURCE_ID_MISMATCH")
    from userbot_test_client import invoke
    actions=(a.case,) if a.case else {"private":PRIVATE_ACTIONS,"fixture":FIXTURE_ACTIONS,"all":PRIVATE_ACTIONS+FIXTURE_ACTIONS}[a.suite]
    directory=ROOT/"deploy/state/gaybbs-userbot-acceptance"
    directory.mkdir(mode=0o700,parents=True,exist_ok=True)
    if directory.is_symlink() or directory.stat().st_uid!=os.getuid() or stat.S_IMODE(directory.stat().st_mode)!=0o700:raise RuntimeError("EVIDENCE_DIRECTORY_INVALID")
    run_id=uuid.uuid4().hex
    file=directory/(run_id+".json")
    def record(report):
        value={"version":1,"run_id":run_id,"source_sha":a.source_sha,"bundle_sha256":a.bundle_sha256,
               "at":datetime.datetime.now(datetime.timezone.utc).isoformat(),"cases":report}
        with tempfile.NamedTemporaryFile(dir=directory,mode="w",encoding="utf8",delete=False) as f:
            f.write(json.dumps(value,ensure_ascii=False,sort_keys=True)+"\n");f.flush();os.fsync(f.fileno())
            name=f.name
        os.replace(name,file)
    report=asyncio.run(execute(actions,invoke,runtime_check,record))
    counts={k:sum(v["status"]==k for v in report.values()) for k in ("PASS","FAIL","BLOCKED","NOT_VERIFIED","NOT_RUN","RUNNING")}
    print("GAYBBS_ACCEPTANCE_RESULT="+json.dumps(counts,sort_keys=True))
    print("GAYBBS_ACCEPTANCE_RUN_ID="+run_id)
    return 0 if counts["PASS"]==len(actions) else 1

if __name__=="__main__":
    raise SystemExit(main())
