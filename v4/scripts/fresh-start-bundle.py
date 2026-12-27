"""Offline encrypted configuration-only bundle. No provider or production writes."""
import argparse
import contextlib
import hashlib
import importlib.util
import time
import json
import os
import pathlib
import sqlite3
import subprocess
import sys

ROOT = pathlib.Path(__file__).resolve().parents[1]
spec=importlib.util.spec_from_file_location("archive",ROOT/"scripts/fresh-start-archive.py")
archive=importlib.util.module_from_spec(spec)
spec.loader.exec_module(archive)
CONFIG = ("users", "management_grants", "account_suspensions", "catalog_overrides", "service_policies", "rental_capacity", "suppliers", "saved_services")
TRANSIENT = {"sessions", "session_metadata", "worker_presence", "api_rate_limits", "notification_reads", "customer_cart_drafts"}
ORDERS = {"order_mabar_bonuses", "orders", "order_finance", "order_work", "order_settlements", "support_cases", "payment_claims", "order_reviews", "order_refunds", "order_ticket_links", "rejected_payment_claims", "order_attachments", "order_messages", "order_plans", "checkout_groups", "checkout_items", "checkout_fee_charges", "completed_refunds", "web_ticket_outbox", "rental_reservations", "order_policy_snapshots", "order_receipts", "receipt_refunds", "ticket_closure_fences", "seller_order_fees", "seller_settlements", "order_cost_basis", "order_worker_handoffs"}
REVIEW = {"audit_events", "payout_requests", "operating_expenses", "supplier_movements", "investor_capital", "investor_distributions", "cash_opening", "investor_attestations", "cash_period_closes", "payout_approvals", "investor_post_policies", "investor_noncash_bonuses"}

# Seller configuration and financial rows must not be silently discarded by a reset.
SELLER_REVIEW = set(["seller_rate_versions","seller_program_versions","seller_sale_attributions","seller_commission_reviews","seller_earning_entries","seller_payout_intents","seller_payout_decisions","seller_payout_consumed","seller_payout_receipts"])
CATALOG_REVIEW = {"catalog_product_registry", "catalog_inventory", "catalog_product_images", "rental_on_demand_policy", "rental_on_demand_orders"}
DOWNLOAD_REVIEW = {"download_categories", "download_products", "download_releases", "download_files", "download_mirrors", "download_permissions", "download_events", "download_reports", "download_health_checks", "download_announcements", "download_audit_logs"}
REVIEW |= SELLER_REVIEW | CATALOG_REVIEW | DOWNLOAD_REVIEW
SELLER_MIGRATION = "0029_seller_finance.sql"

def missing_tables(history):
    introduced = [("0025_direct_checkout.sql", {"checkout_fee_charges"}), ("0026_customer_cart_drafts.sql", {"customer_cart_drafts"}), ("0027_worker_handoffs.sql", {"order_worker_handoffs"}), (SELLER_MIGRATION, SELLER_REVIEW), ("0030_owner_catalog_operations.sql", CATALOG_REVIEW), ("0035_mabar_worker_bonus.sql", {"order_mabar_bonuses"}), ("0038_download_center.sql", DOWNLOAD_REVIEW)]
    return set().union(*(t for n,t in introduced if n not in history))

def tables(db):
    return {r[0] for r in db.execute("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'")} - {"d1_migrations", "_cf_KV", "_cf_METADATA"}

def checked(db):
    if db.execute("PRAGMA integrity_check").fetchall() != [("ok",)] or db.execute("PRAGMA foreign_key_check").fetchone():
        raise ValueError("Integrity or foreign keys failed")

def fixture(max_version=None):
    db = sqlite3.connect(":memory:")
    db.execute("PRAGMA foreign_keys=ON")
    for path in sorted((ROOT / "migrations").glob("*.sql")):
        if max_version is None or int(path.name[:4]) <= max_version:
            db.executescript(path.read_text())
    return db

def count(db, name):
    return db.execute(f'SELECT COUNT(*) FROM "{name}"').fetchone()[0]

def rows(db, name):
    return db.execute(f'SELECT * FROM "{name}" ORDER BY rowid').fetchall()

def config_bundle(source_sql, *, confirm_trial, discard_trial_audit, archive_approval=None, opening_actor=None, now=None):
    real=archive_approval is not None
    if bool(confirm_trial)==real:
        raise ValueError("Choose explicit trial OR reconciled real archive")
    if real:
        amount,reference=archive.approval(archive_approval)
        at=int(time.time()) if now is None else now
        if not isinstance(opening_actor,str) or type(at) is not int or at<0:
            raise ValueError("Opening actor and time required")
    with contextlib.closing(sqlite3.connect(":memory:")) as source, contextlib.closing(fixture()) as target:
        source.set_authorizer(lambda action, *_: sqlite3.SQLITE_DENY if action in (sqlite3.SQLITE_ATTACH, sqlite3.SQLITE_DETACH) else sqlite3.SQLITE_OK)
        source.executescript(source_sql)
        checked(source)
        expected = set(CONFIG) | TRANSIENT | ORDERS | REVIEW
        found = tables(source)
        base37 = expected - DOWNLOAD_REVIEW
        base34 = base37 - {"order_mabar_bonuses"}
        base29 = base34 - CATALOG_REVIEW
        base = base29 - SELLER_REVIEW
        if tables(target) != expected or found not in (expected, base37, base34, base29, base, base - {"order_worker_handoffs"}, base - {"order_worker_handoffs", "customer_cart_drafts"}, base - {"order_worker_handoffs", "customer_cart_drafts", "checkout_fee_charges"}):
            raise ValueError("Unclassified schema")
        if any(count(source,t) for t in SELLER_REVIEW & found):
            raise ValueError("Seller records require separate preservation and reconciliation")
        if any(count(source,t) for t in CATALOG_REVIEW & found):
            raise ValueError("Catalog and rental records require separate preservation and reconciliation")
        stale=archive_approval.get("stale_status") if real else None
        if stale is None and source.execute("SELECT COUNT(*) FROM orders WHERE status NOT IN ('completed','cancelled')").fetchone()[0]:
            raise ValueError("Active orders require resolution")
        source.row_factory=sqlite3.Row
        # Trial classification cannot discard active ticket side effects either.
        archive.require_quiescent(lambda q:[dict(r) for r in source.execute(q)],now)
        if real:
            archive.require_ready(lambda q:[dict(r) for r in source.execute(q)],at,stale_status=stale)
        source.row_factory=None
        if not real:
            if any(count(source, t) for t in (REVIEW & found) - {"audit_events"}):
                raise ValueError("Nonempty financial review tables require separate migration")
            if count(source, "audit_events") and not discard_trial_audit:
                raise ValueError("Audit classification required")
        before = {t:count(source,t) for t in found}
        statements = []
        for table in CONFIG:
            cols = [r[1] for r in target.execute(f'PRAGMA table_info("{table}")')]
            if cols != [r[1] for r in source.execute(f'PRAGMA table_info("{table}")')]:
                raise ValueError("Configuration column mismatch")
            names = ",".join('"'+n+'"' for n in cols)
            quoted = ",".join('quote("'+n+'")' for n in cols)
            for values in source.execute(f'SELECT {quoted} FROM "{table}" ORDER BY rowid'):
                statements.append(f'INSERT INTO "{table}" ({names}) VALUES ({",".join(values)});')
        if real:
            # Owner declares actual available business cash, not inferred receipts.
            quoted=source.execute("SELECT quote(?),quote(?)",(reference,opening_actor)).fetchone()
            statements.append(f"INSERT INTO cash_opening VALUES(1,{amount},{at},{quoted[0]},{quoted[1]},{at});")
        sql = "\n".join(statements) + "\n"
        target.executescript(sql)
        checked(target)
        for table in CONFIG:
            if rows(target,table)!=rows(source,table):
                raise ValueError("Configuration replay mismatch")
        if any(count(target,t) for t in (TRANSIENT | ORDERS | REVIEW)-({"cash_opening"} if real else set())) or (real and count(target,"cash_opening")!=1):
            raise ValueError("Unexpected operational rows")
        if {t:count(source,t) for t in found}!=before:
            raise ValueError("Source changed")
        return sql, {"configuration":{t:before[t] for t in CONFIG},"excluded_orders":before["orders"],"excluded_audit_events":before["audit_events"],"undelivered_trial_outbox":source.execute("SELECT COUNT(*) FROM web_ticket_outbox WHERE delivered_at IS NULL").fetchone()[0],"local_rehearsal":True,"production_changed":False}

def main():
    p=argparse.ArgumentParser()
    for name in ("backup","evidence","identity","output"):
        p.add_argument("--"+name,type=pathlib.Path,required=True)
    p.add_argument("--confirm-all-orders-trial",action="store_true")
    p.add_argument("--confirm-audit-trial",action="store_true")
    a=p.parse_args()
    try:
        evidence=json.loads(a.evidence.read_text())
        if evidence.get("external_encrypted_copy") is not True or evidence.get("isolated_restore_verified") is not True or hashlib.sha256(a.backup.read_bytes()).hexdigest()!=evidence.get("backup_sha256"):
            raise ValueError("Verified backup checksum required")
        if a.output.suffix!=".age" or a.output.exists():
            raise ValueError("New encrypted output required")
        source=subprocess.run(["age","-d","-i",str(a.identity),str(a.backup)],check=True,capture_output=True).stdout.decode()
        sql,report=config_bundle(source,confirm_trial=a.confirm_all_orders_trial,discard_trial_audit=a.confirm_audit_trial)
        recipient=subprocess.run(["age-keygen","-y",str(a.identity)],check=True,capture_output=True,text=True).stdout.strip()
        encrypted=subprocess.run(["age","-r",recipient],input=sql.encode(),check=True,capture_output=True).stdout
        with os.fdopen(os.open(a.output,os.O_WRONLY|os.O_CREAT|os.O_EXCL,0o600),"wb") as f:
            f.write(encrypted)
        print(json.dumps(report))
    except (OSError,ValueError,TypeError,AttributeError,sqlite3.Error,subprocess.SubprocessError):
        print("Fresh Start bundle blocked; no production changes. Inspect privately.",file=sys.stderr)
        return 1
    return 0

if __name__=="__main__":
    sys.exit(main())
