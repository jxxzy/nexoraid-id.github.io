"""Synthetic nonempty restore regression. No production records or network."""
import importlib.util
from contextlib import closing
import pathlib
import sqlite3
import tempfile
import unittest
from unittest.mock import patch
import json

ROOT = pathlib.Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("restore_check", ROOT / "v4/scripts/restore-check.py")
restore = importlib.util.module_from_spec(spec)
spec.loader.exec_module(restore)

class RestoreTests(unittest.TestCase):
    schema_limit = None
    def setUp(self):
        self.db = sqlite3.connect(":memory:")
        self.db.execute("PRAGMA foreign_keys=ON")
        for path in sorted((ROOT / "v4/migrations").glob("*.sql")):
            if self.schema_limit is None or int(path.name[:4]) <= self.schema_limit:
                self.db.executescript(path.read_text())
        self.db.executescript("""
        INSERT INTO users(id,display_name,role,created_at) VALUES
         ('c','synthetic customer','customer',1),('o','synthetic owner','customer',1),('w','synthetic worker','worker',1);
        INSERT INTO sessions VALUES('fixture-session','c',999999);
        INSERT INTO session_metadata VALUES('fixture-session','fixture-public','fixture',1);
        INSERT INTO orders(id,customer_id,service_id,quantity,catalog_price,estimate,status,assigned_to,created_at,updated_at)
         VALUES('fixture-order','c','gta-heist',1,'Rp100.000',100000,'confirmed','w',1,1);
        INSERT INTO order_finance(order_id,amount,kind,state,quoted_by,quoted_at,paid_by,paid_at,payment_ref)
         VALUES('fixture-order',100000,'joki','paid','o',1,'o',2,'fixture-payment');
        INSERT INTO order_work(order_id,worker_id,evidence,submitted_at) VALUES('fixture-order','w','synthetic evidence only',3);
        UPDATE orders SET status='completed',updated_at=4 WHERE id='fixture-order';
        """)
        self.db.execute("INSERT INTO order_attachments VALUES(?,?,?,?,?,?,?)",
                        ("fixture-attachment","fixture-order","c","payment","image/png",b"synthetic-attachment-bytes",5))
        self.db.commit()
        self.expected = restore.snapshot(self.db)
        self.dump = "\n".join(self.db.iterdump())
    def tearDown(self):
        self.db.close()
    def test_same_count_durable_record_metadata_change_detected(self):
        before=restore.snapshot(self.db)
        self.db.execute("UPDATE users SET display_name='changed fixture'")
        after=restore.snapshot(self.db)
        self.assertEqual(before["counts"],after["counts"])
        self.assertNotEqual(before["remaining_record_digests"]["users"],after["remaining_record_digests"]["users"])
        self.db.execute("CREATE TABLE extra_fixture(a TEXT PRIMARY KEY,b INTEGER)")
        self.db.execute("INSERT INTO extra_fixture VALUES('a',1)")
        one=restore.snapshot(self.db)
        self.db.execute("UPDATE extra_fixture SET b=2")
        two=restore.snapshot(self.db)
        self.assertEqual(one["counts"],two["counts"])
        self.assertNotEqual(one["remaining_record_digests"]["extra_fixture"],two["remaining_record_digests"]["extra_fixture"])

    def test_nonempty_finance_snapshot_and_session_cleanup(self):
        self.assertEqual(self.expected["totals"]["settlement_gross"], 100000)
        self.assertEqual(self.expected["totals"]["worker_share"], 60000)
        self.assertEqual(self.expected["totals"]["owner_share"], 40000)
        self.assertEqual(restore.verify(self.dump,self.expected)["orders"],1)
    def test_required_baseline_catalog_access_and_supplier_inventory(self):
        self.db.execute("INSERT INTO management_grants(user_id,granted_at) VALUES('c',1)")
        self.db.execute("INSERT INTO catalog_overrides(service_id,amount,enabled,actor_id,updated_at) VALUES('fixture-sku',15000,1,'o',1)")
        self.db.execute("INSERT INTO suppliers(id,name,created_at) VALUES('fixture-supplier','Synthetic supplier',1)")
        self.db.commit()
        expected = restore.snapshot(self.db)
        dump = "\n".join(self.db.iterdump())
        counts = restore.verify(dump, expected)
        for name in ("management_grants", "catalog_overrides", "suppliers"):
            self.assertEqual(counts[name], 1)
            changed = {"counts": dict(expected["counts"]), "totals": expected["totals"],
                       "attachments": expected["attachments"]}
            changed["counts"][name] = 0
            with self.assertRaisesRegex(ValueError, "Source snapshot mismatch"):
                restore.verify(dump, changed)
        for name in ("cash_opening", "checkout_groups", "checkout_items", "rental_capacity",
                     "supplier_movements", "investor_capital", "investor_distributions",
                     "audit_events", "order_messages", "order_work"):
            self.assertIn(name, counts)
    def test_source_mismatch(self):
        self.expected["totals"]["verified_invoice_amount"] += 1
        with self.assertRaisesRegex(ValueError,"Source snapshot mismatch"):
            restore.verify(self.dump,self.expected)
    def test_attachment_content_mismatch(self):
        self.expected["attachments"]["fixture-attachment"] = "0" * 64
        with self.assertRaisesRegex(ValueError,"Source snapshot mismatch"):
            restore.verify(self.dump,self.expected)
    def test_snapshot_includes_catalog_checkout_ticket_and_financial_inventory(self):
        counts = self.expected["counts"]
        for name in ("checkout_groups", "checkout_items", "service_policies",
                     "order_policy_snapshots", "ticket_closure_fences", "cash_opening",
                     "payout_requests", "order_refunds", "completed_refunds",
                     "supplier_movements", "operating_expenses", "investor_capital",
                     "investor_distributions"):
            self.assertIn(name, counts)
        self.assertEqual(counts["order_policy_snapshots"], 1)
        for name in ("seller_fee_total", "paid_payout_total", "order_refund_total",
                     "completed_refund_total", "operating_expense_total",
                     "investor_capital_total", "investor_principal_return_total"):
            self.assertIn(name, self.expected["totals"])
        self.expected["counts"]["order_policy_snapshots"] += 1
        with self.assertRaisesRegex(ValueError, "Source snapshot mismatch"):
            restore.verify(self.dump, self.expected)

    def test_optional_inventory_compatible_with_earlier_schema(self):
        names, totals = restore.snapshot_plan(set(restore.NAMES))
        self.assertEqual(names, restore.NAMES)
        self.assertEqual(totals, {**restore.TOTALS, **{
            label: query for table, (label, query) in restore.OPTIONAL_TOTALS.items()
            if table in restore.NAMES}})
        self.assertFalse(set(restore.NAMES) & set(restore.OPTIONAL_NAMES))
        self.assertNotIn("account_suspensions", names)

    def test_mabar_snapshot_count_total_and_digest_detect_tampering(self):
        if self.schema_limit is not None and self.schema_limit < 35:
            self.skipTest("earlier schema")
        self.db.execute("INSERT INTO orders(id,customer_id,service_id,quantity,catalog_price,estimate,created_at,updated_at) VALUES('mabar','c','gta-heist-mabar-10',1,'Rp30.000',30000,3601,3601)")
        self.db.commit()
        expected=restore.snapshot(self.db)
        dump="\n".join(self.db.iterdump())
        self.assertEqual(expected["counts"]["order_mabar_bonuses"],1)
        self.assertEqual(expected["totals"]["mabar_bonus_total"],5000)
        self.assertIn("order_mabar_bonuses",expected["catalog_record_digests"])
        self.assertEqual(restore.verify(dump,expected)["order_mabar_bonuses"],1)
        expected["catalog_record_digests"]["order_mabar_bonuses"]="0"*64
        with self.assertRaisesRegex(ValueError,"Source snapshot mismatch"):
            restore.verify(dump,expected)

    def test_malformed_export(self):
        with self.assertRaises(sqlite3.Error):
            restore.verify("not SQL")
    def test_attach_outside_temp_denied(self):
        with tempfile.TemporaryDirectory() as tmp:
            target=pathlib.Path(tmp)/"outside.sqlite"
            with self.assertRaises(sqlite3.Error):
                restore.verify("ATTACH DATABASE '"+str(target)+"' AS outside;")
            self.assertFalse(target.exists())
class OwnerBackupTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        spec = importlib.util.spec_from_file_location("finance_backup", ROOT / "v4/scripts/finance-backup.py")
        cls.helper = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(cls.helper)

    def test_backup_target_binding_and_config_pin(self):
        from copy import deepcopy
        target={"binding":"DB","database_name":"nexoraid-v4","database_id":"12345678-1234-1234-1234-123456789abc"}
        other={"binding":"OTHER","database_name":"unrelated","database_id":"abcdef12-1234-1234-1234-123456789abc"}
        config={"name":"nexoraid-v4","vars":{"PUBLIC_ORIGIN":"https://nexoraid-v4.nexoraid.workers.dev"},"d1_databases":[other,target]}
        self.assertEqual(self.helper.validate_target(config),target)
        for bindings in ([other],[target,target],[other,{**target,"database_id":"-"*36}],[target,{**other,"database_name":target["database_name"]}],[target,{**other,"database_id":target["database_id"].upper()}]):
            with self.assertRaises(ValueError):
                self.helper.validate_target({**config,"d1_databases":bindings})
        with self.assertRaises(ValueError):
            self.helper.validate_target({**config,"vars":{"PUBLIC_ORIGIN":"https://other.invalid"}})
        with tempfile.TemporaryDirectory() as tmp:
            path=pathlib.Path(tmp)/"wrangler.json"
            path.write_text(json.dumps(config))
            with patch.object(self.helper,"CONFIG",path),patch.object(self.helper,"_pinned_config_digest",None):
                self.assertEqual(self.helper.pin_target(),target)
                self.assertEqual(self.helper.database_name(),target["database_name"])
                changed=deepcopy(config)
                changed["d1_databases"][1]["database_id"]="87654321-1234-1234-1234-123456789abc"
                path.write_text(json.dumps(changed))
                with self.assertRaisesRegex(ValueError,"configuration changed"):
                    self.helper.database_name()

    def test_owner_backup_requires_live_maintenance(self):
        import io
        import json
        from unittest.mock import MagicMock
        def opener(payload, status=200, redirected=False):
            response=MagicMock()
            response.__enter__.return_value=response
            response.status=status
            response.geturl.return_value=("https://other.invalid" if redirected else
                "https://nexoraid-v4.nexoraid.workers.dev/api/health")
            response.read.side_effect=io.BytesIO(json.dumps(payload).encode()).read
            def request_health(request, timeout):
                self.assertEqual(request.get_header("User-agent"), "NEXORAID-Backup/1.0")
                self.assertEqual(request.get_header("Accept"), "application/json")
                self.assertEqual(request.get_header("Cache-control"), "no-cache")
                return response
            return request_health
        ready={"status":"ok","database_ready":True,"maintenance":True}
        self.helper.verify_live_freeze(opener(ready))
        for patch in ({"maintenance":False},{"maintenance":1},{"database_ready":False},{"status":"degraded"}):
            with self.assertRaisesRegex(ValueError,"maintenance must be active"):
                self.helper.verify_live_freeze(opener({**ready,**patch}))
        for probe in (opener(ready,status=503),opener(ready,redirected=True)):
            with self.assertRaisesRegex(ValueError,"health unavailable"):
                self.helper.verify_live_freeze(probe)

    def test_pending_digest_matches_node_gate_byte_for_byte(self):
        import hashlib
        from unittest.mock import patch
        sha="a"*40
        name="0016_installment_ledger.sql"
        baseline=[f"{n:04d}_fixture.sql" for n in range(1,16)]
        sql=b"CREATE TABLE fixture(id TEXT);\n"
        def git(args):
            if args[1]=="rev-parse": return (sha+"\n").encode()
            if args[1]=="ls-tree": return ("\n".join(baseline+[name])+"\n").encode()
            if args[1]=="show": return sql
            raise AssertionError("unexpected command")
        with patch.object(self.helper,"run",side_effect=git):
            self.assertEqual(self.helper.pending_digest("fixture",baseline),
                ([name],hashlib.sha256(name.encode()+b"\0"+sql+b"\0").hexdigest()))
            with self.assertRaisesRegex(ValueError,"Divergent migration"):
                self.helper.pending_digest("fixture",["0015_other.sql"])
            with self.assertRaisesRegex(ValueError,"baseline not applied"):
                self.helper.pending_digest("fixture",baseline[:-1])
            with self.assertRaisesRegex(ValueError,"Divergent migration"):
                self.helper.pending_digest("fixture",baseline[:-2]+[baseline[-1]])
        for suffix in [["0017_gap.sql"],["0016_one.sql","0016_two.sql"]]:
            def invalid_git(args):
                if args[1]=="rev-parse": return (sha+"\n").encode()
                if args[1]=="ls-tree": return ("\n".join(baseline+suffix)+"\n").encode()
                raise AssertionError("must reject before digest")
            with patch.object(self.helper,"run",side_effect=invalid_git):
                with self.assertRaisesRegex(ValueError,"gap or duplicate"):
                    self.helper.pending_digest("fixture",baseline)

    def test_source_attachment_hash_is_independent_and_chunked(self):
        import hashlib
        from unittest.mock import patch
        data=b"a"*65536+b"z"*20
        def scalar(sql):
            if sql.startswith("SELECT length(bytes)"): return len(data)
            return 1 if "order_attachments" in sql else 0
        def query(sql):
            if sql.startswith("SELECT name FROM sqlite_master"): return [{"name":"order_receipts"}]
            if sql.startswith("SELECT id"): return [{"id":"fixture"}]
            if "substr(bytes,1,65536)" in sql: return [{"data":data[:65536].hex()}]
            if "substr(bytes,65537,65536)" in sql: return [{"data":data[65536:].hex()}]
            raise AssertionError("unexpected query")
        with patch.object(self.helper,"scalar",side_effect=scalar), patch.object(self.helper,"query",side_effect=query):
            self.assertEqual(self.helper.source_snapshot()["attachments"],{"fixture":hashlib.sha256(data).hexdigest()})
        with patch.object(self.helper,"scalar",side_effect=scalar), patch.object(self.helper,"query",return_value=[]):
            with self.assertRaisesRegex(ValueError,"Attachment inventory"):
                self.helper.source_snapshot()

    def test_candidate_catalog_source_and_restore_detect_byte_and_metadata_drift(self):
        fixture=RestoreTests("test_nonempty_finance_snapshot_and_session_cleanup")
        fixture.setUp()
        self.addCleanup(fixture.tearDown)
        db=fixture.db
        db.row_factory=sqlite3.Row
        self.assertEqual(db.execute("SELECT COUNT(*) FROM catalog_product_images").fetchone()[0],0)
        self.assertEqual(db.execute("SELECT COUNT(*) FROM catalog_inventory").fetchone()[0],0)
        data=b"x"*65536+b"y"*20
        db.execute("INSERT INTO catalog_product_images VALUES(?,?,'image/png',?,'o',1)",
                   ("fixture-sku","00000000-0000-4000-8000-000000000001",data))
        db.execute("INSERT INTO catalog_inventory VALUES('fixture-sku',5,'Synthetic stock','o',1)")
        db.commit()
        with patch.object(self.helper,"query",side_effect=lambda q:[dict(r) for r in db.execute(q)]), \
             patch.object(self.helper,"scalar",side_effect=lambda q:db.execute(q).fetchone()[0]):
            source=self.helper.source_snapshot()
        self.assertEqual(source,restore.snapshot(db))
        self.assertEqual(source["counts"]["catalog_product_images"],1)
        self.assertEqual(source["catalog_stock"]["fixture-sku"]["on_hand"],5)
        dump="\n".join(db.iterdump())
        self.assertEqual(restore.verify(dump,source)["catalog_product_images"],1)
        for mutation in ("UPDATE catalog_product_images SET bytes=zeroblob(length(bytes))",
                         "UPDATE catalog_product_images SET revision='00000000-0000-4000-8000-000000000002'",
                         "UPDATE catalog_inventory SET on_hand=6"):
            db.execute("SAVEPOINT drift")
            db.execute(mutation)
            with self.assertRaisesRegex(ValueError,"Source snapshot mismatch"):
                restore.verify("\n".join(db.iterdump()),source)
            db.execute("ROLLBACK TO drift")
            db.execute("RELEASE drift")
        with self.assertRaisesRegex(ValueError,"Upgrade changed candidate catalog records"):
            restore.verify(dump,source,migrations=["UPDATE catalog_inventory SET on_hand=6;"])

    def test_seller_record_digests_detect_same_count_and_total_changes(self):
        fixture=RestoreTests("test_nonempty_finance_snapshot_and_session_cleanup")
        fixture.setUp()
        self.addCleanup(fixture.tearDown)
        db=fixture.db
        db.row_factory=sqlite3.Row
        # The full fixture now includes the official schema 29 manual payout ledger.
        db.execute("INSERT INTO seller_rate_versions(service_id,rate_bps,actor_id,reference,created_at) VALUES('optiwindows',500,'o','fixture rate',10)")
        db.execute("INSERT INTO seller_program_versions(user_id,active,actor_id,reference,created_at) VALUES('w',1,'o','fixture program',10)")
        db.commit()
        with patch.object(self.helper,"query",side_effect=lambda q:[dict(r) for r in db.execute(q)]), \
             patch.object(self.helper,"scalar",side_effect=lambda q:db.execute(q).fetchone()[0]):
            source=self.helper.source_snapshot()
        self.assertEqual(source,restore.snapshot(db))
        self.assertEqual(len(source["seller_record_digests"]),9)
        self.assertEqual(source["counts"]["seller_rate_versions"],1)
        self.assertEqual(source["totals"]["seller_external_payout"],0)
        dump="\n".join(db.iterdump())
        self.assertEqual(restore.verify(dump,source)["seller_program_versions"],1)
        # Change a revision reference without changing row count or any amount.
        db.execute("DROP TRIGGER seller_rate_no_update")
        db.execute("UPDATE seller_rate_versions SET reference='altered fixture rate'")
        with self.assertRaisesRegex(ValueError,"Source snapshot mismatch"):
            restore.verify("\n".join(db.iterdump()),source)
        with self.assertRaisesRegex(ValueError,"Upgrade changed Seller records"):
            restore.verify(dump,source,migrations=["DROP TRIGGER seller_rate_no_update; UPDATE seller_rate_versions SET reference='altered fixture rate';"])
        with self.assertRaisesRegex(ValueError,"Ambiguous Seller payout mode"):
            restore.seller_record_digests(lambda q:[],{"seller_payout_receipts","seller_payout_transfers"},{})




class RecoveryDrill(unittest.TestCase):
    def test_production_style_rehearsal_requires_unchanged_baseline(self):
        fixture = RestoreTests("test_nonempty_finance_snapshot_and_session_cleanup")
        fixture.schema_limit = 15
        fixture.setUp()
        self.addCleanup(fixture.tearDown)
        dump = "\n".join(fixture.db.iterdump())
        expected = fixture.expected
        migrations = [p.read_text() for p in sorted((ROOT / "v4/migrations").glob("*.sql"))
                      if int(p.name[:4]) > 15]
        self.assertEqual(restore.verify(dump, expected, migrations=migrations)["orders"], 1)
        with self.assertRaisesRegex(ValueError, "requires source snapshot"):
            restore.verify(dump, migrations=migrations)
        with self.assertRaisesRegex(ValueError, "requires source snapshot"):
            restore.verify(dump, expected, migrations=[])
        with self.assertRaisesRegex(ValueError, "Upgrade changed baseline"):
            restore.verify(dump, expected, migrations=migrations+[
                "INSERT INTO users(id,display_name,created_at) VALUES('unexpected','fixture',6);"])
        self.assertEqual(restore.snapshot(fixture.db), expected)
        self.assertEqual(fixture.db.execute("SELECT COUNT(*) FROM sessions").fetchone()[0], 1)

    def test_pre_upgrade_backup_recovers_populated_baseline_without_touching_source(self):
        # All three databases are local synthetic fixtures, never Cloudflare D1.
        fixture = RestoreTests("test_nonempty_finance_snapshot_and_session_cleanup")
        fixture.schema_limit = 15
        fixture.setUp()
        self.addCleanup(fixture.tearDown)
        source = fixture.db
        original = fixture.expected
        with tempfile.TemporaryDirectory(prefix="nexoraid-recovery-drill-") as tmp:
            root = pathlib.Path(tmp)
            backup_path = root / "before-upgrade.sqlite"
            with closing(sqlite3.connect(backup_path)) as backup:
                source.backup(backup)
            with closing(sqlite3.connect(root / "candidate.sqlite")) as candidate:
                with closing(sqlite3.connect(backup_path)) as backup:
                    backup.backup(candidate)
                candidate.execute("PRAGMA foreign_keys=ON")
                migrations = [p for p in sorted((ROOT / "v4/migrations").glob("*.sql"))
                              if int(p.name[:4]) > 15]
                self.assertTrue(migrations, "Candidate must include an upgrade")
                for path in migrations:
                    candidate.executescript(path.read_text())
                upgraded = restore.snapshot(candidate)
                self.assertEqual(set(upgraded), set(original) | {"seller_record_digests","catalog_images","catalog_stock","catalog_record_digests"})
                self.assertEqual(upgraded["catalog_images"],{})
                self.assertEqual(upgraded["catalog_stock"],{})
                self.assertEqual(set(upgraded["catalog_record_digests"]),set(restore.CATALOG_KEYS))
                self.assertEqual(set(upgraded["seller_record_digests"]), set(restore.SELLER_KEYS)-{"seller_payout_transfers"})
                self.assertEqual(upgraded["attachments"], original["attachments"])
                for section in ("counts", "totals"):
                    self.assertEqual({name: upgraded[section][name] for name in original[section]}, original[section])
                    # Newly introduced tables and totals must not fabricate historical activity.
                    for name in upgraded[section].keys() - original[section].keys():
                        self.assertEqual(upgraded[section][name], 0, name)
                self.assertIn("order_receipts", upgraded["counts"])
                self.assertIn("cash_period_closes", upgraded["counts"])
                self.assertIn("seller_settlements", upgraded["counts"])
                self.assertEqual(restore.verify("\n".join(candidate.iterdump()), upgraded)["orders"], 1)
                self.assertEqual(candidate.execute("PRAGMA foreign_key_check").fetchall(), [])
                # Simulate failed release validation following a business write
                # in the disposable candidate. The pre-upgrade copy is untouched.
                candidate.execute("INSERT INTO users(id,display_name,created_at) VALUES('failed-release-user','fixture',6)")
                candidate.commit()
                self.assertEqual(restore.snapshot(candidate)['counts']['users'], upgraded['counts']['users'] + 1)
                candidate_dump = "\n".join(candidate.iterdump())
                with self.assertRaisesRegex(ValueError, "Source snapshot mismatch"):
                    restore.verify(candidate_dump, upgraded)
            with closing(sqlite3.connect(root / "recovered.sqlite")) as recovered:
                with closing(sqlite3.connect(backup_path)) as backup:
                    backup.backup(recovered)
                self.assertEqual(recovered.execute("PRAGMA integrity_check").fetchall(), [("ok",)])
                self.assertEqual(recovered.execute("PRAGMA foreign_key_check").fetchall(), [])
                self.assertEqual(restore.snapshot(recovered), original)
                self.assertEqual(restore.verify("\n".join(recovered.iterdump()), original)["orders"], 1)
                self.assertEqual(recovered.execute("SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name='service_policies'").fetchone()[0],0)
            self.assertEqual(restore.snapshot(source), original)
            self.assertEqual(source.execute("SELECT COUNT(*) FROM sessions").fetchone()[0],1)

class PrivateBackupTests(unittest.TestCase):
    def setUp(self):
        spec = importlib.util.spec_from_file_location("finance_backup", ROOT / "v4/scripts/finance-backup.py")
        self.backup = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(self.backup)

    def test_reject_public_internal_foreign_or_wrong_repo(self):
        repo = "owner/nexoraid-private-backup"
        for visibility in ("PUBLIC", "INTERNAL"):
            with patch.object(self.backup, "run", side_effect=[
                b"owner", json.dumps({"nameWithOwner": repo, "visibility": visibility,
                    "isPrivate": visibility != "PUBLIC"}).encode()]):
                with self.assertRaises(ValueError):
                    self.backup.private_backup_repo(repo)
        with patch.object(self.backup, "run", return_value=b"other"):
            with self.assertRaises(ValueError):
                self.backup.private_backup_repo(repo)
        with patch.object(self.backup, "run") as run:
            with self.assertRaises(ValueError):
                self.backup.private_backup_repo("owner/website")
            run.assert_not_called()

    def test_private_repo_exact_owner(self):
        repo = "owner/nexoraid-private-backup"
        with patch.object(self.backup, "run", side_effect=[
            b"owner", json.dumps({"nameWithOwner": repo, "visibility": "PRIVATE",
                                  "isPrivate": True}).encode()]):
            self.assertEqual(self.backup.private_backup_repo(repo), repo)

    def test_roundtrip_restores_from_download_not_upload(self):
        repo = "owner/nexoraid-private-backup"
        with tempfile.TemporaryDirectory() as tmp:
            work = pathlib.Path(tmp)
            encrypted = work / "backup.sql.age"
            encrypted.write_bytes(b"synthetic-ciphertext")
            calls = []
            def gh(args):
                calls.append(args)
                if args[:3] == ["gh", "release", "download"]:
                    target = pathlib.Path(args[args.index("--dir") + 1])
                    (target / args[args.index("--pattern") + 1]).write_bytes(b"independent-download")
                return b""
            with patch.object(self.backup, "private_backup_repo", return_value=repo) as verify:
                with patch.object(self.backup, "run", side_effect=gh):
                    original, downloaded = self.backup.private_release_roundtrip(repo, encrypted, work, "20261201T000000Z")
            self.assertEqual(verify.call_count, 3)
            self.assertEqual(original.read_bytes(), b"synthetic-ciphertext")
            self.assertEqual(downloaded.read_bytes(), b"independent-download")
            self.assertNotEqual(original, downloaded)
            self.assertEqual(calls[0][:3], ["gh", "release", "create"])
            self.assertEqual(calls[1][:3], ["gh", "release", "download"])
            self.assertIn(str(original), calls[0])

class ProtectedCIBackupTests(unittest.TestCase):
    def test_automatic_backup_is_explicit_and_fails_closed(self):
        spec = importlib.util.spec_from_file_location("finance_backup", ROOT / "v4/scripts/finance-backup.py")
        helper = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(helper)
        sha = "a"*40
        recipient = "age1"+"q"*58
        repo = "jxxzy/nexoraid-private-backup"
        env = {"GITHUB_ACTIONS":"true","CI":"true","RUNNER_ENVIRONMENT":"github-hosted","GITHUB_REPOSITORY":"NEXORAID-ID/nexoraid-id.github.io","GITHUB_REPOSITORY_ID":"1385964125","GITHUB_REF":"refs/heads/main","GITHUB_EVENT_NAME":"workflow_dispatch","GITHUB_WORKFLOW_REF":"NEXORAID-ID/nexoraid-id.github.io/.github/workflows/cloudflare-v4.yml@refs/heads/main","NEXORAID_AUTO_BACKUP_APPROVED":"true","NEXORAID_WRITERS_FROZEN":"true","GITHUB_SHA":sha}
        self.assertTrue(helper.approved_ci_mode(env,sha,recipient,repo))
        for key in env:
            with self.subTest(key=key):
                self.assertFalse(helper.approved_ci_mode({**env,key:""},sha,recipient,repo))
        for wrong in ["", "age-secret-key-1", "age1"+"q"*57]:
            self.assertFalse(helper.approved_ci_mode(env,sha,wrong,repo))
        self.assertFalse(helper.approved_ci_mode(env,"b"*40,recipient,repo))
        self.assertFalse(helper.approved_ci_mode(env,sha,recipient,"other/nexoraid-private-backup"))

    def test_backup_run_supports_configurable_timeout(self):
        spec = importlib.util.spec_from_file_location("finance_backup", ROOT / "v4/scripts/finance-backup.py")
        helper = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(helper)
        captured = []
        class FakeResult:
            stdout = b"ok"
        def fake_run(args, **kwargs):
            captured.append(kwargs.get("timeout"))
            return FakeResult()
        with patch.object(helper.subprocess, "run", side_effect=fake_run):
            with patch.dict(helper.os.environ, {}, clear=False):
                helper.os.environ.pop("NEXORAID_BACKUP_TIMEOUT", None)
                helper.run(["echo"])
                helper.run(["echo"], timeout=900)
            with patch.dict(helper.os.environ, {"NEXORAID_BACKUP_TIMEOUT": "600"}):
                helper.run(["echo"])
            with patch.dict(helper.os.environ, {"NEXORAID_BACKUP_TIMEOUT": "5"}):
                helper.run(["echo"])
        self.assertEqual(captured, [300, 900, 600, 300])

if __name__ == "__main__":
    unittest.main()

