# NEXORAID & HYPEBOTX — Download Center Deployment, Operations & Rollback Runbook

## 1. Environment Variables & Bindings

### Website Cloudflare Worker (`v4/scripts/prepare.mjs` & GitHub Environment `cloudflare-v4`)
| Variabel / Binding | Wajib? | Default | Keterangan |
|---|---|---|---|
| `DB` (D1 Binding) | Wajib | `nexoraid-v4` | Database kanonik Schema 038 (11 tabel `download_*`) |
| `DOWNLOAD_CENTER_MAINTENANCE` | Opsional | `'false'` | Set `'true'` untuk maintenance khusus Download Center tanpa mematikan storefront |
| `DOWNLOAD_SIGNING_SECRET` | Opsional (Secret) | fallback `NEXORAID_TICKET_MACHINE_KEY` / `DISCORD_CLIENT_SECRET` | Secret khusus ≥16 karakter untuk penandatanganan HMAC-SHA256 signed URL |
| `DOWNLOADS_R2` (R2 Bucket Binding) | Opsional (Memerlukan persetujuan biaya Owner) | Tidak dipasang | Aktifkan hanya setelah Owner menyetujui biaya R2; kode otomatis mendukung HTTP `Range` streaming |

### HYPEBOTX Discord Bot (Railway Environment)
| Variabel | Wajib? | Keterangan |
|---|---|---|
| `NEXORAID_API_ORIGIN` | Wajib | `https://nexoraid-v4.nexoraid.workers.dev` |
| `NEXORAID_BOT_API_KEY` | Wajib | 64-hex shared secret untuk `/api/bot/downloads/*` |
| `OWNER_DISCORD_ID` | Wajib | Discord ID Owner untuk polling antrean pengumuman Download Center |
| `DOWNLOAD_ANNOUNCE_CHANNEL_ID` | Opsional | Channel ID Discord untuk pengumuman rilis & maintenance otomatis |
| `DOWNLOAD_STAFF_CHANNEL_ID` | Opsional | Channel ID Discord khusus staf untuk notifikasi `broken_link` & `security` (fallback ke `DOWNLOAD_ANNOUNCE_CHANNEL_ID`) |

---

## 2. Prosedur Aman Migrasi Schema 038 (Zero-Loss Production Upgrade)

Karena `financial-migration-gate.mjs` mewajibkan freeze + encrypted backup + isolated restore rehearsal untuk setiap migrasi baru (`>= 0016`):

1. **Pre-flight:** Pastikan CI Website (`build`, `local-d1`, `security`), 1.891+ Node tests, 12 Python backup/fresh-start suites, dan Browser E2E semuanya **PASS**.
2. **Freeze Singkat (sebelum merge migrasi 0038):**
   - Set variabel environment `cloudflare-v4` `MAINTENANCE_MODE=true`.
   - Deploy commit schema-37 (`bed86641`) agar live `/api/health` melaporkan `maintenance: true` dan tidak ada write transaksi berjalan.
3. **Merge Website PR ke `main`.**
4. **Encrypted Backup + Isolated Restore Rehearsal + Apply Schema 038:**
   - Jalankan workflow `Deploy NEXORAID V4` (`cloudflare-v4.yml`) dengan input:
     - `automatic_backup=true` (membuat backup terenkripsi `age` ke `jxxzy/nexoraid-private-backup` & menguji restore + upgrade 0038 di SQLite terisolasi)
     - `writers_frozen=true`
   - Verifikasi `verify.mjs` sukses dan live `/api/health` melaporkan `schema: 38` dan `download_center_enabled: true`.
5. **Kembalikan Production LIVE (`MAINTENANCE_MODE=false`):**
   - Set variabel `cloudflare-v4` `MAINTENANCE_MODE=false`.
   - Jalankan `cloudflare-v4.yml` kembali dan verifikasi `/api/health` (`maintenance: false`, `schema: 38`, `download_center_enabled: true`).
6. **Deploy GitHub Pages:** Jalankan `pages.yml` (`deploy_pages=true`) pada commit `main` final.
7. **Sinkronisasi HYPEBOTX Bot:** Re-pin `nexoraid-bot/scripts/website-release.json` ke commit `main` Website terbaru -> verifikasi Linux CI + Cross-repo UAT + 0 CVE -> merge ke `main` -> verifikasi Railway production deployment & `Railway production release drift` **SUCCESS**.

---

## 3. Prosedur Rollback & Pemulihan
- **Emergency Soft Freeze Download Center:** Set `DOWNLOAD_CENTER_MAINTENANCE=true` dan deploy ulang Worker (storefront, checkout, order, dan tiket tetap LIVE).
- **Quarantine / Unpublish Instan:** Melalui Portal Owner -> tab `Unduhan`, ubah status produk/rilis ke `quarantined` atau `unavailable` (efektif seketika; bahkan signed URL yang masih aktif langsung diblokir `403` pada pengecekan D1 live di `/api/downloads/stream/:token`).
- **Rollback Aplikasi:** Revert PR di `main` dan deploy ulang Worker + Railway. Schema 038 bersifat non-destruktif (hanya menambah tabel baru `download_*`, tidak mengubah satu pun tabel 001–037), sehingga rollback kode tidak merusak data transaksi existing.
- **Disaster Recovery D1:** Gunakan backup terenkripsi `age` terbaru dari `jxxzy/nexoraid-private-backup` dan validasi integritas menggunakan `python3 v4/scripts/restore-check.py` sebelum pemulihan.
