# Azure Node.js migration candidate

This branch provides a local Node.js and SQLite runtime for the existing V4 handler. It has not been deployed and does not contain production data or secrets.

## Verify
Use Node.js 24 and run `node --test v4/node/*.test.mjs` from the repository root. The integration test creates a disposable database from the repository migrations and checks health, owner session authorization and catalog access. It does not verify real OAuth or production data.

## Build and start
Set PUBLIC_ORIGIN to the exact public HTTPS origin. Run `node v4/node/build.mjs` from the repository root. The build copies the portal assets and replaces the legacy public origin in generated files.

Set NEXORAID_DB_PATH to an existing private SQLite database file, NEXORAID_ASSET_DIR to the absolute dist directory, and PORT to 3100. Supply the same approved feature flags, Discord IDs and secrets as the current deployment through a private service environment file. Never commit secrets. PUBLIC_ORIGIN must match the Discord OAuth redirect URI with `/api/auth/callback` appended. Configure NEXORAID_BOT_API_KEY and NEXORAID_TICKET_MACHINE_KEY as distinct secrets shared with the bot where applicable.

Start `node v4/node/server.mjs` under a dedicated unprivileged systemd account. It listens on 127.0.0.1 only. Put a TLS reverse proxy in front, overwrite X-Real-IP with the actual remote address, and do not forward a client-supplied value. Restrict network access to the proxy and administrative SSH. The in-memory public rate limiter assumes one Node process. Do not run multiple replicas with this implementation.

## Data and cutover
1. Freeze all writers, including bot jobs. Verify a current encrypted backup and an independently recoverable copy. Do not delete the old database.
2. Obtain an authorized complete SQL export of the live database. Store it privately and transfer it over an encrypted channel. An export can contain personal information and session data.
3. Import into a NEW file with `node v4/node/import-snapshot.mjs private-export.sql new.sqlite`. The importer refuses overwrites and checks SQLite integrity and foreign keys. It does not certify completeness.
4. Compare schema, row counts, financial totals, outstanding orders, attachments and historical records against the frozen source. Rehearse restore independently. Check /api/health with the correct configuration and perform role, OAuth, checkout and bot queue tests on an isolated copy.
5. Configure TLS and the exact Discord redirect. Configure the bot's NEXORAID_API_ORIGIN and NEXORAID_TRUSTED_ORIGIN to the same verified HTTPS origin. Stop the old bot before enabling the new writer. Verify queue leases, synchronization and real login before reopening writes.
6. Keep the previous deployment and encrypted recovery material until reconciliation and rollback checks pass. Retire Cloudflare resources only after verified cutover. Never start two writers against diverging databases.

The source retains the legacy Workers deployment files for recovery. The Node runtime does not require Workers or D1 at runtime. No production cutover is performed by this branch.
