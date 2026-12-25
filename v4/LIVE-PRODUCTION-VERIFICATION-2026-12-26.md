# NEXORAID & HYPEBOTX — Live Production Verification & Launch Report (26 December 2026 WIB)

**Operational Status:** **LIVE PUBLIC LAUNCH VERIFIED (`MAINTENANCE_MODE=false`, `public_launch_verified=true`)**  
**Strict 373/373 Status:** **OPERATIONAL LIVE — TECHNICAL CLOSURE COMPLETE — PENDING EXTERNAL ACCEPTANCE**  
*(Per Owner 9 Dec 2026 sequencing amendment & 26 Dec 2026 directive: `FINAL STABLE` is reserved until genuine post-opening customer transactions close `D22, H05, H08, K30, K35` without fabricating receipts, and physical Android/iOS device UAT closes `WEB-050, WEB-068`.)*

---

## 1. Live Production & Governance Baseline

| Target | Active Revision / Status | Evidence |
|---|---|---|
| **Cloudflare Production Worker** | Live `MAINTENANCE_MODE=false`, `public_launch_verified=true`, `schema=37` | Run `51845900367` (4/4 jobs PASS, `approvals`: `jxxzy` approved `cloudflare-v4` with `can_admins_bypass: false`) |
| **GitHub Pages** | Live HTTP `200`, `img-src` CSP includes Worker images origin | Run `51843220543` (3/3 jobs PASS) |
| **Railway Production Bot** | Live `3c1296f9e5bff6022e87f9571301379a5dd8d3a9` (re-pinned after website updates) | Run `51846993702` (`deployment_status: SUCCESS`, `match: true`), PR #109 (`a048cc6`) + PR #110 (`3c1296f9`) |
| **Cloudflare D1 Production** | Schema **37** (`0001_initial.sql`–`0037_payment_recovery.sql`) | Run `51835842570` (`37/37` applied, `pending: []`, `unknown: []`); `51845900367` (`anomalies: []`, `structurallyConsistent: true`, `rental_on_demand_policy: 2/2`) |
| **Branch Protection (Both Repos)** | Single-maintainer policy (Owner-approved 26 Dec 2026) | `required_approving_review_count: 0`, required PR + required status checks + `enforce_admins: true` + `required_conversation_resolution: true` + no force push + no branch deletion |

---

## 2. Live Verification Evidence Executed (26 Dec 2026 WIB)

### A. Public Launch, OAuth, Security & Credential Isolation (`I17`, `J33`)
- `Final deployment verification` (`51845900367` `verify.mjs`): `{"maintenance":false,"public_launch_verified":true,"migration_inventory_verified":true,"catalog_contract_verified":true,"oauth_entry_verified":true}`.
- `/api/health` (`200`): `schema=37`, `database_configured=true`, `database_ready=true`, `login_configured=true`, `maintenance=false`, `seller_finance_enabled=true`, `owner_catalog_enabled=true`, `random_assignment_exclusive=true`, `auto_fixed_invoice=true`, `direct_checkout=true`, `shared_cart=true`.
- `/api/auth/login` (`303`): official Discord OAuth2 redirect (`scope=identify guilds.members.read`, `code_challenge_method=S256`, exact callback URL, state present).
- `/api/auth/uat` (`404` after launch): automatically closed when `MAINTENANCE_MODE=false`; `/login.html` displays Discord login (`loginState: "ready"`, `#uatLogin` hidden).
- **Bridge credential isolation (`51845900367`):** `9/9` checks PASS (`actor_missing`, `actor_invalid`, `actor_reject_machine`, `actor_wrong_guild`, `machine_missing`, `machine_invalid`, `machine_reject_actor`, `machine_wrong_guild`, `machine_reject_impersonation`) + `Worker membership diagnostic: VERIFIED (200)` + `Read-only Discord membership credential diagnostic` (`51835845743`: `BOT_MEMBER_VERIFIED`, HTTP 200).
- **Bot production dependency security (`51842141282`):** `0` vulnerabilities (5 high `domutils` CVEs patched via `package.json` overrides and deployed live to Railway).

### B. Live Superadmin UAT (Executed During Maintenance Window on `51844603857`)
- Rotated `NEXORAID_UAT_PASSWORD_HASH` in GitHub `cloudflare-v4` secret using Cloudflare Workers WebCrypto-compatible `PBKDF2-SHA256` (`100,000` iterations; no plaintext stored in git/logs; temporary local file deleted).
- Wrong password rejected with HTTP `401`.
- Real Chrome UI login via `/login.html` `#uatForm` → `/portal.html` (`Dasbor Superadmin UAT · Owner Override`, `roleAttr: superadmin`, `audit_events` incremented `95 → 96`).
- All **13/13 portal tabs** verified (`orders, finance, audit, team, workspace, support, report, performance, business, notifications, shop, calendar, account`): `0` page errors, `0` desktop overflow, `0` mobile (`390×844`) overflow.
- Live authenticated D1 reads (`/api/me`, `/api/orders`, `/api/team`, `/api/audit`, `/api/catalog`): all HTTP `200`.
- Clean logout (`POST /api/auth/logout` → `200`, subsequent `/api/me` → `401`).

### C. UI/UX, Performance & Cross-Browser CLS Audit (15 Viewports)
- **`dist/services-data.js` optimization:** minified by `scripts/build.mjs` from `490,028` bytes → **`341,589` bytes** (`-30.3%`, `13.1 KiB` brotli).
- **Desktop & Mobile CLS remediation:**
  - Desktop `1440×900` CLS reduced from **`0.4608`** → **`0.0000`–`0.0158`** (`.hero-grid` `align-items: start`, reserved `min-height`).
  - Mobile `390×844` CLS reduced from **`0.2725`** → **`0.0000`** (`frontend-monitor.js` pre-paint `js-nav` class preserving no-JS fallback + `#homeSearchSlot` reserved height).
  - Tablet `768×1024` & `820×1180` CLS reduced from **`0.22–0.26`** → **`0.0035` / `0.0010`** (static build pre-rendering of `.command-center` and `#showcaseSection`).
  - **15-viewport Chrome + Edge matrix (`320, 360, 375, 390, 393, 414, 430, 480, 768, 820, 1024, 1280, 1440, 1920` + `844×390` landscape):** `maxCls = 0.038 <= 0.1`, `0` horizontal overflows, `0` page errors.
- **Live public API latency:** `/api/catalog` (`n=20`): `p50=691.9 ms`, `p95=703.4 ms`, `max=750.9 ms` (< 6000 ms timeout); `/api/login-status` `p95=13.1 ms`; `/` `p95=23.4 ms`.
- **Live catalog parity:** `501/501` SKUs verified on live `/api/catalog` (`382` fixed `unit_amount` safe integer rupiah, `badUnit=0`) and directly via bot `src/integrations/liveCatalog.js` `readCatalog`.

### D. Automated Test & Backup/Restore Summary
- Website Node tests: **`1,887/1,887` PASS** (`0` fail, `0` skip).
- Website Python backup/restore/archive/schema suites: **`12/12` PASS** (`restore-check.test.py`, `verified-backup-rehearsal.test.py`, `archive-plan-wrapper.test.py`, `fresh-start*.test.py`, `schema-guard.test.py`, `test_schema_contract.py`, `provision-fresh-database.test.py`, `review-traceability-scan.test.py`).
- Static build: **`514` pages** (`501` generated service pages), **`16,464` local links/assets verified**.
- Bot Linux CI (`51843328758`): **`1,389/1,389` PASS** (including all Linux symlink/POSIX tests & native Opus/FFmpeg) + Cross-repo UAT **`504/504` checkout stress PASS** (`51843328891`).

---

## 3. Register 553 & Remaining 50 `FIXED_NEEDS_LIVE` Classification Matrix

Updated register counts ([docs/reconciled-553-2026-12-25.json](../docs/reconciled-553-2026-12-25.json)):
- **`OPEN_DEFECT`:** `0` (`0` critical, `0` high, `0` medium, `0` low)
- **`INSUFFICIENT_EVIDENCE`:** `0`
- **`FIXED_VERIFIED`:** **`301`** (+15 live-verified on 26 Dec 2026: `WEB-013, WEB-015, WEB-019, WEB-020, WEB-067, WEB-069, WEB-071, WEB-072, WEB-074, WEB-138, WEB-142, WEB-231, WEB-293, B001, B048`)
- **`FIXED_NEEDS_LIVE`:** **`50`** (categorized below; none fabricated or prematurely promoted)
- **`NOT_REPRODUCIBLE`:** `101` · **`POLICY_DISPOSITION`:** `74` · **`DUPLICATE`:** `27`

| Category | Count | Register IDs | Remaining Requirement & Action |
|---|---:|---|---|
| **D — Physical Mobile Device UAT** | **2** | `WEB-050`, `WEB-068` | Physical Android/iOS Safari/Chrome UAT across 5 roles & field Core Web Vitals (browser emulation already passed 15/15 viewports). |
| **E — Post-Opening Genuine Transactions & Live Discord Lifecycle (`D22, H05, H08, K30, K35`)** | **29** | `WEB-010, WEB-018, WEB-026, WEB-027, WEB-029, WEB-030, WEB-031, WEB-032, WEB-034, WEB-035, WEB-037, WEB-038, WEB-039, WEB-040, WEB-048, WEB-049, WEB-051, WEB-055, WEB-056, WEB-057, WEB-058, WEB-059, WEB-060, WEB-073, WEB-079, B043, B045, B046, B047, B050` *(30 incl. B050)* | Observe genuine post-opening customer checkout, nonmember join, real QRIS/settlement, commission 60/40 & 40/60 & 5%, payout/refund reconciliation, dual-role sync, and real Discord ticket close/reopen/delete without fabricating receipts. |
| **C/Infra — Live D1 EXPLAIN / Staging Load / Railway Volume & Guild Drills** | **15** | `WEB-066, WEB-083, WEB-219, B049, B075, B081, B091, B094, B095, B104, B122, B153, B164, B172, B199` | Live D1 `EXPLAIN QUERY PLAN` / 1,000-product staging load, live Railway volume free-headroom / p95 I/O / event-loop / start-guard telemetry, and isolated non-prod Discord guild restore/voice/AI ACL drills. |
| **F — Owner Retention & Final Strict 373/373 Signoff** | **3** | `WEB-054, WEB-075, WEB-139` | Final Owner retention policy execution (`WEB-054`), historical channel retention closure (`K36, K37`), and strict `373/373` signoff (`K02, K03, K46`) after post-opening events. |

*(Note: 2 + 30 + 15 + 3 = 50 exact remaining `FIXED_NEEDS_LIVE` items.)*

---

## 4. 12 Active Acceptance Gates Status (371 Active / 373 Total)

- **Investor Deferred by Owner (2):** `H43`, `K40` — write hold preserved on schema 33, inactive in public UI.
- **Manual UAT Waived by Owner (3):** `G23`, `K32`, `K38` — preserved as waived, not promoted to independent PASS.
- **Pre-Opening Technical Gates:**
  - **`I17` (Security / Credential Isolation):** **VERIFIED** under 9 Dec 2026 policy (`9/9` bridge isolation checks, `BOT_MEMBER_VERIFIED`, `0` bot CVEs, `superadmin-uat` rotated & auto-closed post-launch).
  - **`J33` (Protected Deployment Approval):** **VERIFIED** (GitHub `cloudflare-v4` `/approvals` records with `user: jxxzy`, `state: approved`, `can_admins_bypass: false`).
  - **`K02`, `K03`:** Full 373-row structural index + 1,887 web / 1,389 bot / 504 stress tests PASS; `semanticAcceptanceVerified` remains `false` until post-opening strict signoff.
- **Post-Opening Event-Dependent Gates (`D22, H05, H08, K30, K35`):** Pre-opening invariants PASS (`anomalies: []`, `structurallyConsistent: true`); monitoring genuine live transactions post-opening.
- **Historical Retention (`K36, K37`):** Encrypted archives preserved intact; zero destructive deletion performed.
- **Final Strict Signoff (`K46`):** Conditional public opening authorized by Owner; strict `373/373` signoff remains open until post-opening events close.
