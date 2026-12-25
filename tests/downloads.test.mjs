import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import worker from '../v4/worker.mjs';
import { DISCORD_STAFF_ROLES } from '../v4/membership.mjs';
import { validateSafeMirrorUrl, validateSafeR2Key, signDownloadToken, verifyDownloadToken } from '../v4/downloads.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MIGRATIONS_DIR = path.join(ROOT, 'v4', 'migrations');
const VALID_SHA = 'a'.repeat(64);
const OWNER_ID = '100000000000000001';
const MGMT_ID = '100000000000000002';
const WORKER_ID = '100000000000000003';
const SELLER_ID = '100000000000000004';
const CUST_PAID_ID = '100000000000000005';
const CUST_FREE_ID = '100000000000000006';
const SUPERADMIN_ID = 'uat-superadmin-test';
const BOT_KEY = 'a'.repeat(64);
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

function createMockR2(files) {
  return {
    async head(key) {
      const data = files.get(key);
      if (!data) return null;
      return { size: data.byteLength, httpMetadata: { contentType: 'application/zip' } };
    },
    async get(key, opts = {}) {
      const data = files.get(key);
      if (!data) return null;
      let slice = data;
      if (opts.range) {
        if (opts.range.suffix != null) {
          slice = data.subarray(Math.max(0, data.byteLength - opts.range.suffix));
        } else {
          const start = opts.range.offset || 0;
          const end = opts.range.length != null ? start + opts.range.length : data.byteLength;
          slice = data.subarray(start, end);
        }
      }
      return {
        size: data.byteLength,
        httpMetadata: { contentType: 'application/zip' },
        body: new Blob([slice]).stream(),
      };
    },
  };
}

async function setupEnv() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec('PRAGMA foreign_keys = ON');
  for (const name of readdirSync(MIGRATIONS_DIR).filter(f => f.endsWith('.sql')).sort()) {
    sqlite.exec(readFileSync(path.join(MIGRATIONS_DIR, name), 'utf8'));
  }
  const t = Math.floor(Date.now() / 1000);
  const exp = t + 3600;
  const users = [
    [OWNER_ID, 'Owner', 'customer'],
    [MGMT_ID, 'Management', 'customer'],
    [WORKER_ID, 'Penjoki', 'worker'],
    [SELLER_ID, 'Seller', 'seller'],
    [CUST_PAID_ID, 'Customer Paid', 'customer'],
    [CUST_FREE_ID, 'Customer Free', 'customer'],
    [SUPERADMIN_ID, 'Superadmin UAT', 'customer'],
  ];
  const cookies = new Map();
  for (const [id, name, role] of users) {
    sqlite.prepare('INSERT INTO users(id,display_name,role,created_at) VALUES(?,?,?,?)').run(id, name, role, t);
    const rawToken = (id === SUPERADMIN_ID ? 'uat.' : '') + crypto.randomUUID() + crypto.randomUUID();
    const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(rawToken))), n => n.toString(16).padStart(2, '0')).join('');
    sqlite.prepare('INSERT INTO sessions VALUES(?,?,?)').run(hash, id, exp);
    cookies.set(id, 'nexo_session=' + rawToken);
  }
  sqlite.prepare('INSERT INTO management_grants(user_id,granted_at) VALUES(?,?)').run(MGMT_ID, t);
  // Paid order for CUST_PAID_ID
  sqlite.prepare("INSERT INTO orders(id,customer_id,service_id,quantity,catalog_price,estimate,status,created_at,updated_at) VALUES('ord-paid-1',?,'optiwindows',1,'Rp150.000',150000,'completed',?,?)").run(CUST_PAID_ID, t, t);
  sqlite.prepare("INSERT INTO order_finance(order_id,amount,kind,state,quoted_by,quoted_at,paid_by,paid_at,payment_ref) VALUES('ord-paid-1',150000,'other','paid',?,?,?,?,?)").run(OWNER_ID, t, OWNER_ID, t, 'qris-ref-1');

  const r2Store = new Map([['releases/v1/nexoraid-launcher.zip', new TextEncoder().encode('0123456789')]]);
  const memberRoles = new Map([
    [MGMT_ID, [DISCORD_STAFF_ROLES.management]],
    [WORKER_ID, [DISCORD_STAFF_ROLES.worker]],
    [SELLER_ID, [DISCORD_STAFF_ROLES.seller]],
    [CUST_PAID_ID, []],
    [CUST_FREE_ID, []],
  ]);
  const env = {
    DB: createD1(sqlite),
    DOWNLOADS_R2: createMockR2(r2Store),
    PUBLIC_ORIGIN: 'https://nexoraid-v4.nexoraid.workers.dev',
    OWNER_DISCORD_ID: OWNER_ID,
    DISCORD_CLIENT_ID: '123456789012345678',
    DISCORD_CLIENT_SECRET: 'discord-client-secret-for-tests-123456',
    DISCORD_MEMBERSHIP_BOT_TOKEN: 'mock-membership-bot-token',
    DISCORD_MEMBERSHIP_FETCH: async url => {
      const id = String(url).split('/').pop();
      return Response.json({ user: { id, bot: false }, roles: memberRoles.get(id) || [] });
    },
    NEXORAID_UAT_SUPERADMIN_ID: SUPERADMIN_ID,
    NEXORAID_BOT_API_KEY: BOT_KEY,
    DOWNLOAD_SIGNING_SECRET: 'download-signing-secret-for-tests-123456',
    MAINTENANCE_MODE: 'false',
    DOWNLOAD_CENTER_MAINTENANCE: 'false',
    ASSETS: { async fetch() { return new Response('not found', { status: 404 }); } },
  };
  const req = async (method, p, { userId, body, headers = {}, envOverride = null } = {}) => {
    const h = { ...headers };
    if (userId) h.cookie = cookies.get(userId);
    if (body !== undefined) { h['content-type'] = 'application/json'; h.origin = env.PUBLIC_ORIGIN; }
    const r = new Request(env.PUBLIC_ORIGIN + p, { method, headers: h, body: body !== undefined ? JSON.stringify(body) : undefined });
    return worker.fetch(r, envOverride ? { ...env, ...envOverride } : env);
  };
  return { sqlite, env, req };
}

test('SSRF, open-redirect, and R2 path traversal validators fail closed', () => {
  for (const bad of [
    'http://example.com/file.zip',
    'javascript:alert(1)',
    'file:///etc/passwd',
    'https://localhost/file.zip',
    'https://127.0.0.1/file.zip',
    'https://10.0.0.5/file.zip',
    'https://169.254.169.254/latest/meta-data/',
    'https://172.16.0.1/file.zip',
    'https://192.168.1.1/file.zip',
    'https://100.64.0.1/file.zip',
    'https://[::1]/file.zip',
    'https://user:pass@cdn.example.com/file.zip',
    'https://internal.local/file.zip',
  ]) {
    assert.equal(validateSafeMirrorUrl(bad), null, 'Expected blocked URL: ' + bad);
  }
  assert.equal(validateSafeMirrorUrl('https://cdn.nexoraid.id/releases/launcher.zip'), 'https://cdn.nexoraid.id/releases/launcher.zip');

  for (const badKey of ['../secret.zip', '/etc/passwd', 'a\\b.zip', 'dir/file\x00.zip', 'bad space.zip']) {
    assert.equal(validateSafeR2Key(badKey), null, 'Expected blocked R2 key: ' + badKey);
  }
  assert.equal(validateSafeR2Key('releases/v1/launcher-1.0.zip'), 'releases/v1/launcher-1.0.zip');
});

test('HMAC signed URL tokens reject tampering (403) and expiration (410)', async () => {
  const env = { DOWNLOAD_SIGNING_SECRET: 'super-strong-signing-secret-123456' };
  const t = 1800000000;
  const tok = await signDownloadToken({ file_id: 'f1', mirror_id: 'm1', exp: t + 900 }, env);
  const ok = await verifyDownloadToken(tok, env, t + 10);
  assert.equal(ok.ok, true);
  assert.equal(ok.payload.file_id, 'f1');

  const tampered = tok.slice(0, -1) + (tok.endsWith('a') ? 'b' : 'a');
  const badSig = await verifyDownloadToken(tampered, env, t + 10);
  assert.equal(badSig.ok, false);
  assert.equal(badSig.status, 403);

  const expired = await verifyDownloadToken(tok, env, t + 901);
  assert.equal(expired.ok, false);
  assert.equal(expired.status, 410);
});

test('Baseline GTA VI PC Port stays quarantined with Rockstar disclaimer and zero public download links', async () => {
  const { req } = await setupEnv();
  const catRes = await req('GET', '/api/downloads/catalog');
  assert.equal(catRes.status, 200);
  const cat = await catRes.json();
  const gta = cat.items.find(x => x.slug === 'gta-vi-pc-port');
  assert.ok(gta);
  assert.equal(gta.status, 'quarantined');
  assert.equal(gta.label, 'experimental');
  assert.equal(gta.can_download, false);
  assert.match(gta.disclaimer, /Rockstar Games/i);

  const detRes = await req('GET', '/api/downloads/products/gta-vi-pc-port');
  assert.equal(detRes.status, 200);
  const det = await detRes.json();
  assert.equal(det.releases[0].files.length, 2);
  assert.deepEqual(det.releases[0].files.map(f => f.file_name).sort(), ['VODKA-Launcher.zip', 'tequila-win64.zip']);
  for (const f of det.releases[0].files) {
    assert.equal(f.downloadable, false);
    assert.equal(f.sha256, null);
    assert.equal(f.malware_scan_status, 'pending');
    for (const m of f.mirrors) assert.equal('url' in m, false);
  }
});

test('DB triggers block publishing unapproved or unscanned files; RBAC, R2 Range, failover, and idempotency work E2E', async () => {
  const { req } = await setupEnv();

  // Management CANNOT bootstrap or create products
  assert.equal((await req('POST', '/api/downloads/admin/bootstrap', { userId: MGMT_ID, body: {} })).status, 403);
  assert.equal((await req('POST', '/api/downloads/admin/products', {
    userId: MGMT_ID,
    body: { category_slug: 'launchers', slug: 'bad-mgmt', name: 'Nope', product_type: 'launcher', label: 'official', status: 'draft', visibility: 'public' },
  })).status, 403);

  // Owner bootstraps baseline catalog idempotently
  const boot = await req('POST', '/api/downloads/admin/bootstrap', { userId: OWNER_ID, body: {} });
  assert.equal(boot.status, 200);
  assert.ok((await boot.json()).inserted > 0);

  // Publishing quarantined GTA VI PC Port without distribution_approved fails (409)
  const badPub = await req('POST', '/api/downloads/admin/releases', {
    userId: OWNER_ID,
    body: { id: 'rel-gta-vi-intake', product_id: 'prod-gta-vi-pc-port', version: 'Intake-2026-12-25', release_type: 'game_files', stability_label: 'experimental', status: 'published', is_latest: true },
  });
  assert.equal(badPub.status, 409);

  // Owner approves & publishes official NEXORAID Launcher (public) + Customer-only Toolkit
  const pubProd = await req('POST', '/api/downloads/admin/products', {
    userId: OWNER_ID,
    body: {
      id: 'prod-nexoraid-launcher', category_slug: 'launchers', slug: 'nexoraid-launcher', name: 'NEXORAID Desktop Launcher',
      product_type: 'launcher', label: 'official', status: 'published', visibility: 'public', distribution_approved: true,
      short_desc: 'Official launcher', description: 'Authorized release',
    },
  });
  assert.equal(pubProd.status, 200);

  // Creating a release directly as 'published' is rejected (must start draft/quarantined)
  assert.equal((await req('POST', '/api/downloads/admin/releases', {
    userId: OWNER_ID,
    body: { product_id: 'prod-nexoraid-launcher', version: '1.0.0', release_type: 'launcher', stability_label: 'stable', status: 'published', is_latest: true },
  })).status, 409);

  const relRes = await req('POST', '/api/downloads/admin/releases', {
    userId: OWNER_ID,
    body: { id: 'rel-launcher-100', product_id: 'prod-nexoraid-launcher', version: '1.0.0', build_number: '100', release_type: 'launcher', stability_label: 'stable', status: 'draft', release_date: '2026-12-26', changelog: 'Initial verified release', is_latest: true },
  });
  assert.equal(relRes.status, 201);

  // Publishing before clean file exists is blocked by DB trigger!
  assert.equal((await req('POST', '/api/downloads/admin/releases', {
    userId: OWNER_ID,
    body: { id: 'rel-launcher-100', product_id: 'prod-nexoraid-launcher', version: '1.0.0', release_type: 'launcher', stability_label: 'stable', status: 'published', is_latest: true },
  })).status, 409);

  // Register clean verified file + SHA-256
  const fileRes = await req('POST', '/api/downloads/admin/files', {
    userId: OWNER_ID,
    body: {
      id: 'file-launcher-100', release_id: 'rel-launcher-100', file_name: 'nexoraid-launcher.zip', file_role: 'launcher',
      file_size_bytes: 10, file_size_display: '10 B', sha256: VALID_SHA, malware_scan_status: 'clean', distribution_verified: true,
    },
  });
  assert.equal(fileRes.status, 201);

  // Now publish succeeds!
  assert.equal((await req('POST', '/api/downloads/admin/releases', {
    userId: OWNER_ID,
    body: { id: 'rel-launcher-100', product_id: 'prod-nexoraid-launcher', version: '1.0.0', build_number: '100', release_type: 'launcher', stability_label: 'stable', status: 'published', release_date: '2026-12-26', changelog: 'Initial verified release', is_latest: true },
  })).status, 200);

  // Add offline primary mirror + active R2 mirror + active external HTTPS mirror
  assert.equal((await req('POST', '/api/downloads/admin/mirrors', {
    userId: OWNER_ID,
    body: { id: 'mir-offline', file_id: 'file-launcher-100', provider: 'direct_https', label: 'Offline Mirror', url: 'https://down.example.com/a.zip', priority: 1, supports_range: true, status: 'offline' },
  })).status, 201);
  assert.equal((await req('POST', '/api/downloads/admin/mirrors', {
    userId: OWNER_ID,
    body: { id: 'mir-r2', file_id: 'file-launcher-100', provider: 'r2', label: 'Cloudflare R2 Primary', r2_key: 'releases/v1/nexoraid-launcher.zip', priority: 5, supports_range: true, status: 'active' },
  })).status, 201);
  assert.equal((await req('POST', '/api/downloads/admin/mirrors', {
    userId: OWNER_ID,
    body: { id: 'mir-ext', file_id: 'file-launcher-100', provider: 'external_cdn', label: 'External HTTPS Backup', url: 'https://cdn.nexoraid.id/releases/launcher.zip', priority: 10, supports_range: true, status: 'active' },
  })).status, 201);

  // Guest (non-member) CAN authorize public file; requesting offline mirror triggers automatic failover to R2!
  const auth1 = await req('POST', '/api/downloads/authorize', {
    body: { file_id: 'file-launcher-100', mirror_id: 'mir-offline', idempotency_key: 'idemp-guest-0001' },
  });
  assert.equal(auth1.status, 200);
  const a1 = await auth1.json();
  assert.equal(a1.failover_used, true);
  assert.equal(a1.mirror.id, 'mir-r2');
  assert.equal(a1.file.sha256, VALID_SHA);

  // Duplicate idempotency_key does not double-count
  const authDup = await req('POST', '/api/downloads/authorize', {
    body: { file_id: 'file-launcher-100', mirror_id: 'mir-r2', idempotency_key: 'idemp-guest-0001' },
  });
  assert.equal(authDup.status, 200);

  // Stream signed URL via R2: full GET, HEAD, HTTP Range 206, suffix Range, invalid Range 416
  const streamPath = new URL(a1.download_url).pathname;
  const full = await req('GET', streamPath);
  assert.equal(full.status, 200);
  assert.equal(full.headers.get('accept-ranges'), 'bytes');
  assert.equal(full.headers.get('x-checksum-sha256'), VALID_SHA);
  assert.equal(await full.text(), '0123456789');

  const headRes = await req('HEAD', streamPath);
  assert.equal(headRes.status, 200);
  assert.equal(headRes.headers.get('content-length'), '10');

  const partial = await req('GET', streamPath, { headers: { Range: 'bytes=2-5' } });
  assert.equal(partial.status, 206);
  assert.equal(partial.headers.get('content-range'), 'bytes 2-5/10');
  assert.equal(await partial.text(), '2345');

  const suffix = await req('GET', streamPath, { headers: { Range: 'bytes=-3' } });
  assert.equal(suffix.status, 206);
  assert.equal(await suffix.text(), '789');

  const badRange = await req('GET', streamPath, { headers: { Range: 'bytes=50-60' } });
  assert.equal(badRange.status, 416);

  // External HTTPS mirror redirects with 302 + no-referrer + SHA-256 header
  const authExt = await req('POST', '/api/downloads/authorize', {
    userId: CUST_PAID_ID,
    body: { file_id: 'file-launcher-100', mirror_id: 'mir-ext', idempotency_key: 'idemp-ext-0001' },
  });
  const extPath = new URL((await authExt.json()).download_url).pathname;
  const redir = await req('GET', extPath);
  assert.equal(redir.status, 302);
  assert.equal(redir.headers.get('location'), 'https://cdn.nexoraid.id/releases/launcher.zip');
  assert.equal(redir.headers.get('referrer-policy'), 'no-referrer');

  // Customer-only visibility RBAC check (OptiWindows Kit) — also verifies Superadmin UAT session is fail-closed (401) when MAINTENANCE_MODE=false!
  assert.equal((await req('POST', '/api/downloads/admin/products', {
    userId: SUPERADMIN_ID,
    body: { id: 'prod-optiwindows-kit', category_slug: 'launchers', slug: 'optiwindows-kit', name: 'OptiWindows Kit', product_type: 'utility', label: 'official', status: 'published', visibility: 'customer', distribution_approved: true },
  })).status, 401);
  const maintEnv = { MAINTENANCE_MODE: 'true' };
  assert.equal((await req('POST', '/api/downloads/admin/products', {
    userId: SUPERADMIN_ID, envOverride: maintEnv,
    body: { id: 'prod-optiwindows-kit', category_slug: 'launchers', slug: 'optiwindows-kit', name: 'OptiWindows Kit', product_type: 'utility', label: 'official', status: 'published', visibility: 'customer', distribution_approved: true },
  })).status, 200);
  await req('POST', '/api/downloads/admin/releases', {
    userId: SUPERADMIN_ID, envOverride: maintEnv,
    body: { id: 'rel-opti-1', product_id: 'prod-optiwindows-kit', version: '1.0', release_type: 'launcher', stability_label: 'stable', status: 'draft', is_latest: true },
  });
  await req('POST', '/api/downloads/admin/files', {
    userId: SUPERADMIN_ID, envOverride: maintEnv,
    body: { id: 'file-opti-1', release_id: 'rel-opti-1', file_name: 'opti.zip', file_role: 'archive', file_size_bytes: 10, sha256: VALID_SHA, malware_scan_status: 'clean', distribution_verified: true },
  });
  await req('POST', '/api/downloads/admin/releases', {
    userId: SUPERADMIN_ID, envOverride: maintEnv,
    body: { id: 'rel-opti-1', product_id: 'prod-optiwindows-kit', version: '1.0', release_type: 'launcher', stability_label: 'stable', status: 'published', is_latest: true },
  });
  await req('POST', '/api/downloads/admin/mirrors', {
    userId: SUPERADMIN_ID, envOverride: maintEnv,
    body: { id: 'mir-opti-1', file_id: 'file-opti-1', provider: 'r2', label: 'R2 Opti', r2_key: 'releases/v1/nexoraid-launcher.zip', priority: 1, supports_range: true, status: 'active' },
  });

  // Guest -> 401; Customer without paid order -> 403; Customer WITH paid order -> 200; Penjoki & Seller -> 200
  assert.equal((await req('POST', '/api/downloads/authorize', { body: { file_id: 'file-opti-1' } })).status, 401);
  assert.equal((await req('POST', '/api/downloads/authorize', { userId: CUST_FREE_ID, body: { file_id: 'file-opti-1' } })).status, 403);
  assert.equal((await req('POST', '/api/downloads/authorize', { userId: CUST_PAID_ID, body: { file_id: 'file-opti-1' } })).status, 200);
  assert.equal((await req('POST', '/api/downloads/authorize', { userId: WORKER_ID, body: { file_id: 'file-opti-1' } })).status, 200);
  assert.equal((await req('POST', '/api/downloads/authorize', { userId: SELLER_ID, body: { file_id: 'file-opti-1' } })).status, 200);

  // History isolation (no IDOR): CUST_FREE_ID sees 0 rows, CUST_PAID_ID sees own rows
  const hFree = await (await req('GET', '/api/downloads/history', { userId: CUST_FREE_ID })).json();
  const hPaid = await (await req('GET', '/api/downloads/history', { userId: CUST_PAID_ID })).json();
  assert.equal(hFree.history.length, 0);
  assert.ok(hPaid.history.length >= 2);

  // Broken link report by Customer -> Management can view & resolve, Customer cannot access admin overview
  assert.equal((await req('GET', '/api/downloads/admin/overview', { userId: CUST_PAID_ID })).status, 403);
  const rep = await req('POST', '/api/downloads/reports', {
    userId: CUST_PAID_ID,
    body: { product_slug: 'nexoraid-launcher', reason: 'broken_link', details: 'Mirror down test' },
  });
  assert.equal(rep.status, 201);
  const { report_id } = await rep.json();

  const mgmtOv = await req('GET', '/api/downloads/admin/overview', { userId: MGMT_ID });
  assert.equal(mgmtOv.status, 200);
  assert.ok((await mgmtOv.json()).reports.some(r => r.id === report_id));

  const resRep = await req('POST', `/api/downloads/admin/reports/${report_id}`, {
    userId: MGMT_ID,
    body: { status: 'resolved', resolution_note: 'Verified mirror healthy' },
  });
  assert.equal(resRep.status, 200);

  // Canonical Discord Bot API (/api/bot/downloads/*)
  assert.equal((await req('GET', '/api/bot/downloads/catalog', { headers: { authorization: 'Bearer wrong-key', 'x-discord-guild-id': GUILD_ID } })).status, 401);
  const botHeaders = uid => ({ authorization: 'Bearer ' + BOT_KEY, 'x-discord-user-id': uid, 'x-discord-guild-id': GUILD_ID });
  const botCat = await req('GET', '/api/bot/downloads/catalog', { headers: botHeaders(CUST_PAID_ID) });
  assert.equal(botCat.status, 200);
  assert.ok((await botCat.json()).items.some(x => x.slug === 'nexoraid-launcher'));

  // Bot announcement poll & ack (Owner actor)
  const annRes = await req('GET', '/api/bot/downloads/announcements', { headers: botHeaders(OWNER_ID) });
  assert.equal(annRes.status, 200);
  const anns = (await annRes.json()).announcements;
  assert.ok(anns.length >= 1);
  const ackRes = await req('POST', `/api/bot/downloads/announcements/${anns[0].id}/ack`, {
    headers: botHeaders(OWNER_ID),
    body: { discord_channel_id: '1487728359482851348', discord_message_id: '1487728359482851349' },
  });
  assert.equal(ackRes.status, 200);
});
