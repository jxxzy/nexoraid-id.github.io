# Changelog — NEXORAID Website & V4 Worker

## [2026-12-26] — Download Center Full Implementation (Schema 038)

### Added
- **Database Schema 038 (`v4/migrations/0038_download_center.sql`):** Pure-DDL migration menambahkan 11 tabel kanonik (`download_categories`, `download_products`, `download_releases`, `download_files`, `download_mirrors`, `download_permissions`, `download_events`, `download_reports`, `download_health_checks`, `download_announcements`, `download_audit_logs`), unique partial index idempotensi, database-level publish security triggers (`download_release_insert_publish_guard`, `download_release_publish_guard`), dan marker view `download_center_v38`.
- **Canonical Worker API (`v4/downloads.mjs`):** Endpoint publik, terautentikasi, admin RBAC, dan Discord Bot (`/api/bot/downloads/*`), dengan HMAC-SHA256 signed URLs (TTL 900s), direct-to-storage Cloudflare R2 HTTP `Range` (`206 Partial Content` / `416`) streaming, SSRF/open-redirect & R2 path traversal guard, mirror health check, automatic failover, dan idempotent event tracking.
- **Website Download Center UI (`downloads.html`, `download-detail.html`, `downloads.js`, `downloads.css`):** Katalog interaktif dengan search, filter, sort, pagination, skeleton/empty/error states, halaman detail lengkap (hero banner, requirements, changelog, installation guide, compatibility, known issues, troubleshooting, download manager recommendation, mirror selector, broken-link report modal, download history), dan **client-side WebCrypto SHA-256 File Verifier**.
- **Kategori GTA VI PC Port (`Unofficial / Experimental`):** Intake awal folder Google Drive Owner (`tequila-win64.zip` ~26,1 MB & `VODKA-Launcher.zip` ~25,6 MB) berstatus **QUARANTINED** dengan disclaimer resmi non-Rockstar Games, `sha256=NULL`, tanpa tautan publik hingga Owner memverifikasi izin distribusi & pemindaian malware.
- **Portal RBAC Module (`v4/portal-downloads.mjs`):** Modul lazy-loaded (9,4 KB ≤ 16 KB) untuk 6 role (Superadmin UAT, Owner, Management, Penjoki, Seller, Customer).
- **Navigation & Build:** Integrasi menu Download Center di navbar, mobile dock, homepage, footer, dan static build (516 halaman, 17.559 link/aset terverifikasi).
- **Tests & Documentation:** `tests/downloads.test.mjs`, update `tests/browser.mjs`, `tests/fresh-start*.test.py`, `v4/scripts/restore-check.py`, serta dokumentasi lengkap di `docs/DOWNLOAD_CENTER_*.md`.

## [2026-12-26] — Public Launch & CLS Optimization (Schema 037)
- `MAINTENANCE_MODE=false`, `public_launch_verified=true`, Desktop CLS `0.0062`, Mobile `390px` CLS `0.0003`, minified `dist/services-data.js` (`341.589` bytes).
