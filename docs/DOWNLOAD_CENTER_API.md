# NEXORAID Download Center — Canonical API Reference

Base URL Production: `https://nexoraid-v4.nexoraid.workers.dev`  
Format: JSON (`content-type: application/json; charset=utf-8`, `cache-control: no-store`, `x-content-type-options: nosniff`).

---

## 1. Public & Authenticated Endpoints

### `GET /api/downloads/status`
Mengembalikan status layanan Download Center, status maintenance, status binding R2, ringkasan jumlah produk/mirror per status, jumlah laporan terbuka, dan 10 pengumuman terbaru.

### `GET /api/downloads/catalog`
Query params:
- `q` (string, max 100): pencarian nama/deskripsi/slug
- `category` (slug): filter kategori (`launchers`, `gta-vi-pc-port`, `patches-mods`)
- `type`: `launcher | game_files | patch | mod | software | utility`
- `label`: `official | unofficial | experimental | stable | beta`
- `status`: `published | coming_soon | maintenance | unavailable | quarantined`
- `sort`: `sort | updated | popular | name`
- `page` (1..100), `limit` (1..50)

### `GET /api/downloads/products/:slug`
Detail lengkap produk (deskripsi, disclaimer, panduan instalasi, minimum/recommended requirements, kompatibilitas, known issues, troubleshooting, download manager note), daftar rilis, file (ukuran, SHA-256, status malware scan, status izin distribusi), dan mirror (tanpa mengekspos raw URL ke non-Owner).

### `POST /api/downloads/authorize`
Otorisasi unduhan dan pembuatan signed URL HMAC-SHA256 (TTL 900 detik).
- Mendukung tamu/non-member **khusus** untuk produk dengan `visibility='public'`, `status='published'`, `distribution_approved=1`, dan file `malware_scan_status='clean'` + `sha256` valid.
- Body: `{ "file_id": "...", "mirror_id": "... (opsional)", "idempotency_key": "... (opsional, 8-80 char)" }`
- Response `200`: `{ "ok": true, "download_url": ".../api/downloads/stream/<token>", "expires_at": <unix>, "ttl_seconds": 900, "file": {...}, "mirror": {...}, "failover_used": false }`
- Failover otomatis: jika `mirror_id` yang diminta offline/tidak aktif, API memilih mirror `active` prioritas berikutnya (`failover_used: true`).

### `GET` / `HEAD /api/downloads/stream/:token`
- Memverifikasi tanda tangan HMAC-SHA256 (`403` jika dipalsukan, `410 Gone` jika kedaluwarsa) dan mengecek ulang status file & produk di D1 secara live.
- **Provider `r2`:** streaming langsung dari `env.DOWNLOADS_R2` dengan dukungan penuh `Accept-Ranges: bytes`, `Range: bytes=start-end` & suffix range (`206 Partial Content`), `416 Range Not Satisfiable`, `Content-Disposition: attachment`, dan header `X-Checksum-SHA256`.
- **Provider eksternal (`external_cdn`, `direct_https`, `github_release`, `gdrive`):** validasi ulang SSRF/HTTPS -> mengembalikan `302 Found` dengan `Referrer-Policy: no-referrer` dan `X-Checksum-SHA256`.

### `GET /api/downloads/history` (Authenticated)
Mengembalikan maksimal 50 riwayat unduhan milik `user.id` sesi aktif saja (strictly own-scoped, bebas IDOR).

### `POST /api/downloads/reports` (Authenticated)
Body: `{ "product_slug": "...", "reason": "broken_link|corrupted_checksum|slow_mirror|quota_exceeded|malware_concern|outdated_version|other", "details": "..." }`  
Membuat laporan di `download_reports`, antrean notifikasi `broken_link` di `download_announcements`, dan entri di `download_audit_logs`.

---

## 2. Staff & Owner Governance Endpoints

| Endpoint | Role Minimum | Fungsi |
|---|---|---|
| `GET /api/downloads/admin/overview` | Management, Owner, Superadmin (UAT) | Ringkasan produk, laporan, mirror, statistik, pengumuman, audit log (audit log hanya Owner/Superadmin) |
| `POST /api/downloads/admin/reports/:id` | Management, Owner, Superadmin | Update status laporan (`open`/`investigating`/`resolved`/`dismissed`) + catatan resolusi |
| `POST /api/downloads/admin/mirrors/:id/check` | Management, Owner, Superadmin | Jalankan health check mirror (R2 `head` atau HTTPS `HEAD` + `Range: bytes=0-0`), simpan hasil ke `download_health_checks` |
| `POST /api/downloads/admin/bootstrap` | **Owner / Superadmin only** | Persist idempoten kategori & produk baseline ke D1 |
| `POST /api/downloads/admin/products` | **Owner / Superadmin only** | Buat/ubah produk, visibilitas, status, dan persetujuan izin distribusi (`distribution_approved`) |
| `POST /api/downloads/admin/releases` | **Owner / Superadmin only** | Buat/ubah/publikasi/unpublish/arsipkan rilis (dijaga trigger DB) |
| `POST /api/downloads/admin/files` | **Owner / Superadmin only** | Daftarkan/verifikasi file, ukuran, SHA-256 (64 hex), `malware_scan_status`, `distribution_verified` |
| `POST /api/downloads/admin/mirrors` | **Owner / Superadmin only** | Tambah/ubah mirror (validasi SSRF HTTPS / R2 key path traversal) |
| `POST /api/downloads/admin/permissions` | **Owner / Superadmin only** | Upsert izin spesifik per `role`, `user`, atau `order_service` |
| `POST /api/downloads/admin/announcements` | **Owner / Superadmin only** | Buat pengumuman Download Center (disinkronkan otomatis ke Discord HYPEBOTX) |

---

## 3. Canonical Discord Bot Endpoints (`/api/bot/downloads/*`)

Header wajib:
- `Authorization: Bearer <NEXORAID_BOT_API_KEY>`
- `x-discord-guild-id: 1487728359482851348`
- `x-discord-user-id: <17..20 digit Discord ID>`

Route:
- `GET /api/bot/downloads/catalog`
- `GET /api/bot/downloads/products/:slug`
- `GET /api/bot/downloads/status`
- `POST /api/bot/downloads/report`
- `GET /api/bot/downloads/announcements` (Owner ID only)
- `POST /api/bot/downloads/announcements/:id/ack` (Owner ID only)
