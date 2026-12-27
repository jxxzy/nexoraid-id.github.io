// Read-only EXPLAIN QUERY PLAN audit for NEXORAID Schema 037 (WEB-066).
// Supports --local (isolated SQLite schema 037 with synthetic scale) and --remote (live Cloudflare D1 read-only).
// Strictly allows EXPLAIN QUERY PLAN SELECT ... only; never mutates data or prints row/PII contents.
import { DatabaseSync } from 'node:sqlite';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const MIGRATIONS_DIR = path.join(ROOT, 'v4', 'migrations');

export const AUDIT_QUERIES = [
  { id: 'Q01_orders_customer_list', area: 'orders/pagination', sql: "SELECT id, service_id, status, created_at FROM orders WHERE customer_id = '100000000000000001' ORDER BY created_at DESC LIMIT 25" },
  { id: 'Q02_orders_status_filter', area: 'orders/filter-sort', sql: "SELECT id, customer_id, assigned_to, status, updated_at FROM orders WHERE status = 'processing' ORDER BY updated_at DESC LIMIT 25" },
  { id: 'Q03_orders_worker_assigned', area: 'orders/worker', sql: "SELECT id, service_id, status, updated_at FROM orders WHERE assigned_to = '100000000000000002' AND status IN ('claimed','confirmed','processing') ORDER BY created_at DESC" },
  { id: 'Q04_order_finance_join', area: 'finance/join', sql: "SELECT o.id, o.status, f.amount, f.state, f.kind FROM orders o JOIN order_finance f ON f.order_id = o.id WHERE f.state = 'paid' ORDER BY f.paid_at DESC LIMIT 50" },
  { id: 'Q05_order_settlements_summary', area: 'commission/settlement', sql: "SELECT COALESCE(SUM(gross),0), COALESCE(SUM(worker_share),0), COALESCE(SUM(owner_share),0) FROM order_settlements WHERE worker_id = '100000000000000002'" },
  { id: 'Q06_seller_ledger_lookup', area: 'commission/seller', sql: "SELECT e.order_id, e.amount, a.seller_id FROM seller_earning_entries e JOIN seller_sale_attributions a ON a.order_id = e.order_id WHERE a.seller_id = '100000000000000003'" },
  { id: 'Q07_seller_payout_intents', area: 'finance/payout', sql: "SELECT id, seller_id, amount, created_at FROM seller_payout_intents WHERE seller_id = '100000000000000003' ORDER BY created_at DESC LIMIT 20" },
  { id: 'Q08_worker_payout_requests', area: 'finance/payout', sql: "SELECT id, worker_id, amount, state, created_at FROM payout_requests WHERE worker_id = '100000000000000002' ORDER BY created_at DESC LIMIT 20" },
  { id: 'Q09_cash_movements_period', area: 'finance/cash-ledger', sql: "SELECT COALESCE(SUM(delta),0) FROM cash_movements WHERE event_at >= 1700000000 AND event_at < 1800000000" },
  { id: 'Q10_ticket_outbox_pending', area: 'ticket/outbox', sql: "SELECT order_id, attempts, next_attempt FROM web_ticket_outbox WHERE delivered_at IS NULL ORDER BY next_attempt ASC LIMIT 20" },
  { id: 'Q11_ticket_links_lookup', area: 'ticket/links', sql: "SELECT order_id, channel_id, ticket_id FROM order_ticket_links WHERE guild_id = '1487728359482851348' AND channel_id = '1505557388969644052'" },
  { id: 'Q12_audit_events_recent', area: 'audit/pagination', sql: "SELECT id, actor_id, action, target_id, created_at FROM audit_events ORDER BY created_at DESC LIMIT 50" },
  { id: 'Q13_order_messages_thread', area: 'collaboration/messages', sql: "SELECT id, actor_id, visibility, message, created_at FROM order_messages WHERE order_id = 'ord-0001' ORDER BY created_at DESC LIMIT 30" },
  { id: 'Q14_support_cases_open', area: 'support/filter', sql: "SELECT id, order_id, state, created_at FROM support_cases WHERE state = 'open' ORDER BY created_at DESC LIMIT 25" },
  { id: 'Q15_catalog_registry_active', area: 'catalog/registry', sql: "SELECT r.service_id, r.name, r.unit_amount, i.on_hand FROM catalog_product_registry r LEFT JOIN catalog_inventory i ON i.service_id = r.service_id WHERE r.state = 'active' ORDER BY r.service_id ASC" },
  { id: 'Q16_sessions_lookup', area: 'auth/session', sql: "SELECT user_id, expires_at FROM sessions WHERE token_hash = '0000000000000000000000000000000000000000000000000000000000000000'" },
];

export function classifyPlan(details) {
  const joined = details.join(' | ');
  const usesIndex = /USING (?:COVERING )?INDEX|USING (?:INTEGER )?PRIMARY KEY|SEARCH /.test(joined);
  const fullScan = details.some(d => /^SCAN\s/.test(d) && !/USING (?:COVERING )?INDEX/.test(d));
  const tempBtree = /USE TEMP B-TREE/.test(joined);
  return { uses_index: usesIndex, full_table_scan: fullScan, temp_btree_sort: tempBtree, plan: details };
}

export function runLocalExplainAudit() {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  for (const name of readdirSync(MIGRATIONS_DIR).filter(f => f.endsWith('.sql')).sort()) {
    db.exec(readFileSync(path.join(MIGRATIONS_DIR, name), 'utf8'));
  }
  // Run ANALYZE after minimal synthetic stats seed so SQLite planner uses real index statistics.
  const t = 1798000000;
  db.exec(`INSERT INTO users(id,display_name,role,created_at) VALUES ('100000000000000001','Cust','customer',${t}),('100000000000000002','Work','worker',${t}),('100000000000000003','Sell','seller',${t});`);
  const insOrd = db.prepare("INSERT INTO orders(id,customer_id,service_id,quantity,catalog_price,estimate,status,assigned_to,created_at,updated_at) VALUES(?,?,?,1,'Rp15.000',15000,?,?,?,?)");
  const insAud = db.prepare("INSERT INTO audit_events(actor_id,action,target_id,created_at) VALUES('100000000000000001','order:create',?,?)");
  db.exec('BEGIN');
  for (let i = 0; i < 400; i++) {
    const id = `ord-${String(i).padStart(4, '0')}`;
    insOrd.run(id, '100000000000000001', 'optiwindows', i % 4 === 0 ? 'processing' : 'completed', '100000000000000002', t + i, t + i);
    insAud.run(id, t + i);
  }
  db.exec('COMMIT');
  db.exec('ANALYZE');

  const indexes = db.prepare("SELECT tbl_name, name FROM sqlite_master WHERE type='index' AND name NOT LIKE 'sqlite_%' ORDER BY tbl_name, name").all();
  const results = [];
  for (const q of AUDIT_QUERIES) {
    const rows = db.prepare('EXPLAIN QUERY PLAN ' + q.sql).all();
    const details = rows.map(r => r.detail);
    results.push({ id: q.id, area: q.area, ...classifyPlan(details) });
  }
  db.close();
  return {
    mode: 'local-sqlite-schema37',
    total_queries: results.length,
    explicit_index_count: indexes.length,
    indexed_queries: results.filter(r => r.uses_index).length,
    full_scan_queries: results.filter(r => r.full_table_scan).map(r => r.id),
    temp_btree_queries: results.filter(r => r.temp_btree_sort).map(r => r.id),
    results,
  };
}

export async function runRemoteExplainAudit({ env = process.env, fetcher = fetch } = {}) {
  const account = env.CLOUDFLARE_ACCOUNT_ID;
  const token = env.CLOUDFLARE_API_TOKEN;
  const dbId = env.D1_DATABASE_ID;
  if (!/^[a-f0-9]{32}$/i.test(account || '') || !token || !/^[a-f0-9-]{36}$/i.test(dbId || '')) {
    throw new Error('Missing Cloudflare D1 read-only credentials (CLOUDFLARE_ACCOUNT_ID, CLOUDFLARE_API_TOKEN, D1_DATABASE_ID).');
  }
  const endpoint = `https://api.cloudflare.com/client/v4/accounts/${account}/d1/database/${dbId}/query`;
  const runExplain = async sql => {
    const stmt = 'EXPLAIN QUERY PLAN ' + sql;
    if (!/^EXPLAIN QUERY PLAN SELECT\s/i.test(stmt) || /;|--|\/\*/.test(stmt)) throw new Error('Rejected non-EXPLAIN statement');
    const res = await fetcher(endpoint, {
      method: 'POST',
      redirect: 'error',
      cache: 'no-store',
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ sql: stmt }),
      signal: AbortSignal.timeout(20000),
    });
    if (!res.ok) throw new Error('D1_EXPLAIN_HTTP_' + res.status);
    const body = await res.json();
    if (body?.success !== true || !Array.isArray(body?.result?.[0]?.results)) throw new Error('D1_EXPLAIN_INVALID_RESULT');
    return body.result[0].results.map(r => r.detail || JSON.stringify(r));
  };

  const results = [];
  for (const q of AUDIT_QUERIES) {
    const details = await runExplain(q.sql);
    results.push({ id: q.id, area: q.area, ...classifyPlan(details) });
  }
  return {
    mode: 'live-production-d1-readonly',
    checked_at: new Date().toISOString(),
    total_queries: results.length,
    indexed_queries: results.filter(r => r.uses_index).length,
    full_scan_queries: results.filter(r => r.full_table_scan).map(r => r.id),
    temp_btree_queries: results.filter(r => r.temp_btree_sort).map(r => r.id),
    results,
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const remote = process.argv.includes('--remote');
  try {
    const report = remote ? await runRemoteExplainAudit() : runLocalExplainAudit();
    console.log(JSON.stringify(report, null, 2));
  } catch (e) {
    console.error('D1 EXPLAIN audit failed:', e.message);
    process.exitCode = 1;
  }
}
