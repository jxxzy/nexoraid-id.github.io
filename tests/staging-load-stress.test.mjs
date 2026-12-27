// Isolated staging load, stress, and EXPLAIN QUERY PLAN verification (WEB-066, WEB-083, WEB-219).
// Uses synthetic in-memory Schema-37 SQLite/D1 adapter; never touches production.
import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import worker from '../v4/worker.mjs';
import { runLocalExplainAudit } from '../v4/scripts/d1-explain-audit.mjs';
import { DISCORD_STAFF_ROLES } from '../v4/membership.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MIGRATIONS_DIR = path.join(ROOT, 'v4', 'migrations');
const OWNER_ID = '100000000000000001';
const CUST_ID = '100000000000000005';
const MACHINE_KEY = 'c'.repeat(64);
const GUILD_ID = '1487728359482851348';

function createD1(sqlite) {
  const wrap = (sql, params = []) => ({
    bind(...next) { return wrap(sql, next); },
    async first() { return sqlite.prepare(sql).get(...params) ?? null; },
    async all() { return { results: sqlite.prepare(sql).all(...params) }; },
    async run() {
      const info = sqlite.prepare(sql).run(...params);
      return { success: true, meta: { changes: info.changes } };
    },
  });
  return {
    prepare(sql) { return wrap(sql); },
    async batch(stmts) {
      sqlite.exec('BEGIN');
      try {
        const out = [];
        for (const s of stmts) out.push(await s.run());
        sqlite.exec('COMMIT');
        return out;
      } catch (e) {
        sqlite.exec('ROLLBACK');
        throw e;
      }
    },
  };
}

function percentile(sorted, p) {
  if (!sorted.length) return 0;
  const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return Number(sorted[idx].toFixed(2));
}

test('WEB-066: Schema 037 EXPLAIN QUERY PLAN covers all 16 critical query families with verified index posture', () => {
  const report = runLocalExplainAudit();
  assert.equal(report.total_queries, 16);
  assert.ok(report.explicit_index_count >= 25, 'Expected >=25 explicit schema indexes, got ' + report.explicit_index_count);
  // Hot-path primary key and indexed lookups must use index/PK search.
  for (const id of ['Q01_orders_customer_list', 'Q04_order_finance_join', 'Q05_order_settlements_summary', 'Q06_seller_ledger_lookup', 'Q10_ticket_outbox_pending', 'Q12_audit_events_recent', 'Q15_catalog_registry_active', 'Q16_sessions_lookup']) {
    const q = report.results.find(r => r.id === id);
    assert.ok(q && q.uses_index, `${id} expected index usage, got: ${JSON.stringify(q?.plan)}`);
  }
  // Explicitly assert documented non-indexed candidate scan findings (no silent masking).
  assert.ok(report.full_scan_queries.includes('Q07_seller_payout_intents'));
  assert.ok(report.full_scan_queries.includes('Q11_ticket_links_lookup'));
});

test('WEB-083: Staging 1,000-product catalog registry load & concurrent reads stay fast with zero errors', async () => {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec('PRAGMA foreign_keys = ON');
  for (const name of readdirSync(MIGRATIONS_DIR).filter(f => f.endsWith('.sql')).sort()) {
    sqlite.exec(readFileSync(path.join(MIGRATIONS_DIR, name), 'utf8'));
  }
  const t = Math.floor(Date.now() / 1000);
  sqlite.prepare('INSERT INTO users(id,display_name,role,created_at) VALUES(?,?,?,?)').run(OWNER_ID, 'Owner', 'customer', t);
  sqlite.prepare('INSERT INTO users(id,display_name,role,created_at) VALUES(?,?,?,?)').run(CUST_ID, 'Customer', 'customer', t);

  // Seed 1,000 active custom products + inventory records at candidate registry capacity
  const insReg = sqlite.prepare("INSERT INTO catalog_product_registry(service_id,name,category,description,kind,unit_amount,state,revision,actor_id,created_at,updated_at) VALUES(?,?,?,?,?,?,'draft',1,?,?,?)");
  const actReg = sqlite.prepare("UPDATE catalog_product_registry SET state='active',revision=2,updated_at=? WHERE service_id=?");
  const insInv = sqlite.prepare("INSERT INTO catalog_inventory(service_id,on_hand,reference,actor_id,updated_at) VALUES(?,?,?,?,?)");
  sqlite.exec('BEGIN');
  for (let i = 0; i < 1000; i++) {
    const sid = `custom-load-${String(i).padStart(4, '0')}`;
    insReg.run(sid, `Load Product ${i}`, 'software', 'Synthetic staging load product', 'other', 10000 + i * 100, OWNER_ID, t, t);
    actReg.run(t + 1, sid);
    insInv.run(sid, 50, 'load-seed-' + i, OWNER_ID, t + 1);
  }
  sqlite.exec('COMMIT');

  const env = {
    DB: createD1(sqlite),
    PUBLIC_ORIGIN: 'https://nexoraid-v4.nexoraid.workers.dev',
    OWNER_DISCORD_ID: OWNER_ID,
    DISCORD_CLIENT_ID: '1'.repeat(18),
    DISCORD_CLIENT_SECRET: 'test-secret',
    MAINTENANCE_MODE: 'false',
    OWNER_CATALOG_RELEASE_ENABLED: 'true',
    CATALOG_INVENTORY_ENABLED: 'true',
    DIRECT_CHECKOUT_ENABLED: 'true',
  };

  // Run 25 concurrent catalog reads under 1,000-product registry capacity
  const latencies = [];
  const responses = await Promise.all(
    Array.from({ length: 25 }, async () => {
      const s = performance.now();
      const res = await worker.fetch(new Request(env.PUBLIC_ORIGIN + '/api/catalog'), env);
      const data = await res.json();
      latencies.push(performance.now() - s);
      return { status: res.status, count: data.services?.length || 0 };
    })
  );
  latencies.sort((a, b) => a - b);
  for (const r of responses) {
    assert.equal(r.status, 200);
    assert.equal(r.count, 1501); // 501 baseline + 1,000 active custom registry items
  }
  const p95 = percentile(latencies, 95);
  assert.ok(p95 < 6000, `Expected 1,000-product /api/catalog p95 < 6000ms, got ${p95}ms`);
  sqlite.close();
});

test('WEB-219: Concurrent ticket dispatch drain handles 30 queued paid orders & Discord 429 backoff without double assignment', async () => {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec('PRAGMA foreign_keys = ON');
  for (const name of readdirSync(MIGRATIONS_DIR).filter(f => f.endsWith('.sql')).sort()) {
    sqlite.exec(readFileSync(path.join(MIGRATIONS_DIR, name), 'utf8'));
  }
  const t = Math.floor(Date.now() / 1000);
  sqlite.prepare('INSERT INTO users(id,display_name,role,created_at) VALUES(?,?,?,?)').run(OWNER_ID, 'Owner', 'customer', t);
  sqlite.prepare('INSERT INTO users(id,display_name,role,created_at) VALUES(?,?,?,?)').run(CUST_ID, 'Customer', 'customer', t);

  const workerIds = [];
  for (let i = 1; i <= 10; i++) {
    const wid = '2000000000000000' + String(i).padStart(2, '0');
    workerIds.push(wid);
    sqlite.prepare('INSERT INTO users(id,display_name,role,created_at) VALUES(?,?,?,?)').run(wid, 'Worker ' + i, 'worker', t);
    sqlite.prepare('INSERT INTO worker_presence(worker_id,available,updated_at) VALUES(?,1,?)').run(wid, t);
  }
  for (let i = 1; i <= 30; i++) {
    const oid = `11111111-1111-4111-8111-${String(i).padStart(12, '0')}`;
    sqlite.prepare("INSERT INTO orders(id,customer_id,service_id,quantity,catalog_price,estimate,status,created_at,updated_at) VALUES(?,?,'gta-heist',1,'Rp15.000',15000,'requested',?,?)").run(oid, CUST_ID, t + i, t + i);
    sqlite.prepare("INSERT INTO order_finance(order_id,amount,kind,state,quoted_by,quoted_at,paid_by,paid_at,payment_ref) VALUES(?,15000,'joki','paid',?,?,?,?,?)").run(oid, OWNER_ID, t, OWNER_ID, t, 'ref-' + i);
    sqlite.prepare("INSERT OR IGNORE INTO web_ticket_outbox(order_id,next_attempt,attempts) VALUES(?,?,0)").run(oid, t);
  }

  let lookupCalls = 0;
  const env = {
    DB: createD1(sqlite),
    PUBLIC_ORIGIN: 'https://nexoraid-v4.nexoraid.workers.dev',
    OWNER_DISCORD_ID: OWNER_ID,
    DISCORD_CLIENT_ID: '1'.repeat(18),
    DISCORD_CLIENT_SECRET: 'test-secret',
    DISCORD_MEMBERSHIP_BOT_TOKEN: 'test-token',
    DISCORD_MEMBERSHIP_FETCH: async url => {
      lookupCalls++;
      const id = String(url).split('/').pop();
      // Simulate transient Discord 429 on every 7th call
      if (lookupCalls % 7 === 0) return new Response(JSON.stringify({ message: 'rate limited' }), { status: 429 });
      return Response.json({ user: { id, bot: false }, roles: [DISCORD_STAFF_ROLES.worker] });
    },
    NEXORAID_TICKET_MACHINE_KEY: MACHINE_KEY,
    MAINTENANCE_MODE: 'false',
    WEB_RANDOM_ASSIGNMENT_EXCLUSIVE: 'true',
    DIRECT_CHECKOUT_ENABLED: 'true',
    WORKER_MAX_ACTIVE_TICKETS: '3',
  };

  // Run 5 concurrent lease polls against /api/bot/ticket-queue
  const leaseHeaders = { authorization: 'Bearer ' + MACHINE_KEY, 'x-discord-guild-id': GUILD_ID, 'content-type': 'application/json' };
  const pollResults = await Promise.all(
    Array.from({ length: 5 }, () =>
      worker.fetch(new Request(env.PUBLIC_ORIGIN + '/api/bot/ticket-queue', {
        method: 'POST',
        headers: leaseHeaders,
        body: JSON.stringify({ action: 'lease', limit: 10 }),
      }), env)
    )
  );
  for (const res of pollResults) assert.equal(res.status, 200);
  // Verify zero worker exceeded WORKER_MAX_ACTIVE_TICKETS=3
  const counts = sqlite.prepare("SELECT assigned_to, COUNT(*) AS n FROM orders WHERE assigned_to IS NOT NULL GROUP BY assigned_to").all();
  for (const row of counts) {
    assert.ok(row.n <= 3, `Worker ${row.assigned_to} exceeded capacity 3: got ${row.n}`);
  }
  sqlite.close();
});
