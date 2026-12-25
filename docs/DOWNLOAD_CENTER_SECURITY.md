# NEXORAID Download Center — Security Architecture & OWASP Hardening

## 1. Kontrol Keamanan Utama

| Risiko (OWASP / Ekosistem) | Mitigasi Terimplementasi | Verifikasi |
|---|---|---|
| **Publikasi File Tanpa Izin / Tanpa Scan Malware** | Dua lapis fail-closed: validasi API + **SQLite/D1 triggers** (`download_release_insert_publish_guard`, `download_release_publish_guard`) & `CHECK(status != 'published' OR distribution_approved = 1)`. Rilis tidak dapat dipublikasikan kecuali produk memiliki `distribution_approved=1` DAN minimal 1 file memiliki `distribution_verified=1`, `malware_scan_status='clean'`, dan `sha256` 64 karakter hex valid. | `tests/downloads.test.mjs` |
| **RBAC Bypass & Privilege Escalation** | Seluruh role diverifikasi terhadap Discord guild roles & D1 grants per request (`resolveActorRole`). Management dibatasi hanya untuk monitoring, mirror health check, dan triage laporan (`403` pada produk/rilis/file/mirror/permission/bootstrap). Superadmin UAT hanya aktif jika `MAINTENANCE_MODE=true` + prefix sesi `uat.` (`401` di luar maintenance). | `tests/downloads.test.mjs`, `tests/v4.test.mjs` |
| **IDOR (Riwayat & Data Pengguna)** | `/api/downloads/history` selalu memfilter `WHERE actor_id = user.id` dari sesi server; tidak menerima parameter `user_id` dari klien. | `tests/downloads.test.mjs` |
| **SSRF & Open Redirect** | `validateSafeMirrorUrl()` hanya mengizinkan `https:` tanpa kredensial URL, dan menolak `localhost`, `.local`, `.internal`, `metadata.google.internal`, IPv6 literal, serta seluruh rentang IPv4 privat/loopback/link-local/CGNAT (`0/8`, `10/8`, `127/8`, `169.254/16`, `172.16/12`, `192.168/16`, `100.64/10`). | `tests/downloads.test.mjs` |
| **Path Traversal (R2 Object Key)** | `validateSafeR2Key()` menolak leading `/`, `..`, `\`, control chars, dan spasi/karakter di luar `[a-zA-Z0-9._/-]`. | `tests/downloads.test.mjs` |
| **Signed URL Abuse / Tampering / Replay** | Token unduhan ditandatangani dengan HMAC-SHA256 (`nexo-dl-v1.<body>`) dengan perbandingan constant-time (`403` jika dimodifikasi), TTL maksimum **900 detik** (`410 Gone` saat kedaluwarsa), dan verifikasi ulang status file/produk di D1 pada saat stream. | `tests/downloads.test.mjs` |
| **XSS & CSP** | Frontend `downloads.js` dan `portal-downloads.mjs` menggunakan `document.createElement` + `textContent` (0 `innerHTML` dengan data API). CSP ketat (`script-src 'self'`, `object-src 'none'`, `base-uri 'self'`). | `tests/browser.mjs` |
| **CSRF** | Seluruh mutasi browser melewati validasi `Origin` ketat Worker + cookie `HttpOnly; Secure; SameSite=Lax`. | `v4/worker.mjs` |
| **SQL Injection** | 100% query menggunakan prepared statements berparameter (`.prepare(...).bind(...)`). | `v4/downloads.mjs` |
| **Download Counter Manipulation** | `download_events` menggunakan unique partial index `idx_dl_events_idemp` + `INSERT OR IGNORE` berbasis `idempotency_key` untuk mencegah duplikasi hitungan klik berulang. | `tests/downloads.test.mjs` |
| **Discord Bot Abuse / Spam** | Cooldown per pengguna (3 detik command katalog/info, 30 detik `/reportlink`, 2 detik tombol UI), autentikasi `Bearer` 64-hex key + verifikasi `GUILD_ID` wajib, reply ephemeral untuk konten restricted/quarantined/laporan. | `nexoraid-bot/src/tests/downloadCenter.test.js` |
| **Secret Exposure** | Tidak ada API key, signing secret, private storage URL, atau raw quarantined URL yang disimpan di repository atau dikirim ke frontend publik (`sanitizeMirrorForPublic` menyembunyikan `url` dan `r2_key` dari publik). | `v4/downloads.mjs`, `tests/downloads.test.mjs` |

## 2. Prosedur Verifikasi Integritas & Karantina File Executable
1. Setiap file baru masuk dengan status default `quarantined` dan `malware_scan_status='pending'`.
2. Sebelum Owner menyetujui publikasi:
   - Pastikan hak distribusi legal file telah terverifikasi.
   - Pindai file executable/arsip pada sandbox terisolasi / multi-engine antivirus scanner.
   - Hitung checksum SHA-256 asli file dan catat ukuran byte eksak.
   - Perbarui record file melalui Portal Owner (`malware_scan_status='clean'`, `distribution_verified=true`, `sha256=<64-hex>`), set `distribution_approved=true` pada produk, lalu ubah status rilis ke `published`.
3. Pengguna akhir dapat memverifikasi file hasil unduhan secara lokal di browser menggunakan fitur **WebCrypto SHA-256 Verifier** pada halaman detail produk tanpa mengunggah file ke server.
