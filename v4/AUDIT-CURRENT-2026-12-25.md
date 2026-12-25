# NEXORAID / HYPEBOTX — Current Status Checkpoint (25 December 2026 WIB)

**Verdict:** **NOT FINAL STABLE — PARTIALLY VERIFIED**  
**Scope:** website (`jxxzy/nexoraid-id.github.io`), bot (`jxxzy/nexoraid-bot`), Cloudflare Worker/D1, Railway, 553-finding register, 373-feature traceability, UI/UX responsive check, security dependency audit, and cross-repository contracts.

This file updates [AUDIT-CURRENT-2026-12-22.md](AUDIT-CURRENT-2026-12-22.md) with actual 25 December 2026 WIB evidence. Aggregate passing tests do not close live/protected acceptance gates.

## Source & deployment state

| Surface | Commit SHA / State | Status |
|---|---|---|
| Website `origin/main` & Cloudflare Worker | `a272ce507ab30f2a2d43b1000ba0920cb20b5275` | `RELEASE_SHA` matches `origin/main`; `schema=37`, `database_ready=true`, `maintenance=true` |
| Website local `main` (ahead 3, unpushed) | `e16f6b7` (`823e669` + `d3d3e21` + `e16f6b7`) | Verified locally; push pending |
| GitHub Pages | `https://jxxzy.github.io/nexoraid-id.github.io/` | HTTP 200, `https_enforced=true`, `built` |
| Worker `/api/login-status` | `https://nexoraid-v4.nexoraid.workers.dev/api/login-status` | HTTP 200: `maintenance=true`, `login_configured=true`, **`uat_login_enabled=true`** |
| Worker `/api/auth/login` | `https://nexoraid-v4.nexoraid.workers.dev/api/auth/login` | HTTP 503 (intentional under `MAINTENANCE_MODE=true`) |
| Bot `origin/main` & Railway | `6240c2db518063ea8560a616d97405dd6736daa0` | Railway drift run `51763231472` SUCCESS |
| Bot local `main` (ahead 3, unpushed) | `87e5f38` (`77da529` + `7a81307` + `87e5f38`) | Verified locally; PR required due to bot `main` branch protection |
| Bot `main` branch protection | Active (`required_status_checks: ["test"]`, PR review, `enforce_admins: true`) | Verified via GitHub API |
| Website `main` branch protection | HTTP 404 (not protected) | Still open |

## Open PRs observed

- Website `#139` (`perf-catalog-image-read-parallel`): clean, mergeable, CI green (`v4/business.mjs`, `v4/worker.mjs` overlap `catalogImageRevisions`).
- Bot `#107` (`docs/audit-current-2026-12-22`): docs-only, blocked by `REVIEW_REQUIRED`.
- Bot `#108` (`sync-website-a7544a50`): pins older website `a7544a50` (superseded by `a272ce50`), blocked by `REVIEW_REQUIRED`.

## Fixes committed locally on 25 December 2026

### Website (`nexoraid-id.github.io`)
1. `823e669` — `fix(test): close sqlite backup handles and detect Git Bash on Windows` (`tests/archive-plan-wrapper.test.py`, `tests/restore-check.test.py`; all 13 Python suites green).
2. `d3d3e21` — `fix(schema): harden schema 036 trigger integrity checks (WEB-140)` (`v4/health-schema.mjs`, `v4/seller-program.mjs`, negative SQLite regression in `tests/management-seller-v36.test.mjs`).
3. `e16f6b7` — `fix(rbac,finance): revoke sessions/attendance on role demotion and map refunded review 409`:
   - `WEB-210`: `POST /api/team/role` compares both effective role and base role so `management_worker -> management` revokes sessions and writes audit.
   - `WEB-159`: clears persistent `worker_presence` (`available=0`) and logs `worker:attendance:off` when revoking worker role.
   - `WEB-165`: catches `seller_refunded_order` trigger abort in `v4/seller-commission-review.mjs` and returns HTTP `409` instead of `500`.

### Bot (`nexoraid-bot`)
1. `77da529` — `fix(test): restore Windows release-gate portability on current main` (unpushed prior fixes `d04cde8`/`75209a0` re-applied + `src/tests/symlinkSupport.js`).
2. `7a81307` — `fix(security): patch 5 high-severity domutils advisories via overrides` (`node-html-parser >=9.0.20 <10` → `9.0.23`, `css-select 7.0.0`, `domutils >=4.1.0 <5` → `4.1.2`). `npm audit --omit=dev --audit-level=low` now reports **0 vulnerabilities**.
3. `87e5f38` — `fix(bot): defer payment proof modal and recheck maintenance mid-sync`:
   - `B042`: defers ephemeral reply in `handlePaymentProofModal` before DB and remote `logPayment` awaits.
   - `B069`: rechecks `api.backgroundAllowed()` before each `message.edit` inside `syncTicketMessages`.

Note: previous 13 unpushed local bot commits are preserved on branch `local/pre-sync-20261225`.

## Per-ID 553-finding register reconciliation (before local fixes above)

All **553/553** rows of `04_REGISTER_GABUNGAN_553.csv` (303 web + 250 bot) were individually audited against current `origin/main` source and tests:

| Verdict | Count |
|---|---:|
| `FIXED_VERIFIED` | 224 |
| `NOT_REPRODUCIBLE` | 101 |
| `FIXED_NEEDS_LIVE` | 64 |
| `POLICY_DISPOSITION` | 64 |
| `DUPLICATE` | 27 |
| `INSUFFICIENT_EVIDENCE` (browser-only fixtures: `WEB-023`, `WEB-295`, `WEB-300`) | 3 |
| `OPEN_DEFECT` (0 critical, 0 high, 17 medium, 53 low; 6 fixed locally above: `WEB-140`, `WEB-159`, `WEB-165`, `WEB-210`, `B042`, `B069`) | 70 |
| **Total** | **553** |

## Verification evidence (25 December 2026)

- Website `npm.cmd test` (at `e16f6b7`): **1,876/1,876 pass, 0 fail, 0 skipped**.
- Website `npm.cmd run build`: **514 pages**, **16,453 local links/assets** verified.
- Website Python suites: **13/13 pass** (after `823e669`).
- Bot `npm.cmd audit --omit=dev --audit-level=low` (at `7a81307`): **0 vulnerabilities** (down from 5 high).
- Bot native release gate: Opus encode/decode + FFmpeg PCM verified (`win32 x64 v26.15.0`).
- Bot `npm.cmd test` (at `87e5f38`): see final run below (**1,368 pass, 0 fail, 10 explicit platform skips**).
- Cross-repository contracts (website `e16f6b7` + bot `87e5f38`): finance contract, fee trial, proof revision, ticket settlement, and checkout stress matrix (**504/504 pass**, 501 SKUs, 0 production writes).
- UI/UX responsive Chrome audit (11 core pages × 10 viewports `320px–1920px` = **110 combinations**): **0 horizontal overflow, 0 console errors, 0 page errors, 0 broken images**.
- Live mobile (`390px`) Chrome smoke: Worker `/`, Worker `/login.html`, GitHub Pages `/` all **HTTP 200**, 0 overflow, 0 page errors.

## Remaining blockers requiring human / protected action

1. **Protected live acceptance & UAT (`D22, H05, H08, K30, K35, K36, K37, K46`)**: real nonmember checkout, live ticket lifecycle, financial reconciliation with real/UAT transactions, archive/transcript completeness, and Owner signoff.
2. **Security & governance (`I17, J33, website branch protection`)**: credential-rotation verification, protected deployment approvals, and enabling branch protection on `jxxzy/nexoraid-id.github.io` `main`.
3. **Traceability & remaining open register items (`K02, K03`)**: push/PR/review the local website (`e16f6b7`) and bot (`87e5f38`) commits (and re-pin `nexoraid-bot/scripts/website-release.json` to the final website `main` SHA), close the remaining 11 medium and 53 low register items (e.g., `WEB-021`, `WEB-022`, `WEB-100`, `WEB-161`, `WEB-162`, `WEB-164`, `WEB-177`, `WEB-183`, `WEB-190`, `WEB-255`, `B157`, `B185`).
4. **Public launch**: keep `MAINTENANCE_MODE=true` until all protected gates pass and Owner explicitly authorizes launch.
