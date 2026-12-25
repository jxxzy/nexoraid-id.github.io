"""Owner-side production export, encrypted external copy and independent restore.
Run in a trusted owner terminal or the explicitly approved hosted-runner mode.
Never give CI the Owner age identity; CI generates an ephemeral restore identity. 
Requires configured Wrangler production target and an owner-coordinated write freeze.
No production mutations. No secret values, SQL rows or raw errors printed.
"""
import argparse
import hashlib
import importlib.util
import json
import os
import pathlib
import re
import subprocess
import sys
import tempfile
from datetime import datetime, timezone
from urllib.request import Request, urlopen

ROOT = pathlib.Path(__file__).resolve().parents[2]
CONFIG = ROOT / "v4/.generated/wrangler.json"
spec = importlib.util.spec_from_file_location("restore_check", ROOT / "v4/scripts/restore-check.py")
restore = importlib.util.module_from_spec(spec)
spec.loader.exec_module(restore)
PATTERN = re.compile(r"^\d{4}_[a-z0-9_]+\.sql$")
WRANGLER = ["bash", "v4/scripts/wrangler-safe.sh", "d1"]

def run(args, timeout=None, **kwargs):
    if timeout is None:
        raw = os.environ.get("NEXORAID_BACKUP_TIMEOUT", "")
        timeout = int(raw) if raw.isdigit() and 30 <= int(raw) <= 7200 else 300
    return subprocess.run(args, cwd=ROOT, check=True, stdout=subprocess.PIPE,
                          stderr=subprocess.PIPE, timeout=timeout, **kwargs).stdout

query_count = 0

def progress(message):
    print(message, flush=True)

def validate_target(config):
    if not isinstance(config,dict) or config.get("name")!="nexoraid-v4":
        raise ValueError("Invalid target")
    bindings=config.get("d1_databases")
    if not isinstance(bindings,list) or not all(isinstance(d,dict) for d in bindings):
        raise ValueError("Invalid database bindings")
    dbs=[d for d in bindings if d.get("binding")=="DB"]
    if len(dbs)!=1:
        raise ValueError("Expected exactly one DB binding")
    target=dbs[0]
    name=target.get("database_name")
    identifier=target.get("database_id")
    if not isinstance(name,str) or not re.fullmatch(r'nexoraid-v4(?:-fresh-[0-9]{8}(?:-[a-z0-9]{1,12})?)?',name):
        raise ValueError("Unknown database name")
    if not isinstance(identifier,str) or not re.fullmatch(r"[a-fA-F0-9]{8}-[a-fA-F0-9]{4}-[a-fA-F0-9]{4}-[a-fA-F0-9]{4}-[a-fA-F0-9]{12}",identifier):
        raise ValueError("Invalid database identifier")
    if not isinstance(config.get("vars"),dict) or config["vars"].get("PUBLIC_ORIGIN")!="https://nexoraid-v4.nexoraid.workers.dev":
        raise ValueError("Unexpected origin")
    if any(d is not target and (d.get("database_name")==name or str(d.get("database_id","")).lower()==identifier.lower()) for d in bindings):
        raise ValueError("Ambiguous target alias")
    return target

# Pin the configuration bytes for the entire owner-operated backup. A changed
# file is not silently accepted between source checks, export and evidence.
_pinned_config_digest=None
def read_target():
    raw=CONFIG.read_bytes()
    if _pinned_config_digest is not None and hashlib.sha256(raw).hexdigest()!=_pinned_config_digest:
        raise ValueError("Backup configuration changed")
    return validate_target(json.loads(raw))

def database_name():
    return read_target()["database_name"]

def pin_target():
    global _pinned_config_digest
    raw=CONFIG.read_bytes()
    target=validate_target(json.loads(raw))
    _pinned_config_digest=hashlib.sha256(raw).hexdigest()
    return target

def query(sql):
    global query_count
    query_count += 1
    progress(f"  D1 read-only query #{query_count}")
    result = json.loads(run(WRANGLER + ["execute",database_name(),"--remote","--config",str(CONFIG),"--json","--command",sql]))
    if not isinstance(result,list) or len(result)!=1 or result[0].get("success") is not True:
        raise ValueError("Remote query failed")
    rows = result[0].get("results")
    if not isinstance(rows,list):
        raise ValueError("Remote rows unavailable")
    return rows

def scalar(sql):
    rows=query(sql)
    if len(rows)!=1 or len(rows[0])!=1:
        raise ValueError("Invalid scalar")
    value=next(iter(rows[0].values()))
    if not isinstance(value,int):
        raise ValueError("Invalid integer")
    return value

def source_snapshot():
    existing={r["name"] for r in query("SELECT name FROM sqlite_master WHERE type='table'")}
    names, queries=restore.snapshot_plan(existing)
    counts={name:scalar(f'SELECT COUNT(*) FROM "{name}"') for name in names}
    totals={name:scalar(sql) for name,sql in queries.items()}
    attachments={}
    # IDs are UUIDs in the actual application; quote literal regardless of content.
    rows=query("SELECT id FROM order_attachments ORDER BY id")
    if len(rows)!=counts["order_attachments"]:
        raise ValueError("Attachment inventory changed")
    for row in rows:
        identifier=row["id"]
        if not isinstance(identifier,str) or identifier in attachments:
            raise ValueError("Invalid attachment ID")
        literal="'"+identifier.replace("'","''")+"'"
        size=scalar("SELECT length(bytes) FROM order_attachments WHERE id="+literal)
        if not 16<=size<=524288:
            raise ValueError("Attachment size invalid")
        digest=hashlib.sha256()
        for offset in range(1,size+1,65536):
            result=query(f"SELECT hex(substr(bytes,{offset},65536)) AS data FROM order_attachments WHERE id="+literal)
            if len(result)!=1:
                raise ValueError("Attachment disappeared")
            chunk=bytes.fromhex(result[0]["data"])
            if len(chunk)!=min(65536,size-offset+1):
                raise ValueError("Attachment changed")
            digest.update(chunk)
        attachments[identifier]=digest.hexdigest()
    result={"counts":counts,"totals":totals,"attachments":attachments}
    if "catalog_product_images" in existing:
        images={}
        rows=query("SELECT service_id,revision,mime,actor_id,updated_at,length(bytes) AS size FROM catalog_product_images ORDER BY service_id")
        if len(rows)!=counts["catalog_product_images"]:
            raise ValueError("Catalog image inventory changed")
        for row in rows:
            identifier=row["service_id"]
            if not isinstance(identifier,str) or identifier in images:
                raise ValueError("Invalid catalog image identity")
            size=row["size"]
            if not isinstance(size,int) or not 16<=size<=524288:
                raise ValueError("Catalog image size invalid")
            literal="'"+identifier.replace("'","''")+"'"
            revision="'"+row["revision"].replace("'","''")+"'"
            digest=hashlib.sha256()
            for offset in range(1,size+1,65536):
                chunks=query(f"SELECT hex(substr(bytes,{offset},65536)) AS data FROM catalog_product_images WHERE service_id={literal} AND revision={revision}")
                if len(chunks)!=1:
                    raise ValueError("Catalog image changed")
                chunk=bytes.fromhex(chunks[0]["data"])
                if len(chunk)!=min(65536,size-offset+1):
                    raise ValueError("Catalog image bytes changed")
                digest.update(chunk)
            images[identifier]={k:row[k] for k in ("revision","mime","actor_id","updated_at","size")}
            images[identifier]["sha256"]=digest.hexdigest()
        result["catalog_images"]=images
    if "catalog_inventory" in existing:
        rows=query("SELECT service_id,on_hand,reference,actor_id,updated_at FROM catalog_inventory ORDER BY service_id")
        stock={r["service_id"]:{k:r[k] for k in ("on_hand","reference","actor_id","updated_at")} for r in rows}
        if len(stock)!=len(rows) or len(rows)!=counts["catalog_inventory"]:
            raise ValueError("Catalog stock inventory changed")
        result["catalog_stock"]=stock
    result["remaining_record_digests"]=restore.remaining_record_digests(query,existing,counts)
    if existing.intersection(restore.CORE_KEYS):
        result["core_record_digests"]=restore.core_record_digests(query,existing,counts)
    if existing.intersection(restore.SELLER_KEYS):
        result["seller_record_digests"]=restore.seller_record_digests(query,existing,counts)
    if existing.intersection(restore.CATALOG_KEYS):
        result["catalog_record_digests"]=restore.catalog_record_digests(query,existing,counts)
    return result

def pending_digest(ref,applied,*,allow_empty=False):
    commit=run(["git","rev-parse","--verify",ref+"^{commit}"]).decode().strip()
    if not re.fullmatch("[0-9a-f]{40}",commit):
        raise ValueError("Invalid candidate")
    names=run(["git","ls-tree","--name-only",commit+":v4/migrations"]).decode().splitlines()
    files=sorted(n for n in names if n.endswith(".sql"))
    if not files or not files[0].startswith("0001_") or any(not PATTERN.fullmatch(n) for n in files):
        raise ValueError("Invalid local migration inventory")
    versions=[int(n[:4]) for n in files]
    if any(v!=i+1 for i,v in enumerate(versions)):
        raise ValueError("Migration sequence has a gap or duplicate version")
    actual=sorted(applied)
    if actual!=files[:len(actual)]:
        raise ValueError("Divergent migration history")
    if any(int(n[:4])<16 and n not in actual for n in files):
        raise ValueError("Divergent migration history: baseline not applied")
    pending=[n for n in files[len(actual):] if int(n[:4])>=16]
    if not pending and not allow_empty:
        raise ValueError("No pending financial migrations")
    digest=hashlib.sha256()
    for name in pending:
        digest.update(name.encode()+b"\0")
        digest.update(run(["git","show",commit+":v4/migrations/"+name]))
        digest.update(b"\0")
    return pending,digest.hexdigest()

def verify_live_freeze(opener=urlopen):
    url="https://nexoraid-v4.nexoraid.workers.dev/api/health"
    with opener(Request(url,headers={"Cache-Control":"no-cache","Accept":"application/json","User-Agent":"NEXORAID-Backup/1.0"}),timeout=15) as response:
        if response.status!=200 or response.geturl()!=url:
            raise ValueError("Production maintenance health unavailable")
        raw=response.read(16385)
        if len(raw)>16384:
            raise ValueError("Invalid health payload")
        health=json.loads(raw)
    if not isinstance(health,dict) or health.get("status")!="ok" or health.get("database_ready") is not True or health.get("maintenance") is not True:
        raise ValueError("Live production maintenance must be active")

def private_backup_repo(repo):
    if not re.fullmatch(r"[A-Za-z0-9-]+/nexoraid-private-backup", repo):
        raise ValueError("Expected dedicated private backup repository")
    owner = run(["gh", "api", "user", "--jq", ".login"]).decode().strip()
    if repo.split("/")[0].lower() != owner.lower():
        raise ValueError("Backup repository must belong to the authenticated owner")
    info = json.loads(run(["gh", "repo", "view", repo, "--json", "nameWithOwner,visibility,isPrivate"]))
    if (info.get("visibility") != "PRIVATE" or info.get("isPrivate") is not True
            or info.get("nameWithOwner", "").lower() != repo.lower()):
        raise ValueError("Backup repository must be private and exact")
    return repo

def private_release_roundtrip(repo, encrypted, work, stamp):
    private_backup_repo(repo)
    tag = f"backup-{stamp}-{os.getpid()}"
    asset = work / f"nexoraid-v4-{stamp}-{os.getpid()}.sql.age"
    encrypted.rename(asset)
    run(["gh", "release", "create", tag, str(asset), "--repo", repo,
         "--title", tag, "--notes", "Encrypted D1 recovery point. No key or plaintext included."])
    private_backup_repo(repo)
    downloaded = work / "downloaded"
    downloaded.mkdir()
    run(["gh", "release", "download", tag, "--repo", repo, "--pattern", asset.name,
         "--dir", str(downloaded)])
    target = downloaded / asset.name
    private_backup_repo(repo)
    return asset, target

def approved_ci_mode(env, candidate, owner_recipient, backup_repo):
    """Only the protected, explicitly dispatched main workflow may use CI backup."""
    repo = env.get("GITHUB_REPOSITORY", "")
    return (
        env.get("GITHUB_ACTIONS") == "true"
        and env.get("CI") == "true"
        and env.get("RUNNER_ENVIRONMENT") == "github-hosted"
        and env.get("GITHUB_REPOSITORY_ID") == "1385964125"
        and repo.lower() in {"nexoraid-id/nexoraid-id.github.io", "jxxzy/nexoraid-id.github.io"}
        and env.get("GITHUB_REF") == "refs/heads/main"
        and env.get("GITHUB_EVENT_NAME") == "workflow_dispatch"
        and env.get("GITHUB_WORKFLOW_REF") == f"{repo}/.github/workflows/cloudflare-v4.yml@refs/heads/main"
        and env.get("NEXORAID_AUTO_BACKUP_APPROVED") == "true"
        and env.get("NEXORAID_WRITERS_FROZEN") == "true"
        and isinstance(candidate, str)
        and re.fullmatch(r"[0-9a-f]{40}", candidate) is not None
        and candidate == env.get("GITHUB_SHA")
        and isinstance(owner_recipient, str)
        and re.fullmatch(r"age1[023456789acdefghjklmnpqrstuvwxyz]{58}", owner_recipient) is not None
        and backup_repo == "jxxzy/nexoraid-private-backup"
    )

def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("--backup-only",action="store_true",help="Verified recovery point at current schema; never produces migration authorization evidence")
    parser.add_argument("--candidate",required=True,help="Exact local or remote-tracking ref; fetch first")
    parser.add_argument("--identity",type=pathlib.Path,help="Existing owner-only age private key file")
    parser.add_argument("--ci-ephemeral",action="store_true",help="Explicit protected CI mode; generate an ephemeral restore identity, never import the Owner key")
    destination=parser.add_mutually_exclusive_group(required=True)
    destination.add_argument("--external-dir",type=pathlib.Path,help="Owner-controlled external drive or trusted off-host mounted destination")
    destination.add_argument("--private-backup-repo",help="Dedicated owner-private GitHub repository for ciphertext release assets only")
    parser.add_argument("--evidence-dir",type=pathlib.Path,help="Private local evidence directory for private-release mode")
    parser.add_argument("--confirm-offline-key",action="store_true",help="Owner has independently saved and checked a recovery copy of the age identity outside Codespaces")
    parser.add_argument("--confirm-write-freeze",action="store_true",help="Owner has paused business writes and other writers")
    args=parser.parse_args()
    os.umask(0o077)
    phase = "Validate configuration and private destination"
    ci_key_dir=None
    try:
        progress(phase)
        if not args.confirm_write_freeze:
            raise ValueError("Write freeze required")
        target_db=pin_target()
        # Manual operation never creates or rotates the Owner key. Hosted CI
        # is opt-in, encrypts to the offline Owner recipient AND a throwaway
        # runner identity, and restores the externally downloaded ciphertext.
        owner_recipient=None
        if args.ci_ephemeral:
            owner_recipient=os.environ.get("NEXORAID_BACKUP_OWNER_RECIPIENT","")
            if args.identity is not None or args.backup_only or not args.confirm_offline_key or not approved_ci_mode(os.environ,args.candidate,owner_recipient,args.private_backup_repo):
                raise ValueError("Protected CI backup authorization required")
            run(["python3","v4/scripts/fresh-start-cutover-gate.py","--verify-live"])
            verify_live_freeze()
            ci_key_dir=tempfile.TemporaryDirectory(prefix="nexoraid-ci-restore-")
            identity=pathlib.Path(ci_key_dir.name)/"ephemeral.agekey"
            run(["age-keygen","-o",str(identity)])
            identity.chmod(0o600)
        else:
            if os.environ.get("CI") == "true" or os.environ.get("GITHUB_ACTIONS") == "true":
                raise ValueError("Owner-only operation; CI is forbidden")
            if args.identity is None:
                raise ValueError("Existing owner identity required")
            identity=args.identity.expanduser().resolve(strict=True)
        if not identity.is_file() or ROOT in identity.parents or identity.stat().st_mode & 0o077:
            raise ValueError("Identity must be private and outside the source repository")
        if args.private_backup_repo:
            if not args.confirm_offline_key or not args.evidence_dir:
                raise ValueError("Offline recovery key and evidence directory required")
            private_backup_repo(args.private_backup_repo)
            dest=args.evidence_dir.expanduser().resolve(strict=True)
        else:
            if os.environ.get("CODESPACES") == "true":
                raise ValueError("Codespaces requires independently verified private-release mode")
            dest=args.external_dir.expanduser().resolve(strict=True)
        if not dest.is_dir() or dest==ROOT or ROOT in dest.parents:
            raise ValueError("Unsafe evidence or backup destination")
        evidence_name = "NEXORAID-BACKUP-EVIDENCE.json" if args.backup_only else "NEXORAID-FINANCE-EVIDENCE.json"
        if (dest/evidence_name).exists():
            raise ValueError("Evidence already exists; use a new directory")
        phase = "Validate recovery key"
        progress(phase)
        recipient=run(["age-keygen","-y",str(identity)]).decode().strip()
        if not recipient.startswith("age1") or "\n" in recipient:
            raise ValueError("Invalid public recipient")
        phase = "Read migration history"
        progress(phase)
        applied=[r["name"] for r in query("SELECT name FROM d1_migrations ORDER BY name")]
        # Pin once so a moving branch cannot change the SQL between hashing and rehearsal.
        candidate=run(["git","rev-parse","--verify",args.candidate+"^{commit}"]).decode().strip()
        pending,digest=pending_digest(candidate,applied,allow_empty=args.backup_only)
        # A backup of an exact older migration prefix is a recovery point only.
        # It never attests the pending SQL, even if the candidate is newer.
        if args.backup_only:
            run(["python3","v4/scripts/fresh-start-cutover-gate.py","--verify-live"])
        migration_sql=[]
        actual_digest=hashlib.sha256()
        for name in pending:
            raw=run(["git","show",candidate+":v4/migrations/"+name])
            actual_digest.update(name.encode()+b"\0"+raw+b"\0")
            migration_sql.append(raw.decode("utf-8"))
        if actual_digest.hexdigest()!=digest:
            raise ValueError("Rehearsal migration digest mismatch")
        phase = "Check live maintenance and capture source snapshot"
        progress(phase)
        verify_live_freeze()
        baseline_sql=[run(["git","show",candidate+":v4/migrations/"+name]).decode("utf-8") for name in applied]
        restore.verify_schema_query(query,baseline_sql)
        before=source_snapshot()
        with tempfile.TemporaryDirectory(prefix="nexoraid-finance-") as work:
            work=pathlib.Path(work)
            sql=work/"backup.sql"
            encrypted=work/"backup.sql.age"
            phase = "Export production database"
            progress(phase)
            run(WRANGLER+["export",database_name(),"--remote","--config",str(CONFIG),"--output",str(sql)])
            if not sql.is_file() or sql.stat().st_size==0:
                raise ValueError("Empty backup")
            phase = "Encrypt backup"
            progress(phase)
            if owner_recipient==recipient:
                raise ValueError("CI restore and Owner recovery recipients must differ")
            recipients=["-r",recipient]+(["-r",owner_recipient] if owner_recipient else [])
            run(["age",*recipients,"-o",str(encrypted),str(sql)])
            phase = "Reconcile source after export"
            progress(phase)
            if source_snapshot()!=before or [r["name"] for r in query("SELECT name FROM d1_migrations ORDER BY name")]!=applied:
                raise ValueError("Source changed during snapshot")
            # Create exclusively, never overwrite previous recovery points.
            stamp=datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
            phase = "Store and independently download encrypted backup"
            progress(phase)
            if args.private_backup_repo:
                encrypted,target=private_release_roundtrip(args.private_backup_repo,encrypted,work,stamp)
            else:
                target=dest/f"nexoraid-v4-{stamp}-{os.getpid()}.sql.age"
                with target.open("xb") as handle:
                    with encrypted.open("rb") as src:
                        while chunk:=src.read(1024*1024):
                            handle.write(chunk)
                    handle.flush();os.fsync(handle.fileno())
            def checksum(path):
                with path.open("rb") as handle:
                    return hashlib.file_digest(handle,"sha256").hexdigest()
            phase = "Verify external ciphertext checksum"
            progress(phase)
            checksum_value=checksum(target)
            if checksum_value!=checksum(encrypted):
                raise ValueError("Encrypted copy mismatch")
            # Restore from the actual external ciphertext, not the original plaintext.
            phase = "Decrypt downloaded backup and rehearse isolated migration"
            progress(phase)
            recovered=run(["age","-d","-i",str(identity),str(target)])
            restore.verify(recovered.decode("utf-8"),before,migrations=None if args.backup_only else migration_sql,baseline_migrations=baseline_sql)
            phase = "Reconcile source after restore"
            progress(phase)
            if source_snapshot()!=before:
                raise ValueError("Source changed during restore")
            verify_live_freeze()
            if args.backup_only:
                run(["python3","v4/scripts/fresh-start-cutover-gate.py","--verify-live"])
            if args.private_backup_repo:
                private_backup_repo(args.private_backup_repo)
            phase = "Write verified evidence"
            progress(phase)
            read_target()
            evidence={"database_id":target_db["database_id"],"migration_digest":digest,
                      "pending_migrations":pending,"backup_sha256":checksum_value,
                      "verified_at":datetime.now(timezone.utc).isoformat(),
                      "external_encrypted_copy":True,"isolated_restore_verified":True,
                      "independent_totals_matched":True,"attachment_checksums_matched":True,
                      "isolated_upgrade_rehearsed":True,"schema_contract_verified":True,"rehearsal_candidate_sha":candidate}
            if args.backup_only:
                evidence.pop("migration_digest")
                evidence.pop("rehearsal_candidate_sha")
                evidence["isolated_upgrade_rehearsed"] = False
                evidence["backup_only"] = True
                evidence["backup_candidate_sha"] = candidate
            with (dest/evidence_name).open("x") as f:
                json.dump(evidence,f,indent=2);f.write("\n")
        print("Encrypted backup, external copy checksum, isolated restore and independent reconciliation passed.")
        if args.backup_only:
            print("Backup-only evidence created. Not valid for migration authorization; no deployment required.")
        elif args.ci_ephemeral:
            print("Verified CI evidence created for this approved run; Owner recovery key was not imported.")
        else:
            print("Evidence file created in the selected external directory. Owner must approve and set the environment secret.")
        return 0
    except (OSError,ValueError,KeyError,TypeError,RuntimeError,subprocess.SubprocessError,restore.sqlite3.Error) as exc:
        # Never print exception text, commands, SQL, paths, or subprocess output.
        kind = type(exc).__name__
        detail = ""
        if isinstance(exc, subprocess.CalledProcessError):
            detail = f"; subprocess exit {exc.returncode}"
        print(f"Backup gate failed during: {phase} ({kind}{detail}). No migration attempted.", file=sys.stderr, flush=True)
        return 1
    finally:
        # Do not retain a stale pin if this helper is called again in-process.
        global _pinned_config_digest
        _pinned_config_digest=None
        if ci_key_dir is not None:
            ci_key_dir.cleanup()

if __name__=="__main__":
    sys.exit(main())
