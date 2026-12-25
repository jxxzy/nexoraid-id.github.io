import { execFileSync } from 'node:child_process';
import {configurePublicLimits} from './public-limit-config.mjs';
import {PRODUCTION_ORIGIN,requireExplicitMaintenance,requirePublicLaunchPolicies} from './deployment-verification.mjs';
import { mkdir,copyFile,writeFile } from 'node:fs/promises';
const databaseName=process.env.D1_DATABASE_NAME||'nexoraid-v4';
if(!/^nexoraid-v4(?:-fresh-\d{8}(?:-[a-z0-9]{1,12})?)?$/.test(databaseName))throw Error('Unrecognized D1 name');
const id=process.env.D1_DATABASE_ID,origin=process.env.PUBLIC_ORIGIN,owner=process.env.OWNER_DISCORD_ID,client=process.env.DISCORD_CLIENT_ID;
if(!/^[a-f0-9-]{36}$/i.test(id||'')||!/^https:\/\/[a-z0-9.-]+$/i.test(origin||'')||!/^\d{17,20}$/.test(owner||'')||!/^\d{17,20}$/.test(client||''))throw Error('Configure D1_DATABASE_ID, PUBLIC_ORIGIN, OWNER_DISCORD_ID, DISCORD_CLIENT_ID before deployment.');
const uatId=process.env.NEXORAID_UAT_SUPERADMIN_ID||'',uatUsername=process.env.NEXORAID_UAT_USERNAME||'',uatPasswordHash=process.env.NEXORAID_UAT_PASSWORD_HASH||'';
const uatAny=Boolean(uatId||uatUsername||uatPasswordHash);
if(uatAny&&(!/^uat-[a-z0-9-]{3,60}$/.test(uatId)||!/^[A-Za-z0-9._-]{3,64}$/.test(uatUsername)||!/^pbkdf2-sha256\$\d{5,6}\$[A-Za-z0-9_-]{16,128}\$[A-Za-z0-9_-]{32,128}$/.test(uatPasswordHash)))throw Error('Configure all NEXORAID_UAT_SUPERADMIN_ID, NEXORAID_UAT_USERNAME and NEXORAID_UAT_PASSWORD_HASH together.');
const maintenance=origin===PRODUCTION_ORIGIN?requireExplicitMaintenance(process.env.MAINTENANCE_MODE):process.env.MAINTENANCE_MODE==='true';
if(origin===PRODUCTION_ORIGIN)requirePublicLaunchPolicies({...process.env,SELLER_FINANCE_ENABLED:process.env.SELLER_FINANCE_ENABLED||'false'});
await mkdir('v4/.generated',{recursive:true});
for(const name of ['portal.html','portal.css','portal.mjs','portal-guest.mjs','portal-ui.mjs','portal-core.mjs','portal-customer-sync.mjs','portal-history.mjs','portal-business.mjs','portal-products.mjs','portal-owner.mjs','portal-catalog-images.mjs','portal-seller-review.mjs','portal-seller-payout.mjs','portal-xlsx.mjs','portal-inventory.mjs','portal-downloads.mjs','portal.webmanifest','portal-sw.js','portal-offline.html'])await copyFile('v4/'+name,'dist/'+name);
const config={
 name:'nexoraid-v4',main:'../worker.mjs',compatibility_date:'2026-10-01',compatibility_flags:['assets_navigation_has_no_effect','nodejs_compat'],
 assets:{directory:'../../dist',binding:'ASSETS',run_worker_first:true,html_handling:'none',not_found_handling:'none'},
 d1_databases:[{binding:'DB',database_name:databaseName,database_id:id,migrations_dir:'../migrations'}],workers_dev:true,
 secrets:{required:['DISCORD_CLIENT_SECRET',...(uatAny?['NEXORAID_UAT_PASSWORD_HASH']:[])]},
 vars:{WORKER_MAX_ACTIVE_TICKETS:/^[1-5]$/.test(process.env.WORKER_MAX_ACTIVE_TICKETS||'')?process.env.WORKER_MAX_ACTIVE_TICKETS:'1',HANDOFF_FADLY_ID:process.env.HANDOFF_FADLY_ID||'',HANDOFF_RIZKI_ID:process.env.HANDOFF_RIZKI_ID||'',SHARED_CART_ENABLED:process.env.SHARED_CART_ENABLED==='true'?'true':'false',DIRECT_CHECKOUT_ENABLED:process.env.DIRECT_CHECKOUT_ENABLED==='true'?'true':'false',AUTO_FIXED_INVOICE_ENABLED:process.env.AUTO_FIXED_INVOICE_ENABLED==='true'?'true':'false',WEB_RANDOM_ASSIGNMENT_EXCLUSIVE:process.env.WEB_RANDOM_ASSIGNMENT_EXCLUSIVE==='true'?'true':'false',MAINTENANCE_MODE:String(maintenance),PUBLIC_ORIGIN:origin,OWNER_DISCORD_ID:owner,DISCORD_CLIENT_ID:client,RELEASE_SHA:execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim(),...(uatAny?{NEXORAID_UAT_SUPERADMIN_ID:uatId,NEXORAID_UAT_USERNAME:uatUsername}: {})}
};
const sellerFinance=process.env.SELLER_FINANCE_ENABLED||'false';
if(!['true','false'].includes(sellerFinance))throw Error('Invalid Seller finance policy');
if(sellerFinance==='true'){
 for(const name of ['SELLER_RATE_CANDIDATE_ENABLED','SELLER_PROGRAM_CANDIDATE_ENABLED','SELLER_ATTRIBUTION_CANDIDATE_ENABLED','SELLER_COMMISSION_REVIEW_CANDIDATE_ENABLED','SELLER_LEDGER_CANDIDATE_ENABLED','SELLER_MANUAL_PAYOUT_ENABLED'])config.vars[name]='true';
}
config.vars.SELLER_FINANCE_ENABLED=sellerFinance;
config.vars.SELLER_TRANSFER_SIMULATION_ENABLED='false';
// Schema 30 is applied only after the exact migration backup gate succeeds.
config.vars.OWNER_CATALOG_RELEASE_ENABLED='true';
config.vars.CATALOG_INVENTORY_ENABLED='true';
config.vars.CATALOG_IMAGES_ENABLED='true';
config.vars.DOWNLOAD_CENTER_MAINTENANCE=process.env.DOWNLOAD_CENTER_MAINTENANCE==='true'?'true':'false';
await writeFile('v4/.generated/wrangler.json',JSON.stringify(configurePublicLimits(config),null,2));
