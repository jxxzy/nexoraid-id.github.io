// Canonical Download Center backend module for NEXORAID Website & HYPEBOTX Discord Bot.
// Enforces fail-closed distribution approval, malware scan gating, RBAC, SSRF/open-redirect protection,
// HMAC-SHA256 time-limited signed URLs, HTTP Range support (R2), mirror health checks & automatic failover.

const SLUG_RE = /^[a-z0-9][a-z0-9-]{1,78}[a-z0-9]$/;
const ID_RE = /^[a-zA-Z0-9_-]{3,64}$/;
const SHA256_RE = /^[a-f0-9]{64}$/;
const PRODUCT_TYPES = new Set(['launcher', 'game_files', 'patch', 'mod', 'software', 'utility']);
const LABELS = new Set(['official', 'unofficial', 'experimental', 'stable', 'beta']);
const PRODUCT_STATUSES = new Set(['published', 'coming_soon', 'maintenance', 'unavailable', 'quarantined', 'draft', 'archived']);
const RELEASE_TYPES = new Set(['launcher', 'game_files', 'patch', 'hotfix', 'update']);
const RELEASE_STATUSES = new Set(['published', 'draft', 'quarantined', 'maintenance', 'unavailable', 'archived']);
const FILE_ROLES = new Set(['launcher', 'game_part', 'patch', 'hotfix', 'archive', 'checksum', 'guide']);
const SCAN_STATUSES = new Set(['pending', 'clean', 'flagged', 'quarantined']);
const PROVIDERS = new Set(['r2', 'gdrive', 'external_cdn', 'direct_https', 'github_release']);
const MIRROR_STATUSES = new Set(['active', 'degraded', 'offline', 'maintenance', 'quarantined']);
const VISIBILITIES = new Set(['public', 'member', 'customer', 'worker', 'seller', 'management', 'owner']);
const REPORT_REASONS = new Set(['broken_link', 'corrupted_checksum', 'slow_mirror', 'quota_exceeded', 'malware_concern', 'outdated_version', 'other']);
const REPORT_STATUSES = new Set(['open', 'investigating', 'resolved', 'dismissed']);
const ANNOUNCE_KINDS = new Set(['release', 'maintenance', 'broken_link', 'security', 'update']);

const ROLE_RANK = { guest: 0, customer: 1, seller: 2, worker: 3, management: 4, owner: 5, superadmin: 6 };
const SIGNED_TTL_SECONDS = 900; // 15 minutes

// Pure-code canonical baseline entries (0 rows in 0038 DDL so fresh-start & clean-target invariants hold).
// D1 rows override baseline entries by slug/id once Owner bootstraps or creates records.
// Unverified Google Drive intake files remain strictly QUARANTINED until Owner approves distribution rights & malware scan.
export const BASELINE_CATEGORIES = [
  { id: 'cat-launchers', slug: 'launchers', name: 'Launchers & Utilities', description: 'Launcher resmi NEXORAID, utilitas sistem, dan paket optimasi terverifikasi.', badge: 'Official', sort_order: 10 },
  { id: 'cat-gta-vi-pc-port', slug: 'gta-vi-pc-port', name: 'GTA VI PC Port', description: 'Kategori eksperimental komunitas (Unofficial / Experimental). Bukan produk resmi Rockstar Games.', badge: 'Unofficial / Experimental', sort_order: 20 },
  { id: 'cat-patches-mods', slug: 'patches-mods', name: 'Patches, Hotfixes & Mods', description: 'Patch, hotfix, dan modifikasi game yang memiliki izin distribusi terverifikasi.', badge: 'Authorized', sort_order: 30 },
];

export const BASELINE_PRODUCTS = [
  {
    id: 'prod-gta-vi-pc-port',
    category_id: 'cat-gta-vi-pc-port',
    category_slug: 'gta-vi-pc-port',
    category_name: 'GTA VI PC Port',
    category_badge: 'Unofficial / Experimental',
    slug: 'gta-vi-pc-port',
    name: 'GTA VI PC Port (Community Intake)',
    short_desc: 'Arsip intake komunitas GTA VI PC Port (Unofficial / Experimental) — dikarantina menunggu verifikasi izin distribusi & pemindaian malware Owner.',
    description: 'Kategori GTA VI PC Port adalah arsip eksperimental komunitas dengan label Unofficial / Experimental. Paket ini saat ini berada dalam status QUARANTINED dan tidak dapat diunduh publik sebelum verifikasi izin distribusi legal, pemindaian malware lengkap, dan SHA-256 checksum resmi disetujui oleh Owner NEXORAID.',
    product_type: 'game_files',
    label: 'experimental',
    status: 'quarantined',
    visibility: 'member',
    disclaimer: 'UNOFFICIAL / EXPERIMENTAL — Bukan produk resmi Rockstar Games atau Take-Two Interactive. File dikarantina hingga izin distribusi dan pemindaian keamanan diverifikasi Owner.',
    hero_banner_url: '',
    installation_guide: '1. File saat ini masih berstatus QUARANTINED dan belum dibuka untuk unduhan publik.\n2. Setelah Owner memverifikasi izin distribusi & malware scan, panduan instalasi terverifikasi serta checksum SHA-256 akan diaktifkan di halaman ini.\n3. Selalu verifikasi integritas file menggunakan alat SHA-256 Verifier sebelum mengekstrak arsip.',
    min_requirements: 'Belum terverifikasi secara resmi (menunggu validasi build & uji kompatibilitas — tidak ada klaim spesifikasi palsu).',
    rec_requirements: 'Belum terverifikasi secara resmi (akan diperbarui setelah pengujian perangkat keras & build terverifikasi).',
    compatibility_info: 'Windows 64-bit (status kompatibilitas detail menunggu verifikasi build; eksperimental).',
    known_issues: '- Status saat ini: QUARANTINED (izin distribusi & malware scan belum diverifikasi).\n- Versi build, ukuran byte eksak, dan SHA-256 belum dipublikasikan karena file sumber belum dipindai di lingkungan terisolasi.',
    troubleshooting: 'Jika Anda Owner NEXORAID, buka Portal > Download Center untuk melakukan bootstrap data ke D1, mengunggah hasil malware scan + SHA-256 terverifikasi, dan menyetujui izin distribusi hanya jika hak distribusi sah telah dikonfirmasi.',
    download_manager_note: 'Untuk file besar (hingga 250 GB+), disarankan menggunakan Free Download Manager (FDM), Internet Download Manager (IDM), atau aria2c apabila mirror mendukung HTTP Range / Resume.',
    distribution_approved: 0,
    distribution_note: 'Google Drive intake audited 2026-12-26 (folder "GTA 6 - Google Drive": tequila-win64.zip ~26,1 MB & VODKA-Launcher.zip ~25,6 MB, modified 25 Des). Quarantined pending Owner distribution rights verification & malware scan.',
    updated_at: 1798243200,
    releases: [
      {
        id: 'rel-gta-vi-intake',
        version: 'Intake-2026-12-25',
        build_number: 'unverified',
        release_type: 'game_files',
        stability_label: 'experimental',
        status: 'quarantined',
        release_date: '2026-12-25',
        changelog: 'Intake awal dari folder Google Drive Owner ("GTA 6 - Google Drive") pada 26 Desember 2026.\n- Terdeteksi 2 arsip: tequila-win64.zip (~26,1 MB) dan VODKA-Launcher.zip (~25,6 MB).\n- Status dikunci QUARANTINED (unduhan diblokir) sampai izin distribusi dan hasil malware scan disetujui Owner.',
        is_latest: 1,
        files: [
          {
            id: 'file-gta6-tequila',
            file_name: 'tequila-win64.zip',
            file_role: 'game_part',
            part_number: 1,
            total_parts: 3,
            file_size_bytes: 0,
            file_size_display: '≈26,12 MiB (Drive metadata, unverified exact bytes)',
            sha256: null,
            mime_type: 'application/zip',
            malware_scan_status: 'pending',
            malware_scan_at: null,
            malware_scan_note: 'Menunggu malware scan & verifikasi izin distribusi Owner.',
            distribution_verified: 0,
            source_reference: 'owner-gdrive-intake-2026-12-26',
            mirrors: [
              { id: 'mir-gta6-tequila-gd', provider: 'gdrive', label: 'Google Drive Source (Quarantined)', priority: 10, supports_range: 0, max_file_gb: 250, status: 'quarantined', last_health_status: 'quarantined', last_health_at: null },
            ],
          },
          {
            id: 'file-gta6-vodka-launcher',
            file_name: 'VODKA-Launcher.zip',
            file_role: 'launcher',
            part_number: 2,
            total_parts: 3,
            file_size_bytes: 0,
            file_size_display: '≈25,60 MiB (Drive metadata, unverified exact bytes)',
            sha256: null,
            mime_type: 'application/zip',
            malware_scan_status: 'pending',
            malware_scan_at: null,
            malware_scan_note: 'Menunggu malware scan & verifikasi izin distribusi Owner.',
            distribution_verified: 0,
            source_reference: 'owner-gdrive-intake-2026-12-26',
            mirrors: [
              { id: 'mir-gta6-vodka-gd', provider: 'gdrive', label: 'Google Drive Source (Quarantined)', priority: 10, supports_range: 0, max_file_gb: 250, status: 'quarantined', last_health_status: 'quarantined', last_health_at: null },
            ],
          },
          {
            id: 'file-gta6-by-nexora',
            file_name: 'GTA VI BY NEXORA.zip',
            file_role: 'game_part',
            part_number: 3,
            total_parts: 3,
            file_size_bytes: 0,
            file_size_display: '≈214,75 GB / ≈199,96 GiB (Ditahan — verifikasi Owner)',
            sha256: null,
            mime_type: 'application/zip',
            malware_scan_status: 'pending',
            malware_scan_at: null,
            malware_scan_note: 'Arsip besar ditahan sampai hak distribusi, keamanan, dan integritas SHA-256 diverifikasi Owner.',
            distribution_verified: 0,
            source_reference: 'owner-gdrive-intake-2026-12-26',
            mirrors: [
              { id: 'mir-gta6-nexora-gd', provider: 'gdrive', label: 'Google Drive Archive (Quarantined / Held)', priority: 10, supports_range: 0, max_file_gb: 250, status: 'quarantined', last_health_status: 'quarantined', last_health_at: null },
            ],
          },
        ],
      },
    ],
  },
  {
    id: 'prod-nexoraid-launcher',
    category_id: 'cat-launchers',
    category_slug: 'launchers',
    category_name: 'Launchers & Utilities',
    category_badge: 'Official',
    slug: 'nexoraid-launcher',
    name: 'NEXORAID Desktop Launcher',
    short_desc: 'Launcher resmi NEXORAID untuk kelola unduhan, verifikasi SHA-256 otomatis, dan pembaruan utilitas (Coming Soon).',
    description: 'NEXORAID Desktop Launcher sedang dalam tahap persiapan rilis resmi. Akan mendukung direct-to-storage download via Cloudflare R2 dengan HTTP Range resume dan verifikasi integritas SHA-256 otomatis.',
    product_type: 'launcher',
    label: 'official',
    status: 'coming_soon',
    visibility: 'public',
    disclaimer: 'Produk resmi ekosistem NEXORAID. Build rilis pertama akan diumumkan melalui Website Download Center & HYPEBOTX Discord.',
    hero_banner_url: '',
    installation_guide: 'Panduan instalasi lengkap akan dipublikasikan bersamaan dengan rilis perdana NEXORAID Desktop Launcher.',
    min_requirements: 'Windows 10/11 64-bit, koneksi internet stabil.',
    rec_requirements: 'Windows 11 64-bit, SSD dengan ruang kosong minimal 500 MB.',
    compatibility_info: 'Windows 10 & Windows 11 (x64).',
    known_issues: 'Belum ada rilis publik (Coming Soon).',
    troubleshooting: 'Pantau pengumuman di Discord NEXORAID (/downloadstatus) atau halaman ini untuk jadwal rilis.',
    download_manager_note: 'Mendukung HTTP Range resume dan multi-mirror failover saat rilis aktif.',
    distribution_approved: 0,
    distribution_note: 'Official NEXORAID product placeholder (coming_soon).',
    updated_at: 1798243200,
    releases: [],
  },
  {
    id: 'prod-optiwindows-kit',
    category_id: 'cat-launchers',
    category_slug: 'launchers',
    category_name: 'Launchers & Utilities',
    category_badge: 'Official',
    slug: 'optiwindows-kit',
    name: 'NEXORAID OptiWindows Toolkit',
    short_desc: 'Paket utilitas resmi untuk pelanggan layanan Optimasi Windows NEXORAID (Coming Soon — khusus Customer terverifikasi).',
    description: 'Paket skrip & utilitas resmi pendamping layanan OptiWindows NEXORAID. Hak akses terbatas untuk pelanggan dengan pesanan layanan OptiWindows terverifikasi.',
    product_type: 'utility',
    label: 'official',
    status: 'coming_soon',
    visibility: 'customer',
    disclaimer: 'Hanya untuk pelanggan layanan NEXORAID OptiWindows terverifikasi.',
    hero_banner_url: '',
    installation_guide: 'Akan tersedia bagi pelanggan OptiWindows yang telah menyelesaikan verifikasi pesanan.',
    min_requirements: 'Windows 10/11 64-bit dengan hak akses Administrator.',
    rec_requirements: 'Windows 11 64-bit + System Restore Point aktif sebelum optimasi.',
    compatibility_info: 'Windows 10 (22H2+) & Windows 11.',
    known_issues: 'Belum ada rilis publik (Coming Soon).',
    troubleshooting: 'Hubungi tim NEXORAID melalui tiket Discord jika membutuhkan bantuan instalasi.',
    download_manager_note: 'File utilitas ringan, dapat diunduh langsung dari browser.',
    distribution_approved: 0,
    distribution_note: 'Official NEXORAID customer toolkit placeholder (coming_soon).',
    updated_at: 1798243200,
    releases: [],
  },
];

function formatBaselineProductSummary(p) {
  const latest = p.releases?.[0] || null;
  return {
    id: p.id,
    slug: p.slug,
    name: p.name,
    short_desc: p.short_desc,
    category_slug: p.category_slug,
    category_name: p.category_name,
    category_badge: p.category_badge,
    product_type: p.product_type,
    label: p.label,
    status: p.status,
    visibility: p.visibility,
    disclaimer: p.disclaimer,
    hero_banner_url: p.hero_banner_url,
    distribution_approved: p.distribution_approved === 1,
    latest_version: latest?.version || null,
    latest_build: latest?.build_number || null,
    latest_release_date: latest?.release_date || null,
    latest_release_status: latest?.status || null,
    download_count: 0,
    can_download: false,
    access_reason: p.status === 'quarantined' ? 'File dikarantina: menunggu verifikasi izin distribusi dan keamanan Owner.' : 'Rilis belum tersedia (Coming Soon).',
    updated_at: p.updated_at,
    is_baseline: true,
  };
}
const now = () => Math.floor(Date.now() / 1000);
const json = (data, status = 200, extra = {}) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...extra },
  });
const err = (message, status = 400) => json({ error: message }, status);
const str = (v, max = 4000) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

export function isOwnerOrSuperadmin(user) {
  return Boolean(user && (user.role === 'owner' || user.is_uat_superadmin === true));
}
export function isStaffOverseer(user) {
  return Boolean(user && (isOwnerOrSuperadmin(user) || user.role === 'management'));
}
function effectiveRole(user) {
  if (!user) return 'guest';
  if (user.is_uat_superadmin === true) return 'superadmin';
  return user.role || 'customer';
}

// Strict SSRF & Open Redirect protection: HTTPS only, no credentials, no loopback/private/link-local/metadata hosts.
export function validateSafeMirrorUrl(raw) {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 2048) return null;
  let u;
  try { u = new URL(trimmed); } catch { return null; }
  if (u.protocol !== 'https:' || u.username || u.password) return null;
  const host = u.hostname.toLowerCase();
  if (!host || host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal') || host === 'metadata.google.internal') return null;
  // Block IPv4 literals in private, loopback, link-local, CGNAT, or metadata ranges
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host)) {
    const parts = host.split('.').map(Number);
    if (parts.some(n => n > 255)) return null;
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127)) return null;
  }
  // Block IPv6 literals / brackets
  if (host.includes(':') || host.startsWith('[')) return null;
  return u.href;
}

export function validateSafeR2Key(raw) {
  if (typeof raw !== 'string') return '';
  const k = raw.trim();
  if (!k) return '';
  if (k.length > 512 || k.startsWith('/') || k.includes('..') || k.includes('\\') || /[\x00-\x1f\x7f]/.test(k)) return null;
  if (!/^[a-zA-Z0-9._/-]+$/.test(k)) return null;
  return k;
}

const b64uEncode = bytes => btoa(String.fromCharCode(...new Uint8Array(bytes))).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
const b64uDecode = value => {
  try {
    const raw = atob(value.replaceAll('-', '+').replaceAll('_', '/') + '='.repeat((4 - (value.length % 4)) % 4));
    return Uint8Array.from(raw, c => c.charCodeAt(0));
  } catch { return null; }
};

function signingSecret(env) {
  const s = env?.DOWNLOAD_SIGNING_SECRET || env?.NEXORAID_TICKET_MACHINE_KEY || env?.DISCORD_CLIENT_SECRET || '';
  return typeof s === 'string' && s.length >= 16 ? s : null;
}

async function hmacSha256(secret, message) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(message));
  return b64uEncode(new Uint8Array(sig));
}

function constantEqualStr(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export async function signDownloadToken(payload, env) {
  const secret = signingSecret(env);
  if (!secret) throw Error('Download signing key unavailable');
  const body = b64uEncode(new TextEncoder().encode(JSON.stringify(payload)));
  const sig = await hmacSha256(secret, 'nexo-dl-v1.' + body);
  return `${body}.${sig}`;
}

export async function verifyDownloadToken(token, env, current = now()) {
  const secret = signingSecret(env);
  if (!secret || typeof token !== 'string' || token.length > 2048) return { ok: false, status: 403, error: 'Token unduhan tidak valid.' };
  const parts = token.split('.');
  if (parts.length !== 2) return { ok: false, status: 403, error: 'Token unduhan tidak valid.' };
  const [body, sig] = parts;
  const expectedSig = await hmacSha256(secret, 'nexo-dl-v1.' + body);
  if (!constantEqualStr(sig, expectedSig)) return { ok: false, status: 403, error: 'Tanda tangan token unduhan tidak valid.' };
  const raw = b64uDecode(body);
  if (!raw) return { ok: false, status: 403, error: 'Payload token rusak.' };
  let payload;
  try { payload = JSON.parse(new TextDecoder().decode(raw)); } catch { return { ok: false, status: 403, error: 'Payload token tidak valid.' }; }
  if (!payload || typeof payload !== 'object' || !Number.isInteger(payload.exp)) return { ok: false, status: 403, error: 'Token tidak lengkap.' };
  if (payload.exp < current) return { ok: false, status: 410, error: 'Tautan unduhan sudah kedaluwarsa. Minta tautan baru dari halaman Download Center.' };
  return { ok: true, payload };
}

export async function downloadCenterReady(db) {
  if (!db) return false;
  try {
    const row = await db.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE type='view' AND name='download_center_v38'").first();
    return row?.n === 1;
  } catch { return false; }
}

async function auditDownload(db, user, action, targetType, targetId, details = {}) {
  await db.prepare(
    'INSERT INTO download_audit_logs(id,actor_id,actor_role,action,target_type,target_id,details_json,created_at) VALUES(?,?,?,?,?,?,?,?)'
  ).bind(
    'dla-' + crypto.randomUUID().slice(0, 16),
    user?.id || 'system',
    effectiveRole(user),
    action,
    targetType,
    targetId,
    JSON.stringify(details).slice(0, 4000),
    now()
  ).run();
}

export async function canActorDownload(db, product, user) {
  if (!product || product.deleted_at) return { allowed: false, reason: 'Produk tidak ditemukan.' };
  if (product.status === 'maintenance') return { allowed: false, reason: 'Unduhan sedang dalam pemeliharaan.' };
  if (product.status === 'coming_soon') return { allowed: false, reason: 'Rilis belum tersedia (Coming Soon).' };
  if (product.status === 'quarantined' || product.distribution_approved !== 1) return { allowed: false, reason: 'File dikarantina: menunggu verifikasi izin distribusi dan keamanan Owner.' };
  if (product.status === 'unavailable' || product.status === 'archived' || product.status === 'draft') {
    if (!isOwnerOrSuperadmin(user)) return { allowed: false, reason: 'File saat ini tidak tersedia.' };
  }
  if (isOwnerOrSuperadmin(user)) return { allowed: true, reason: 'owner_override' };

  const role = effectiveRole(user);
  // Check explicit deny or grant in download_permissions
  const perms = (await db.prepare(
    'SELECT grant_type, grant_value, can_download FROM download_permissions WHERE product_id=? AND deleted_at IS NULL'
  ).bind(product.id).all()).results || [];

  if (user?.id) {
    const userPerm = perms.find(p => p.grant_type === 'user' && p.grant_value === user.id);
    if (userPerm) return { allowed: userPerm.can_download === 1, reason: userPerm.can_download === 1 ? 'user_grant' : 'Akses unduhan dicabut untuk akun ini.' };
  }
  const rolePerm = perms.find(p => p.grant_type === 'role' && p.grant_value === role);
  if (rolePerm) return { allowed: rolePerm.can_download === 1, reason: rolePerm.can_download === 1 ? 'role_grant' : 'Peran Anda tidak diizinkan mengunduh file ini.' };

  if (product.visibility === 'public') return { allowed: true, reason: 'public' };
  if (!user) return { allowed: false, reason: 'Silakan login dengan akun Discord untuk mengunduh file ini.' };
  if (product.visibility === 'member') return { allowed: true, reason: 'member' };
  if (product.visibility === 'customer') {
    if (ROLE_RANK[role] >= ROLE_RANK.seller) return { allowed: true, reason: 'staff_or_partner' };
    // Check order_service grants or any paid/completed order
    const serviceGrants = perms.filter(p => p.grant_type === 'order_service' && p.can_download === 1).map(p => p.grant_value);
    if (serviceGrants.length) {
      const placeholders = serviceGrants.map(() => '?').join(',');
      const match = await db.prepare(
        `SELECT o.id FROM orders o JOIN order_finance f ON f.order_id=o.id WHERE o.customer_id=? AND f.state='paid' AND o.status!='cancelled' AND o.service_id IN (${placeholders}) LIMIT 1`
      ).bind(user.id, ...serviceGrants).first();
      return match ? { allowed: true, reason: 'order_service_entitlement' } : { allowed: false, reason: 'Khusus pelanggan dengan pesanan berbayar pada layanan terkait.' };
    }
    const anyPaid = await db.prepare(
      "SELECT o.id FROM orders o JOIN order_finance f ON f.order_id=o.id WHERE o.customer_id=? AND f.state='paid' AND o.status!='cancelled' LIMIT 1"
    ).bind(user.id).first();
    return anyPaid ? { allowed: true, reason: 'customer_paid_order' } : { allowed: false, reason: 'Khusus pelanggan terverifikasi dengan pesanan berbayar.' };
  }
  if (product.visibility === 'seller') return (role === 'seller' || user.seller_access || ROLE_RANK[role] >= ROLE_RANK.management) ? { allowed: true, reason: 'seller' } : { allowed: false, reason: 'Khusus mitra Seller.' };
  if (product.visibility === 'worker') return (role === 'worker' || user.worker_access || ROLE_RANK[role] >= ROLE_RANK.management) ? { allowed: true, reason: 'worker' } : { allowed: false, reason: 'Khusus Penjoki.' };
  if (product.visibility === 'management') return ROLE_RANK[role] >= ROLE_RANK.management ? { allowed: true, reason: 'management' } : { allowed: false, reason: 'Khusus Management/Owner.' };
  return { allowed: false, reason: 'Khusus Owner.' };
}

function sanitizeMirrorForPublic(mirror, fileVerified, canSeeRaw) {
  // Never expose raw private storage keys or quarantined URLs publicly.
  return {
    id: mirror.id,
    file_id: mirror.file_id,
    provider: mirror.provider,
    label: mirror.label,
    priority: mirror.priority,
    supports_range: mirror.supports_range === 1,
    max_file_gb: mirror.max_file_gb,
    status: mirror.status,
    requires_signed_url: mirror.requires_signed_url === 1,
    last_checked_at: mirror.last_checked_at,
    last_http_status: mirror.last_http_status,
    last_latency_ms: mirror.last_latency_ms,
    ...(canSeeRaw ? { url: mirror.url, r2_key: mirror.r2_key } : { available: fileVerified && mirror.status === 'active' }),
  };
}

function parseByteRange(rangeHeader, totalSize) {
  if (!rangeHeader || typeof rangeHeader !== 'string' || !Number.isInteger(totalSize) || totalSize <= 0) return null;
  const m = rangeHeader.trim().match(/^bytes=(\d*)-(\d*)$/);
  if (!m) return { invalid: true };
  let start = m[1] === '' ? null : Number(m[1]);
  let end = m[2] === '' ? null : Number(m[2]);
  if (start === null && end === null) return { invalid: true };
  if (start === null) {
    // Suffix range: bytes=-500
    if (!Number.isInteger(end) || end <= 0) return { invalid: true };
    start = Math.max(0, totalSize - end);
    end = totalSize - 1;
  } else {
    if (!Number.isInteger(start) || start < 0 || start >= totalSize) return { invalid: true };
    end = end === null ? totalSize - 1 : Math.min(end, totalSize - 1);
    if (!Number.isInteger(end) || end < start) return { invalid: true };
  }
  return { offset: start, length: end - start + 1, start, end };
}

export async function handlePublicDownloads({ p, m, url, r, env, user = null }) {
  if (!env?.DB || !(await downloadCenterReady(env.DB))) {
    return err('Modul Download Center belum aktif pada schema database saat ini.', 503);
  }
  const db = env.DB;
  const owner = isOwnerOrSuperadmin(user);

  // GET /api/downloads/status
  if (p === '/api/downloads/status' && m === 'GET') {
    const [prodStats, mirrorStats, openReports, announcements] = await Promise.all([
      db.prepare("SELECT status, COUNT(*) AS n FROM download_products WHERE deleted_at IS NULL GROUP BY status").all(),
      db.prepare("SELECT status, COUNT(*) AS n FROM download_mirrors WHERE deleted_at IS NULL GROUP BY status").all(),
      db.prepare("SELECT COUNT(*) AS n FROM download_reports WHERE status IN ('open','investigating')").first(),
      db.prepare("SELECT id, product_id, release_id, kind, title, body, published_at, created_at FROM download_announcements ORDER BY created_at DESC LIMIT 10").all(),
    ]);
    const prodByStatus = Object.fromEntries((prodStats.results || []).map(x => [x.status, x.n]));
    if (!Object.keys(prodByStatus).length) {
      for (const bp of BASELINE_PRODUCTS) prodByStatus[bp.status] = (prodByStatus[bp.status] || 0) + 1;
    }
    const mirrorByStatus = Object.fromEntries((mirrorStats.results || []).map(x => [x.status, x.n]));
    if (!Object.keys(mirrorByStatus).length) {
      for (const bp of BASELINE_PRODUCTS) for (const br of bp.releases || []) for (const bf of br.files || []) for (const bm of bf.mirrors || []) mirrorByStatus[bm.status] = (mirrorByStatus[bm.status] || 0) + 1;
    }
    return json({
      maintenance: env.MAINTENANCE_MODE === 'true',
      download_center_maintenance: env.DOWNLOAD_CENTER_MAINTENANCE === 'true',
      r2_configured: Boolean(env.DOWNLOADS_R2),
      products_by_status: prodByStatus,
      mirrors_by_status: mirrorByStatus,
      open_reports: openReports?.n || 0,
      announcements: announcements.results || [],
    });
  }

  // GET /api/downloads/catalog
  if (p === '/api/downloads/catalog' && m === 'GET') {
    const q = str(url.searchParams.get('q') || '', 100).toLowerCase();
    const category = str(url.searchParams.get('category') || '', 64);
    const type = str(url.searchParams.get('type') || '', 32);
    const label = str(url.searchParams.get('label') || '', 32);
    const statusFilter = str(url.searchParams.get('status') || '', 32);
    const sort = str(url.searchParams.get('sort') || 'sort', 24);
    const page = Math.max(1, Math.min(100, Number(url.searchParams.get('page') || 1) || 1));
    const limit = Math.max(1, Math.min(50, Number(url.searchParams.get('limit') || 12) || 12));

    const dbCats = (await db.prepare('SELECT id, slug, name, description, badge, sort_order FROM download_categories WHERE deleted_at IS NULL AND is_active=1 ORDER BY sort_order ASC, name ASC').all()).results || [];
    const catMap = new Map(BASELINE_CATEGORIES.map(c => [c.slug, c]));
    for (const c of dbCats) catMap.set(c.slug, c);
    const cats = [...catMap.values()].sort((a, b) => (a.sort_order - b.sort_order) || a.name.localeCompare(b.name));
    const where = ['p.deleted_at IS NULL'];
    const binds = [];
    if (!owner) where.push("p.status NOT IN ('draft','archived')");
    if (category) { where.push('c.slug=?'); binds.push(category); }
    if (type && PRODUCT_TYPES.has(type)) { where.push('p.product_type=?'); binds.push(type); }
    if (label && LABELS.has(label)) { where.push('p.label=?'); binds.push(label); }
    if (statusFilter && PRODUCT_STATUSES.has(statusFilter)) { where.push('p.status=?'); binds.push(statusFilter); }
    if (q) { where.push('(lower(p.name) LIKE ? OR lower(p.short_desc) LIKE ? OR lower(p.slug) LIKE ?)'); const like = `%${q}%`; binds.push(like, like, like); }

    const orderBy = sort === 'name' ? 'p.name ASC' : sort === 'updated' ? 'p.updated_at DESC' : sort === 'popular' ? 'download_count DESC, p.name ASC' : 'c.sort_order ASC, p.name ASC';
    const sql = `
      SELECT p.*, c.slug AS category_slug, c.name AS category_name, c.badge AS category_badge,
        (SELECT r.version FROM download_releases r WHERE r.product_id=p.id AND r.deleted_at IS NULL ORDER BY r.is_latest DESC, r.created_at DESC LIMIT 1) AS latest_version,
        (SELECT r.build_number FROM download_releases r WHERE r.product_id=p.id AND r.deleted_at IS NULL ORDER BY r.is_latest DESC, r.created_at DESC LIMIT 1) AS latest_build,
        (SELECT r.release_date FROM download_releases r WHERE r.product_id=p.id AND r.deleted_at IS NULL ORDER BY r.is_latest DESC, r.created_at DESC LIMIT 1) AS latest_release_date,
        (SELECT r.status FROM download_releases r WHERE r.product_id=p.id AND r.deleted_at IS NULL ORDER BY r.is_latest DESC, r.created_at DESC LIMIT 1) AS latest_release_status,
        (SELECT COUNT(*) FROM download_events e WHERE e.product_id=p.id AND e.event_type='authorize') AS download_count
      FROM download_products p
      JOIN download_categories c ON c.id=p.category_id
      WHERE ${where.join(' AND ')}
      ORDER BY ${orderBy}`;
    const dbRows = (await db.prepare(sql).bind(...binds).all()).results || [];
    const existingSlugs = new Set((await db.prepare('SELECT slug FROM download_products').all()).results?.map(x => x.slug) || []);
    const mergedItems = [];
    for (const row of dbRows) {
      const access = await canActorDownload(db, row, user);
      mergedItems.push({
        id: row.id,
        slug: row.slug,
        name: row.name,
        short_desc: row.short_desc,
        category_slug: row.category_slug,
        category_name: row.category_name,
        category_badge: row.category_badge,
        product_type: row.product_type,
        label: row.label,
        status: row.status,
        visibility: row.visibility,
        disclaimer: row.disclaimer,
        hero_banner_url: row.hero_banner_url,
        distribution_approved: row.distribution_approved === 1,
        latest_version: row.latest_version || null,
        latest_build: row.latest_build || null,
        latest_release_date: row.latest_release_date || null,
        latest_release_status: row.latest_release_status || null,
        download_count: row.download_count || 0,
        can_download: access.allowed,
        access_reason: access.reason,
        updated_at: row.updated_at,
      });
    }
    for (const bp of BASELINE_PRODUCTS) {
      if (existingSlugs.has(bp.slug)) continue;
      if (category && bp.category_slug !== category) continue;
      if (type && PRODUCT_TYPES.has(type) && bp.product_type !== type) continue;
      if (label && LABELS.has(label) && bp.label !== label) continue;
      if (statusFilter && PRODUCT_STATUSES.has(statusFilter) && bp.status !== statusFilter) continue;
      if (q && !(bp.name.toLowerCase().includes(q) || bp.short_desc.toLowerCase().includes(q) || bp.slug.includes(q))) continue;
      mergedItems.push(formatBaselineProductSummary(bp));
    }
    if (sort === 'name') mergedItems.sort((a, b) => a.name.localeCompare(b.name));
    else if (sort === 'updated') mergedItems.sort((a, b) => (b.updated_at || 0) - (a.updated_at || 0));
    else if (sort === 'popular') mergedItems.sort((a, b) => (b.download_count - a.download_count) || a.name.localeCompare(b.name));
    const total = mergedItems.length;
    const offset = (page - 1) * limit;
    const items = mergedItems.slice(offset, offset + limit);
    return json({
      maintenance: env.DOWNLOAD_CENTER_MAINTENANCE === 'true',
      categories: cats,
      items,
      pagination: { page, limit, total, pages: Math.max(1, Math.ceil(total / limit)) },
    });
  }

  // GET /api/downloads/products/:slug
  const prodMatch = p.match(/^\/api\/downloads\/products\/([a-z0-9-]{2,80})$/);
  if (prodMatch && m === 'GET') {
    const slug = prodMatch[1];
    const product = await db.prepare(
      'SELECT p.*, c.slug AS category_slug, c.name AS category_name, c.badge AS category_badge FROM download_products p JOIN download_categories c ON c.id=p.category_id WHERE p.slug=? AND p.deleted_at IS NULL'
    ).bind(slug).first();
    if (!product) {
      const bp = BASELINE_PRODUCTS.find(x => x.slug === slug);
      const deletedRow = await db.prepare('SELECT id FROM download_products WHERE slug=?').bind(slug).first();
      if (!bp || deletedRow) return err('Produk download tidak ditemukan.', 404);
      return json({
        product: {
          id: bp.id, slug: bp.slug, name: bp.name, short_desc: bp.short_desc, description: bp.description,
          category_slug: bp.category_slug, category_name: bp.category_name, category_badge: bp.category_badge,
          product_type: bp.product_type, label: bp.label, status: bp.status, visibility: bp.visibility,
          disclaimer: bp.disclaimer, hero_banner_url: bp.hero_banner_url, installation_guide: bp.installation_guide,
          min_requirements: bp.min_requirements, rec_requirements: bp.rec_requirements, compatibility_info: bp.compatibility_info,
          known_issues: bp.known_issues, troubleshooting: bp.troubleshooting, download_manager_note: bp.download_manager_note,
          distribution_approved: false, distribution_note: bp.distribution_note, download_count: 0,
          can_download: false,
          access_reason: bp.status === 'quarantined' ? 'File dikarantina: menunggu verifikasi izin distribusi dan keamanan Owner.' : 'Rilis belum tersedia (Coming Soon).',
          updated_at: bp.updated_at, is_baseline: true,
        },
        releases: (bp.releases || []).map(rel => ({
          id: rel.id, version: rel.version, build_number: rel.build_number, release_type: rel.release_type,
          stability_label: rel.stability_label, status: rel.status, release_date: rel.release_date,
          changelog: rel.changelog, is_latest: rel.is_latest === 1, published_at: null,
          files: (rel.files || []).map(f => ({
            id: f.id, file_name: f.file_name, file_role: f.file_role, part_number: f.part_number,
            total_parts: f.total_parts, file_size_bytes: f.file_size_bytes, file_size_display: f.file_size_display,
            sha256: f.sha256, mime_type: f.mime_type, malware_scan_status: f.malware_scan_status,
            malware_scan_at: f.malware_scan_at, malware_scan_note: f.malware_scan_note,
            distribution_verified: false, downloadable: false,
            ...(owner ? { source_reference: f.source_reference } : {}),
            mirrors: (f.mirrors || []).map(mir => sanitizeMirrorForPublic(mir, false, owner)),
          })),
        })),
      });
    }
    if (!owner && ['draft', 'archived'].includes(product.status)) return err('Produk download tidak ditemukan.', 404);
    const access = await canActorDownload(db, product, user);
    const relWhere = owner ? 'product_id=? AND deleted_at IS NULL' : "product_id=? AND deleted_at IS NULL AND status NOT IN ('draft','archived')";
    const releases = (await db.prepare(`SELECT * FROM download_releases WHERE ${relWhere} ORDER BY is_latest DESC, created_at DESC LIMIT 30`).bind(product.id).all()).results || [];
    const relIds = releases.map(x => x.id);
    let filesByRel = new Map();
    let mirrorsByFile = new Map();
    if (relIds.length) {
      const ph = relIds.map(() => '?').join(',');
      const files = (await db.prepare(`SELECT * FROM download_files WHERE release_id IN (${ph}) AND deleted_at IS NULL ORDER BY part_number ASC, file_name ASC`).bind(...relIds).all()).results || [];
      const fIds = files.map(f => f.id);
      if (fIds.length) {
        const fph = fIds.map(() => '?').join(',');
        const mirrors = (await db.prepare(`SELECT * FROM download_mirrors WHERE file_id IN (${fph}) AND deleted_at IS NULL ORDER BY priority ASC`).bind(...fIds).all()).results || [];
        for (const mir of mirrors) {
          if (!mirrorsByFile.has(mir.file_id)) mirrorsByFile.set(mir.file_id, []);
          mirrorsByFile.get(mir.file_id).push(mir);
        }
      }
      for (const f of files) {
        if (!filesByRel.has(f.release_id)) filesByRel.set(f.release_id, []);
        const verified = f.distribution_verified === 1 && f.malware_scan_status === 'clean' && Boolean(f.sha256);
        filesByRel.get(f.release_id).push({
          id: f.id,
          file_name: f.file_name,
          file_role: f.file_role,
          part_number: f.part_number,
          total_parts: f.total_parts,
          file_size_bytes: f.file_size_bytes,
          file_size_display: f.file_size_display,
          sha256: f.sha256,
          mime_type: f.mime_type,
          malware_scan_status: f.malware_scan_status,
          malware_scan_at: f.malware_scan_at,
          malware_scan_note: f.malware_scan_note,
          distribution_verified: f.distribution_verified === 1,
          downloadable: access.allowed && verified,
          ...(owner ? { source_reference: f.source_reference } : {}),
          mirrors: (mirrorsByFile.get(f.id) || []).map(mir => sanitizeMirrorForPublic(mir, verified, owner)),
        });
      }
    }
    const dlCount = await db.prepare("SELECT COUNT(*) AS n FROM download_events WHERE product_id=? AND event_type='authorize'").bind(product.id).first();
    return json({
      product: {
        id: product.id,
        slug: product.slug,
        name: product.name,
        short_desc: product.short_desc,
        description: product.description,
        category_slug: product.category_slug,
        category_name: product.category_name,
        category_badge: product.category_badge,
        product_type: product.product_type,
        label: product.label,
        status: product.status,
        visibility: product.visibility,
        disclaimer: product.disclaimer,
        hero_banner_url: product.hero_banner_url,
        installation_guide: product.installation_guide,
        min_requirements: product.min_requirements,
        rec_requirements: product.rec_requirements,
        compatibility_info: product.compatibility_info,
        known_issues: product.known_issues,
        troubleshooting: product.troubleshooting,
        download_manager_note: product.download_manager_note,
        distribution_approved: product.distribution_approved === 1,
        distribution_note: product.distribution_note,
        download_count: dlCount?.n || 0,
        can_download: access.allowed,
        access_reason: access.reason,
        updated_at: product.updated_at,
      },
      releases: releases.map(rel => ({
        id: rel.id,
        version: rel.version,
        build_number: rel.build_number,
        release_type: rel.release_type,
        stability_label: rel.stability_label,
        status: rel.status,
        release_date: rel.release_date,
        changelog: rel.changelog,
        is_latest: rel.is_latest === 1,
        published_at: rel.published_at,
        files: filesByRel.get(rel.id) || [],
      })),
    });
  }

  // GET /api/downloads/releases/:id
  const relMatch = p.match(/^\/api\/downloads\/releases\/([a-zA-Z0-9_-]{3,64})$/);
  if (relMatch && m === 'GET') {
    const rel = await db.prepare('SELECT r.*, p.slug AS product_slug, p.status AS product_status, p.visibility, p.distribution_approved, p.deleted_at AS product_deleted FROM download_releases r JOIN download_products p ON p.id=r.product_id WHERE r.id=? AND r.deleted_at IS NULL').bind(relMatch[1]).first();
    if (!rel || rel.product_deleted || (!owner && (['draft', 'archived'].includes(rel.status) || ['draft', 'archived'].includes(rel.product_status)))) return err('Rilis tidak ditemukan.', 404);
    const files = (await db.prepare('SELECT * FROM download_files WHERE release_id=? AND deleted_at IS NULL ORDER BY part_number ASC').bind(rel.id).all()).results || [];
    return json({ release: { id: rel.id, product_id: rel.product_id, product_slug: rel.product_slug, version: rel.version, build_number: rel.build_number, release_type: rel.release_type, stability_label: rel.stability_label, status: rel.status, release_date: rel.release_date, changelog: rel.changelog, is_latest: rel.is_latest === 1 }, files: files.map(f => ({ id: f.id, file_name: f.file_name, file_role: f.file_role, file_size_bytes: f.file_size_bytes, file_size_display: f.file_size_display, sha256: f.sha256, malware_scan_status: f.malware_scan_status, distribution_verified: f.distribution_verified === 1 })) });
  }

  // GET /api/downloads/stream/:token (Direct R2 HTTP Range or validated direct-to-storage 302 redirect)
  const streamMatch = p.match(/^\/api\/downloads\/stream\/([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/);
  if (streamMatch && (m === 'GET' || m === 'HEAD')) {
    const check = await verifyDownloadToken(streamMatch[1], env);
    if (!check.ok) return err(check.error, check.status);
    const { file_id, mirror_id, product_id, release_id, actor_id, actor_role } = check.payload;
    const row = await db.prepare(
      `SELECT m.*, f.file_name, f.file_size_bytes, f.sha256, f.mime_type, f.distribution_verified, f.malware_scan_status,
              r.status AS release_status, p.status AS product_status, p.distribution_approved
       FROM download_mirrors m
       JOIN download_files f ON f.id=m.file_id
       JOIN download_releases r ON r.id=f.release_id
       JOIN download_products p ON p.id=r.product_id
       WHERE m.id=? AND f.id=? AND m.deleted_at IS NULL AND f.deleted_at IS NULL AND r.deleted_at IS NULL AND p.deleted_at IS NULL`
    ).bind(mirror_id, file_id).first();
    if (!row || row.product_status !== 'published' || row.release_status !== 'published' || row.product_status === 'quarantined' || row.distribution_approved !== 1 || row.distribution_verified !== 1 || row.malware_scan_status !== 'clean' || row.status !== 'active') {
      return err('File atau mirror tidak lagi tersedia untuk diunduh.', 410);
    }

    // Direct-to-storage Cloudflare R2 streaming with full HTTP Range / Resume support
    if (row.provider === 'r2' && row.r2_key && env.DOWNLOADS_R2) {
      const safeKey = validateSafeR2Key(row.r2_key);
      if (!safeKey) return err('Kunci penyimpanan tidak valid.', 400);
      const head = await env.DOWNLOADS_R2.head(safeKey);
      if (!head) return err('Objek file tidak ditemukan pada penyimpanan R2.', 404);
      const totalSize = head.size;
      const rangeHeader = r.headers.get('Range');
      const parsed = rangeHeader ? parseByteRange(rangeHeader, totalSize) : null;
      if (parsed?.invalid) {
        return new Response(null, { status: 416, headers: { 'content-range': `bytes */${totalSize}`, 'accept-ranges': 'bytes' } });
      }
      const safeName = row.file_name.replace(/[^a-zA-Z0-9._-]/g, '_');
      const headers = new Headers({
        'content-type': row.mime_type || 'application/octet-stream',
        'content-disposition': `attachment; filename="${safeName}"`,
        'accept-ranges': 'bytes',
        'cache-control': 'private, max-age=300',
        'x-content-type-options': 'nosniff',
        ...(row.sha256 ? { 'x-checksum-sha256': row.sha256 } : {}),
        ...(head.httpEtag ? { etag: head.httpEtag } : {}),
      });
      if (m === 'HEAD') {
        headers.set('content-length', String(parsed ? parsed.length : totalSize));
        if (parsed) headers.set('content-range', `bytes ${parsed.start}-${parsed.end}/${totalSize}`);
        return new Response(null, { status: parsed ? 206 : 200, headers });
      }
      const obj = parsed ? await env.DOWNLOADS_R2.get(safeKey, { range: { offset: parsed.offset, length: parsed.length } }) : await env.DOWNLOADS_R2.get(safeKey);
      if (!obj) return err('Gagal membaca objek file.', 404);
      headers.set('content-length', String(parsed ? parsed.length : totalSize));
      if (parsed) headers.set('content-range', `bytes ${parsed.start}-${parsed.end}/${totalSize}`);
      await db.prepare('INSERT INTO download_events(id,product_id,release_id,file_id,mirror_id,actor_id,actor_role,event_type,range_header,http_status,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)').bind(
        'dle-' + crypto.randomUUID().slice(0, 16), product_id, release_id, file_id, mirror_id, actor_id || 'public', actor_role || 'guest', parsed ? 'range_request' : 'redirect', rangeHeader || '', parsed ? 206 : 200, now()
      ).run();
      return new Response(obj.body, { status: parsed ? 206 : 200, headers });
    }

    // Validated direct-to-storage external HTTPS mirror redirect (SSRF & open-redirect guarded)
    const safeUrl = validateSafeMirrorUrl(row.url);
    if (!safeUrl) return err('URL mirror tidak lolos validasi keamanan.', 400);
    await db.prepare('INSERT INTO download_events(id,product_id,release_id,file_id,mirror_id,actor_id,actor_role,event_type,range_header,http_status,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)').bind(
      'dle-' + crypto.randomUUID().slice(0, 16), product_id, release_id, file_id, mirror_id, actor_id || 'public', actor_role || 'guest', 'redirect', r.headers.get('Range') || '', 302, now()
    ).run();
    return new Response(null, {
      status: 302,
      headers: {
        location: safeUrl,
        'cache-control': 'no-store',
        'referrer-policy': 'no-referrer',
        'x-content-type-options': 'nosniff',
        ...(row.sha256 ? { 'x-checksum-sha256': row.sha256 } : {}),
      },
    });
  }

  return null;
}

export async function handleDownloads({ p, m, url, r, env, user, readBody, bot = false }) {
  if (!env?.DB || !(await downloadCenterReady(env.DB))) {
    return err('Modul Download Center belum aktif pada schema database saat ini.', 503);
  }
  const db = env.DB;
  const owner = isOwnerOrSuperadmin(user);
  const staff = isStaffOverseer(user);

  // Allow public authorize for explicitly public products (even if user is null)
  if (p === '/api/downloads/authorize' && m === 'POST') {
    if (env.DOWNLOAD_CENTER_MAINTENANCE === 'true' && !owner) return err('Download Center sedang dalam pemeliharaan.', 503);
    const b = await readBody(r);
    if (!b || !ID_RE.test(b.file_id || '')) return err('ID file tidak valid.', 400);
    const preferredMirror = b.mirror_id ? (ID_RE.test(b.mirror_id) ? b.mirror_id : null) : null;
    if (b.mirror_id && !preferredMirror) return err('ID mirror tidak valid.', 400);
    const idempotencyKey = typeof b.idempotency_key === 'string' && /^[a-zA-Z0-9._-]{8,80}$/.test(b.idempotency_key) ? b.idempotency_key : null;

    const row = await db.prepare(
      `SELECT f.*, r.id AS rel_id, r.version, r.status AS rel_status, p.id AS prod_id, p.slug AS prod_slug, p.name AS prod_name,
              p.status AS prod_status, p.visibility, p.distribution_approved, p.deleted_at AS prod_deleted, p.download_manager_note
       FROM download_files f
       JOIN download_releases r ON r.id=f.release_id
       JOIN download_products p ON p.id=r.product_id
       WHERE f.id=? AND f.deleted_at IS NULL AND r.deleted_at IS NULL AND p.deleted_at IS NULL`
    ).bind(b.file_id).first();
    if (!row) return err('File tidak ditemukan.', 404);

    const productStub = { id: row.prod_id, status: row.prod_status, visibility: row.visibility, distribution_approved: row.distribution_approved, deleted_at: row.prod_deleted };
    const access = await canActorDownload(db, productStub, user);
    if (!access.allowed) {
      await db.prepare('INSERT INTO download_events(id,product_id,release_id,file_id,actor_id,actor_role,event_type,http_status,created_at) VALUES(?,?,?,?,?,?,?,?,?)').bind(
        'dle-' + crypto.randomUUID().slice(0, 16), row.prod_id, row.rel_id, row.id, user?.id || 'public', effectiveRole(user), 'denied', user ? 403 : 401, now()
      ).run();
      return err(access.reason, user ? 403 : 401);
    }
    if (row.rel_status !== 'published' || row.distribution_verified !== 1 || row.malware_scan_status !== 'clean' || !row.sha256) {
      return err('File belum lolos verifikasi keamanan (malware scan, SHA-256, dan izin distribusi).', 403);
    }

    const mirrors = (await db.prepare(
      "SELECT * FROM download_mirrors WHERE file_id=? AND deleted_at IS NULL AND status='active' ORDER BY priority ASC"
    ).bind(row.id).all()).results || [];
    if (!mirrors.length) return err('Belum ada mirror aktif untuk file ini.', 503);

    let chosen = preferredMirror ? mirrors.find(x => x.id === preferredMirror) : mirrors[0];
    let failoverUsed = false;
    if (!chosen) { chosen = mirrors[0]; failoverUsed = true; }

    const exp = now() + SIGNED_TTL_SECONDS;
    const token = await signDownloadToken({
      file_id: row.id,
      mirror_id: chosen.id,
      product_id: row.prod_id,
      release_id: row.rel_id,
      actor_id: user?.id || 'public',
      actor_role: effectiveRole(user),
      sha256: row.sha256,
      exp,
    }, env);

    // Idempotent event tracking prevents download counter manipulation on rapid duplicate clicks.
    await db.prepare(
      'INSERT OR IGNORE INTO download_events(id,product_id,release_id,file_id,mirror_id,actor_id,actor_role,event_type,idempotency_key,http_status,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)'
    ).bind(
      'dle-' + crypto.randomUUID().slice(0, 16), row.prod_id, row.rel_id, row.id, chosen.id,
      user?.id || 'public', effectiveRole(user), failoverUsed ? 'failover' : 'authorize', idempotencyKey, 200, now()
    ).run();

    const origin = env.PUBLIC_ORIGIN || '';
    return json({
      ok: true,
      download_url: `${origin}/api/downloads/stream/${token}`,
      expires_at: exp,
      ttl_seconds: SIGNED_TTL_SECONDS,
      file: { id: row.id, file_name: row.file_name, file_size_bytes: row.file_size_bytes, file_size_display: row.file_size_display, sha256: row.sha256 },
      mirror: { id: chosen.id, provider: chosen.provider, label: chosen.label, supports_range: chosen.supports_range === 1 },
      failover_used: failoverUsed,
      download_manager_note: row.download_manager_note,
    });
  }

  // All routes below require an authenticated user!
  if (!user) return err('Silakan masuk melalui Discord.', 401);

  // GET /api/downloads/history (strictly scoped to own user.id — zero IDOR!)
  if (p === '/api/downloads/history' && m === 'GET') {
    const rows = (await db.prepare(
      `SELECT e.id, e.event_type, e.http_status, e.created_at, p.slug AS product_slug, p.name AS product_name,
              r.version, f.file_name, f.sha256, m.label AS mirror_label, m.provider
       FROM download_events e
       JOIN download_products p ON p.id=e.product_id
       JOIN download_releases r ON r.id=e.release_id
       JOIN download_files f ON f.id=e.file_id
       LEFT JOIN download_mirrors m ON m.id=e.mirror_id
       WHERE e.actor_id=? AND e.event_type IN ('authorize','redirect','range_request','failover')
       ORDER BY e.created_at DESC LIMIT 50`
    ).bind(user.id).all()).results || [];
    return json({ history: rows });
  }

  // POST /api/downloads/reports (any authenticated user or bot user can report broken link)
  if ((p === '/api/downloads/reports' || (bot && p === '/api/downloads/report')) && m === 'POST') {
    const b = await readBody(r);
    if (!b || !REPORT_REASONS.has(b.reason)) return err('Alasan laporan tidak valid.', 400);
    let product = null;
    if (b.product_id && ID_RE.test(b.product_id)) {
      product = await db.prepare('SELECT id, name, slug FROM download_products WHERE id=? AND deleted_at IS NULL').bind(b.product_id).first();
    } else if (b.product_slug && SLUG_RE.test(b.product_slug)) {
      product = await db.prepare('SELECT id, name, slug FROM download_products WHERE slug=? AND deleted_at IS NULL').bind(b.product_slug).first();
    }
    if (!product) return err('Produk download tidak ditemukan.', 404);
    const details = str(b.details || '', 1000);
    const releaseId = b.release_id && ID_RE.test(b.release_id) ? b.release_id : null;
    const fileId = b.file_id && ID_RE.test(b.file_id) ? b.file_id : null;
    const mirrorId = b.mirror_id && ID_RE.test(b.mirror_id) ? b.mirror_id : null;
    const repId = 'dlr-' + crypto.randomUUID().slice(0, 16);
    const annId = 'dla-' + crypto.randomUUID().slice(0, 16);
    const t = now();
    await db.batch([
      db.prepare('INSERT INTO download_reports(id,product_id,release_id,file_id,mirror_id,reporter_id,reporter_role,reason,details,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)')
        .bind(repId, product.id, releaseId, fileId, mirrorId, user.id, effectiveRole(user), b.reason, details, 'open', t, t),
      db.prepare("INSERT INTO download_announcements(id,product_id,release_id,kind,title,body,created_by,created_at) VALUES(?,?,?,'broken_link',?,?,?,?)")
        .bind(annId, product.id, releaseId, `Laporan link bermasalah: ${product.name}`, `Alasan: ${b.reason}. ${details.slice(0, 240)}`, user.id, t),
    ]);
    await auditDownload(db, user, 'report:create', 'download_report', repId, { product_id: product.id, reason: b.reason });
    return json({ ok: true, report_id: repId, status: 'open' }, 201);
  }

  // Bot announcement queue endpoints (Owner / bot read & ack)
  if (bot && p === '/api/downloads/announcements' && m === 'GET') {
    if (!owner) return err('Khusus Owner.', 403);
    const rows = (await db.prepare('SELECT * FROM download_announcements WHERE published_at IS NULL ORDER BY created_at ASC LIMIT 20').all()).results || [];
    return json({ announcements: rows });
  }
  const ackMatch = bot && p.match(/^\/api\/downloads\/announcements\/([a-zA-Z0-9_-]{3,64})\/ack$/);
  if (ackMatch && m === 'POST') {
    if (!owner) return err('Khusus Owner.', 403);
    const b = await readBody(r);
    const channelId = /^\d{17,20}$/.test(b?.discord_channel_id || '') ? b.discord_channel_id : '';
    const msgId = /^\d{17,20}$/.test(b?.discord_message_id || '') ? b.discord_message_id : '';
    await db.prepare('UPDATE download_announcements SET published_at=?, discord_channel_id=?, discord_message_id=? WHERE id=? AND published_at IS NULL')
      .bind(now(), channelId, msgId, ackMatch[1]).run();
    return json({ ok: true });
  }

  // Admin overview (Owner, Superadmin, Management)
  if (p === '/api/downloads/admin/overview' && m === 'GET') {
    if (!staff) return err('Akses Management atau Owner diperlukan.', 403);
    const [products, reports, mirrors, stats, announcements, audits] = await Promise.all([
      db.prepare('SELECT p.*, c.slug AS category_slug, c.name AS category_name FROM download_products p JOIN download_categories c ON c.id=p.category_id WHERE p.deleted_at IS NULL ORDER BY p.updated_at DESC').all(),
      db.prepare('SELECT r.*, p.name AS product_name, p.slug AS product_slug FROM download_reports r JOIN download_products p ON p.id=r.product_id ORDER BY r.created_at DESC LIMIT 50').all(),
      db.prepare('SELECT m.*, f.file_name, f.release_id FROM download_mirrors m JOIN download_files f ON f.id=m.file_id WHERE m.deleted_at IS NULL ORDER BY m.priority ASC LIMIT 100').all(),
      db.prepare("SELECT event_type, COUNT(*) AS n FROM download_events GROUP BY event_type").all(),
      db.prepare('SELECT * FROM download_announcements ORDER BY created_at DESC LIMIT 20').all(),
      owner ? db.prepare('SELECT * FROM download_audit_logs ORDER BY created_at DESC LIMIT 50').all() : Promise.resolve({ results: [] }),
    ]);
    return json({
      role: effectiveRole(user),
      can_manage_releases: owner,
      r2_configured: Boolean(env.DOWNLOADS_R2),
      products: products.results || [],
      reports: reports.results || [],
      mirrors: (mirrors.results || []).map(mir => sanitizeMirrorForPublic(mir, true, owner)),
      stats: Object.fromEntries((stats.results || []).map(x => [x.event_type, x.n])),
      announcements: announcements.results || [],
      audit_logs: owner ? (audits.results || []) : [],
    });
  }

  // Management + Owner report triage (POST /api/downloads/admin/reports/:id)
  const repMatch = p.match(/^\/api\/downloads\/admin\/reports\/([a-zA-Z0-9_-]{3,64})$/);
  if (repMatch && m === 'POST') {
    if (!staff) return err('Akses Management atau Owner diperlukan.', 403);
    const b = await readBody(r);
    if (!b || !REPORT_STATUSES.has(b.status)) return err('Status laporan tidak valid.', 400);
    const note = str(b.resolution_note || '', 1000);
    const t = now();
    const resolvedAt = ['resolved', 'dismissed'].includes(b.status) ? t : null;
    const res = await db.prepare(
      'UPDATE download_reports SET status=?, resolution_note=?, resolved_by=?, resolved_at=?, updated_at=? WHERE id=?'
    ).bind(b.status, note, resolvedAt ? user.id : null, resolvedAt, t, repMatch[1]).run();
    if (!res.meta?.changes) return err('Laporan tidak ditemukan.', 404);
    await auditDownload(db, user, 'report:update', 'download_report', repMatch[1], { status: b.status });
    return json({ ok: true, id: repMatch[1], status: b.status });
  }

  // Mirror health check (Owner, Superadmin, Management) — SSRF-guarded HEAD/Range probe
  const hcMatch = p.match(/^\/api\/downloads\/admin\/mirrors\/([a-zA-Z0-9_-]{3,64})\/check$/);
  if (hcMatch && m === 'POST') {
    if (!staff) return err('Akses Management atau Owner diperlukan.', 403);
    const mirror = await db.prepare('SELECT * FROM download_mirrors WHERE id=? AND deleted_at IS NULL').bind(hcMatch[1]).first();
    if (!mirror) return err('Mirror tidak ditemukan.', 404);
    const t = now();
    let ok = 0, httpStatus = 0, supportsRange = 0, contentLength = null, latencyMs = 0, errorCode = '';
    const t0 = Date.now();
    if (mirror.provider === 'r2' && mirror.r2_key && env.DOWNLOADS_R2) {
      const safeKey = validateSafeR2Key(mirror.r2_key);
      const head = safeKey ? await env.DOWNLOADS_R2.head(safeKey) : null;
      latencyMs = Date.now() - t0;
      if (head) { ok = 1; httpStatus = 200; supportsRange = 1; contentLength = head.size; } else { errorCode = 'R2_NOT_FOUND'; httpStatus = 404; }
    } else {
      const safeUrl = validateSafeMirrorUrl(mirror.url);
      if (!safeUrl) { errorCode = 'INVALID_URL'; } else {
        try {
          const fetcher = env.DOWNLOAD_HEALTH_FETCH || fetch;
          const resp = await fetcher(safeUrl, { method: 'HEAD', redirect: 'manual', headers: { Range: 'bytes=0-0' }, signal: AbortSignal.timeout(8000) });
          latencyMs = Date.now() - t0;
          httpStatus = resp.status;
          ok = (resp.status >= 200 && resp.status < 400) ? 1 : 0;
          supportsRange = (resp.status === 206 || /bytes/i.test(resp.headers.get('accept-ranges') || '')) ? 1 : 0;
          const cl = Number(resp.headers.get('content-length'));
          if (Number.isSafeInteger(cl) && cl >= 0) contentLength = cl;
          if (!ok) errorCode = 'HTTP_' + resp.status;
        } catch { latencyMs = Date.now() - t0; errorCode = 'TRANSPORT_ERROR'; }
      }
    }
    const nextStatus = mirror.status === 'quarantined' ? 'quarantined' : ok ? 'active' : 'offline';
    const hcId = 'dlh-' + crypto.randomUUID().slice(0, 16);
    await db.batch([
      db.prepare('INSERT INTO download_health_checks(id,mirror_id,checked_at,ok,http_status,supports_range,content_length,latency_ms,error_code,checked_by) VALUES(?,?,?,?,?,?,?,?,?,?)')
        .bind(hcId, mirror.id, t, ok, httpStatus, supportsRange, contentLength, latencyMs, errorCode, user.id),
      db.prepare('UPDATE download_mirrors SET status=?, supports_range=?, last_checked_at=?, last_http_status=?, last_latency_ms=?, updated_at=? WHERE id=?')
        .bind(nextStatus, supportsRange, t, httpStatus, latencyMs, t, mirror.id),
    ]);
    await auditDownload(db, user, 'mirror:health_check', 'download_mirror', mirror.id, { ok: ok === 1, httpStatus, supportsRange: supportsRange === 1, nextStatus });
    return json({ ok: ok === 1, mirror_id: mirror.id, http_status: httpStatus, supports_range: supportsRange === 1, latency_ms: latencyMs, status: nextStatus, error_code: errorCode || null });
  }

  // ===== OWNER / SUPERADMIN EXCLUSIVE ENDPOINTS =====
  if (p.startsWith('/api/downloads/admin/')) {
    if (!owner) return err('Khusus Owner.', 403);

    // POST /api/downloads/admin/products (create or update product + distribution rights approval)
    if (p === '/api/downloads/admin/products' && m === 'POST') {
      const b = await readBody(r);
      if (!b || !SLUG_RE.test(b.slug || '') || !str(b.name, 140) || !PRODUCT_TYPES.has(b.product_type) || !LABELS.has(b.label) || !PRODUCT_STATUSES.has(b.status || 'draft') || !VISIBILITIES.has(b.visibility || 'member')) {
        return err('Data produk download tidak valid.', 400);
      }
      const distributionApproved = b.distribution_approved === true || b.distribution_approved === 1 ? 1 : 0;
      const status = b.status || 'draft';
      if (status === 'published' && distributionApproved !== 1) {
        return err('Produk tidak boleh dipublikasikan sebelum izin distribusi disetujui Owner.', 409);
      }
      const cat = await db.prepare('SELECT id FROM download_categories WHERE (id=? OR slug=?) AND deleted_at IS NULL').bind(b.category_id || '', b.category_slug || '').first();
      if (!cat) return err('Kategori download tidak ditemukan.', 404);
      const t = now();
      const existing = b.id && ID_RE.test(b.id) ? await db.prepare('SELECT id FROM download_products WHERE id=?').bind(b.id).first() : null;
      const id = existing ? existing.id : (b.id && ID_RE.test(b.id) ? b.id : 'prod-' + crypto.randomUUID().slice(0, 12));
      if (existing) {
        await db.prepare(
          `UPDATE download_products SET category_id=?, slug=?, name=?, short_desc=?, description=?, product_type=?, label=?, status=?, visibility=?,
           disclaimer=?, hero_banner_url=?, installation_guide=?, min_requirements=?, rec_requirements=?, compatibility_info=?, known_issues=?, troubleshooting=?,
           download_manager_note=?, distribution_approved=?, distribution_approved_by=?, distribution_approved_at=?, distribution_note=?, updated_at=?, deleted_at=NULL WHERE id=?`
        ).bind(
          cat.id, b.slug, str(b.name, 140), str(b.short_desc, 300), str(b.description, 4000), b.product_type, b.label, status, b.visibility || 'member',
          str(b.disclaimer, 1000), str(b.hero_banner_url, 500), str(b.installation_guide, 4000), str(b.min_requirements, 2000), str(b.rec_requirements, 2000),
          str(b.compatibility_info, 1000), str(b.known_issues, 2000), str(b.troubleshooting, 2000), str(b.download_manager_note, 500),
          distributionApproved, distributionApproved ? user.id : null, distributionApproved ? t : null, str(b.distribution_note, 1000), t, id
        ).run();
      } else {
        await db.prepare(
          `INSERT INTO download_products(id,category_id,slug,name,short_desc,description,product_type,label,status,visibility,disclaimer,hero_banner_url,installation_guide,min_requirements,rec_requirements,compatibility_info,known_issues,troubleshooting,download_manager_note,distribution_approved,distribution_approved_by,distribution_approved_at,distribution_note,created_at,updated_at)
           VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
        ).bind(
          id, cat.id, b.slug, str(b.name, 140), str(b.short_desc, 300), str(b.description, 4000), b.product_type, b.label, status, b.visibility || 'member',
          str(b.disclaimer, 1000), str(b.hero_banner_url, 500), str(b.installation_guide, 4000), str(b.min_requirements, 2000), str(b.rec_requirements, 2000),
          str(b.compatibility_info, 1000), str(b.known_issues, 2000), str(b.troubleshooting, 2000), str(b.download_manager_note, 500),
          distributionApproved, distributionApproved ? user.id : null, distributionApproved ? t : null, str(b.distribution_note, 1000), t, t
        ).run();
      }
      await auditDownload(db, user, existing ? 'product:update' : 'product:create', 'download_product', id, { slug: b.slug, status, distribution_approved: distributionApproved === 1 });
      return json({ ok: true, id, slug: b.slug, status }, existing ? 200 : 201);
    }

    // POST /api/downloads/admin/releases (create/update/publish/unpublish/archive release)
    if (p === '/api/downloads/admin/releases' && m === 'POST') {
      const b = await readBody(r);
      if (!b || !ID_RE.test(b.product_id || '') || !str(b.version, 64) || !RELEASE_TYPES.has(b.release_type || 'launcher') || !LABELS.has(b.stability_label || 'stable') || !RELEASE_STATUSES.has(b.status || 'draft')) {
        return err('Data rilis tidak valid.', 400);
      }
      const t = now();
      const existing = b.id && ID_RE.test(b.id) ? await db.prepare('SELECT id, product_id, status FROM download_releases WHERE id=?').bind(b.id).first() : null;
      const id = existing ? existing.id : (b.id && ID_RE.test(b.id) ? b.id : 'rel-' + crypto.randomUUID().slice(0, 12));
      const isLatest = b.is_latest === true || b.is_latest === 1 ? 1 : 0;
      try {
        if (existing) {
          if (isLatest) await db.prepare('UPDATE download_releases SET is_latest=0 WHERE product_id=? AND id!=?').bind(b.product_id, id).run();
          await db.prepare(
            'UPDATE download_releases SET version=?, build_number=?, release_type=?, stability_label=?, status=?, release_date=?, changelog=?, is_latest=?, published_by=?, published_at=?, updated_at=? WHERE id=?'
          ).bind(str(b.version, 64), str(b.build_number, 64), b.release_type || 'launcher', b.stability_label || 'stable', b.status || 'draft', str(b.release_date, 32), str(b.changelog, 4000), isLatest, b.status === 'published' ? user.id : null, b.status === 'published' ? t : null, t, id).run();
          if (b.status === 'published' && existing.status !== 'published') {
            const prod = await db.prepare('SELECT name FROM download_products WHERE id=?').bind(b.product_id).first();
            await db.prepare("INSERT INTO download_announcements(id,product_id,release_id,kind,title,body,created_by,created_at) VALUES(?,?,?,'release',?,?,?,?)")
              .bind('dla-' + crypto.randomUUID().slice(0, 16), b.product_id, id, `Rilis baru: ${prod?.name || b.product_id} v${str(b.version, 64)}`, str(b.changelog, 500), user.id, t).run();
          }
        } else {
          if (b.status === 'published') return err('Rilis baru wajib dibuat sebagai draft/quarantined dan diverifikasi file-nya sebelum dipublikasikan.', 409);
          if (isLatest) await db.prepare('UPDATE download_releases SET is_latest=0 WHERE product_id=?').bind(b.product_id).run();
          await db.prepare(
            'INSERT INTO download_releases(id,product_id,version,build_number,release_type,stability_label,status,release_date,changelog,is_latest,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)'
          ).bind(id, b.product_id, str(b.version, 64), str(b.build_number, 64), b.release_type || 'launcher', b.stability_label || 'stable', b.status || 'draft', str(b.release_date, 32), str(b.changelog, 4000), isLatest, t, t).run();
        }
      } catch (e) {
        const msg = String(e?.message || '');
        if (msg.includes('download_distribution_not_approved')) return err('Izin distribusi produk belum disetujui Owner.', 409);
        if (msg.includes('download_file_not_verified')) return err('Minimal 1 file rilis harus lolos malware scan (clean), verifikasi izin distribusi, dan memiliki SHA-256 valid.', 409);
        if (msg.includes('download_release_must_start_draft_or_quarantined')) return err('Rilis baru wajib dimulai dari status draft atau quarantined.', 409);
        throw e;
      }
      await auditDownload(db, user, existing ? 'release:update' : 'release:create', 'download_release', id, { product_id: b.product_id, version: b.version, status: b.status });
      return json({ ok: true, id, status: b.status || 'draft' }, existing ? 200 : 201);
    }

    // POST /api/downloads/admin/files (register/update file metadata, SHA-256, malware scan, distribution verification)
    if (p === '/api/downloads/admin/files' && m === 'POST') {
      const b = await readBody(r);
      if (!b || !ID_RE.test(b.release_id || '') || !str(b.file_name, 180) || !FILE_ROLES.has(b.file_role || 'archive') || !SCAN_STATUSES.has(b.malware_scan_status || 'pending')) {
        return err('Data file tidak valid.', 400);
      }
      const sha256 = b.sha256 ? String(b.sha256).trim().toLowerCase() : null;
      if (sha256 !== null && !SHA256_RE.test(sha256)) return err('Checksum SHA-256 harus 64 karakter hex valid.', 400);
      const sizeBytes = Number(b.file_size_bytes || 0);
      if (!Number.isSafeInteger(sizeBytes) || sizeBytes < 0) return err('Ukuran file harus integer non-negatif.', 400);
      const distVerified = b.distribution_verified === true || b.distribution_verified === 1 ? 1 : 0;
      const t = now();
      const existing = b.id && ID_RE.test(b.id) ? await db.prepare('SELECT id FROM download_files WHERE id=?').bind(b.id).first() : null;
      const id = existing ? existing.id : (b.id && ID_RE.test(b.id) ? b.id : 'file-' + crypto.randomUUID().slice(0, 12));
      if (existing) {
        await db.prepare(
          'UPDATE download_files SET file_name=?, file_role=?, part_number=?, total_parts=?, file_size_bytes=?, file_size_display=?, sha256=?, mime_type=?, malware_scan_status=?, malware_scan_at=?, malware_scan_note=?, distribution_verified=?, source_reference=?, updated_at=? WHERE id=?'
        ).bind(str(b.file_name, 180), b.file_role || 'archive', Math.max(1, Number(b.part_number || 1)), Math.max(1, Number(b.total_parts || 1)), sizeBytes, str(b.file_size_display, 120), sha256, str(b.mime_type || 'application/octet-stream', 100), b.malware_scan_status || 'pending', b.malware_scan_status === 'clean' ? t : null, str(b.malware_scan_note, 500), distVerified, str(b.source_reference, 300), t, id).run();
      } else {
        await db.prepare(
          'INSERT INTO download_files(id,release_id,file_name,file_role,part_number,total_parts,file_size_bytes,file_size_display,sha256,mime_type,malware_scan_status,malware_scan_at,malware_scan_note,distribution_verified,source_reference,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)'
        ).bind(id, b.release_id, str(b.file_name, 180), b.file_role || 'archive', Math.max(1, Number(b.part_number || 1)), Math.max(1, Number(b.total_parts || 1)), sizeBytes, str(b.file_size_display, 120), sha256, str(b.mime_type || 'application/octet-stream', 100), b.malware_scan_status || 'pending', b.malware_scan_status === 'clean' ? t : null, str(b.malware_scan_note, 500), distVerified, str(b.source_reference, 300), t, t).run();
      }
      await auditDownload(db, user, existing ? 'file:update' : 'file:create', 'download_file', id, { release_id: b.release_id, malware_scan_status: b.malware_scan_status, distribution_verified: distVerified === 1 });
      return json({ ok: true, id }, existing ? 200 : 201);
    }

    // POST /api/downloads/admin/mirrors (SSRF-validated mirror management)
    if (p === '/api/downloads/admin/mirrors' && m === 'POST') {
      const b = await readBody(r);
      if (!b || !ID_RE.test(b.file_id || '') || !PROVIDERS.has(b.provider) || !str(b.label, 100) || !MIRROR_STATUSES.has(b.status || 'quarantined')) {
        return err('Data mirror tidak valid.', 400);
      }
      let safeUrl = '', safeKey = '';
      if (b.provider === 'r2') {
        safeKey = validateSafeR2Key(b.r2_key || '');
        if (!safeKey) return err('R2 object key tidak valid (tidak boleh mengandung .. atau path ilegal).', 400);
      } else {
        safeUrl = validateSafeMirrorUrl(b.url || '');
        if (!safeUrl) return err('URL mirror wajib HTTPS publik yang aman (tidak boleh IP privat/lokal/non-HTTPS).', 400);
      }
      const priority = Math.max(1, Math.min(999, Number(b.priority || 10)));
      const maxGb = Math.max(1, Math.min(5000, Number(b.max_file_gb || 250)));
      const t = now();
      const existing = b.id && ID_RE.test(b.id) ? await db.prepare('SELECT id FROM download_mirrors WHERE id=?').bind(b.id).first() : null;
      const id = existing ? existing.id : (b.id && ID_RE.test(b.id) ? b.id : 'mir-' + crypto.randomUUID().slice(0, 12));
      if (existing) {
        await db.prepare('UPDATE download_mirrors SET provider=?, label=?, url=?, r2_key=?, priority=?, supports_range=?, max_file_gb=?, status=?, requires_signed_url=?, updated_at=? WHERE id=?')
          .bind(b.provider, str(b.label, 100), safeUrl, safeKey, priority, b.supports_range ? 1 : 0, maxGb, b.status || 'quarantined', b.requires_signed_url === false ? 0 : 1, t, id).run();
      } else {
        await db.prepare('INSERT INTO download_mirrors(id,file_id,provider,label,url,r2_key,priority,supports_range,max_file_gb,status,requires_signed_url,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)')
          .bind(id, b.file_id, b.provider, str(b.label, 100), safeUrl, safeKey, priority, b.supports_range ? 1 : 0, maxGb, b.status || 'quarantined', b.requires_signed_url === false ? 0 : 1, t, t).run();
      }
      await auditDownload(db, user, existing ? 'mirror:update' : 'mirror:create', 'download_mirror', id, { file_id: b.file_id, provider: b.provider, status: b.status });
      return json({ ok: true, id }, existing ? 200 : 201);
    }

    // POST /api/downloads/admin/permissions
    if (p === '/api/downloads/admin/permissions' && m === 'POST') {
      const b = await readBody(r);
      if (!b || !ID_RE.test(b.product_id || '') || !['role', 'user', 'order_service'].includes(b.grant_type) || !str(b.grant_value, 100)) {
        return err('Data permission tidak valid.', 400);
      }
      const id = 'dlp-' + crypto.randomUUID().slice(0, 12);
      await db.prepare(
        'INSERT INTO download_permissions(id,product_id,grant_type,grant_value,can_download,created_by,created_at) VALUES(?,?,?,?,?,?,?) ON CONFLICT(product_id,grant_type,grant_value) DO UPDATE SET can_download=excluded.can_download, deleted_at=NULL'
      ).bind(id, b.product_id, b.grant_type, str(b.grant_value, 100), b.can_download === false || b.can_download === 0 ? 0 : 1, user.id, now()).run();
      await auditDownload(db, user, 'permission:upsert', 'download_product', b.product_id, { grant_type: b.grant_type, grant_value: b.grant_value, can_download: b.can_download !== false });
      return json({ ok: true });
    }

    // POST /api/downloads/admin/bootstrap (Owner idempotent persist of baseline categories & quarantined intake into D1)
    if (p === '/api/downloads/admin/bootstrap' && m === 'POST') {
      const t = now();
      let inserted = 0;
      for (const c of BASELINE_CATEGORIES) {
        const res = await db.prepare(
          'INSERT OR IGNORE INTO download_categories(id,slug,name,description,badge,sort_order,is_active,created_at,updated_at) VALUES(?,?,?,?,?,?,1,?,?)'
        ).bind(c.id, c.slug, c.name, c.description, c.badge, c.sort_order, t, t).run();
        if (res.meta?.changes) inserted++;
      }
      for (const bp of BASELINE_PRODUCTS) {
        const pr = await db.prepare(
          `INSERT OR IGNORE INTO download_products(id,category_id,slug,name,short_desc,description,product_type,label,status,visibility,disclaimer,hero_banner_url,installation_guide,min_requirements,rec_requirements,compatibility_info,known_issues,troubleshooting,download_manager_note,distribution_approved,distribution_note,created_at,updated_at)
           VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,0,?,?,?)`
        ).bind(
          bp.id, bp.category_id, bp.slug, bp.name, bp.short_desc, bp.description, bp.product_type, bp.label, bp.status, bp.visibility,
          bp.disclaimer, bp.hero_banner_url, bp.installation_guide, bp.min_requirements, bp.rec_requirements, bp.compatibility_info,
          bp.known_issues, bp.troubleshooting, bp.download_manager_note, bp.distribution_note, t, t
        ).run();
        if (pr.meta?.changes) inserted++;
        for (const rel of bp.releases || []) {
          await db.prepare(
            'INSERT OR IGNORE INTO download_releases(id,product_id,version,build_number,release_type,stability_label,status,release_date,changelog,is_latest,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)'
          ).bind(rel.id, bp.id, rel.version, rel.build_number, rel.release_type, rel.stability_label, rel.status, rel.release_date, rel.changelog, rel.is_latest ? 1 : 0, t, t).run();
          for (const f of rel.files || []) {
            await db.prepare(
              'INSERT OR IGNORE INTO download_files(id,release_id,file_name,file_role,part_number,total_parts,file_size_bytes,file_size_display,sha256,mime_type,malware_scan_status,malware_scan_note,distribution_verified,source_reference,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,0,?,?,?)'
            ).bind(f.id, rel.id, f.file_name, f.file_role, f.part_number, f.total_parts, f.file_size_bytes, f.file_size_display, f.sha256, f.mime_type, f.malware_scan_status, f.malware_scan_note, f.source_reference || '', t, t).run();
            for (const mir of f.mirrors || []) {
              const placeholderKey = `quarantined/${bp.slug}/${f.file_name}`;
              await db.prepare(
                'INSERT OR IGNORE INTO download_mirrors(id,file_id,provider,label,url,r2_key,priority,supports_range,max_file_gb,status,requires_signed_url,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,1,?,?)'
              ).bind(mir.id, f.id, mir.provider, mir.label, '', placeholderKey, mir.priority, mir.supports_range ? 1 : 0, mir.max_file_gb, mir.status, t, t).run();
            }
          }
        }
      }
      await auditDownload(db, user, 'catalog:bootstrap', 'download_catalog', 'baseline', { inserted });
      return json({ ok: true, inserted });
    }

    // POST /api/downloads/admin/announcements
    if (p === '/api/downloads/admin/announcements' && m === 'POST') {
      const b = await readBody(r);
      if (!b || !ANNOUNCE_KINDS.has(b.kind || 'update') || !str(b.title, 160)) return err('Data pengumuman tidak valid.', 400);
      const id = 'dla-' + crypto.randomUUID().slice(0, 16);
      await db.prepare('INSERT INTO download_announcements(id,product_id,release_id,kind,title,body,created_by,created_at) VALUES(?,?,?,?,?,?,?,?)')
        .bind(id, b.product_id && ID_RE.test(b.product_id) ? b.product_id : null, b.release_id && ID_RE.test(b.release_id) ? b.release_id : null, b.kind || 'update', str(b.title, 160), str(b.body, 2000), user.id, now()).run();
      await auditDownload(db, user, 'announcement:create', 'download_announcement', id, { kind: b.kind || 'update' });
      return json({ ok: true, id }, 201);
    }
  }

  return null;
}
