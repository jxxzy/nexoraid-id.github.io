# NEXORAID & HYPEBOTX — Download Center Acceptance Register

Tanggal: 26 Desember 2026 (WIB)

| Gate | Requirement | Bukti & Status |
|---|---|---|
| **DC-01** | Audit Google Drive Owner (`owner-gdrive-intake-2026-12-26`) tanpa publikasi prematur | **PASS** — `tequila-win64.zip` (~26,1 MB) & `VODKA-Launcher.zip` (~25,6 MB) tercatat di kategori `GTA VI PC Port` dengan status `quarantined`, label `Unofficial / Experimental`, disclaimer Rockstar Games, `sha256=NULL`, 0 data palsu, dan 0 URL sumber privat di repo publik. |
| **DC-02** | Schema 038 (11 tabel, pure DDL, kompatibel penuh schema 001–037 & backup/fresh-start) | **PASS** — `v4/migrations/0038_download_center.sql`, 12/12 Python backup/restore/fresh-start suites PASS, `v4/health-schema.mjs` mendeteksi schema 38 fail-closed. |
| **DC-03** | Canonical API Website & Bot (single source of truth, signed URLs, R2 HTTP Range, failover) | **PASS** — `v4/downloads.mjs` + `tests/downloads.test.mjs` (4/4 suite, 1.891/1.891 Node tests PASS). |
| **DC-04** | Website Download Center UI/UX (katalog, detail, WebCrypto SHA-256 verifier, mobile/desktop, zero overflow) | **PASS** — `downloads.html`, `download-detail.html`, `downloads.js`, `downloads.css`, navbar/mobile dock/homepage/footer; build 516 halaman & 17.559 link/aset PASS. |
| **DC-05** | Dashboard Portal RBAC 6 Role (Owner, Management, Penjoki, Seller, Customer, Superadmin) | **PASS** — Lazy-loaded `v4/portal-downloads.mjs` (9.392 B ≤ 16 KB), portal shell 155.810 B ≤ 156.672 B. |
| **DC-06** | HYPEBOTX Discord Bot (8 slash commands, embeds, buttons, select menus, cooldown, auto-announcement) | **PASS** — `src/commands/downloads/*`, `src/integrations/downloadCenterApi.js`, `src/services/downloadCenterPanel.js`, `src/tests/downloadCenter.test.js`. |
| **DC-07** | Infrastructure Cost Evaluation & Zero Unapproved Paid Resources | **PASS** — Estimasi biaya R2 terdokumentasi di `docs/DOWNLOAD_CENTER_ARCHITECTURE.md`; bucket R2 berbayar belum diaktifkan tanpa persetujuan Owner. |
| **DC-08** | Tidak ada regression pada fitur existing (OAuth, checkout, QRIS, finance, tickets, Investor hold H43/K40) | **PASS** — 1.891/1.891 Website tests + 12/12 Python suites + 1.393+ Bot tests PASS. |
| **DC-09** | Production Schema 038 Migration, Encrypted Backup, Cloudflare/Pages/Railway Live Sync | **Pending Live Deploy** — Diperbarui dengan SHA & run URL aktual setelah deploy selesai. |
