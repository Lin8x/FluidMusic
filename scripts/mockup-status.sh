#!/usr/bin/env bash
# Read-only: lists every mockup in mockups/ and whether it's current, stale,
# superseded or missing its link. --json for machine-readable output.
# Exits 1 if any approved mockup is stale.
set -euo pipefail
source "$(dirname "$0")/lib.sh"
exec python3 - "$@" <<'PY'
import glob, json, os, subprocess, sys, datetime

as_json = "--json" in sys.argv[1:]
rows, stale_approved = [], False

def git(*args):
    return subprocess.run(["git", *args], capture_output=True, text=True).stdout.strip()

for path in sorted(glob.glob("mockups/*/mockup.json")):
    name = os.path.basename(os.path.dirname(path))
    m = json.load(open(path))
    status = m.get("status", "draft")
    commit = m.get("approved_commit")
    sources = m.get("real_source_files") or []
    row = {"name": name, "status": status, "artifact": m.get("artifact"),
           "approved_on": m.get("approved_on"), "approved_version": m.get("approved_app_version"),
           "approved_commit": commit, "state": "current", "changes": []}
    if status == "superseded":
        row["state"] = "superseded"; row["replacement"] = m.get("superseded_by")
    elif not m.get("artifact") or not sources:
        row["state"] = "missing link"
    else:
        if commit:
            log = git("log", "--format=%h %s", f"{commit}..HEAD", "--", *sources)
            row["changes"] = [l for l in log.splitlines() if l]
        too_old = False
        if m.get("approved_on"):
            age = (datetime.date.today() - datetime.date.fromisoformat(m["approved_on"])).days
            too_old = age > int(m.get("stale_after_days", 90))
        if row["changes"] or too_old:
            row["state"] = "stale"
            if status == "approved": stale_approved = True
    rows.append(row)

if as_json:
    print(json.dumps({"mockups": rows}, indent=2))
else:
    for r in rows:
        print(f"{r['name']}: {r['state']}  ({r['status']}, approved {r['approved_on'] or '-'} at {r['approved_commit'] or '-'}, version {r['approved_version'] or '-'})")
        print(f"  {r['artifact'] or 'no artifact link'}")
        if r.get("replacement"): print(f"  replaced by {r['replacement']}")
        for c in r["changes"][:15]: print(f"  changed since approval: {c}")
        if len(r["changes"]) > 15: print(f"  … and {len(r['changes']) - 15} more")
    counts = {}
    for r in rows: counts[r["state"]] = counts.get(r["state"], 0) + 1
    print("Mockups: " + (", ".join(f"{v} {k}" for k, v in sorted(counts.items())) or "none"))
sys.exit(1 if stale_approved else 0)
PY
