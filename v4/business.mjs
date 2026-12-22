import {reconciliationPeriod,sellerFinancialReconciliation} from './seller-financial-reconciliation.mjs';
import {sellerTransferEnabled} from './seller-transfer-simulation.mjs';
import {sellerManualPayoutEnabled,sellerManualPayoutReady} from './seller-payout-manual.mjs';
import {services} from '../services-data.js';
import {registryEnabled,registryReady,registryServices,registryProductApi} from './candidates/catalog-product-registry.mjs';
import {sellerRatesEnabled,sellerRatesReady,ownerSellerRates,validateSellerRate,sellerRateStatement,sellerSkuEligible} from './seller-rates.mjs';
import {catalogImagesEnabled,catalogImagesReady,catalogImageRevisions,ownerCatalogImage} from './catalog-product-images.mjs';
import {mabarPolicyReady,mabarWorkerBonus} from './candidates/mabar-worker-bonus.mjs';
import {fixedPriceValue,catalogParentId,catalogSubcategory} from '../catalog.js';
import {inventoryEnabled,inventoryReady,inventoryAvailability,ownerInventory,validateInventoryInput,inventoryUpdateStatement,inventorySkuIds} from './catalog-inventory.mjs';
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const integer=n=>Number.isSafeInteger(n)&&n>0&&n<=999999999;
const str=(s,min,max)=>typeof s==='string'&&s.trim().length>=min&&s.trim().length<=max?s.trim():null;
const json=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{'content-type':'application/json; charset=utf-8','cache-control':'no-store','x-content-type-options':'nosniff','referrer-policy':'no-referrer'}});
const err=(error,status=400)=>json({error},status);
const now=()=>Math.floor(Date.now()/1000);
export function mabarPriceValid(id,unit,percent=0){return !/^gta-heist-mabar-(?:1|5|10|20|30|40|50|80|100|120|150)$/.test(id)||Number.isSafeInteger(unit)&&unit>0&&Number.isSafeInteger(percent)&&percent>=0&&percent<=90&&Math.max(1,Math.floor(unit*(100-percent)/100))>mabarWorkerBonus(id,1);}
// A simulated Seller ledger is never an approved basis for real distributions.
// Inspect persisted schema as well as flags so disabling a flag cannot bypass it.
export async function investorPaused(db){try{const x=await db.prepare("SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type='view' AND name='investor_paused_v33') AS paused").first();return x?.paused!==0;}catch{return true;}}
export async function investorDistributionCandidateHold(db,env){
 if(env.SELLER_LEDGER_CANDIDATE_ENABLED==='true'||env.SELLER_TRANSFER_SIMULATION_ENABLED==='true'||env.SELLER_MANUAL_PAYOUT_ENABLED==='true')return true;
 try{
  const row=await db.prepare("SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND name IN ('seller_earning_entries','seller_payout_transfers','seller_payout_receipts')) AS present").first();
  return row?.present!==0;
 }catch{return true;}
}
export function applyOverride(s,row,at=now(),quantity=1){
 if(s.orderable===false)return {...s,unit_amount:null,base_unit_amount:null,enabled:true,promo_percent:0};
 const n=row?.amount??fixedPriceValue(s.price),scheduled=row?.policy_exists===1,legacy=!scheduled&&(row?.promo_percent??0)>0;
 const promo=scheduled&&row.policy_percent>0?{percent:row.policy_percent,start:row.promo_start,end:row.promo_end,min_quantity:row.promo_min_quantity,terms:row.promo_terms,legacy:false}:legacy?{percent:row.promo_percent,start:null,end:null,min_quantity:1,terms:'Diskon lama; periode belum dikonfirmasi.',legacy:true}:null;
 const pct=n!==null&&promo&&(promo.legacy||promo.start<=at&&at<promo.end&&quantity>=promo.min_quantity)?promo.percent:0;
 const price=n===null?null:Math.max(1,Math.floor(n*(100-pct)/100));
 return {...s,price:price===null?s.price:'Rp'+price.toLocaleString('id-ID'),unit_amount:price,base_unit_amount:n,enabled:row?.enabled!==0,promo_percent:pct,policy:{configured:scheduled,warranty_days:row?.warranty_days??null,warranty_terms:row?.warranty_terms??null,promo}};
}
export async function memberCatalog(db,includeDisabled=false,finiteInventory=false,imageRevisions=new Map(),registry=false,rentalOnDemand=false){
 const at=now();
 // Independent read-only catalog inputs share a deadline, not a serial network chain.
 const [rows,stock,finite,rentalPolicy,mabarReady,resolvedImageRevisions]=await Promise.all([
  db.prepare('SELECT s.service_id,o.amount,o.enabled,o.promo_percent,CASE WHEN p.service_id IS NOT NULL THEN 1 ELSE 0 END AS policy_exists,p.warranty_days,p.warranty_terms,p.promo_percent AS policy_percent,p.promo_start,p.promo_end,p.promo_terms,p.promo_min_quantity FROM (SELECT service_id FROM catalog_overrides UNION SELECT service_id FROM service_policies) s LEFT JOIN catalog_overrides o ON o.service_id=s.service_id LEFT JOIN service_policies p ON p.service_id=s.service_id').all(),
  db.prepare("SELECT c.service_id,c.units-COALESCE(SUM(CASE WHEN r.release_at IS NULL OR r.release_at>? THEN r.units ELSE 0 END),0) AS available FROM rental_capacity c LEFT JOIN rental_reservations r ON r.service_id=c.service_id GROUP BY c.service_id,c.units").bind(at).all(),
  finiteInventory?inventoryAvailability(db):new Map(),
  rentalOnDemand?db.prepare('SELECT service_id,enabled FROM rental_on_demand_policy').all():{results:[]},
  mabarPolicyReady(db),
  Promise.resolve(imageRevisions)
 ]);
 const onDemand=new Set(rentalPolicy.results.filter(x=>x.enabled===1).map(x=>x.service_id));
 const overrides=new Map(rows.results.map(x=>[x.service_id,x]));
 // Publish only availability status, never supplier references or private capacity figures.
 const inventory=new Map(stock.results.map(x=>[x.service_id,x.available]));
 const effective=services.map(s=>{const live=applyOverride(s,overrides.get(s.id),at);const parent=catalogParentId(s);if(parent&&overrides.get(parent)?.enabled===0)live.enabled=false;if(['cherax-rental-standard','cherax-rental-premium'].includes(s.id))live.availability=!inventory.has(s.id)?'unconfigured':inventory.get(s.id)>0?'available':'sold_out';if(onDemand.has(s.id)){live.availability='available';live.fulfillment_mode='on_demand';}if(finite.has(s.id)){live.stock_managed=true;live.availability=finite.get(s.id);}return live;});
 const families=new Map();for(const child of effective){const parent=catalogParentId(child);if(parent){const list=families.get(parent)||[];list.push(child);families.set(parent,list);}}
 for(const s of effective){const children=families.get(s.id)||[];if(children.length&&s.unit_amount===null){const amounts=children.filter(v=>v.enabled&&v.orderable!==false&&v.unit_amount!==null&&!['sold_out','unconfigured'].includes(v.availability)).map(v=>v.unit_amount);s.price=amounts.length?'Mulai Rp'+Math.min(...amounts).toLocaleString('id-ID'):'Sesuai Request';}}
 return effective.filter(s=>includeDisabled||s.enabled).map(({id,name,category,desc,price,unit_amount,base_unit_amount,enabled,promo_percent,parent_id,orderable,download_url,policy,availability,stock_managed,fulfillment_mode})=>({id,name,category,subcategory:catalogSubcategory({id,category,parent_id}),desc,price,unit_amount,base_unit_amount,enabled,promo_percent,...(mabarReady&&/^gta-heist-mabar-(?:1|5|10|20|30|40|50|80|100|120|150)$/.test(id)?{mabar_bonus_enabled:true}:{}),...(policy?{policy}:{}),...(availability?{availability}:{}),...(stock_managed?{stock_managed:true}:{}),...(fulfillment_mode?{fulfillment_mode}:{}),...(resolvedImageRevisions.has(id)?{image_revision:resolvedImageRevisions.get(id)}:{}),...(parent_id?{parent_id}:{}),...(orderable===false?{orderable:false}:{}),...(download_url?{download_url}:{}),...(includeDisabled?{owner_override:{amount:overrides.get(id)?.amount??null,enabled:overrides.get(id)?.enabled!==0}}:{})})).concat(registry?(await registryServices(db)).map(s=>({...applyOverride(s,{...overrides.get(s.id),amount:null,enabled:1,promo_percent:0},at),subcategory:catalogSubcategory(s),...(finite.has(s.id)?{stock_managed:true,availability:finite.get(s.id)}:{}),...(resolvedImageRevisions.has(s.id)?{image_revision:resolvedImageRevisions.get(s.id)}:{})})):[]);
}
export function validatePolicy(b,eligible=services){
 if(!b||!eligible.some(s=>s.id===b.service_id&&s.orderable!==false))return null;
 const inRange=(x,min,max)=>Number.isSafeInteger(x)&&x>=min&&x<=max;
 const hasCost=Object.hasOwn(b,'unit_cost');
 if(hasCost&&b.unit_cost!==null&&!inRange(b.unit_cost,0,999999999))return null;
 const warranty=b.warranty_days===null?null:b.warranty_days;
 if(warranty!==null&&!inRange(warranty,0,3650))return null;
 const terms=warranty===null?null:str(b.warranty_terms,4,1000);
 if(warranty!==null&&!terms)return null;
 if(!inRange(b.promo_percent,0,90))return null;
 const pct=b.promo_percent,qty=pct?b.promo_min_quantity:1,start=pct?b.promo_start:null,end=pct?b.promo_end:null,promo=pct?str(b.promo_terms,4,500):null;
 if(pct&&(!inRange(qty,1,99)||!inRange(start,1,4102444800)||!inRange(end,1,4102444800)||start>=end||!promo||b.eligibility_confirmed!==true))return null;
 return {service_id:b.service_id,warranty_days:warranty,warranty_terms:terms,promo_percent:pct,promo_start:start,promo_end:end,promo_terms:promo,promo_min_quantity:qty,...(hasCost?{unit_cost:b.unit_cost}:{})};
}
export function splitInvestor(profit,remaining){
 if(!integer(profit)||!Number.isSafeInteger(remaining)||remaining<1)return null;
 const investor=Math.floor(profit*25/100),principal=Math.min(remaining,Math.floor(profit*5/100));
 return {owner_share:profit-investor-principal,investor_share:investor,principal_return:principal};
}
// Preview only. Neither a clean internal report nor a signed capital record
// alone authorizes a distribution. Never invent a post-repayment split.
export function investorAllocationPreview(report,capital,{periodEnded}={}){
 const flags=[...(report?.reconciliation_flags||[])];
 if(report?.payout_mode!=='manual'||report?.simulation_only!==false)flags.push('manual_receipt_basis_required');
 if(report?.requires_reconciliation!==false)flags.push('reconciliation_required');
 if(periodEnded!==true)flags.push('period_not_ended');
 if(!capital||capital.agreement_verified!==1)flags.push('verified_agreement_required');
 if(!capital||capital.remaining<=0)flags.push('active_principal_required');
 if(capital?.later_distributions!==0)flags.push('distribution_already_recorded_or_later_period');
 const profit=report?.known_margin_before_unrecorded_costs;
 if(!integer(profit))flags.push('positive_integer_margin_required');
 const allocation=flags.length===0?splitInvestor(profit,capital.remaining):null;
 return {provisional_margin:Number.isSafeInteger(profit)?profit:null,allocation,flags:[...new Set(flags)],remaining_principal:capital?.remaining??null,authorization:false,preview_only:true,net_profit_certified:false};
}
async function record(db,stmt,user,action,id,t){
 try{
  const [x]=await db.batch([stmt,db.prepare('INSERT INTO audit_events(actor_id,action,target_id,created_at) SELECT ?,?,?,? WHERE changes()=1').bind(user.id,action,id,t)]);
  return x.meta.changes?json({ok:true,id}):err('Data sudah tercatat atau syarat tidak terpenuhi.',409);
 }catch(e){
  if(/investor_candidate_hold/.test(String(e.message)))return err('Distribusi ditahan: ledger Seller kandidat belum diterima.',409);
  if(/cash_reference_conflict|cash_period_closed/.test(String(e.message)))return err('Referensi kas sudah digunakan atau periode ditutup. Rekonsiliasi sebelum mencatat ulang.',409);
  if(/supplier_balance_insufficient|agreement_required|principal_exceeded|investor_paused|CHECK constraint|UNIQUE constraint/.test(String(e.message)))return err('Data sudah tercatat atau syarat tidak terpenuhi.',409);
  throw e;
 }
}
export async function rateLimit(db,id,t=now()){
 const bucket=Math.floor(t/60);
 const x=await db.prepare('INSERT INTO api_rate_limits VALUES(?,?,1) ON CONFLICT(user_id,bucket) DO UPDATE SET hits=hits+1 WHERE hits<120').bind(id,bucket).run();
 // Opportunistic bounded cleanup; no logs of credentials or IPs.
 await db.prepare('DELETE FROM api_rate_limits WHERE user_id=? AND bucket IN (SELECT bucket FROM api_rate_limits WHERE user_id=? AND bucket<? ORDER BY bucket LIMIT 120)').bind(id,id,bucket-120).run();
 return Boolean(x.meta.changes);
}
// Notification allowlist: audit events remain complete in the Owner audit view.
const notificationLabels={
 'order:create':'Pesanan baru','claim':'Pesanan diambil','order:assign':'Penjoki ditugaskan','order:auto_assign':'Penjoki ditugaskan','order:handoff':'Penugasan dialihkan',
 'invoice:quote':'Tagihan tersedia','invoice:auto_quote':'Tagihan tersedia','invoice:direct_checkout':'Tagihan tersedia','invoice:quote_supplier_confirmed':'Tagihan tersedia','invoice:quote_owner_confirmed':'Tagihan tersedia',
 'payment:claim':'Bukti pembayaran masuk','payment:claim_rejected':'Pembayaran perlu diperiksa ulang','payment:verified':'Pembayaran terverifikasi','work:evidence':'Hasil pengerjaan dikirim',
 'status:claimed':'Pesanan diterima','status:confirmed':'Pesanan dikonfirmasi','status:processing':'Pesanan dikerjakan','status:completed':'Pesanan selesai','status:cancelled':'Pesanan dibatalkan','order:customer_cancel':'Pesanan dibatalkan',
 'refund:record':'Pengembalian dana tercatat','refund:completed':'Pengembalian dana tercatat','refund:partial_cancel':'Pengembalian pembayaran sebagian tercatat','refund:overpayment':'Pengembalian kelebihan pembayaran tercatat','ticket:link':'Tiket tersedia',
 'support:open':'Permintaan bantuan baru','support:resolve':'Bantuan ditangani','support:escalate':'Bantuan perlu perhatian Owner',
 'payout:request':'Permintaan pencairan','payout:approved':'Pencairan disetujui','payout:paid':'Pencairan dibayar','payout:rejected':'Pencairan ditolak',
 'seller:program_granted':'Program Seller diaktifkan','seller:program_revoked':'Program Seller dinonaktifkan',
 'seller:attribution_created':'Penjualan tercatat','seller:commission_reviewed':'Komisi ditinjau','seller:candidate_earning':'Komisi tercatat','seller:payout_intent':'Permintaan pencairan Seller','seller:payout_intent_approved':'Pencairan Seller disetujui','seller:payout_intent_rejected':'Pencairan Seller ditolak','seller:payout_external_recorded':'Pencairan Seller tercatat'
};
const transitions=['status:requested->cancelled','status:claimed->confirmed','status:claimed->cancelled','status:confirmed->processing','status:confirmed->cancelled','status:processing->completed','status:processing->cancelled'];
const buyerEvents=[...transitions,'order:create','invoice:quote','invoice:auto_quote','invoice:direct_checkout','invoice:quote_supplier_confirmed','invoice:quote_owner_confirmed','payment:claim','payment:claim_rejected','payment:verified','status:claimed','status:confirmed','status:processing','status:completed','status:cancelled','order:customer_cancel','refund:record','refund:completed','refund:partial_cancel','refund:overpayment','ticket:link','support:open','support:resolve'];
const operationalEvents=['claim','order:assign','order:auto_assign','order:handoff','work:evidence'];
const payoutEvents=['payout:request','payout:approved','payout:paid','payout:rejected'];
const programEvents=['seller:program_granted','seller:program_revoked'];
async function notificationScope(user,exclusive,env){
 const sellerOrderEvents=['seller:attribution_created','seller:commission_reviewed','seller:candidate_earning'];
 const sellerPayoutEvents=['seller:payout_intent','seller:payout_intent_approved','seller:payout_intent_rejected','seller:payout_external_recorded'];
 const staff=['owner','management'].includes(user.role),owner=user.role==='owner',worker=user.role==='worker'||user.worker_access===true;
 const orderScope=staff?"a.target_id IN (SELECT id FROM orders)":worker?"a.target_id IN (SELECT id FROM orders WHERE assigned_to=? OR customer_id=?"+(exclusive?"":" OR status='requested'")+")":"a.target_id IN (SELECT id FROM orders WHERE customer_id=?)";
 const orderEvents=[...buyerEvents.filter(a=>!a.startsWith('support:')),...(staff||worker?operationalEvents:[])];
 const inEvents=list=>"a.action IN ("+list.map(()=>'?').join(',')+")";
 const parts=["("+orderScope+" AND ("+inEvents(orderEvents)+" OR a.action LIKE 'order:completed_by_ticket_delete:%' OR a.action LIKE 'order:done:discord:%'))"];
 const args=[...(staff?[]:worker?[user.id,user.id]:[user.id]),...orderEvents];
 const supportEvents=['support:open','support:resolve',...(staff?['support:escalate']:[])];
 parts.push("("+ (staff?"a.target_id IN (SELECT id FROM support_cases)":"a.target_id IN (SELECT id FROM support_cases WHERE customer_id=?)")+" AND "+inEvents(supportEvents)+")");args.push(...(staff?[]:[user.id]),...supportEvents);
 if(worker){parts.push("(a.action='order:handoff' AND EXISTS(SELECT 1 FROM order_worker_handoffs h WHERE h.order_id=a.target_id AND h.created_at=a.created_at AND h.actor_id=a.actor_id AND h.from_worker=?))");args.push(user.id);}
 {parts.push("("+ (owner?"a.target_id IN (SELECT id FROM payout_requests)":"a.target_id IN (SELECT id FROM payout_requests WHERE worker_id=?)")+" AND "+inEvents(payoutEvents)+")");args.push(...(owner?[]:[user.id]),...payoutEvents);}
 {parts.push("(a.target_id=? AND "+inEvents(programEvents)+")");args.push(user.id,...programEvents);}
 // Seller attribution is not customer ownership. Only the recorded seller or Owner
 // can see these event types; never broaden the ordinary order/customer scope.
 if((owner||user.role==='worker'||user.role==='seller'||user.role==='management'&&user.seller_access===true)&&env.SELLER_ATTRIBUTION_CANDIDATE_ENABLED==='true'){
  const schema=await env.DB.prepare("SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND name='seller_sale_attributions') AS attribution,EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND name='seller_payout_intents') AS payout").first();
  if(schema?.attribution===1){parts.push("(a.target_id IN (SELECT order_id FROM seller_sale_attributions"+(owner?"":" WHERE seller_id=?")+") AND "+inEvents(sellerOrderEvents)+")");args.push(...(owner?[]:[user.id]),...sellerOrderEvents);}
  if(schema?.payout===1){parts.push("(a.target_id IN (SELECT id FROM seller_payout_intents"+(owner?"":" WHERE seller_id=?")+") AND "+inEvents(sellerPayoutEvents)+")");args.push(...(owner?[]:[user.id]),...sellerPayoutEvents);}
 }
 return {scope:'('+parts.join(' OR ')+')',args};
}
function notificationLabel(action){if(transitions.includes(action))return notificationLabels['status:'+action.split('->')[1]];return (action.startsWith('order:completed_by_ticket_delete:')||action.startsWith('order:done:discord:'))?'Pesanan selesai':notificationLabels[action]||'Pembaruan pesanan';}
export async function business({p,m,url,user,env,readBody,r}){
 const db=env.DB,t=now(),get=m==='GET',post=m==='POST',owner=user.role==='owner',staff=owner||user.role==='management';
 if(p==='/api/business/catalog'&&get){const enabled=inventoryEnabled(env),images=catalogImagesEnabled(env),registry=registryEnabled(env);const [registryOK,inventoryOK,imagesOK]=await Promise.all([!registry||registryReady(db),!enabled||inventoryReady(db),!images||catalogImagesReady(db)]);if(!registryOK)return err('Registry produk belum siap.',503);if(!inventoryOK)return err('Inventory belum siap.',503);if(!imagesOK)return err('Penyimpanan gambar belum siap.',503);return json({services:await memberCatalog(db,owner&&url.searchParams.get('all')==='1',enabled,images?catalogImageRevisions(db):new Map(),registry,env.OWNER_CATALOG_RELEASE_ENABLED==='true'),...(owner?{inventory_enabled:enabled,registry_enabled:registry,...(images?{image_manager_enabled:true}:{}),...(sellerRatesEnabled(env)?{seller_rates_enabled:true}:{}),...(env.SELLER_ATTRIBUTION_CANDIDATE_ENABLED==='true'&&env.SELLER_PROGRAM_CANDIDATE_ENABLED==='true'&&sellerRatesEnabled(env)?{seller_attribution_enabled:true,...(env.SELLER_COMMISSION_REVIEW_CANDIDATE_ENABLED==='true'?{seller_commission_review_enabled:true,...(env.SELLER_LEDGER_CANDIDATE_ENABLED==='true'?{seller_ledger_enabled:true,...(sellerTransferEnabled(env)?{seller_transfer_simulation_enabled:true}:{}),...(sellerManualPayoutEnabled(env)&&await sellerManualPayoutReady(db)?{seller_manual_payout_enabled:true}:{})}:{})}:{})}:{})}:{})});}
 if(p==='/api/business/notifications'&&get){
  const {scope,args}=await notificationScope(user,env.WEB_RANDOM_ASSIGNMENT_EXCLUSIVE==='true',env);
  const summaryOnly=url.searchParams.get('summary')==='1',rawBefore=url.searchParams.get('before'),before=rawBefore===null?null:Number(rawBefore);
  if(rawBefore!==null&&(!/^\d+$/.test(rawBefore)||!Number.isSafeInteger(before)||before<1||summaryOnly)||url.searchParams.getAll('before').length>1)return err('Cursor notifikasi tidak valid.');
  // Background badge is capped at 100, uses one consistent D1 snapshot and
  // avoids a separate read-cursor round trip. Scope is the same as full notifications.
  if(summaryOnly&&url.searchParams.get('badge')==='1'){
   const badge=await db.prepare('WITH cursor(seen) AS (SELECT COALESCE((SELECT last_id FROM notification_reads WHERE user_id=?),0)) SELECT seen,(SELECT COUNT(*) FROM (SELECT a.id FROM audit_events a WHERE '+scope+' AND a.id>cursor.seen LIMIT 100)) AS n FROM cursor').bind(user.id,...args).first();
   return json({items:[],unread:badge.n,latest:badge.seen,overdue:null});
  }
  const last=await db.prepare('SELECT last_id FROM notification_reads WHERE user_id=?').bind(user.id).first();
  const seen=last?.last_id??0;
  const [rows,count,deadline]=await Promise.all([
   summaryOnly?[]:db.prepare('SELECT a.id,a.action,a.target_id,a.created_at FROM audit_events a WHERE '+scope+(before===null?'':' AND a.id<?')+' ORDER BY a.id DESC LIMIT 21').bind(...args,...(before===null?[]:[before])).all().then(x=>x.results),
   db.prepare('SELECT COUNT(*) AS n,MAX(a.id) AS latest FROM audit_events a WHERE '+scope+' AND a.id>?').bind(...args,seen).first(),
   (staff||user.role==='worker')?db.prepare("SELECT COUNT(*) AS n FROM order_plans p JOIN orders o ON o.id=p.order_id WHERE p.due_at<? AND o.status IN ('claimed','confirmed','processing')"+(staff?"":" AND o.assigned_to=?")).bind(t,...(staff?[]:[user.id])).first():{n:0}
  ]);
  return json({items:rows.slice(0,20).map(x=>({...x,label:notificationLabel(x.action),unread:x.id>seen,...((buyerEvents.includes(x.action)&&!x.action.startsWith('support:')||operationalEvents.includes(x.action)||x.action.startsWith('order:completed_by_ticket_delete:')||x.action.startsWith('order:done:discord:'))&&uuid.test(x.target_id)?{order_id:x.target_id}:{})})),unread:count.n,latest:summaryOnly?(count.latest??seen):Math.max(seen,rows[0]?.id??0),overdue:deadline.n,next:rows.length>20?rows[19].id:null});
 }
 if(p==='/api/business/notifications/read'&&post){
  const b=await readBody(r);if(!Number.isSafeInteger(b?.last_id)||b.last_id<0)return err('Cursor tidak valid.');
  const {scope,args}=await notificationScope(user,env.WEB_RANDOM_ASSIGNMENT_EXCLUSIVE==='true',env);
  // Advance only through an actually visible event at or below the submitted
  // cursor. The company-wide audit sequence is never a buyer's read boundary.
  await db.prepare('INSERT INTO notification_reads(user_id,last_id) SELECT ?,COALESCE(MAX(a.id),0) FROM audit_events a WHERE '+scope+' AND a.id<=? ON CONFLICT(user_id) DO UPDATE SET last_id=MAX(last_id,excluded.last_id)').bind(user.id,...args,b.last_id).run();return json({ok:true});
 }
 if(!p.startsWith('/api/business/'))return null;
 if(!owner)return err('Khusus owner.',403);
 if(post&&(p==='/api/business/investors'||p.startsWith('/api/business/investors/')||p==='/api/business/distributions')){const paused=await investorPaused(db);if(paused)return err('Fitur investor dinonaktifkan sementara oleh Owner.',409);}
 if(p==='/api/business/products'){if(!registryEnabled(env))return err('Registry produk belum diaktifkan.',503);const result=await registryProductApi({db,user,m,readBody,r,stamp:t,images:get&&catalogImagesEnabled(env)&&await catalogImagesReady(db)});return json(result.body,result.status);}
 if(p==='/api/business/seller-rates'&&(get||post)){
  if(!sellerRatesEnabled(env)||!await sellerRatesReady(db))return err('Pengaturan komisi Seller belum diaktifkan.',503);
  if(get)return json(await ownerSellerRates(db));
  const b=validateSellerRate(await readBody(r),true);if(!b||!await sellerSkuEligible(db,b.service_id))return err('SKU, tarif, revisi, referensi dan konfirmasi wajib.');
  return record(db,sellerRateStatement(db,b,user.id,t),user,'seller:rate_update',b.service_id,t);
 }
 const imageRoute=p.match(/^\/api\/business\/catalog-images\/([a-z0-9-]{1,100})(\/remove)?$/);
 if(imageRoute&&post)return ownerCatalogImage({db,env,user,r,id:imageRoute[1],remove:Boolean(imageRoute[2]),time:t});
 if(p==='/api/business/catalog-inventory'&&(get||post)){
  if(!inventoryEnabled(env)||!await inventoryReady(db))return err('Inventory umum belum diaktifkan.',503);
  const eligible=inventorySkuIds(registryEnabled(env)?await registryServices(db):[]);if(get)return json({items:await ownerInventory(db),eligible});
  const b=validateInventoryInput(await readBody(r),new Set(eligible));if(!b)return err('SKU, stok aktual, stok sebelumnya, referensi dan konfirmasi wajib.');
  try{return await record(db,inventoryUpdateStatement(db,b,user.id,t),user,'catalog:inventory',b.service_id,t);}catch(e){if(String(e.message).includes('catalog_stock_below_reserved'))return err('Stok aktual di bawah jumlah reservasi.',409);throw e;}
 }
 if(p==='/api/business/catalog-costs'&&get){
  const rows=(await db.prepare('SELECT service_id,unit_cost FROM service_policies WHERE unit_cost IS NOT NULL').all()).results;
  return json({items:rows});
 }
 if(p==='/api/business/policies'&&post){
  const input=await readBody(r);
  let s=services.find(s=>s.id===input?.service_id&&s.orderable!==false),registryRow=null;
  if(!s&&registryEnabled(env)&&typeof input?.service_id==='string'&&/^(?:custom|gta-custom)-[a-z0-9]+(?:-[a-z0-9]+)*$/.test(input.service_id)&&input.service_id.length<=100){
   if(!await registryReady(db))return err('Registry produk belum siap.',503);
   registryRow=await db.prepare("SELECT service_id,unit_amount,revision FROM catalog_product_registry WHERE service_id=? AND state='active'").bind(input.service_id).first();
   if(registryRow)s={id:registryRow.service_id,price:registryRow.unit_amount===null?'Sesuai Request':'Rp'+registryRow.unit_amount};
  }
  const b=validatePolicy(input,s?[s]:[]);if(!b)return err('Garansi, periode, minimum jumlah atau ketentuan promo tidak valid.');
  const override=registryRow?null:await db.prepare('SELECT amount FROM catalog_overrides WHERE service_id=?').bind(s.id).first(),baseAmount=override?.amount??fixedPriceValue(s.price);
  if(b.promo_percent>0&&baseAmount===null)return err('Promo otomatis membutuhkan harga tetap.');
  if(!mabarPriceValid(s.id,baseAmount,b.promo_percent))return err('Harga setelah promo harus melebihi bonus wajib Penjoki Mabar.',409);
  // The active registry revision must still match inside the write batch.
  const source=registryRow?"SELECT ?,?,?,?,?,?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM catalog_product_registry WHERE service_id=? AND state='active' AND revision=?)":"VALUES(?,?,?,?,?,?,?,?,?,?,?)";
  return record(db,db.prepare('INSERT INTO service_policies(service_id,warranty_days,warranty_terms,promo_percent,promo_start,promo_end,promo_terms,promo_min_quantity,actor_id,updated_at,unit_cost) '+source+' ON CONFLICT(service_id) DO UPDATE SET warranty_days=excluded.warranty_days,warranty_terms=excluded.warranty_terms,promo_percent=excluded.promo_percent,promo_start=excluded.promo_start,promo_end=excluded.promo_end,promo_terms=excluded.promo_terms,promo_min_quantity=excluded.promo_min_quantity,actor_id=excluded.actor_id,updated_at=excluded.updated_at,unit_cost=CASE WHEN ?=1 THEN excluded.unit_cost ELSE service_policies.unit_cost END').bind(b.service_id,b.warranty_days,b.warranty_terms,b.promo_percent,b.promo_start,b.promo_end,b.promo_terms,b.promo_min_quantity,user.id,t,b.unit_cost??null,...(registryRow?[b.service_id,registryRow.revision]:[]),Number(Object.hasOwn(b,'unit_cost'))),user,'policy:update',b.service_id,t);
 }
 if(p==='/api/business/catalog'&&post){
  const b=await readBody(r),preserve=b?.preserve_promo===true;if(!b||!services.some(s=>s.id===b.service_id&&s.orderable!==false)||typeof b.enabled!=='boolean'||!(b.amount===null||integer(b.amount))||(preserve?Object.hasOwn(b,'promo_percent'):b.promo_percent!==0))return err('Harga, layanan atau promo tidak valid.');
  if(/^gta-heist-mabar-(?:1|5|10|20|30|40|50|80|100|120|150)$/.test(b.service_id)){const s=services.find(s=>s.id===b.service_id),policy=await db.prepare('SELECT p.promo_percent AS scheduled_percent,o.promo_percent AS legacy_percent FROM (SELECT ? AS id) x LEFT JOIN service_policies p ON p.service_id=x.id LEFT JOIN catalog_overrides o ON o.service_id=x.id').bind(s.id).first();if(!mabarPriceValid(s.id,b.amount??fixedPriceValue(s.price),policy?.scheduled_percent??(preserve?policy?.legacy_percent??0:0)))return err('Harga setelah promo harus melebihi bonus wajib Penjoki Mabar.',409);}
  return record(db,db.prepare('INSERT INTO catalog_overrides VALUES(?,?,?,?,?,?) ON CONFLICT(service_id) DO UPDATE SET amount=excluded.amount,enabled=excluded.enabled,promo_percent=CASE WHEN ?=1 THEN catalog_overrides.promo_percent ELSE excluded.promo_percent END,actor_id=excluded.actor_id,updated_at=excluded.updated_at').bind(b.service_id,b.amount,Number(b.enabled),0,user.id,t,Number(preserve)),user,'catalog:update',b.service_id,t);
 }
 if(p==='/api/business/suppliers'&&get){
  const suppliers=(await db.prepare("SELECT s.id,s.name,COALESCE(SUM(CASE WHEN m.kind='deposit' THEN m.amount ELSE -m.amount END),0) AS balance FROM suppliers s LEFT JOIN supplier_movements m ON m.supplier_id=s.id GROUP BY s.id ORDER BY s.created_at DESC LIMIT 100").all()).results;
  return json({suppliers});
 }
 if(p==='/api/business/suppliers'&&post){
  const b=await readBody(r),name=str(b?.name,2,100);if(!name)return err('Nama supplier wajib.');
  const id=crypto.randomUUID();return record(db,db.prepare('INSERT INTO suppliers VALUES(?,?,?)').bind(id,name,t),user,'supplier:create',id,t);
 }
 const match=p.match(/^\/api\/business\/suppliers\/([a-f0-9-]{36})$/);
 if(match&&uuid.test(match[1])){
  const id=match[1],s=await db.prepare('SELECT id FROM suppliers WHERE id=?').bind(id).first();if(!s)return err('Supplier tidak ditemukan.',404);
  if(get){const rows=(await db.prepare('SELECT kind,amount,reference,note,created_at FROM supplier_movements WHERE supplier_id=? ORDER BY created_at DESC,id DESC LIMIT 100').bind(id).all()).results;return json({movements:rows});}
  if(post){const b=await readBody(r),ref=str(b?.reference,4,80),note=str(b?.note,3,200);if(!ref||!note||!integer(b?.amount)||!['deposit','usage','withdrawal'].includes(b?.kind))return err('Data mutasi tidak valid.');
   const movement=crypto.randomUUID();return record(db,db.prepare("INSERT INTO supplier_movements SELECT ?,?,?,?,?,?,?,? WHERE NOT EXISTS(SELECT 1 FROM supplier_movements WHERE reference=?) AND (?='deposit' OR ?<=(SELECT COALESCE(SUM(CASE WHEN kind='deposit' THEN amount ELSE -amount END),0) FROM supplier_movements WHERE supplier_id=?))").bind(movement,id,b.kind,b.amount,ref,note,user.id,t,ref,b.kind,b.amount,id),user,'supplier:'+b.kind,movement,t);}
 }
 if(p==='/api/business/rental-policy'&&(get||post)){
  if(env.OWNER_CATALOG_RELEASE_ENABLED!=='true')return err('Kebijakan rental belum diaktifkan.',503);
  if(get)return json({items:(await db.prepare('SELECT service_id,enabled,fulfillment_reference,created_at FROM rental_on_demand_policy ORDER BY service_id').all()).results});
  const b=await readBody(r),ref=str(b?.reference,4,120);if(!['cherax-rental-standard','cherax-rental-premium'].includes(b?.service_id)||typeof b.enabled!=='boolean'||!ref||b.confirmed!==true)return err('Jenis rental, mode, referensi dan konfirmasi Owner wajib.');
  return record(db,db.prepare('INSERT INTO rental_on_demand_policy(service_id,fulfillment_reference,actor_id,created_at,enabled) VALUES(?,?,?,?,?) ON CONFLICT(service_id) DO UPDATE SET fulfillment_reference=excluded.fulfillment_reference,actor_id=excluded.actor_id,created_at=excluded.created_at,enabled=excluded.enabled').bind(b.service_id,ref,user.id,t,Number(b.enabled)),user,'rental:fulfillment_policy',b.service_id,t);
 }
 if(p==='/api/business/rental-stock'&&get){
  const items=(await db.prepare("SELECT c.service_id,c.units,c.reference,c.updated_at,COALESCE(SUM(CASE WHEN r.release_at IS NULL OR r.release_at>unixepoch() THEN r.units ELSE 0 END),0) AS reserved FROM rental_capacity c LEFT JOIN rental_reservations r ON r.service_id=c.service_id GROUP BY c.service_id").all()).results;
  return json({items,policy_enabled:env.OWNER_CATALOG_RELEASE_ENABLED==='true'});
 }
 if(p==='/api/business/rental-stock'&&post){
  const b=await readBody(r),ref=str(b?.reference,4,120);
  if(!['cherax-rental-standard','cherax-rental-premium'].includes(b?.service_id)||!Number.isSafeInteger(b.units)||b.units<0||b.units>10000||!ref||b.confirmed!==true)return err('Kapasitas paket terpisah, referensi dan konfirmasi owner wajib.');
  try{return await record(db,db.prepare('INSERT INTO rental_capacity VALUES(?,?,?,?,?) ON CONFLICT(service_id) DO UPDATE SET units=excluded.units,reference=excluded.reference,actor_id=excluded.actor_id,updated_at=excluded.updated_at').bind(b.service_id,b.units,ref,user.id,t),user,'rental:capacity',b.service_id,t);}catch(e){if(String(e.message).includes('rental_capacity_below_reserved'))return err('Kapasitas di bawah paket yang sudah dipesan.',409);throw e;}
 }
 if(p==='/api/business/investor-allocation-preview'){
  if(!get)return err('Metode tidak diizinkan.',405);
  if(!sellerManualPayoutEnabled(env)||!await sellerManualPayoutReady(db))return err('Rekonsiliasi payout eksternal belum tersedia.',503);
  const month=url.searchParams.get('month'),period=reconciliationPeriod(month),capitalId=url.searchParams.get('capital_id');
  if(!period||!uuid.test(capitalId||''))return err('Periode dan ID modal tidak valid.');
  const capital=await db.prepare("SELECT c.amount-COALESCE((SELECT SUM(d.principal_return) FROM investor_distributions d WHERE d.capital_id=c.id AND d.period<?),0) AS remaining,EXISTS(SELECT 1 FROM investor_attestations a WHERE a.capital_id=c.id AND a.confirmed_at<?) AS agreement_verified,(SELECT COUNT(*) FROM investor_distributions WHERE period>=?) AS later_distributions FROM investor_capital c WHERE c.id=? AND c.created_at<=?").bind(month,period.end,month,capitalId,period.start).first();
  const report=await sellerFinancialReconciliation(db,period,'manual');
  return json({month,...investorAllocationPreview(report,capital,{periodEnded:t>=period.end})});
 }
 if(p==='/api/business/investors'&&get){
  const capital=(await db.prepare('SELECT c.id,c.name,c.amount,EXISTS(SELECT 1 FROM investor_attestations a WHERE a.capital_id=c.id) AS agreement_verified,COALESCE(SUM(d.principal_return),0) AS returned FROM investor_capital c LEFT JOIN investor_distributions d ON d.capital_id=c.id GROUP BY c.id ORDER BY c.created_at DESC LIMIT 100').all()).results;
  const distributions=(await db.prepare('SELECT capital_id,period,profit,owner_share,investor_share,principal_return,reference FROM investor_distributions ORDER BY period DESC LIMIT 100').all()).results;
  const policies=(await db.prepare('SELECT capital_id,investor_percent,agreement_reference FROM investor_post_policies').all()).results;
  const bonuses=(await db.prepare('SELECT id,capital_id,item,quantity,value_amount,reference,expense_id,created_at FROM investor_noncash_bonuses ORDER BY created_at DESC LIMIT 100').all()).results;
  return json({capital,distributions,policies,bonuses,investor_paused:await investorPaused(db),distribution_candidate_hold:await investorDistributionCandidateHold(db,env)});
 }
 if(p==='/api/business/investors'&&post){
  const b=await readBody(r),name=str(b?.name,2,100),ref=str(b?.reference,4,80);
  const agreement=str(b?.agreement_reference,4,120);
  if(!name||!ref||!integer(b?.amount)||!agreement||b.received_confirmed!==true)return err('Modal nyata, nama, bukti penerimaan dan referensi perjanjian wajib.');
  const id=crypto.randomUUID();
  try{
  const [result]=await db.batch([db.prepare("INSERT INTO investor_capital SELECT ?,?,?,?,?,? WHERE NOT EXISTS(SELECT 1 FROM investor_capital WHERE reference=?) AND NOT EXISTS(SELECT 1 FROM investor_post_policies WHERE investor_percent>0) AND NOT EXISTS(SELECT 1 FROM investor_capital c WHERE c.amount>(SELECT COALESCE(SUM(principal_return),0) FROM investor_distributions WHERE capital_id=c.id))").bind(id,name,b.amount,ref,t,user.id,ref),db.prepare("INSERT INTO investor_attestations SELECT id,?,?,? FROM investor_capital WHERE id=?").bind(agreement,user.id,t,id),db.prepare("INSERT INTO audit_events(actor_id,action,target_id,created_at) SELECT ?,'investor:capital',id,? FROM investor_capital WHERE id=?").bind(user.id,t,id)]);
  return result.meta.changes?json({ok:true,id}):err('Modal sudah tercatat atau modal aktif masih ada.',409);
  }catch(e){if(/cash_reference_conflict|cash_period_closed|UNIQUE constraint/.test(String(e.message)))return err('Modal atau referensi kas sudah tercatat, atau periode ditutup.',409);throw e;}
 }
 if(p==='/api/business/investors/attest'&&post){
  const b=await readBody(r),agreement=str(b?.agreement_reference,4,120);
  if(!uuid.test(b?.capital_id||'')||!agreement||b.received_confirmed!==true)return err('Referensi perjanjian dan konfirmasi penerimaan wajib.');
  return record(db,db.prepare('INSERT INTO investor_attestations SELECT id,?,?,? FROM investor_capital WHERE id=? ON CONFLICT(capital_id) DO NOTHING').bind(agreement,user.id,t,b.capital_id),user,'investor:attest',b.capital_id,t);
 }
 if(p==='/api/business/investors/post-policy'&&post){
  const b=await readBody(r),agreement=str(b?.agreement_reference,4,120);
  if(!uuid.test(b?.capital_id||'')||!Number.isInteger(b.investor_percent)||b.investor_percent<0||b.investor_percent>100||!agreement||b.confirmed!==true)return err('Persentase, kesepakatan baru dan konfirmasi wajib.');
  try{return await record(db,db.prepare('INSERT INTO investor_post_policies VALUES(?,?,?,?,?) ON CONFLICT(capital_id) DO NOTHING').bind(b.capital_id,b.investor_percent,agreement,user.id,t),user,'investor:post-policy',b.capital_id,t);}catch(e){if(/investor_not_repaid|investor_policy_conflict/.test(String(e.message)))return err('Modal belum lunas, belum diverifikasi atau ada perjanjian investor aktif lain.',409);throw e;}
 }
 if(p==='/api/business/investors/bonus'&&post){
  const b=await readBody(r),item=str(b?.item,3,120),ref=str(b?.reference,4,80),expense=b?.expense_id||null;
  if(!uuid.test(b?.capital_id||'')||!item||!ref||!integer(b?.value_amount)||b.quantity!==1||b.value_amount>=1000000||expense&&!uuid.test(expense)||b.confirmed!==true)return err('Catat satu set perangkat non-tunai per serah terima dengan nilai di bawah Rp1.000.000 dan konfirmasi owner.');
  const id=crypto.randomUUID();
  try{return await record(db,db.prepare('INSERT INTO investor_noncash_bonuses SELECT ?,c.id,?,?,?,?,?,?,? FROM investor_capital c WHERE c.id=? AND EXISTS(SELECT 1 FROM investor_attestations WHERE capital_id=c.id) ON CONFLICT(reference) DO NOTHING').bind(id,item,b.quantity,b.value_amount,ref,expense,user.id,t,b.capital_id),user,'investor:bonus',id,t);}catch(e){if(/bonus_expense_invalid|UNIQUE constraint/.test(String(e.message)))return err('Biaya sudah tertaut atau tidak valid.',409);throw e;}
 }
 if(p==='/api/business/distributions'&&post){
  if(await investorDistributionCandidateHold(db,env))return err('Distribusi ditahan: ledger Seller kandidat bukan dasar laba aktual yang disetujui.',409);
  const b=await readBody(r),ref=str(b?.reference,4,80),period=reconciliationPeriod(b?.period);
  if(!uuid.test(b?.capital_id||'')||!integer(b?.profit)||!ref||!period)return err('Data distribusi tidak valid.');
  if(t<period.end)return err('Periode laba WIB belum berakhir.',409);
  // Match the reconciliation preview: an unverified or mid-period capital
  // receipt cannot be used to distribute an entire earlier month of profit.
  const c=await db.prepare('SELECT c.amount-COALESCE(SUM(d.principal_return),0) AS remaining FROM investor_capital c LEFT JOIN investor_distributions d ON d.capital_id=c.id WHERE c.id=? AND c.created_at<=? AND EXISTS(SELECT 1 FROM investor_attestations a WHERE a.capital_id=c.id AND a.confirmed_at<?) GROUP BY c.id').bind(b.capital_id,period.start,period.end).first();
  const policy=c?.remaining===0?await db.prepare('SELECT investor_percent FROM investor_post_policies WHERE capital_id=?').bind(b.capital_id).first():null;
  const postShare=policy?.investor_percent>0?Math.floor(b.profit*policy.investor_percent/100):null;
  const split=c?.remaining===0&&postShare!==null?{owner_share:b.profit-postShare,investor_share:postShare,principal_return:0}:c&&splitInvestor(b.profit,c.remaining);if(!split)return err('Modal tidak aktif, belum diverifikasi perjanjiannya, atau sudah lunas.',409);
  const id=crypto.randomUUID();
  // A manually approved realized distributable profit, not an automatic claim on gross sales.
  return record(db,db.prepare('INSERT INTO investor_distributions SELECT ?,?,?,?,?,?,?,?,?,? WHERE NOT EXISTS(SELECT 1 FROM sqlite_master WHERE type=\'table\' AND name IN (\'seller_earning_entries\',\'seller_payout_transfers\',\'seller_payout_receipts\')) AND NOT EXISTS(SELECT 1 FROM investor_distributions WHERE period>=? OR reference=?) AND EXISTS(SELECT 1 FROM investor_capital c JOIN investor_attestations a ON a.capital_id=c.id WHERE c.id=? AND c.created_at<=? AND a.confirmed_at<?) AND ?=(SELECT amount FROM investor_capital WHERE id=?)-(SELECT COALESCE(SUM(principal_return),0) FROM investor_distributions WHERE capital_id=?)').bind(id,b.capital_id,b.period,b.profit,split.owner_share,split.investor_share,split.principal_return,ref,t,user.id,b.period,ref,b.capital_id,period.start,period.end,c.remaining,b.capital_id,b.capital_id),user,'investor:distribution',id,t);
 }
 return null;
}
