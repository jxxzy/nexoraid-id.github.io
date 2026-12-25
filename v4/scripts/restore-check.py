"""Validate an authorized decrypted SQL export in an isolated temporary database.
Never connects to Cloudflare or restores production. Optional expected JSON
must be produced independently from the authorized source; totals are compared
without logging amounts or row contents.
Usage: age -d -i /secure/identity backup.sql.age | python3 v4/scripts/restore-check.py --expected /secure/summary.json
"""
import argparse
import hashlib
import importlib.util
import json
import pathlib
import re
import sqlite3
import sys
import tempfile

# Required durable schema-15 inventory. Missing baseline tables fail verification.
# Sessions/session_metadata are independently checked during copied-session cleanup;
# rate-limit buckets are transient and excluded from business reconciliation.
NAMES = ("users", "orders", "order_finance", "order_settlements", "order_attachments",
         "web_ticket_outbox", "order_ticket_links", "rental_reservations", "investor_attestations",
         "audit_events", "management_grants", "order_work", "payout_requests",
         "operating_expenses", "support_cases", "payment_claims", "order_reviews",
         "worker_presence", "order_refunds", "catalog_overrides", "suppliers",
         "supplier_movements", "investor_capital", "investor_distributions",
         "notification_reads", "rejected_payment_claims", "order_messages", "order_plans",
         "saved_services", "checkout_groups", "checkout_items", "completed_refunds",
         "cash_opening", "rental_capacity")
TOTALS = {
    "verified_invoice_amount": "SELECT COALESCE(SUM(amount),0) FROM order_finance WHERE state='paid'",
    "settlement_gross": "SELECT COALESCE(SUM(gross),0) FROM order_settlements",
    "worker_share": "SELECT COALESCE(SUM(worker_share),0) FROM order_settlements",
    "owner_share": "SELECT COALESCE(SUM(owner_share),0) FROM order_settlements",
    "cash_movements": "SELECT COALESCE(SUM(delta),0) FROM cash_movements",
}
# Optional migration-era records: pre-upgrade production backups remain valid.
OPTIONAL_TOTALS = {
    "order_mabar_bonuses": ("mabar_bonus_total", "SELECT COALESCE(SUM(amount),0) FROM order_mabar_bonuses"),
    "order_receipts": ("actual_receipts", "SELECT COALESCE(SUM(amount),0) FROM order_receipts"),
    "receipt_refunds": ("actual_receipt_refunds", "SELECT COALESCE(SUM(amount),0) FROM receipt_refunds"),
    "seller_settlements": ("seller_gross", "SELECT COALESCE(SUM(gross),0) FROM seller_settlements"),
    "seller_order_fees": ("seller_fee_total", "SELECT COALESCE(SUM(amount),0) FROM seller_order_fees"),
    "payout_requests": ("paid_payout_total", "SELECT COALESCE(SUM(amount),0) FROM payout_requests WHERE state='paid'"),
    "order_refunds": ("order_refund_total", "SELECT COALESCE(SUM(amount),0) FROM order_refunds"),
    "completed_refunds": ("completed_refund_total", "SELECT COALESCE(SUM(amount),0) FROM completed_refunds"),
    "operating_expenses": ("operating_expense_total", "SELECT COALESCE(SUM(amount),0) FROM operating_expenses"),
    "investor_capital": ("investor_capital_total", "SELECT COALESCE(SUM(amount),0) FROM investor_capital"),
    "investor_distributions": ("investor_principal_return_total", "SELECT COALESCE(SUM(principal_return),0) FROM investor_distributions"),
    "order_cost_basis": ("order_cost_basis", "SELECT COALESCE(SUM(amount),0) FROM order_cost_basis"),
    "investor_noncash_bonuses": ("noncash_bonus_value", "SELECT COALESCE(SUM(value_amount),0) FROM investor_noncash_bonuses"),
}
OPTIONAL_NAMES = ("order_mabar_bonuses", "order_worker_handoffs", "customer_cart_drafts", "checkout_fee_charges", "account_suspensions", "cash_period_closes", "payout_approvals", "order_receipts", "receipt_refunds", "seller_order_fees", "seller_settlements", "order_cost_basis", "investor_post_policies", "investor_noncash_bonuses", "service_policies", "order_policy_snapshots", "ticket_closure_fences", "catalog_product_images", "catalog_inventory", "catalog_product_registry", "rental_on_demand_policy", "rental_on_demand_orders", "download_categories", "download_products", "download_releases", "download_files", "download_mirrors", "download_permissions", "download_events", "download_reports", "download_health_checks", "download_announcements", "download_audit_logs")
# Candidate Seller records are individually reconciled, including revisions,
# attribution, payout decisions and consumption markers. No private rows are
# printed or stored in the public release evidence; only in-process digests.
SELLER_KEYS = {
    "seller_rate_versions": "id", "seller_program_versions": "id",
    "seller_sale_attributions": "order_id", "seller_commission_reviews": "order_id",
    "seller_earning_entries": "order_id", "seller_payout_intents": "id",
    "seller_payout_decisions": "intent_id", "seller_payout_consumed": "order_id",
    "seller_payout_receipts": "intent_id", "seller_payout_transfers": "intent_id",
}
SELLER_TOTALS = {
    "seller_sale_attributions": ("seller_attributed_base", "SELECT COALESCE(SUM(base_amount),0) FROM seller_sale_attributions"),
    "seller_commission_reviews": ("seller_reviewed_commission", "SELECT COALESCE(SUM(commission),0) FROM seller_commission_reviews"),
    "seller_earning_entries": ("seller_earned_commission", "SELECT COALESCE(SUM(amount),0) FROM seller_earning_entries"),
    "seller_payout_intents": ("seller_requested_payout", "SELECT COALESCE(SUM(amount),0) FROM seller_payout_intents"),
    "seller_payout_consumed": ("seller_consumed_payout", "SELECT COALESCE(SUM(amount),0) FROM seller_payout_consumed"),
    "seller_payout_receipts": ("seller_external_payout", "SELECT COALESCE(SUM(amount),0) FROM seller_payout_receipts"),
    "seller_payout_transfers": ("seller_simulated_payout", "SELECT COALESCE(SUM(amount),0) FROM seller_payout_transfers"),
}
def seller_record_digests(query, existing, counts):
    if {"seller_payout_receipts", "seller_payout_transfers"} <= existing:
        raise ValueError("Ambiguous Seller payout mode")
    digests = {}
    for table, key in SELLER_KEYS.items():
        if table not in existing:
            continue
        count = counts[table]
        if type(count) is not int or count < 0:
            raise ValueError("Invalid Seller record count")
        digest = hashlib.sha256()
        # Explicit primary-key order, bounded result pages, identical local and
        # independently queried D1 representation. Detect duplicate keys.
        seen = set()
        for offset in range(0, count, 100):
            rows = query(f'SELECT * FROM "{table}" ORDER BY "{key}" LIMIT 100 OFFSET {offset}')
            if len(rows) != min(100, count-offset):
                raise ValueError("Seller record inventory changed")
            for row in rows:
                if not isinstance(row, dict) or key not in row or any(type(v) not in (int, str) for v in row.values()) or row[key] in seen:
                    raise ValueError("Invalid Seller record")
                seen.add(row[key])
                digest.update(json.dumps(row, sort_keys=True, ensure_ascii=True, separators=(",", ":")).encode("ascii")+b"\n")
        digests[table] = digest.hexdigest()
    return digests

CATALOG_KEYS = {"order_mabar_bonuses": "order_id", "catalog_product_registry": "service_id", "rental_on_demand_policy": "service_id", "rental_on_demand_orders": "order_id"}
def catalog_record_digests(query, existing, counts):
    result = {}
    for table, key in CATALOG_KEYS.items():
        if table not in existing:
            continue
        count = counts[table]
        digest = hashlib.sha256()
        seen = set()
        for offset in range(0, count, 100):
            rows = query(f'SELECT * FROM "{table}" ORDER BY "{key}" LIMIT 100 OFFSET {offset}')
            if len(rows) != min(100, count-offset):
                raise ValueError("Catalog record inventory changed")
            for row in rows:
                if not isinstance(row, dict) or key not in row or row[key] in seen or any(v is not None and type(v) not in (int,str) for v in row.values()):
                    raise ValueError("Invalid catalog record")
                seen.add(row[key])
                digest.update(json.dumps(row, sort_keys=True, ensure_ascii=True, separators=(",", ":")).encode("ascii")+b"\n")
        result[table] = digest.hexdigest()
    return result

# Core immutable transaction records must match individually, not just totals.
# Keep the keys fixed and exclude binary bodies already independently hashed.
CORE_KEYS = {"orders":"id","order_finance":"order_id","order_settlements":"order_id",
             "order_refunds":"order_id","completed_refunds":"id","order_receipts":"id",
             "receipt_refunds":"id","audit_events":"id","order_work":"order_id",
             "order_messages":"id","order_plans":"order_id","order_cost_basis":"order_id"}
def core_record_digests(query, existing, counts):
    result = {}
    for table, key in CORE_KEYS.items():
        if table not in existing:
            continue
        count = counts[table]
        if type(count) is not int or count < 0:
            raise ValueError("Invalid core record count")
        digest = hashlib.sha256()
        seen = set()
        for offset in range(0, count, 50):
            rows = query(f'SELECT * FROM "{table}" ORDER BY "{key}" LIMIT 50 OFFSET {offset}')
            if len(rows) != min(50, count-offset):
                raise ValueError("Core record inventory changed")
            for row in rows:
                if not isinstance(row, dict) or key not in row or row[key] is None or row[key] in seen or any(v is not None and type(v) not in (int,str) for v in row.values()):
                    raise ValueError("Invalid core record")
                seen.add(row[key])
                digest.update(json.dumps(row, sort_keys=True, ensure_ascii=True, separators=(",", ":")).encode("ascii")+b"\n")
        result[table] = digest.hexdigest()
    return result

# Exclude only ephemeral authentication/rate data and provider internals.
TRANSIENT_TABLES = {"sessions", "session_metadata", "api_rate_limits", "d1_migrations", "_cf_KV", "_cf_METADATA"}
def durable_tables(existing):
    tables = sorted(n for n in existing if n not in TRANSIENT_TABLES and not n.lower().startswith("sqlite_"))
    if any(not re.fullmatch(r"[a-zA-Z_][a-zA-Z0-9_]*", n) for n in tables):
        raise ValueError("Unexpected application table identifier")
    return tables

def remaining_record_digests(query, existing, counts):
    """Every otherwise-uncovered durable row; binary bytes have their own digests."""
    covered = set(CORE_KEYS) | set(SELLER_KEYS) | set(CATALOG_KEYS) | {"catalog_product_images", "catalog_inventory"}
    result = {}
    for table in durable_tables(existing):
        if table in covered:
            continue
        count = counts[table]
        if type(count) is not int or count < 0:
            raise ValueError("Invalid durable record count")
        info = query(f'PRAGMA table_info("{table}")')
        columns = [r["name"] for r in info]
        keys = [r["name"] for r in sorted((r for r in info if r["pk"]), key=lambda r:r["pk"])]
        if not columns or any(not re.fullmatch(r"[a-zA-Z_][a-zA-Z0-9_]*", c) for c in columns):
            raise ValueError("Unexpected durable column identifier")
        if table == "order_attachments":
            if "bytes" not in columns:
                raise ValueError("Attachment body unavailable")
            columns.remove("bytes")
        # All columns as a deterministic fallback for tables without a declared PK.
        order = ",".join(f'"{c}"' for c in (keys or columns))
        projection = ",".join(f'"{c}"' for c in columns)
        digest = hashlib.sha256()
        for offset in range(0, count, 50):
            rows = query(f'SELECT {projection} FROM "{table}" ORDER BY {order} LIMIT 50 OFFSET {offset}')
            if len(rows) != min(50, count-offset):
                raise ValueError("Durable record inventory changed")
            for row in rows:
                if not isinstance(row, dict) or set(row) != set(columns) or any(v is not None and type(v) not in (int, str) for v in row.values()):
                    raise ValueError("Invalid durable record")
                digest.update(json.dumps(row, sort_keys=True, ensure_ascii=True, separators=(",", ":")).encode("ascii")+b"\n")
        result[table] = digest.hexdigest()
    return result

def snapshot_plan(existing):
    known = NAMES + tuple(n for n in (*OPTIONAL_NAMES, *SELLER_KEYS) if n in existing)
    return known + tuple(n for n in durable_tables(existing) if n not in known), {
        **TOTALS, **{label: query for table, (label, query) in {**OPTIONAL_TOTALS, **SELLER_TOTALS}.items() if table in existing}
    }
def snapshot(db):
    existing = {r[0] for r in db.execute("SELECT name FROM sqlite_master WHERE type='table'")}
    names, totals = snapshot_plan(existing)
    result = {
        "counts": {name: db.execute(f'SELECT COUNT(*) FROM "{name}"').fetchone()[0] for name in names},
        "totals": {name: db.execute(query).fetchone()[0] for name, query in totals.items()},
        "attachments": {row[0]: hashlib.sha256(row[1]).hexdigest()
                        for row in db.execute("SELECT id,bytes FROM order_attachments ORDER BY id")},
    }
    # Optional candidates remain backward-compatible with schema-28 exports.
    # Compare every public image's identity, MIME, author, timestamp and bytes.
    if "catalog_product_images" in existing:
        result["catalog_images"] = {
            service_id: {"revision": revision, "mime": mime, "actor_id": actor_id,
                         "updated_at": updated_at, "size": len(data),
                         "sha256": hashlib.sha256(data).hexdigest()}
            for service_id, revision, mime, data, actor_id, updated_at in db.execute(
                "SELECT service_id,revision,mime,bytes,actor_id,updated_at FROM catalog_product_images ORDER BY service_id")
        }
    if "catalog_inventory" in existing:
        result["catalog_stock"] = {
            service_id: {"on_hand": on_hand, "reference": reference, "actor_id": actor_id, "updated_at": updated_at}
            for service_id,on_hand,reference,actor_id,updated_at in db.execute(
                "SELECT service_id,on_hand,reference,actor_id,updated_at FROM catalog_inventory ORDER BY service_id")
        }
    if durable_tables(existing):
        def local_query(sql):
            cursor = db.cursor()
            cursor.row_factory = sqlite3.Row
            try:
                return [dict(row) for row in cursor.execute(sql)]
            finally:
                cursor.close()
        result["remaining_record_digests"] = remaining_record_digests(local_query, existing, result["counts"])
        if existing.intersection(CORE_KEYS):
            result["core_record_digests"] = core_record_digests(local_query, existing, result["counts"])
        if existing.intersection(SELLER_KEYS):
            result["seller_record_digests"] = seller_record_digests(local_query, existing, result["counts"])
        if existing.intersection(CATALOG_KEYS):
            result["catalog_record_digests"] = catalog_record_digests(local_query, existing, result["counts"])
    return result

def verify_schema_query(query, migration_sql):
    """Compare live/restored application objects against an independent exact SQL replay."""
    if not isinstance(migration_sql, list) or not migration_sql:
        raise ValueError("Exact schema replay SQL required")
    spec = importlib.util.spec_from_file_location("schema_guard", pathlib.Path(__file__).with_name("schema-guard.py"))
    guard = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(guard)
    db = sqlite3.connect(":memory:")
    try:
        db.execute("PRAGMA foreign_keys=ON")
        for migration in migration_sql:
            db.executescript(migration)
        guard.verify_expected(query, db)
    finally:
        db.close()

def verify_schema_db(db, migration_sql):
    def query(sql):
        cursor=db.cursor()
        cursor.row_factory=sqlite3.Row
        try:
            return [dict(row) for row in cursor.execute(sql)]
        finally:
            cursor.close()
    verify_schema_query(query, migration_sql)

def verify(sql, expected=None, migrations=None, baseline_migrations=None):
    with tempfile.TemporaryDirectory(prefix="nexoraid-restore-") as tmp:
        db = sqlite3.connect(pathlib.Path(tmp) / "restore.sqlite")
        try:
            # Deny ATTACH/DETACH so an export cannot write outside the temporary DB.
            db.set_authorizer(lambda action, *_: sqlite3.SQLITE_DENY
                              if action in (sqlite3.SQLITE_ATTACH, sqlite3.SQLITE_DETACH)
                              else sqlite3.SQLITE_OK)
            db.executescript(sql)
            if db.execute("PRAGMA integrity_check").fetchall() != [("ok",)]:
                raise ValueError("Integrity check failed")
            if db.execute("PRAGMA foreign_key_check").fetchone():
                raise ValueError("Foreign-key check failed")
            if baseline_migrations is not None:
                verify_schema_db(db, baseline_migrations)
            summary = snapshot(db)
            if expected is not None and summary != expected:
                raise ValueError("Source snapshot mismatch")
            db.execute("PRAGMA foreign_keys=ON")
            db.execute("DELETE FROM sessions")
            db.commit()
            if db.execute("SELECT COUNT(*) FROM sessions").fetchone()[0] != 0:
                raise ValueError("Session cleanup failed")
            if db.execute("SELECT COUNT(*) FROM session_metadata").fetchone()[0] != 0:
                raise ValueError("Session metadata cleanup failed")
            if snapshot(db) != summary:
                raise ValueError("Session cleanup changed business records")
            if migrations is not None:
                if expected is None or not migrations:
                    raise ValueError("Upgrade rehearsal requires source snapshot and pending migrations")
                for migration in migrations:
                    db.executescript(migration)
                if db.execute("PRAGMA integrity_check").fetchall() != [("ok",)]:
                    raise ValueError("Upgraded integrity check failed")
                if db.execute("PRAGMA foreign_key_check").fetchone():
                    raise ValueError("Upgraded foreign-key check failed")
                if baseline_migrations is not None:
                    verify_schema_db(db, baseline_migrations + migrations)
                upgraded = snapshot(db)
                if upgraded["attachments"] != summary["attachments"]:
                    raise ValueError("Upgrade changed attachments")
                for section in ("catalog_images", "catalog_stock"):
                    if upgraded.get(section, {}) != summary.get(section, {}):
                        raise ValueError("Upgrade changed candidate catalog records")
                if any(upgraded.get("seller_record_digests", {}).get(k)!=v
                       for k,v in summary.get("seller_record_digests", {}).items()):
                    raise ValueError("Upgrade changed Seller records")
                if any(upgraded.get("catalog_record_digests", {}).get(k)!=v for k,v in summary.get("catalog_record_digests", {}).items()):
                    raise ValueError("Upgrade changed catalog records")
                if any(upgraded.get("core_record_digests", {}).get(k)!=v
                       for k,v in summary.get("core_record_digests", {}).items()):
                    raise ValueError("Upgrade changed core transaction records")
                if any(upgraded.get("remaining_record_digests", {}).get(k)!=v
                       for k,v in summary.get("remaining_record_digests", {}).items()):
                    raise ValueError("Upgrade changed baseline durable records")
                for section in ("counts", "totals"):
                    before, after = summary[section], upgraded[section]
                    if any(k not in after or after[k] != value for k, value in before.items()):
                        raise ValueError("Upgrade changed baseline inventory or totals")
                    if any(after[k] != 0 for k in after.keys() - before.keys()):
                        raise ValueError("Upgrade introduced unexpected business records")
                if db.execute("SELECT COUNT(*) FROM sessions").fetchone()[0] or db.execute("SELECT COUNT(*) FROM session_metadata").fetchone()[0]:
                    raise ValueError("Upgrade recreated copied sessions")
            return summary["counts"]
        finally:
            db.close()

def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--expected", type=pathlib.Path)
    args = parser.parse_args()
    try:
        expected = json.loads(args.expected.read_text()) if args.expected else None
        if args.expected and not isinstance(expected, dict):
            raise ValueError("Invalid source snapshot")
        counts = verify(sys.stdin.read(), expected)
    except (sqlite3.Error, OSError, ValueError):
        # SQLite errors may contain private identifiers/values.
        print("Local restore verification failed; inspect securely.", file=sys.stderr)
        return 1
    for name, count in counts.items():
        print(f"{name}: {count}")
    print("Local restore integrity OK; copied sessions removed.")
    print("Source counts and financial totals matched." if args.expected else
          "Source reconciliation not performed; supply independent expected summary.")
    return 0

if __name__ == "__main__":
    sys.exit(main())
