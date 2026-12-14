#!/usr/bin/env python3
"""Read only the dedicated GayBBS sanitized archive; never print raw malformed records."""
import argparse, collections, datetime as dt, json, pathlib, re, sys
JST=dt.timezone(dt.timedelta(hours=9))
def instant(s):
    t=dt.datetime.fromisoformat(s)
    if t.tzinfo is None: t=t.replace(tzinfo=JST)
    return t
def main():
    p=argparse.ArgumentParser()
    p.add_argument("--directory",type=pathlib.Path,default=pathlib.Path.home()/".local/share/tgtumbler/runtime-errors")
    p.add_argument("--from",dest="start",type=instant,required=True)
    p.add_argument("--to",dest="end",type=instant,default=dt.datetime.now(JST))
    p.add_argument("--severity",choices=["warn","error","info","all"],default="all")
    p.add_argument("--feature");p.add_argument("--code");p.add_argument("--summary",action="store_true")
    a=p.parse_args()
    if a.start>=a.end: p.error("from must precede to")
    if not a.directory.is_dir() or a.directory.is_symlink(): p.error("archive unavailable")
    days=collections.Counter();groups=collections.Counter();health=collections.Counter();bad=0;first=None;last=None;rows=[]
    for f in sorted(a.directory.glob("????-??-??.jsonl")):
        if f.is_symlink() or not f.is_file(): bad+=1;continue
        with f.open(encoding="utf-8",errors="replace") as stream:
            for line in stream:
                try:
                    r=json.loads(line);when=instant(r["time"]);day=when.astimezone(JST).date().isoformat()
                    if r["v"]!=1 or day!=f.stem or r["level"] not in ("error","warn","info"): raise ValueError()
                    fields=("feature","marker","name","code","kind")
                    if any(not isinstance(r.get(k),str) or not re.fullmatch(r"[A-Za-z0-9_]{1,64}",r[k]) for k in fields): raise ValueError()
                    if first is None or when<first:first=when
                    if last is None or when>last:last=when
                    if not a.start<=when<a.end:continue
                    if r["level"]=="info": health[(day,r["marker"])]+=1
                    if a.severity!="all" and r["level"]!=a.severity:continue
                    if a.feature and r["feature"]!=a.feature:continue
                    if a.code and r["code"]!=a.code:continue
                    days[(day,r["level"])]+=1;groups[(day,r["level"],r["feature"],r["marker"],r["code"])]+=1
                    if not a.summary: rows.append({"time_jst":when.astimezone(JST).isoformat(),**{k:r[k] for k in ("level",*fields)}})
                except (ValueError,TypeError,KeyError,OverflowError):bad+=1
    print(json.dumps({"requested_from":a.start.isoformat(),"requested_to_exclusive":a.end.isoformat(),"first_record":first.isoformat() if first else None,"last_record":last.isoformat() if last else None,"invalid_records":bad,"coverage":"PARTIAL_OR_UNPROVEN" if bad or first is None or first>a.start or last<a.end else "OBSERVED_RANGE_NOT_GAP_PROOF","matched":sum(days.values()),"daily":[{"day":k[0],"severity":k[1],"count":v} for k,v in sorted(days.items())],"groups":[{"day":k[0],"severity":k[1],"feature":k[2],"marker":k[3],"code":k[4],"count":v} for k,v in sorted(groups.items())],"health":[{"day":k[0],"marker":k[1],"count":v} for k,v in sorted(health.items())],**({} if a.summary else {"events":sorted(rows,key=lambda x:x["time_jst"])})},ensure_ascii=False))
    return 2 if bad else 0
if __name__=="__main__": sys.exit(main())
