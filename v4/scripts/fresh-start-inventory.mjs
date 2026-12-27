// Production read-only aggregate inventory. No data rows, IDs, balances or secrets printed.
import {readFile,readdir} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {pendingFinancialMigrations} from './financial-migration-gate.mjs';
import {validateProductionTarget,readProductionD1,D1ReadError,probeProductionD1} from './deployment-verification.mjs';
import {acceptanceInventoryQuery,inspectAcceptanceInventory} from './acceptance-inventory.mjs';
const groups={"configuration":["users","management_grants","account_suspensions","catalog_overrides","service_policies","rental_capacity","suppliers","saved_services"],"transient":["sessions","session_metadata","worker_presence","api_rate_limits","notification_reads","customer_cart_drafts"],"transaction":["orders","order_finance","order_work","order_settlements","support_cases","payment_claims","order_reviews","order_refunds","order_ticket_links","rejected_payment_claims","order_attachments","order_messages","order_plans","checkout_groups","checkout_items","checkout_fee_charges","completed_refunds","web_ticket_outbox","rental_reservations","order_policy_snapshots","order_receipts","receipt_refunds","ticket_closure_fences","seller_order_fees","seller_settlements","order_cost_basis","order_worker_handoffs"],"review":["audit_events","payout_requests","operating_expenses","supplier_movements","investor_capital","investor_distributions","cash_opening","investor_attestations","cash_period_closes","payout_approvals","investor_post_policies","investor_noncash_bonuses"]};
const sellerTables=["seller_rate_versions","seller_program_versions","seller_sale_attributions","seller_commission_reviews","seller_earning_entries","seller_payout_intents","seller_payout_decisions","seller_payout_consumed","seller_payout_receipts"];
groups.review.push(...sellerTables);
const catalogTables=['catalog_product_registry','catalog_inventory','catalog_product_images','rental_on_demand_policy','rental_on_demand_orders'];
groups.review.push(...catalogTables);
groups.transaction.push('order_mabar_bonuses');
const downloadTables=['download_categories','download_products','download_releases','download_files','download_mirrors','download_permissions','download_events','download_reports','download_health_checks','download_announcements','download_audit_logs'];
groups.review.push(...downloadTables);
const config='v4/.generated/wrangler.json';
let productionConfig;
// Only the known schema-24 through 37 boundary is supported.
// Missing tables are allowed only when the exact migration that introduces them
// has not been applied. Divergent histories and unexpected tables fail closed.
export function classifiedInventory(local,applied,found){
 const pending=pendingFinancialMigrations(local,applied);
 const supported=['0025_direct_checkout.sql','0026_customer_cart_drafts.sql','0027_worker_handoffs.sql','0028_direct_payment_corrections.sql','0029_seller_finance.sql','0030_owner_catalog_operations.sql','0031_low_non_joki_invoice.sql','0032_remove_non_joki_fulfillment_fee.sql','0033_pause_investor.sql','0034_refund_commission_cancellation.sql','0035_mabar_worker_bonus.sql','0036_management_seller.sql','0037_payment_recovery.sql','0038_download_center.sql'];
 const known=supported.filter(n=>local.includes(n));
 if(pending.length>known.length||pending.some((x,i)=>x!==known[known.length-pending.length+i]))throw Error('Unsupported migration baseline');
 const tables=Object.values(groups).flat().filter(x=>!(downloadTables.includes(x)&&(pending.includes(supported[13])||!local.includes(supported[13])))&&!(x==='order_mabar_bonuses'&&(pending.includes(supported[10])||!local.includes(supported[10])))&&!(x==='checkout_fee_charges'&&pending.includes(supported[0]))&&!(x==='customer_cart_drafts'&&pending.includes(supported[1]))&&!(x==='order_worker_handoffs'&&pending.includes(supported[2]))&&!(sellerTables.includes(x)&&pending.includes(supported[4]))&&!(sellerTables.includes(x)&&!local.includes(supported[4]))&&!(catalogTables.includes(x)&&(pending.includes(supported[5])||!local.includes(supported[5]))));
 if(!Array.isArray(found)||new Set(found).size!==found.length||tables.some(x=>!found.includes(x))||found.some(x=>!tables.includes(x)))throw Error('Unclassified schema');
 return {tables,pending};
}
export const activeInventoryQuery=()=>"SELECT (SELECT COUNT(*) FROM orders WHERE status NOT IN ('completed','cancelled')) AS active_orders,(SELECT COUNT(*) FROM web_ticket_outbox q JOIN orders o ON o.id=q.order_id WHERE q.delivered_at IS NULL AND o.status NOT IN ('completed','cancelled')) AS undelivered,(SELECT COUNT(*) FROM web_ticket_outbox q JOIN orders o ON o.id=q.order_id WHERE q.delivered_at IS NULL AND o.status IN ('completed','cancelled')) AS terminal_undelivered,(SELECT COUNT(*) FROM ticket_closure_fences WHERE closed_at IS NULL) AS pending_closures";
async function query(sql){const r=await readProductionD1(productionConfig,sql);return r[0].results;}
async function main(){
 const c=JSON.parse(await readFile(config,'utf8'));validateProductionTarget(c);productionConfig=c;
 await probeProductionD1(c);console.log('D1 constant read-only baseline probe passed.');
 const local=(await readdir(new URL('../migrations/',import.meta.url))).filter(x=>x.endsWith('.sql')).sort();
 const applied=(await query('SELECT name FROM d1_migrations ORDER BY name')).map(r=>r.name);
 const found=(await query("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT IN ('d1_migrations','_cf_KV','_cf_METADATA')")).map(r=>r.name);
 const {tables,pending}=classifiedInventory(local,applied,found);
 // Chunk by fixed table allowlist. No dynamic identifiers from user/database.
 const counts={};for(let i=0;i<tables.length;i+=10){const part=tables.slice(i,i+10);const rows=await query('SELECT '+part.map(x=>'(SELECT COUNT(*) FROM "'+x+'") AS "'+x+'"').join(','));
 if(rows.length!==1)throw Error('Count result invalid');for(const name of part){const n=rows[0][name];if(!Number.isSafeInteger(n)||n<0)throw Error('Count invalid');counts[name]=n;}}
 const active=await query(activeInventoryQuery());
 if(active.length!==1||Object.values(active[0]).some(n=>!Number.isSafeInteger(n)||n<0))throw Error('Queue result invalid');
 if(local.includes('0034_refund_commission_cancellation.sql')&&!pending.length){
  const acceptance=inspectAcceptanceInventory(await query(acceptanceInventoryQuery()));
  console.log('Operational acceptance inventory (read-only): '+JSON.stringify(acceptance));
  // Report, do not confuse pending business events or historical data with code failure.
 }
 console.log('Fresh-start inventory (read-only): '+JSON.stringify({schemaTables:tables.length,pendingMigrations:pending,counts,active:active[0],reviewRequired:groups.review.filter(x=>counts[x]>0),syntheticClassificationVerified:false,resetPerformed:false}));
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 try{await main();}catch(error){console.error('Fresh-start inventory unavailable or schema unclassified. '+(error instanceof D1ReadError?error.message+'. ':'')+'No mutations attempted.');process.exitCode=1;}
}
