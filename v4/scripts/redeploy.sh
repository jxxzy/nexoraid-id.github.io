#!/usr/bin/env bash
set -Eeuo pipefail
set +x
cd "$(git rev-parse --show-toplevel)"
[[ "$(git branch --show-current)" == main ]] || { echo 'Gunakan branch main.' >&2; exit 1; }
[[ -z "$(git status --porcelain --untracked-files=no)" ]] || { echo 'Simpan perubahan lokal dahulu.' >&2; exit 1; }
CONFIG=v4/.generated/wrangler.json
[[ -f "$CONFIG" ]] || { echo 'Config sebelumnya tidak tersedia. Jalankan bash v4/scripts/setup.sh.' >&2; exit 1; }
export WRANGLER_SEND_METRICS=false
# Routine redeploy must follow current protected main and the actual live binding.
# A first Fresh Start cutover is handled by the separately approved workflow,
# not by this routine path. Never fall back to the legacy database name.
git fetch origin main
export RELEASE_SHA="$(git rev-parse HEAD)"
[[ "$RELEASE_SHA" == "$(git rev-parse origin/main)" ]] || { echo 'Main lokal bukan release aktual. Tidak ada perubahan production.' >&2; exit 1; }
export PUBLIC_ORIGIN="$(node --input-type=module -e 'import fs from "node:fs";import {validateProductionTarget,requireExplicitMaintenance} from "./v4/scripts/deployment-verification.mjs";const c=JSON.parse(fs.readFileSync(process.argv[1]));validateProductionTarget(c);requireExplicitMaintenance(c.vars?.MAINTENANCE_MODE);console.log(c.vars.PUBLIC_ORIGIN)' "$CONFIG")"
D1_DATABASE_NAME="$(node -e 'console.log(require("./"+process.argv[1]).d1_databases[0].database_name)' "$CONFIG")"
python3 v4/scripts/fresh-start-cutover-gate.py --verify-live
node --input-type=module -e 'import fs from "node:fs";import {configurePublicLimits} from "./v4/scripts/public-limit-config.mjs";import {requireExplicitMaintenance} from "./v4/scripts/deployment-verification.mjs";const p=process.argv[1],c=JSON.parse(fs.readFileSync(p));requireExplicitMaintenance(c.vars?.MAINTENANCE_MODE);c.vars.RELEASE_SHA=process.env.RELEASE_SHA;c.vars.OWNER_CATALOG_RELEASE_ENABLED="true";c.vars.CATALOG_INVENTORY_ENABLED="true";c.vars.CATALOG_IMAGES_ENABLED="true";fs.writeFileSync(p,JSON.stringify(configurePublicLimits(c),null,2))' "$CONFIG"
echo "Deploy existing Worker: $PUBLIC_ORIGIN ($RELEASE_SHA)"
npm test
bash v4/scripts/release-security.sh
SITE_URL="$PUBLIC_ORIGIN" npm run build
for file in portal.html portal.css portal.mjs portal-guest.mjs portal-ui.mjs portal-core.mjs portal-customer-sync.mjs portal-history.mjs portal-business.mjs portal-products.mjs portal-owner.mjs portal-catalog-images.mjs portal-seller-review.mjs portal-seller-payout.mjs portal-xlsx.mjs portal-inventory.mjs portal-downloads.mjs portal.webmanifest portal-sw.js portal-offline.html; do cp "v4/$file" "dist/$file"; done
npm install --no-save --package-lock=false playwright@1.56.1
npx playwright install chromium
node tests/browser.mjs
bash v4/scripts/wrangler-safe.sh whoami
bash v4/scripts/wrangler-safe.sh deploy --dry-run --config "$CONFIG"
bash v4/scripts/backup.sh
node v4/scripts/financial-migration-gate.mjs
bash v4/scripts/wrangler-safe.sh d1 migrations apply "$D1_DATABASE_NAME" --remote --config "$CONFIG"
bash v4/scripts/wrangler-safe.sh deploy --config "$CONFIG"
node v4/scripts/verify.mjs
echo "Portal: $PUBLIC_ORIGIN/portal.html"
