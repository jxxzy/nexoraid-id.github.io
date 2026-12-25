# NEXORAID & HYPEBOTX — Download Center UAT Report

Tanggal: 26 Desember 2026 (WIB)

## 1. Matriks Pengujian Role & Entitlement (RBAC)

| Role / Aktor | Katalog Publik | Produk `public` | Produk `member` | Produk `customer` | Produk `quarantined` | Riwayat Sendiri | Lapor Link | Triage & Health Check | Kelola / Publish / Izin Distribusi | Hasil |
|---|---|---|---|---|---|---|---|---|---|---|
| **Guest / Non-member** | PASS | PASS (`200`) | BLOCK (`401`) | BLOCK (`401`) | BLOCK (`401/403`) | BLOCK (`401`) | BLOCK (`401`) | BLOCK (`401`) | BLOCK (`401`) | **PASS** |
| **Customer (tanpa order lunas)** | PASS | PASS (`200`) | PASS (`200`) | BLOCK (`403`) | BLOCK (`403`) | PASS (own only) | PASS (`201`) | BLOCK (`403`) | BLOCK (`403`) | **PASS** |
| **Customer (dengan order lunas)** | PASS | PASS (`200`) | PASS (`200`) | PASS (`200`) | BLOCK (`403`) | PASS (own only) | PASS (`201`) | BLOCK (`403`) | BLOCK (`403`) | **PASS** |
| **Seller** | PASS | PASS (`200`) | PASS (`200`) | PASS (`200`) | BLOCK (`403`) | PASS (own only) | PASS (`201`) | BLOCK (`403`) | BLOCK (`403`) | **PASS** |
| **Penjoki (Worker)** | PASS | PASS (`200`) | PASS (`200`) | PASS (`200`) | BLOCK (`403`) | PASS (own only) | PASS (`201`) | BLOCK (`403`) | BLOCK (`403`) | **PASS** |
| **Management** | PASS | PASS (`200`) | PASS (`200`) | PASS (`200`) | BLOCK (`403`) | PASS (own only) | PASS (`201`) | **PASS (`200`)** | **BLOCK (`403`)** | **PASS** |
| **Owner** | PASS | PASS (`200`) | PASS (`200`) | PASS (`200`) | BLOCK publikasi tanpa approve (`409`) | PASS | PASS | **PASS** | **PASS (Full CRUD)** | **PASS** |
| **Superadmin (UAT)** | PASS | PASS | PASS | PASS | BLOCK di luar maintenance (`401`), Full UAT saat maintenance (`200`) | PASS | PASS | **PASS (UAT)** | **PASS (UAT)** | **PASS** |

## 2. Pengujian Infrastruktur Unduhan & Keamanan
- **HTTP Range & Resume (Mock R2):** `GET` penuh (`200`, `Accept-Ranges: bytes`), `HEAD` (`200`, `Content-Length`), `Range: bytes=2-5` (`206 Partial Content`, `Content-Range: bytes 2-5/10`), suffix `Range: bytes=-3` (`206`), invalid `Range: bytes=50-60` (`416`) -> **PASS**.
- **External Authorized HTTPS Mirror:** `302 Found` dengan `Referrer-Policy: no-referrer` & `X-Checksum-SHA256` -> **PASS**.
- **Automatic Mirror Failover:** Permintaan ke mirror `offline` otomatis dialihkan ke mirror `active` prioritas berikutnya (`failover_used: true`) -> **PASS**.
- **Signed URL Security:** Tampered token -> `403`; expired token -> `410 Gone` -> **PASS**.
- **SSRF / Open Redirect / R2 Traversal:** Seluruh alamat privat/loopback/metadata/non-HTTPS dan path `..` ditolak -> **PASS**.
- **Idempotency Counter:** Klik ganda dengan `idempotency_key` sama tidak menggandakan `download_events` -> **PASS**.
- **DB Publish Triggers:** Publikasi rilis tanpa `distribution_approved=1`, tanpa `malware_scan_status='clean'`, atau tanpa 64-hex `sha256` ditolak di level SQLite/D1 -> **PASS**.
- **GTA VI PC Port Quarantine:** Label `Unofficial / Experimental`, disclaimer Rockstar Games tampil jelas, `tequila-win64.zip` (~26,1 MB) & `VODKA-Launcher.zip` (~25,6 MB) berstatus `quarantined`, tombol unduh nonaktif, 0 raw URL bocor -> **PASS**.

## 3. Pengujian HYPEBOTX Discord Bot
- Registrasi 8 slash commands (`/download`, `/launcher`, `/gamefiles`, `/install`, `/requirements`, `/downloadstatus`, `/changelog`, `/reportlink`) -> **PASS**.
- Embeds, select menu (`dl:cat`, `dl:pick`), tombol navigasi/info (`dl:page:...`, `dl:install:...`, `dl:req:...`, `dl:changelog:...`), cooldown rate limit, reply ephemeral, dan sinkronisasi antrean pengumuman + `/ack` idempoten -> **PASS**.
- Tidak ada tabel SQLite download terpisah pada bot; seluruh data berasal dari API Website kanonik -> **PASS**.
