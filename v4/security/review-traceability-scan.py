"""Fail closed; never print findings, matches or secret values.
Only the exact pre-reviewed generated artifact is eligible for object-ID classification.
"""
import collections
import json
import re
import subprocess
import sys

COMMIT = "782dfb20d785c8756e4333bad8a7e7f1616ee69b"
PATH = "docs/traceability-full-index.json"
BLOB = "ed7b59ca3224b4094b231d1a7c8549be689dbf2f"
RULES = {"generic-api-key", "cloudflare-api-key"}
HEX = re.compile(r"[0-9a-f]{40}")

def validate_metadata(findings):
    if not isinstance(findings, list) or len(findings) != 77:
        return False
    return all(isinstance(f, dict) and f.get("Commit") == COMMIT
        and f.get("File") == PATH and f.get("StartLine") == 1
        and f.get("EndLine") == 1 and f.get("RuleID") in RULES
        for f in findings)

def objects_from_index(index):
    if index.get("format") != "nexoraid-acceptance-candidate-index-v2" or len(index.get("rows", [])) != 373:
        raise ValueError()
    hashes = set()
    for snapshot in index["ci"]["summary"]["snapshots"].values():
        hashes.update([snapshot["commit"], snapshot["tree"]])
    for row in index["rows"]:
        for p in row["implementation"] + row["tests"]:
            hashes.add(p[2])
        for kind in ("source", "tests", "procedure"):
            for p in row.get("targeted", {}).get(kind, []):
                hashes.add(p[2])
    if not hashes or any(not isinstance(x,str) or not HEX.fullmatch(x) for x in hashes):
        raise ValueError()
    return hashes

def verify_matches(findings, hashes):
    if not validate_metadata(findings):
        return False
    for f in findings:
        value = f.get("Secret")
        # Some provider-key regexes match a fixed-length substring of a Git SHA.
        # Accept only an exact hexadecimal substring of a previously verified pointer.
        if not isinstance(value,str) or not re.fullmatch(r"[0-9a-f]{32,40}",value):
            return False
        if not any(value in digest for digest in hashes):
            return False
    return True

def main():
    if len(sys.argv) != 3 or sys.argv[1] not in {"--metadata","--verify"}:
        return 1
    with open(sys.argv[2], encoding="utf-8") as f:
        findings = json.load(f)
    if not validate_metadata(findings):
        if isinstance(findings, list):
            summary = sorted({str((f.get("File"), f.get("RuleID"), f.get("StartLine"), f.get("EndLine"))) for f in findings if isinstance(f, dict)})
            print("A68: unreviewed finding count or metadata: count="+str(len(findings))+" locations="+str(summary[:20]))
        else:
            print("A68: unreviewed finding count or metadata: non-list report")
        return 1
    if sys.argv[1] == "--metadata":
        print("A68: 77 matches restricted to exact previously reviewed index location.")
        return 0
    actual = subprocess.check_output(["git","rev-parse",COMMIT+":"+PATH],text=True).strip()
    if actual != BLOB:
        return 1
    data = subprocess.check_output(["git","cat-file","blob",BLOB])
    hashes = objects_from_index(json.loads(data))
    if not verify_matches(findings, hashes):
        print("A68: at least one value did not match an approved Git object ID.")
        return 1
    print("A68: 77/77 matches are substrings of verified Git object IDs.")
    return 0

if __name__ == "__main__":
    try:
        sys.exit(main())
    except Exception:
        print("A68: private classification unavailable.")
        sys.exit(1)
