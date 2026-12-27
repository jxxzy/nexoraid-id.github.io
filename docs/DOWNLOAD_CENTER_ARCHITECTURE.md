# NEXORAID & HYPEBOTX — Download Center Architecture & Infrastructure Evaluation

Tanggal: 26 Desember 2026 (WIB)  
Schema Database: **038** (`v4/migrations/0038_download_center.sql`, kompatibel penuh dengan schema 001–037 & financial/backup/fresh-start gates)  
Canonical Source of Truth: **NEXORAID Cloudflare Worker (`v4/downloads.mjs`) + Cloudflare D1 (`nexoraid-v4`)**

---

## 1. Arsitektur Tingkat Tinggi (Single Source of Truth)

```
+---------------------------+        +-----------------------------------+
|  Website Download Center  |        |     HYPEBOTX Discord Bot          |
|  - downloads.html         |        |  - /download, /launcher,          |
|  - download-detail.html   |        |    /gamefiles, /install,          |
|  - Portal RBAC (6 roles)  |        |    /requirements, /downloadstatus,|
+------------+--------------+        |    /changelog, /reportlink        |
             | HTTPS JSON            |  - Auto-announcement sync job     |
             v                       +-----------------+-----------------+
+------------------------------------------------------+-----------------+
|             Cloudflare Worker — nexoraid-v4 (v4/downloads.mjs)         |
|  - RBAC (Guest, Customer, Seller, Penjoki, Management, Owner, UAT SA)  |
|  - DB Publish Guards (distribution_approved=1 & clean scan & SHA-256)  |
|  - HMAC-SHA256 Signed URL Generator (TTL 900s) & Verifier              |
|  - SSRF / Open-Redirect / Path-Traversal Validation                    |
|  - Mirror Health Check & Automatic Failover                            |
+------------+-----------------------------------------+-----------------+
             | Metadata, RBAC, Events, Audit           | Direct-to-Storage
             v                                         v
+---------------------------+        +-----------------------------------+
|  Cloudflare D1 (Schema 38)|        |  Storage & Mirror Providers       |
|  11 download_* tables     |        |  1. Cloudflare R2 (HTTP Range 206)|
|  (Pure DDL migration)     |        |  2. Authorized HTTPS CDN Mirrors  |
+---------------------------+        |  3. Google Drive (Quarantined     |
                                     |     intake / reference only)      |
                                     +-----------------------------------+
```

### Prinsip Arsitektur Kunci
1. **Direct-to-Storage untuk File Besar (hingga 250 GB+):** Traffic file besar **tidak pernah melewati Railway Discord Bot** ataupun application server. Unduhan disalurkan langsung via Cloudflare R2 (`env.DOWNLOADS_R2` dengan streaming HTTP `Range` / `206 Partial Content`) atau HTTP `302` ke mirror HTTPS terverifikasi setelah otorisasi HMAC-SHA256.
2. **Satu Canonical Database:** HYPEBOTX Discord Bot **tidak** memiliki tabel SQLite download terpisah. Semua slash command dan tombol Discord membaca/menulis ke `/api/bot/downloads/*` dan mengarahkan pengguna ke halaman website kanonik (`/downloads.html` & `/download-detail.html?slug=...`).
3. **Pure-DDL Schema 038:** Migrasi `0038_download_center.sql` murni DDL (0 baris `INSERT`) sehingga tetap mematuhi invariant clean-target `fresh-start-bundle.py` dan `restore-check.py`. Katalog baseline disediakan di layer aplikasi (`BASELINE_CATEGORIES`, `BASELINE_PRODUCTS`) dan dapat dipersist idempoten oleh Owner melalui `POST /api/downloads/admin/bootstrap`.

---

## 2. Audit Sumber Google Drive & Kebijakan GTA VI PC Port

Sumber yang diserahkan Owner:
Folder Google Drive Owner (`GTA 6 - Google Drive`, referensi intake privat `owner-gdrive-intake-2026-12-26`; URL sumber privat tidak disimpan dalam repository publik).

Hasil inspeksi read-only (26 Desember 2026):
- Judul folder publik: **`GTA 6 - Google Drive`**
- Berkas yang terdeteksi:
  1. `tequila-win64.zip` — metadata Google Drive `~26,1 MB`, tanggal ubah `25 Des`
  2. `VODKA-Launcher.zip` — metadata Google Drive `~25,6 MB`, tanggal ubah `25 Des`
- **Status Keamanan & Hukum:**
  - Kategori **`GTA VI PC Port`** diberi label eksplisit **`Unofficial / Experimental`** dan disclaimer resmi: *"Bukan produk resmi Rockstar Games atau Take-Two Interactive."*
  - Kedua berkas dikunci pada status **`quarantined`** (`distribution_approved=0`, `distribution_verified=0`, `malware_scan_status='pending'`, `sha256=NULL`).
  - **Tidak ada** versi, ukuran byte eksak, SHA-256, atau klaim kompatibilitas yang dikarang/dipalsukan.
  - Tidak ada tautan unduhan publik atau raw URL yang diekspos ke publik/customer. Publikasi hanya dapat dibuka oleh Owner setelah verifikasi hak distribusi sah dan hasil pemindaian malware lengkap tercatat di D1 (dijaga oleh trigger database `download_release_publish_guard`).

---

## 3. Evaluasi Provider Infrastruktur & Estimasi Biaya

| Provider | Kesesuaian File 250 GB+ | HTTP Range / Resume | Egress / Bandwidth | Batasan Utama | Status di Rilis Ini |
|---|---|---|---|---|---|
| **Cloudflare R2** | **Sangat Cocok** (max 5 TB/objek via multipart upload) | **Ya** (native `206 Partial Content`, `HEAD`, parallel download) | **$0/GB egress** | Memerlukan aktivasi billing R2 di akun Cloudflare | **Didukung penuh di kode (`env.DOWNLOADS_R2`), BELUM diaktifkan (0 biaya tanpa izin Owner)** |
| **Cloudflare Workers** | Kontrol & streaming R2 | **Ya** (`stream` pass-through R2 body) | Sesuai paket Workers | Jangan buffer file besar ke RAM Worker (gunakan stream) | **Aktif (Production)** |
| **Cloudflare D1** | Metadata saja (bukan binary) | N/A | Termasuk Workers | Maksimal ukuran database/baris | **Aktif (Schema 038, 11 tabel)** |
| **Google Drive** | **Tidak cocok untuk distribusi publik massal** | Terbatas / sering gagal saat kuota harian habis | Dibatasi kuota 24 jam Google (tidak boleh diakali) | Warning virus scan untuk file >100 MB, quota lock | **Hanya sumber intake / arsip karantina; tidak untuk distribusi publik massal** |
| **External Authorized HTTPS CDN / GitHub Releases** | Cocok untuk launcher/patch (GitHub Releases max 2 GB/asset; CDN sesuai provider) | **Ya** (tergantung server tujuan) | Tergantung provider | Wajib lolos validator SSRF HTTPS publik | **Aktif sebagai mirror cadangan & failover** |

### Estimasi Biaya Cloudflare R2 (Standard Storage — Referensi Sebelum Aktivasi)
*Harga standar publik Cloudflare R2: \$0.015/GB-bulan penyimpanan (10 GB pertama/bulan gratis), Class A ops \$4.50/juta (1 juta gratis/bulan), Class B ops \$0.36/juta (10 juta gratis/bulan), **egress \$0.00/GB**.*

| Skenario Storage | Kapasitas | Estimasi Storage/Bulan | Estimasi 100.000 Unduhan (Class B) | Egress Bandwidth | Total Estimasi/Bulan |
|---|---|---|---|---|---|
| Free Tier (Launcher & Patch kecil) | ≤ 10 GB | \$0.00 | \$0.00 (dalam 10M free tier) | \$0.00 | **\$0.00** |
| Menengah | 50 GB | ~\$0.60 | \$0.00 | \$0.00 | **~\$0.60** |
| Game Files Besar | 250 GB | ~\$3.60 | \$0.00 | \$0.00 | **~\$3.60** |
| Skala Besar (multi-build) | 1.000 GB (1 TB) | ~\$14.85 | \$0.00 | \$0.00 | **~\$14.85** |

> **Kebijakan Biaya:** Tidak ada bucket R2 berbayar yang dibuat atau diaktifkan dalam rilis ini. Setelah Owner menyetujui estimasi biaya di atas, bucket `nexoraid-downloads` dapat di-bind ke `DOWNLOADS_R2` tanpa perubahan kode aplikasi.

---

## 4. Schema Database 038 (11 Tabel Kanonik)

File: `v4/migrations/0038_download_center.sql`
1. `download_categories` — kategori unduhan & badge.
2. `download_products` — katalog produk, jenis, label (`official`/`unofficial`/`experimental`/`stable`/`beta`), status, visibilitas, disclaimer, requirements, panduan instalasi, dan `distribution_approved` (`CHECK(status != 'published' OR distribution_approved = 1)`).
3. `download_releases` — versi, build, tanggal rilis, changelog, status, dan `is_latest` (dilindungi trigger `download_release_insert_publish_guard` & `download_release_publish_guard`).
4. `download_files` — nama file, part, ukuran, `sha256` (64 hex), `malware_scan_status`, `distribution_verified`, dan `source_reference`.
5. `download_mirrors` — provider (`r2`/`gdrive`/`external_cdn`/`direct_https`/`github_release`), prioritas, `supports_range`, `max_file_gb`, status, dan metrik health check terakhir.
6. `download_permissions` — override izin per `role`, `user`, atau `order_service`.
7. `download_events` — log otorisasi/redirect/range/failover/denied dengan unique partial index `idx_dl_events_idemp` untuk idempotensi.
8. `download_reports` — laporan link bermasalah dari pengguna & tindak lanjut Management/Owner.
9. `download_health_checks` — histori pengecekan kesehatan mirror (HTTP status, latency, Range support).
10. `download_announcements` — antrean pengumuman rilis/maintenance/broken-link untuk sinkronisasi otomatis ke Discord HYPEBOTX.
11. `download_audit_logs` — jejak audit permanen seluruh aksi administrasi & pelaporan Download Center.
