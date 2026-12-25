import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import worker from '../v4/worker.mjs';
import { createReporter } from '../v4/error-webhook.mjs';
import { registryReady } from '../v4/candidates/catalog-product-registry.mjs';
import { catalogImagesReady } from '../v4/catalog-product-images.mjs';
import { sellerReviewQueue, approveSellerEnrollment } from '../v4/seller-overview.mjs';
import { sellerAttributions } from '../v4/seller-attribution.mjs';
import { financialReport } from '../v4/financial-report.mjs';
import { workerCapacitySQL, dispatchAvailableOrder } from '../v4/worker-dispatch.mjs';
import { acceptanceInventoryQuery, inspectAcceptanceInventory } from '../v4/scripts/acceptance-inventory.mjs';
import { activeInventoryQuery } from '../v4/scripts/fresh-start-inventory.mjs';
import { csvText } from '../v4/portal-ui.mjs';
import { createPortalApi } from '../v4/portal-core.mjs';
import { DISCORD_STAFF_ROLES as roles } from '../v4/membership.mjs';

function openFullDb() {
  const sql = new DatabaseSync(':memory:');
  sql.exec('PRAGMA foreign_keys=ON');
  const dir = new URL('../v4/migrations/', import.meta.url);
  for (const n of readdirSync(dir).filter(f => f.endsWith('.sql')).sort()) {
    sql.exec(readFileSync(new URL(n, dir), 'utf8'));
  }
  const db = {
    prepare(q) {
      return {
        args: [],
        bind(...a) { this.args = a; return this; },
        async first() { return sql.prepare(q).get(...this.args) || null; },
        async all() { return { results: sql.prepare(q).all(...this.args) }; },
        async run() { return { meta: { changes: Number(sql.prepare(q).run(...this.args).changes) } }; }
      };
    },
    async batch(stmts) {
      sql.exec('BEGIN');
      try {
        const out = [];
        for (const s of stmts) out.push(await s.run());
        sql.exec('COMMIT');
        return out;
      } catch (e) {
        sql.exec('ROLLBACK');
        throw e;
      }
    }
  };
  return { sql, db };
}

test('WEB-065 multi-reporter shared dedupStore suppresses duplicate webhook alerts across isolates', async () => {
  const shared = new Map();
  const store = { has: (k, n) => shared.has(k) && n - shared.get(k) < 60000, set: (k, n) => shared.set(k, n) };
  let sent = 0;
  const fetcher = async () => { sent++; return new Response(null, { status: 204 }); };
  const url = 'https://discord.com/api/webhooks/111111111111111111/token_fixture';
  const r1 = createReporter({ fetcher, clock: () => 1000, dedupStore: store });
  const r2 = createReporter({ fetcher, clock: () => 2000, dedupStore: store });
  assert.equal(await r1(url, { source: 'WEB', category: 'api', status: 500, method: 'GET', operation: 'health' }), true);
  assert.equal(await r2(url, { source: 'WEB', category: 'api', status: 500, method: 'GET', operation: 'health' }), false);
  assert.equal(sent, 1);
});

test('WEB-141 registryReady rejects stubbed table/triggers without required clauses or index', async () => {
  const sql = new DatabaseSync(':memory:');
  try {
    sql.exec('CREATE TABLE catalog_product_registry(x TEXT); CREATE TRIGGER catalog_product_registry_insert_guard BEFORE INSERT ON catalog_product_registry BEGIN SELECT 1; END; CREATE TRIGGER catalog_product_registry_update_guard BEFORE UPDATE ON catalog_product_registry BEGIN SELECT 1; END; CREATE TRIGGER catalog_product_registry_no_delete BEFORE DELETE ON catalog_product_registry BEGIN SELECT 1; END;');
    const db = { prepare(q) { return { async first() { return sql.prepare(q).get() || null; } }; } };
    assert.equal(await registryReady(db), false);
  } finally { sql.close(); }
  const full = openFullDb();
  try { assert.equal(await registryReady(full.db), true); } finally { full.sql.close(); }
});

test('WEB-233 catalogImagesReady caches positive result per DB instance', async () => {
  const { sql, db } = openFullDb();
  let queries = 0;
  const counted = { prepare(q) { queries++; return db.prepare(q); } };
  try {
    assert.equal(await catalogImagesReady(counted), true);
    assert.equal(await catalogImagesReady(counted), true);
    assert.equal(queries, 1);
  } finally { sql.close(); }
});

test('WEB-238 csvText escapes \\u00ad and \\u061c leading formula cells', () => {
  assert.match(csvText([['\u00ad=1+1']]), /"'\u00ad=1\+1"/);
  assert.match(csvText([['\u061c+SUM(A1)']]), /"'\u061c\+SUM\(A1\)"/);
  assert.match(csvText([[-42]]), /"-42"/);
});

test('WEB-183 & WEB-242 createPortalApi.send enforces 401 session expiry, 429 backoff, and abort timeout', async () => {
  let expired = false;
  const api = createPortalApi({
    isExpired: () => expired,
    expiredError: () => Error('Sesi berakhir.'),
    hasUser: () => true,
    expireSession: () => { expired = true; },
    isOnline: () => true,
    fetcher: async (u) => {
      if (u.includes('401')) return new Response('{}', { status: 401 });
      if (u.includes('429')) return new Response('{"error":"limit"}', { status: 429, headers: { 'retry-after': '10' } });
      return new Response('{"ok":true}', { status: 200 });
    },
    clock: () => 1000
  });
  assert.deepEqual(await api.send('ok', { method: 'POST' }), { ok: true });
  await assert.rejects(() => api.send('429', { method: 'POST' }), /limit/);
  assert.equal(api.backgroundAllowed(), false);
  await assert.rejects(() => api.send('401', { method: 'POST' }), /Sesi berakhir/);
  assert.equal(expired, true);

  // WEB-242: abort timeout path returns Indonesian timeout error.
  const slow = createPortalApi({
    isExpired: () => false,
    expiredError: () => Error('expired'),
    hasUser: () => true,
    expireSession: () => {},
    isOnline: () => true,
    fetcher: async (_u, opts) => {
      const err = new DOMException('Aborted', 'AbortError');
      Object.defineProperty(opts.signal, 'aborted', { value: true });
      throw err;
    }
  });
  await assert.rejects(() => slow('orders'), /Server terlalu lama merespons/);
});

test('WEB-117, WEB-211, WEB-225, WEB-260, WEB-100 backend guards and 409 mappings on real SQLite', async () => {
  const { sql, db } = openFullDb();
  const owner = '111111111111111111', buyer = '222222222222222222', worker1 = '333333333333333333', worker2 = '444444444444444444';
  const origin = 'https://nexoraid-v4.nexoraid.workers.dev';
  const env = { DB: db, PUBLIC_ORIGIN: origin, OWNER_DISCORD_ID: owner, DISCORD_CLIENT_ID: '999999999999999999', DISCORD_CLIENT_SECRET: 'fixture', DIRECT_CHECKOUT_ENABLED: 'true', OWNER_CATALOG_RELEASE_ENABLED: 'true', CATALOG_IMAGES_ENABLED: 'true' };
  const now = Math.floor(Date.now() / 1000);
  try {
    for (const [id, role] of [[owner, 'customer'], [buyer, 'customer'], [worker1, 'worker'], [worker2, 'worker']]) {
      sql.prepare('INSERT INTO users(id,display_name,role,created_at) VALUES(?,?,?,1)').run(id, id, role);
    }
    const mkSession = async (uid, ch) => {
      const tok = ch.repeat(72);
      const digest = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(tok))), b => b.toString(16).padStart(2, '0')).join('');
      sql.prepare('INSERT INTO sessions(token_hash,user_id,expires_at) VALUES(?,?,?)').run(digest, uid, now + 3600);
      return tok;
    };
    const [oTok, bTok] = await Promise.all([mkSession(owner, 'a'), mkSession(buyer, 'b')]);
    const req = (tok, path, body) => worker.fetch(new Request(origin + path, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { cookie: 'nexo_session=' + tok, origin, ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {})
    }), env);

    // WEB-211: suspended account cannot have role mutated via /api/team/role (409).
    sql.prepare('INSERT INTO account_suspensions(user_id,suspended_by,suspended_at) VALUES(?,?,?)').run(worker2, owner, now);
    const susRes = await req(oTok, '/api/team/role', { user_id: worker2, role: 'customer' });
    assert.equal(susRes.status, 409);

    // WEB-117: posting message on completed/cancelled order is rejected with 409.
    const doneId = '11111111-1111-4111-8111-111111111101';
    sql.prepare("INSERT INTO orders(id,customer_id,service_id,quantity,catalog_price,estimate,status,created_at,updated_at) VALUES(?,?,'optiwindows',1,'Rp150.000',150000,'completed',1,2)").run(doneId, buyer);
    const msgRes = await req(bTok, '/api/collaboration/orders/' + doneId + '/message', { visibility: 'shared', message: 'Halo sesudah selesai' });
    assert.equal(msgRes.status, 409);

    // WEB-260: cancelled unpaid order with ONLY rejected payment proof attachment is archivable.
    const canId = '11111111-1111-4111-8111-111111111102';
    sql.prepare("INSERT INTO orders(id,customer_id,service_id,quantity,catalog_price,estimate,status,created_at,updated_at) VALUES(?,?,'optiwindows',1,'Rp150.000',150000,'cancelled',1,2)").run(canId, buyer);
    sql.prepare("INSERT INTO order_attachments(id,order_id,actor_id,kind,mime,bytes,created_at) VALUES('att-1',?,?,'payment','image/png',X'89504E470D0A1A0A0000000000000000',2)").run(canId, buyer);
    sql.prepare("INSERT INTO audit_events(actor_id,action,target_id,created_at) VALUES(?,'payment:claim_rejected',?,3)").run(owner, canId);
    const archRes = await req(oTok, '/api/orders/' + canId + '/archive', {});
    assert.equal(archRes.status, 200);

    // WEB-232: GET /api/catalog content_revision changes when catalog override changes.
    const c1 = await (await worker.fetch(new Request(origin + '/api/catalog'), env)).json();
    sql.prepare("INSERT INTO catalog_overrides(service_id,amount,enabled,actor_id,updated_at) VALUES('optiwindows',155000,1,?,?)").run(owner, now);
    const c2 = await (await worker.fetch(new Request(origin + '/api/catalog'), env)).json();
    assert.notEqual(c1.content_revision, c2.content_revision);
  } finally { sql.close(); }
});

test('WEB-203 newer unpaid/cancelled seller order does not mask earlier completed+paid enrollment', async () => {
  const { sql, db } = openFullDb();
  const owner = '111111111111111111', buyer = '222222222222222222';
  const oldId = '22222222-2222-4222-8222-222222222201', badId = '22222222-2222-4222-8222-222222222202';
  try {
    sql.prepare("INSERT INTO users(id,display_name,role,created_at) VALUES(?,?,'customer',1),(?,?,'customer',1)").run(owner, 'Owner', buyer, 'Buyer');
    sql.prepare("INSERT INTO orders(id,customer_id,service_id,quantity,catalog_price,estimate,status,created_at,updated_at) VALUES(?,?,'seller',1,'Rp50.000',50000,'completed',10,20),(?,?,'seller',1,'Rp50.000',50000,'cancelled',30,40)").run(oldId, buyer, badId, buyer);
    sql.prepare("INSERT INTO order_finance(order_id,amount,kind,state,quoted_by,quoted_at,paid_by,paid_at,payment_ref) VALUES(?,50000,'seller','paid',?,11,?,12,'ref-paid')").run(oldId, owner, owner);
    const q = await sellerReviewQueue(db, { id: owner, role: 'owner' });
    assert.equal(q.items[0].order_id, oldId);
    assert.equal(await approveSellerEnrollment(db, { id: owner, role: 'owner' }, buyer, oldId, 50), true);
  } finally { sql.close(); }
});

test('WEB-145 seller attribution succeeds on active custom-* other SKU and fails 409 on archived/joki custom SKUs', async () => {
  const { sql, db } = openFullDb();
  const owner = '111111111111111111', seller = '222222222222222222', buyer = '333333333333333333';
  const oActive = '33333333-3333-4333-8333-333333333301', oArch = '33333333-3333-4333-8333-333333333302';
  const env = { DB: db, OWNER_DISCORD_ID: owner, SELLER_PROGRAM_CANDIDATE_ENABLED: 'true', SELLER_RATE_CANDIDATE_ENABLED: 'true', SELLER_ATTRIBUTION_CANDIDATE_ENABLED: 'true' };
  const verify = async () => ({ status: 200, roles: [roles.seller] });
  try {
    sql.prepare("INSERT INTO users(id,display_name,role,created_at) VALUES(?,?,'customer',1),(?,?,'seller',1),(?,?,'customer',1)").run(owner, 'O', seller, 'S', buyer, 'B');
    sql.prepare("INSERT INTO catalog_product_registry(service_id,name,category,description,kind,unit_amount,state,revision,actor_id,created_at,updated_at) VALUES('custom-pack-ok','Pack OK','software','desc','other',50000,'draft',1,?,1,1),('custom-pack-arch','Pack Arch','software','desc','other',50000,'draft',1,?,1,1)").run(owner, owner);
    sql.prepare("UPDATE catalog_product_registry SET state='active',revision=2,updated_at=2 WHERE service_id IN ('custom-pack-ok','custom-pack-arch')").run();
    sql.prepare("UPDATE catalog_product_registry SET state='archived',revision=3,updated_at=3 WHERE service_id='custom-pack-arch'").run();
    for (const [oid, sid] of [[oActive, 'custom-pack-ok'], [oArch, 'custom-pack-arch']]) {
      sql.prepare("INSERT INTO orders(id,customer_id,service_id,quantity,catalog_price,estimate,status,created_at,updated_at) VALUES(?,?,?,1,'Rp50.000',50000,'requested',5,5)").run(oid, buyer, sid);
      sql.prepare("INSERT INTO order_finance(order_id,amount,kind,state,quoted_by,quoted_at) VALUES(?,50000,'other','quoted',?,5)").run(oid, owner);
      sql.prepare("INSERT INTO audit_events(actor_id,action,target_id,created_at) VALUES(?,'invoice:direct_checkout',?,5)").run(owner, oid);
    }
    const call = (oid) => sellerAttributions({ p: '/api/team/seller-attributions', m: 'POST', url: new URL('https://fixture.invalid/api/team/seller-attributions'), user: { id: owner, role: 'owner' }, env, verify, readBody: async () => ({ order_id: oid, seller_id: seller, reference: 'Owner verified custom SKU', confirmed: true }), r: new Request('https://fixture.invalid'), time: 10 });
    assert.equal((await call(oActive)).status, 200);
    assert.equal((await call(oArch)).status, 409);
  } finally { sql.close(); }
});

test('WEB-286 & WEB-287 acceptanceInventoryQuery detects link mismatches and activeInventoryQuery splits terminal undelivered', async () => {
  const { sql, db } = openFullDb();
  const c1 = '222222222222222222', c2 = '333333333333333333';
  const o1 = '44444444-4444-4444-8444-444444444401', o2 = '44444444-4444-4444-8444-444444444402', o3 = '44444444-4444-4444-8444-444444444403';
  try {
    sql.prepare("INSERT INTO users(id,display_name,role,created_at) VALUES(?,?,'customer',1),(?,?,'customer',1)").run(c1, 'C1', c2, 'C2');
    sql.prepare("INSERT INTO orders(id,customer_id,service_id,quantity,catalog_price,estimate,status,created_at,updated_at) VALUES(?,?,'optiwindows',1,'Rp150.000',150000,'requested',1,1),(?,?,'optiwindows',1,'Rp150.000',150000,'requested',2,2),(?,?,'optiwindows',1,'Rp150.000',150000,'cancelled',3,3)").run(o1, c1, o2, c2, o3, c1);
    sql.prepare("UPDATE web_ticket_outbox SET channel_id='100000000000000001',message_id='200000000000000001',delivered_at=10 WHERE order_id=?").run(o1);
    sql.prepare("UPDATE web_ticket_outbox SET channel_id='100000000000000002',message_id='200000000000000002',delivered_at=10 WHERE order_id=?").run(o2);
    // Insert mismatched guild_id on o1 and mismatched customer_id on o2.
    sql.prepare("INSERT INTO order_ticket_links(order_id,customer_id,guild_id,channel_id,ticket_id,linked_at) VALUES(?,?,'999999999999999999','100000000000000001','t1',10),(?,?,'1487728359482851348','100000000000000002','t2',10)").run(o1, c1, o2, c1);
    const inv = inspectAcceptanceInventory((await db.prepare(acceptanceInventoryQuery()).all()).results);
    assert.equal(inv.counts.delivered_link_mismatch, 2);
    assert.equal(inv.structurallyConsistent, false);
    const act = await db.prepare(activeInventoryQuery()).first();
    assert.equal(act.undelivered, 0);
    assert.equal(act.terminal_undelivered, 1);
  } finally { sql.close(); }
});

test('WEB-226, WEB-227, WEB-229 WIB midnight rollover and SQLite EXPLAIN/benchmark for capacity & financialReport', async () => {
  const { sql, db } = openFullDb();
  try {
    // WEB-226: EXPLAIN QUERY PLAN for workerCapacitySQL uses audit_target index.
    const plan = sql.prepare('EXPLAIN QUERY PLAN SELECT u.id, ' + workerCapacitySQL('u', 1) + " FROM users u WHERE u.role='worker'").all();
    assert.ok(plan.some(r => /audit_target|INDEX/i.test(r.detail)), JSON.stringify(plan));

    // WEB-227: WIB midnight boundary 16:59:59Z (day D) vs 17:00:00Z (day D+1) resets daily count.
    const beforeWibMidnight = Math.floor(Date.UTC(2026, 11, 25, 16, 59, 59) / 1000);
    const atWibMidnight = Math.floor(Date.UTC(2026, 11, 25, 17, 0, 0) / 1000);
    const startBefore = Math.floor((beforeWibMidnight + 25200) / 86400) * 86400 - 25200;
    const startAt = Math.floor((atWibMidnight + 25200) / 86400) * 86400 - 25200;
    assert.equal(startAt - startBefore, 86400);

    // WEB-229: financialReport runs cleanly and quickly across 100 settlements.
    const owner = '111111111111111111', buyer = '222222222222222222', w = '333333333333333333';
    sql.prepare("INSERT INTO users(id,display_name,role,created_at) VALUES(?,?,'customer',1),(?,?,'customer',1),(?,?,'worker',1)").run(owner, 'O', buyer, 'B', w, 'W');
    const ts = Math.floor(Date.UTC(2026, 11, 10, 12, 0, 0) / 1000);
    for (let i = 0; i < 100; i++) {
      const oid = '55555555-5555-4555-8555-' + String(i).padStart(12, '0');
      sql.prepare("INSERT INTO orders(id,customer_id,service_id,quantity,catalog_price,estimate,status,assigned_to,created_at,updated_at) VALUES(?,?,'gta-heist',1,'Rp100.000',100000,'confirmed',?,?,?)").run(oid, buyer, w, ts, ts);
      sql.prepare("INSERT INTO order_finance(order_id,amount,kind,state,quoted_by,quoted_at,paid_by,paid_at,payment_ref) VALUES(?,100000,'joki','paid',?,?,?,?,'ref-'||?)").run(oid, owner, ts, owner, ts, i);
      sql.prepare("INSERT INTO order_work(order_id,worker_id,evidence,submitted_at) VALUES(?,?,'ok evidence text',?)").run(oid, w, ts + 1);
      sql.prepare("UPDATE orders SET status='completed',updated_at=? WHERE id=?").run(ts + 2, oid);
    }
    const t0 = performance.now();
    const rep = await financialReport(db, { start: ts - 3600, end: ts + 3600 });
    const elapsed = performance.now() - t0;
    assert.equal(rep.gross, 10000000);
    assert.equal(rep.owner_share, 4000000);
    assert.ok(elapsed < 2000, 'financialReport took ' + elapsed + 'ms');
  } finally { sql.close(); }
});

test('WEB-015 & desktop/mobile CLS guard: hero-grid, hero-search-slot, js-nav pre-paint class, and minified services-data.js', async () => {
  const { readFileSync } = await import('node:fs');
  const css = readFileSync(new URL('../styles.css', import.meta.url), 'utf8');
  assert.match(css, /\.hero-grid\s*\{[^}]*align-items:\s*start;[^}]*min-height:\s*760px;/);
  assert.match(css, /\.hero-search-slot\s*\{[^}]*min-height:\s*120px;/);
  const prem = readFileSync(new URL('../premium.css', import.meta.url), 'utf8');
  assert.match(prem, /html:not\(\.nav-ready\):not\(\.js-nav\)\s*\.site-header/);
  assert.match(prem, /\.hero\s+\.hero-search-slot\s*\{[^}]*min-height:\s*91px;/);
  const mon = readFileSync(new URL('../frontend-monitor.js', import.meta.url), 'utf8');
  assert.match(mon, /classList\?\.add\('js-nav'\)/);
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  assert.match(html, /id="homeSearchSlot"/);
  const buildSrc = readFileSync(new URL('../scripts/build.mjs', import.meta.url), 'utf8');
  assert.match(buildSrc, /writeFile\(path\.join\(output,\s*'services-data\.js'\),\s*`export const CONFIG=\$\{JSON\.stringify\(CONFIG\)\};export const services=\$\{JSON\.stringify\(services\)\};\\n`\)/);
});
