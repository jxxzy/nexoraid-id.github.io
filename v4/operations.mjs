import {refundPolicyReady} from './refund-commission-policy.mjs';
import {lowInvoiceReady} from './low-invoice-policy.mjs';
import {sellerOverview,sellerEnrollment,sellerReviewQueue} from './seller-overview.mjs';
import {ownerOrderPaymentsSQL,ownerSettlementPage} from './financial-report.mjs';
import {handoffOrder} from './worker-handoff.mjs';
import {explicitOwner,guildMembership,discordOwnerRole,discordWorkerRole} from './membership.mjs';
import {autoInvoiceEnabled,fixedInvoiceStatements} from './auto-fixed-invoice.mjs';
import {directCheckoutEnabled,directMarker,exactPaymentAmount,serviceFeeSQL,supplierPreorder} from './direct-checkout.mjs';
import {manualClaimBlocked,exclusiveDispatch} from './worker-dispatch.mjs';
import {PRESENCE_TTL,persistentPresenceSQL,legacyWorkerEligibleSQL} from './worker-dispatch.mjs';
import {feeTrialEnabled,trialQuote} from './checkout-fee-trial.mjs';
const staff=r=>r==='owner'||r==='management';
const statuses=['requested','claimed','confirmed','processing','completed','cancelled'];
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const validId=s=>typeof s==='string'&&/^\d{17,20}$/.test(s);
const now=()=>Math.floor(Date.now()/1000);
const json=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{'content-type':'application/json; charset=utf-8','cache-control':'no-store','x-content-type-options':'nosniff','referrer-policy':'no-referrer'}});
const err=(error,status)=>json({error},status);
export function financeKind(serviceId){return serviceId==='seller'?'seller':serviceId.startsWith('gta-')?'joki':'other';}
export function scopeFor(user,exclusive=false){return staff(user.role)?{where:'1=1',args:[]}:user.role==='worker'?{where:exclusive?'(o.customer_id=? OR o.assigned_to=?)':"(o.customer_id=? OR o.assigned_to=? OR o.status='requested')",args:[user.id,user.id]}:{where:'o.customer_id=?',args:[user.id]};}
// Keep cancelled order IDs, invoice snapshots and Discord links for audit/replay.
const archivedSQL="(o.status='cancelled' AND EXISTS(SELECT 1 FROM audit_events a WHERE a.target_id=o.id AND a.action='order:archive_unpaid'))";
const archiveEligibleSQL="(o.status='cancelled' AND NOT EXISTS(SELECT 1 FROM order_finance f WHERE f.order_id=o.id AND f.state='paid') AND NOT EXISTS(SELECT 1 FROM order_receipts r WHERE r.order_id=o.id) AND NOT EXISTS(SELECT 1 FROM payment_claims c WHERE c.order_id=o.id) AND (NOT EXISTS(SELECT 1 FROM order_attachments p WHERE p.order_id=o.id AND p.kind='payment') OR (SELECT COUNT(*) FROM order_attachments p WHERE p.order_id=o.id AND p.kind='payment')<=(SELECT COUNT(*) FROM audit_events a WHERE a.target_id=o.id AND a.action='payment:claim_rejected')) AND NOT EXISTS(SELECT 1 FROM order_refunds r WHERE r.order_id=o.id) AND NOT EXISTS(SELECT 1 FROM completed_refunds r WHERE r.order_id=o.id) AND NOT EXISTS(SELECT 1 FROM order_cost_basis c WHERE c.order_id=o.id) AND NOT EXISTS(SELECT 1 FROM order_work w WHERE w.order_id=o.id))";
const orderFields="o.*,"+archivedSQL+" AS archived,"+archiveEligibleSQL+" AS archive_eligible,"+directMarker+" AS direct_checkout,"+serviceFeeSQL+" AS service_fee,f.amount-("+serviceFeeSQL+") AS base_amount,p.priority,p.due_at,f.amount AS invoice_amount,f.kind AS invoice_kind,f.state AS payment_state,f.paid_at,COALESCE(pt.received,0) AS received_amount,CASE WHEN o.status='cancelled' THEN 0 ELSE MAX(0,COALESCE(f.amount,0)-COALESCE(pt.received,0)) END AS outstanding_amount,COALESCE(pt.partial_returned,0) AS partial_refunded_amount,MAX(0,COALESCE(pt.received,0)-COALESCE(f.amount,0)-COALESCE(pt.excess_returned,0)) AS overpayment_due,w.submitted_at AS evidence_at,EXISTS(SELECT 1 FROM payment_claims c WHERE c.order_id=o.id) AS payment_claimed,(COALESCE((SELECT amount FROM order_refunds r WHERE r.order_id=o.id),0)+COALESCE((SELECT SUM(amount) FROM completed_refunds r WHERE r.order_id=o.id),0)) AS refunded_amount,CASE WHEN f.state='paid' AND (o.status IN ('claimed','confirmed','processing') OR (o.status='requested' AND o.assigned_to IS NULL AND EXISTS(SELECT 1 FROM sqlite_master WHERE type='view' AND name='paid_requested_refund_v37') AND EXISTS(SELECT 1 FROM audit_events a WHERE a.target_id=o.id AND a.action='invoice:direct_checkout'))) THEN 1 ELSE 0 END AS full_refund_ready";
const joins=" FROM orders o LEFT JOIN order_finance f ON f.order_id=o.id LEFT JOIN order_payment_totals pt ON pt.order_id=o.id LEFT JOIN order_work w ON w.order_id=o.id LEFT JOIN order_plans p ON p.order_id=o.id";
async function mabarBonus(db,order){
 if(!/^gta-heist-mabar-(?:1|5|10|20|30|40|50|80|100|120|150)$/.test(order.service_id||''))return null;
 const schema=await db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='order_mabar_bonuses'").first();
 if(!schema)return null;
 const row=await db.prepare('SELECT amount,heist_runs FROM order_mabar_bonuses WHERE order_id=?').bind(order.id).first();
 return row?{amount:row.amount,heist_runs:row.heist_runs,recipient:'worker'}:null;
}
function redact(o,user){if(user.role==='worker'&&o.status==='requested'&&o.customer_id!==user.id)return {...o,customer_id:null};return o;}
export async function listOrders(db,user,url,exclusive=false){
 const {where,args}=scopeFor(user,exclusive);
 const status=url.searchParams.get('status')||'',q=(url.searchParams.get('q')||'').trim(),cursor=url.searchParams.get('cursor')||'',rawLimit=url.searchParams.get('limit');
 if(status==='archived'&&user.role!=='owner')return err('Khusus owner.',403);
 if(status&&status!=='archived'&&!statuses.includes(status)||q.length>100||url.searchParams.getAll('limit').length>1||rawLimit!==null&&!/^(?:[1-9]|[1-4]\d|50)$/.test(rawLimit))return err('Filter tidak valid.',400);
 const limit=rawLimit===null?50:Number(rawLimit);
 const conditions=[where],bind=[...args];
 if(staff(user.role))conditions.push(status==='archived'?archivedSQL:'NOT '+archivedSQL);
 if(status&&status!=='archived'){conditions.push('o.status=?');bind.push(status);}
 if(q){const ownerSearch=user.role==='owner'?" OR instr(o.customer_id,?)>0 OR EXISTS(SELECT 1 FROM users u WHERE u.id=o.customer_id AND instr(lower(u.display_name),lower(?))>0)":"";conditions.push("(instr(lower(o.id),lower(?))>0 OR instr(lower(o.service_id),lower(?))>0"+ownerSearch+")");bind.push(q,q,...(ownerSearch?[q,q]:[]));}
 let cursorCondition='';const cursorBind=[];
 if(cursor){const [time,id,extra]=cursor.split(':');if(extra||!/^\d{1,12}$/.test(time)||!uuid.test(id||''))return err('Cursor tidak valid.',400);cursorCondition=' WHERE created_at<? OR (created_at=? AND id<?)';cursorBind.push(Number(time),Number(time),id);}
 const sql='WITH matching AS (SELECT '+orderFields+',COUNT(*) OVER() AS total_count'+joins+' WHERE '+conditions.join(' AND ')+') SELECT * FROM matching'+cursorCondition+' ORDER BY created_at DESC,id DESC LIMIT ?';
 const rows=(await db.prepare(sql).bind(...bind,...cursorBind,limit+1).all()).results;
 const page=rows.slice(0,limit).map(o=>redact(o,user));const last=page.at(-1);
 const total=rows[0]?.total_count??(cursor?(await db.prepare('SELECT COUNT(*) AS total_count'+joins+' WHERE '+conditions.join(' AND ')).bind(...bind).all()).results[0]?.total_count??0:0);
 return json({orders:page,total,next:rows.length>limit?last.created_at+':'+last.id:null});
}
const ownerAttentionQuery="SELECT COUNT(CASE WHEN f.state='quoted' AND EXISTS(SELECT 1 FROM payment_claims c WHERE c.order_id=o.id) THEN 1 END) AS payment_review,COUNT(CASE WHEN f.state='paid' AND o.status='requested' THEN 1 END) AS waiting_assignment,COUNT(CASE WHEN p.due_at<? THEN 1 END) AS overdue FROM orders o LEFT JOIN order_finance f ON f.order_id=o.id LEFT JOIN order_plans p ON p.order_id=o.id WHERE o.status IN ('requested','claimed','confirmed','processing')";
export async function ownerAttention(db){return db.prepare(ownerAttentionQuery).bind(now()).first();}
// Keep independently callable counters and the dashboard projection on identical SQL.
function activityQuery(user,time){
 if(user.role==='management')return {sql:"SELECT COUNT(CASE WHEN o.status IN ('claimed','confirmed','processing') THEN 1 END) AS active_jobs,COUNT(CASE WHEN o.status='requested' AND f.state='paid' THEN 1 END) AS waiting_assignment,COUNT(CASE WHEN o.status IN ('requested','claimed','confirmed','processing') AND p.due_at<? THEN 1 END) AS overdue FROM orders o LEFT JOIN order_finance f ON f.order_id=o.id LEFT JOIN order_plans p ON p.order_id=o.id",args:[time],keys:["active_jobs","waiting_assignment","overdue"]};
 if(user.role==='worker')return {sql:"SELECT COUNT(CASE WHEN o.assigned_to=? AND o.status IN ('claimed','confirmed','processing') THEN 1 END) AS active_jobs,COUNT(CASE WHEN o.assigned_to=? AND o.status='completed' THEN 1 END) AS completed_jobs,COUNT(CASE WHEN o.assigned_to=? AND o.status IN ('claimed','confirmed','processing') AND p.due_at<? THEN 1 END) AS overdue,COUNT(CASE WHEN o.customer_id=? THEN 1 END) AS personal_orders FROM orders o LEFT JOIN order_plans p ON p.order_id=o.id WHERE o.assigned_to=? OR o.customer_id=?",args:[user.id,user.id,user.id,time,user.id,user.id,user.id],keys:["active_jobs","completed_jobs","overdue","personal_orders"]};
 if(['seller','customer'].includes(user.role))return {sql:"SELECT COUNT(CASE WHEN o.status IN ('requested','claimed','confirmed','processing') AND f.state='quoted' AND NOT EXISTS(SELECT 1 FROM payment_claims c WHERE c.order_id=o.id) THEN 1 END) AS awaiting_payment,COUNT(CASE WHEN o.status IN ('requested','claimed','confirmed','processing') AND f.state='quoted' AND EXISTS(SELECT 1 FROM payment_claims c WHERE c.order_id=o.id) THEN 1 END) AS payment_review,COUNT(CASE WHEN o.status='requested' AND f.state='paid' THEN 1 END) AS waiting_assignment FROM orders o LEFT JOIN order_finance f ON f.order_id=o.id WHERE o.customer_id=?",args:[user.id],keys:["awaiting_payment","payment_review","waiting_assignment"]};
 return null;
}
export async function dashboardActivity(db,user,time=now()){
 const q=activityQuery(user,time);return q?db.prepare(q.sql).bind(...q.args).first():null;
}
export async function dashboardSummary(db,user,exclusive=false){
 const {where,args}=scopeFor(user,exclusive),time=now();
 const countsSQL='SELECT o.status,COUNT(*) AS count FROM orders o WHERE '+where+(staff(user.role)?' AND NOT '+archivedSQL:'')+' GROUP BY o.status';
 const binds=[...args],fields=["(SELECT json_group_object(status,count) FROM ("+countsSQL+")) AS counts"];
 const add=(name,q)=>{if(!q)return;fields.push("(SELECT json_object("+q.keys.map(k=>"'"+k+"',"+k).join(",")+") FROM ("+q.sql+")) AS "+name);binds.push(...q.args);};
 if(user.role==='owner')add('attention',{sql:ownerAttentionQuery,args:[time],keys:['payment_review','waiting_assignment','overdue']});
 else{add('activity',activityQuery(user,time));if(user.role==='management'&&user.worker_access)add('personal_activity',activityQuery({...user,role:'worker'},time));}
 // Financial totals and operational counts now share the same SQLite statement.
 if(user.role==='owner'){
  add('payments',{sql:ownerOrderPaymentsSQL,args:[],keys:['received','refunded','net_received','active_received_orders','active_received']});
  add('settlement',{sql:'SELECT COUNT(*) AS count,COALESCE(SUM(gross),0) AS gross,COALESCE(SUM(worker_share),0) AS worker_share,COALESCE(SUM(owner_share),0) AS owner_share FROM all_order_settlements',args:[],keys:['count','gross','worker_share','owner_share']});
 }else{
  const source=await refundPolicyReady(db)?'commission_eligible_settlements':'all_order_settlements';
  // History access is evaluated inside the same read, without exposing another worker's totals.
  fields.push("(SELECT CASE WHEN ?=1 OR EXISTS(SELECT 1 FROM all_order_settlements WHERE worker_id=?) THEN json_object('count',COUNT(*),'worker_share',COALESCE(SUM(worker_share),0)) ELSE NULL END FROM "+source+" WHERE worker_id=?) AS settlement");
  binds.push(Number(user.role==='worker'||Boolean(user.worker_access)),user.id,user.id);
 }
 const row=await db.prepare('SELECT '+fields.join(',')).bind(...binds).first();
 const totals=Object.fromEntries(statuses.map(s=>[s,0]));for(const [status,count] of Object.entries(JSON.parse(row.counts||'{}')))if(Object.hasOwn(totals,status))totals[status]=count;
 const result={counts:totals,total:Object.values(totals).reduce((a,b)=>a+b,0)};
 for(const name of ['attention','activity','personal_activity','payments','settlement'])if(row[name]!=null)result[name]=JSON.parse(row[name]);
 if(user.role==='seller')result.seller=await sellerOverview(db,user);
 return json(result);
}
async function mutate(db,statement,actor,action,id,time,after=[]){
 const rows=await db.batch([statement,db.prepare("INSERT INTO audit_events(actor_id,action,target_id,created_at) SELECT ?,?,?,? WHERE changes()=1").bind(actor,action,id,time),...after]);
 return rows[0].meta.changes?json({ok:true}):err('Data sudah berubah atau syarat belum terpenuhi. Muat ulang.',409);
}
export async function operations({p,m,url,user,env,readBody,r}){
 const db=env.DB;
 if(p==='/api/dashboard'&&m==='GET')return dashboardSummary(db,user,exclusiveDispatch(env));
 if(p==='/api/seller/enrollment'&&m==='GET'){
  const data=await sellerEnrollment(db,user);return data?json(data):err('Khusus pelanggan dan seller.',403);
 }
 if(p==='/api/team/seller-review'&&m==='GET'){
  if(user.role!=='owner')return err('Khusus Owner.',403);
  const after=url.searchParams.get('after')||'';
  if(url.searchParams.getAll('after').length>1||after&&!validId(after))return err('Cursor tidak valid.',400);
  return json(await sellerReviewQueue(db,user,after));
 }
 if(p==='/api/performance'&&m==='GET'){
  if(user.role!=='worker'&&!staff(user.role))return err('Akses tim diperlukan.',403);
  const mine=user.role==='worker',where=mine?'o.assigned_to=?':'o.assigned_to IS NOT NULL',args=mine?[user.id]:[],t=now();
  const raw=url.searchParams.get('after'),parts=raw?.split(':')||[];if(url.searchParams.getAll('after').length>1||raw!==null&&(parts.length!==2||!/^\d{1,12}$/.test(parts[0])||!/^[a-zA-Z0-9_-]{1,80}$/.test(parts[1])))return err('Cursor kinerja tidak valid.',400);
  const rows=(await db.prepare("WITH ranked AS (SELECT o.assigned_to AS worker_id,u.display_name,SUM(CASE WHEN o.status='completed' THEN 1 ELSE 0 END) AS completed,SUM(CASE WHEN o.status IN ('claimed','confirmed','processing') THEN 1 ELSE 0 END) AS active,SUM(CASE WHEN o.status IN ('claimed','confirmed','processing') AND p.due_at<? THEN 1 ELSE 0 END) AS overdue,ROUND(AVG(CASE WHEN o.status='completed' THEN r.rating END),2) AS rating,COUNT(CASE WHEN o.status='completed' THEN r.rating END) AS reviews FROM orders o JOIN users u ON u.id=o.assigned_to LEFT JOIN order_plans p ON p.order_id=o.id LEFT JOIN order_reviews r ON r.order_id=o.id WHERE "+where+" GROUP BY o.assigned_to,u.display_name) SELECT * FROM ranked "+(raw===null?'':'WHERE completed<? OR (completed=? AND worker_id>?) ')+"ORDER BY completed DESC,worker_id LIMIT 101").bind(t,...args,...(raw===null?[]:[Number(parts[0]),Number(parts[0]),parts[1]])).all()).results;
  return json({items:rows.slice(0,100),scope:mine?'personal':'team',period:'all_time',limit:100,next:rows.length>100?rows[99].completed+':'+rows[99].worker_id:null});
 }
 if(p==='/api/audit'&&m==='GET'){
  if(user.role!=='owner')return err('Akses owner diperlukan.',403);
  const before=url.searchParams.get('before')||'';
  if(before&&!/^\d{1,15}$/.test(before))return err('Cursor tidak valid.',400);
  const rows=(await db.prepare('SELECT id,actor_id,action,target_id,created_at FROM audit_events WHERE id<? ORDER BY id DESC LIMIT 51').bind(before?Number(before):Number.MAX_SAFE_INTEGER).all()).results;
  const events=rows.slice(0,50);return json({events,next:rows.length>50?events.at(-1).id:null});
 }
 if(p==='/api/settlements'&&m==='GET'){
  if(!['owner','worker'].includes(user.role)&&!user.worker_access&&!await db.prepare('SELECT order_id FROM all_order_settlements WHERE worker_id=? LIMIT 1').bind(user.id).first())return err('Akses keuangan tidak diizinkan.',403);
  const worker=user.role!=='owner',before=url.searchParams.get('before')||'';
  if(url.searchParams.getAll('before').length>1||before&&!uuid.test(before))return err('Cursor tidak valid.',400);
  if(!worker)return json(await ownerSettlementPage(db,before));
  const where='worker_id=? AND order_id>?';
  const columns='order_id,kind,worker_share,created_at';
  const rows=(await db.prepare('SELECT '+columns+' FROM all_order_settlements WHERE '+where+' ORDER BY order_id LIMIT 51').bind(user.id,before).all()).results;
  const settlements=rows.slice(0,50);return json({settlements,next:rows.length>50?settlements.at(-1).order_id:null});
 }
 const match=p.match(/^\/api\/orders\/([a-f0-9-]{36})(?:\/(quote|payment|evidence|assign|cancel|seller-fee|cost-basis|finance|assignable|handoff|archive))?$/);
 if(!match||!uuid.test(match[1]))return null;
 const [,id,action]=match;
 const order=await db.prepare('SELECT '+orderFields+joins+' WHERE o.id=?').bind(id).first();
 if(!order)return err('Order tidak ditemukan.',404);
 const owns=order.customer_id===user.id,assigned=order.assigned_to===user.id,over=staff(user.role);
 if(!over&&!owns&&!(user.role==='worker'&&(assigned||!exclusiveDispatch(env)&&order.status==='requested')))return err('Order tidak ditemukan.',404);
 if(action==='assignable'){
  if(m!=='GET')return err('Metode tidak diizinkan.',405);
  if(!over)return err('Akses management diperlukan.',403);
  if(await manualClaimBlocked(db,id,env))return json({workers:[],truncated:false,automatic:true});
  if(!['requested','claimed','confirmed'].includes(order.status))return json({workers:[],truncated:false});
  const after=url.searchParams.get('after'),parts=after?.split(':')||[];
  if(url.searchParams.getAll('after').length>1||after!==null&&(parts.length!==2||!['0','1'].includes(parts[0])||!validId(parts[1])))return err('Cursor penjoki tidak valid.',400);
  const rows=(await db.prepare("WITH candidates AS (SELECT u.id,u.display_name,CASE WHEN w.available=1 AND (w.updated_at>? OR "+persistentPresenceSQL('w')+") AND w.updated_at<=? THEN 1 ELSE 0 END AS available FROM users u LEFT JOIN worker_presence w ON w.worker_id=u.id WHERE u.role='worker' AND u.id<>? AND u.id<>? AND NOT EXISTS(SELECT 1 FROM account_suspensions a WHERE a.user_id=u.id)) SELECT * FROM candidates "+(after===null?'':'WHERE available<? OR (available=? AND id>?) ')+"ORDER BY available DESC,id LIMIT 101").bind(now()-PRESENCE_TTL,now(),order.customer_id,env.OWNER_DISCORD_ID||'',...(after===null?[]:[Number(parts[0]),Number(parts[0]),parts[1]])).all()).results;
  return json({workers:rows.slice(0,100),truncated:rows.length>100,next:rows.length>100?rows[99].available+':'+rows[99].id:null,role_verification:'on_assignment'});
 }
 if(action==='finance'){
  if(m!=='GET')return err('Metode tidak diizinkan.',405);
  if(user.role==='management'&&!owns)return err('Rincian keuangan khusus Owner atau pemilik pesanan.',403);
  if(!over&&!owns&&!(assigned&&user.role==='worker'))return err('Order tidak ditemukan.',404);
  const finance={order_id:id,status:order.status,invoice_amount:order.invoice_amount,received_amount:order.received_amount,outstanding_amount:order.outstanding_amount,overpayment_due:order.overpayment_due,partial_refunded_amount:order.partial_refunded_amount,invoice_refunded_amount:order.refunded_amount,payment_state:order.payment_state,base_amount:order.base_amount,service_fee:order.service_fee};
  const bonus=await mabarBonus(db,order);if(bonus)finance.mabar_bonus=bonus;
  if(feeTrialEnabled(env)&&order.invoice_amount!==null){
   const c=await db.prepare('SELECT base_amount,service_fee,fee_received,fee_refunded FROM checkout_fee_ledger_components WHERE order_id=?').bind(id).first();
   if(!c)return err('Komponen invoice belum tersedia.',503);
   finance.checkout_fee={...c};
  }
  return json({finance});
 }
 if(!action&&m==='GET'){
  const visible=redact(order,user);
  const bonus=await mabarBonus(db,order);if(bonus)visible.mabar_bonus=bonus;
  if(user.role==='owner'&&order.payment_claimed){const revision=await db.prepare("SELECT MAX(id) AS revision FROM audit_events WHERE target_id=? AND action='payment:claim'").bind(id).first();visible.payment_claim_revision=revision?.revision??null;}
  if(order.direct_checkout===1||directCheckoutEnabled(env)&&await db.prepare('SELECT order_id FROM web_ticket_outbox WHERE order_id=?').bind(id).first())visible.ticket_completion_mode='verified_delete_v1';
  if(feeTrialEnabled(env)&&(over||owns||assigned)){
   const components=await db.prepare('SELECT base_amount,service_fee,fee_received,fee_refunded FROM checkout_fee_ledger_components WHERE order_id=?').bind(id).first();
   Object.assign(visible,{fee_trial:true,...(components||{})});
  }
  // Payment references and evidence are deliberately excluded from general customer responses.
  // WEB-100: scope evidence query to live order authorization/assignment so concurrent reassignment cannot leak work notes.
  const [evidence,accounting,policy,handoffs]=await Promise.all([
   (async()=>over?await db.prepare('SELECT evidence,submitted_at FROM order_work WHERE order_id=?').bind(id).first():assigned&&user.role==='worker'?await db.prepare('SELECT w.evidence,w.submitted_at FROM order_work w JOIN orders o ON o.id=w.order_id WHERE w.order_id=? AND o.assigned_to=?').bind(id,user.id).first():null)(),
   (async()=>user.role==='owner'?{seller_fee:await db.prepare('SELECT amount,reference FROM seller_order_fees WHERE order_id=?').bind(id).first(),cost_basis:await db.prepare('SELECT amount,reference,note FROM order_cost_basis WHERE order_id=?').bind(id).first()}:null)(),
   (async()=>await db.prepare('SELECT warranty_days,warranty_terms,promo_percent,promo_terms,promo_start,promo_end,promo_min_quantity,legacy_promo,captured_at FROM order_policy_snapshots WHERE order_id=?').bind(id).first())(),
   (async()=>user.role==='owner'?(await db.prepare('SELECT id,from_worker,to_worker,actor_id,worker_percent,reason,previous_evidence,previous_evidence_at,created_at FROM order_worker_handoffs WHERE order_id=? ORDER BY id DESC LIMIT 51').bind(id).all()).results:[])()
  ]);
  return json({order:visible,evidence,accounting,policy,...(user.role==='owner'?{handoff_history:handoffs.slice(0,50),handoff_history_truncated:handoffs.length>50}:{})});
 }
 if(m!=='POST')return err('Metode tidak diizinkan.',405);
 const b=await readBody(r),t=now();if(!b)return err('Data tidak valid.',400);
 if(action==='archive'){
  if(user.role!=='owner')return err('Khusus Owner.',403);
  if(Object.keys(b).length)return err('Data tidak valid.',400);
  if(order.archived)return json({ok:true,archived:true});
  const result=await db.prepare("INSERT INTO audit_events(actor_id,action,target_id,created_at) SELECT ?,'order:archive_unpaid',o.id,? FROM orders o WHERE o.id=? AND "+archiveEligibleSQL+' AND NOT '+archivedSQL).bind(user.id,t,id).run();
  if(result.meta.changes===1)return json({ok:true,archived:true});
  return err('Hanya order batal tanpa pembayaran, bukti bayar, biaya tercatat atau bukti pekerjaan yang dapat diarsipkan.',409);
 }
 if(action==='handoff'){
  const outcome=await handoffOrder({db,env,user,order,body:b,time:t,clock:now});
  return outcome.status===200?json({ok:true,worker_percent:outcome.worker_percent}):err(outcome.error,outcome.status);
 }
 if(action==='seller-fee'||action==='cost-basis'){
  if(user.role!=='owner')return err('Khusus owner.',403);
  const ref=typeof b.reference==='string'?b.reference.trim():'',note=typeof b.note==='string'?b.note.trim():'';
  if(!Number.isSafeInteger(b.amount)||b.amount<0||b.amount>999999999||ref.length<4||ref.length>80||action==='cost-basis'&&(note.length<3||note.length>200))return err('Nominal dan referensi aktual wajib.',400);
  const statement=action==='seller-fee'?db.prepare('INSERT INTO seller_order_fees VALUES(?,?,?,?,?) ON CONFLICT(order_id) DO NOTHING').bind(id,b.amount,ref,user.id,t):db.prepare('INSERT INTO order_cost_basis VALUES(?,?,?,?,?,?) ON CONFLICT(order_id) DO NOTHING').bind(id,b.amount,ref,note,user.id,t);
  try{return await mutate(db,statement,user.id,'finance:'+action,id,t);}catch(e){if(/seller_fee_exceeds_base|seller_fee_invalid|cost_basis_invalid|FOREIGN KEY constraint/.test(String(e.message)))return err('Invoice atau status order tidak memenuhi syarat.',409);throw e;}
 }
 if(action==='quote'){
  if(!over)return err('Akses management diperlukan.',403);
  if(order.direct_checkout)return err('Tagihan harga tetap terkunci sejak checkout.',409);
  const preorder=supplierPreorder(order.service_id);
  if(preorder&&(user.role!=='owner'))return err('Hanya Owner dapat menetapkan tagihan pre-order pemasok.',403);
  if(preorder&&b.supplier_confirmed!==true)return err('Konfirmasi ketersediaan, hak distribusi, biaya aktual dan syarat pemasok sebelum menerbitkan tagihan.',400);
  const kind=financeKind(order.service_id),amount=b.amount,fee=order.service_fee||0;
  if(!Number.isSafeInteger(amount)||amount<1||amount>999999999-fee)return err('Nominal tidak valid.',400);
  if(kind==='other'&&amount<10000&&!await lowInvoiceReady(db))return err('Invoice non-joki di bawah Rp10.000 masih membutuhkan migrasi.',409);
  // New canonical pre-orders and other manual-price services receive an Owner
  // quote before assignment. Quote and immutable direct-payment marker are atomic.
  const paymentFirst=directCheckoutEnabled(env)&&order.status==='requested'&&!order.assigned_to&&Boolean(await db.prepare('SELECT order_id FROM web_ticket_outbox WHERE order_id=?').bind(id).first());
  if(paymentFirst){
   if(user.role!=='owner')return err('Hanya Owner dapat menerbitkan tagihan sebelum penugasan.',403);
   if(order.payment_claimed||order.received_amount||order.payment_state)return err('Tagihan atau dana sudah tercatat.',409);
   const statement=db.prepare("INSERT INTO order_finance(order_id,amount,kind,quoted_by,quoted_at) SELECT o.id,?,?,?,? FROM orders o WHERE o.id=? AND o.status='requested' AND o.assigned_to IS NULL AND EXISTS(SELECT 1 FROM web_ticket_outbox q WHERE q.order_id=o.id) AND NOT EXISTS(SELECT 1 FROM payment_claims c WHERE c.order_id=o.id) ON CONFLICT(order_id) DO NOTHING").bind(amount+fee,kind,user.id,t,id);
   const marker=db.prepare("INSERT INTO audit_events(actor_id,action,target_id,created_at) SELECT ?,'invoice:direct_checkout',?,? WHERE changes()=1").bind(user.id,id,t);
   return mutate(db,statement,user.id,preorder?'invoice:quote_supplier_confirmed':'invoice:quote_owner_confirmed',id,t,[marker]);
  }
  if(!['claimed','confirmed','processing'].includes(order.status))return err('Order menunggu tagihan atau penugasan.',409);
  if(kind==='seller'&&await db.prepare('SELECT 1 FROM seller_order_fees WHERE order_id=? AND amount>?').bind(id,amount).first())return err('Invoice tidak boleh lebih kecil dari fee seller.',409);
  if(order.received_amount>0)return err('Invoice terkunci setelah dana diterima.',409);
  if(order.payment_claimed)return err('Invoice dikunci karena ada laporan pembayaran. Owner harus meninjau laporan dahulu.',409);
  if(feeTrialEnabled(env)){
   if(preorder)return err('Tagihan pre-order tidak tersedia dalam simulasi fee lama.',409);
   try{return await trialQuote(db,{id,amount,kind,actor:user.id,time:t})?json({ok:true}):err('Invoice berubah atau terkunci.',409);}
   catch(e){if(/fee_|invoice_limit|CHECK constraint|UNIQUE constraint/.test(String(e.message)))return err('Alokasi biaya atau nominal invoice tidak valid.',409);throw e;}
  }
  return mutate(db,db.prepare("INSERT INTO order_finance(order_id,amount,kind,quoted_by,quoted_at) SELECT id,?,?,?,? FROM orders WHERE id=? AND status IN ('claimed','confirmed','processing') ON CONFLICT(order_id) DO UPDATE SET amount=excluded.amount,quoted_by=excluded.quoted_by,quoted_at=excluded.quoted_at WHERE order_finance.state='quoted' AND NOT EXISTS(SELECT 1 FROM payment_claims WHERE order_id=order_finance.order_id) AND NOT EXISTS(SELECT 1 FROM order_receipts WHERE order_id=order_finance.order_id)").bind(amount+fee,kind,user.id,t,id),user.id,preorder?'invoice:quote_supplier_confirmed':'invoice:quote',id,t);
 }
 if(action==='payment'){
  if(user.role!=='owner')return err('Hanya owner dapat memverifikasi pembayaran.',403);
  const ref=typeof b.reference==='string'?b.reference.trim():'';
  if(ref.length<4||ref.length>80||!Number.isSafeInteger(b.amount)||b.amount<1||b.amount>999999999)return err('Nominal positif dan referensi transaksi wajib.',400);
  let claim=null;
  let revision=b.claim_revision;
  if(revision!==undefined&&(!Number.isSafeInteger(revision)||revision<1))return err('Versi bukti pembayaran tidak valid.',400);
  if(order.payment_claimed||revision!==undefined){
   const current=await db.prepare("SELECT MAX(id) AS revision FROM audit_events WHERE target_id=? AND action='payment:claim'").bind(id).first();
   if(revision!==undefined&&(!order.payment_claimed||current?.revision!==revision))return err('Bukti pembayaran berubah. Muat ulang sebelum verifikasi.',409);
   if(revision===undefined&&Number.isSafeInteger(current?.revision)&&current.revision>0)revision=current.revision;
  }
  if(order.direct_checkout){
   if(order.payment_state!=='quoted'||!order.payment_claimed)return err('Bukti pembayaran harus menunggu verifikasi Owner.',409);
   claim=await db.prepare('SELECT reference,submitted_at,amount FROM payment_claims WHERE order_id=?').bind(id).first();
   if(!claim)return err('Bukti pembayaran sudah berubah. Muat ulang sebelum verifikasi.',409);
   if(!exactPaymentAmount(order.invoice_amount,b.amount)){
    // Never loosen the legacy immutable trigger. The reviewed correction
    // migration must be present before recording any differing receipt.
    const correction=await db.prepare("SELECT name FROM sqlite_master WHERE type='trigger' AND name='direct_correction_guard_v28'").first();
    if(!correction)return err('Nominal berbeda dari tagihan. Jangan verifikasi dengan nominal palsu; rekonsiliasi dana dan konfirmasi Owner diperlukan sebelum penugasan.',409);
   }
   if(ref.startsWith('proof:'))return err('Gunakan referensi mutasi QRIS/bank, bukan ID screenshot.',400);
  }
  // Schema 25 binds direct receipts to the immutable invoice policy principal. The actual human verifier is separately recorded by mutate in the same transaction (payment:verified), never inferred from paid_by.
  try{return await mutate(db,db.prepare("INSERT INTO order_receipts SELECT ?,f.order_id,?,?,CASE WHEN "+directMarker+" THEN f.quoted_by ELSE ? END,? FROM order_finance f JOIN orders o ON o.id=f.order_id WHERE f.order_id=? AND ((f.state='quoted' AND (o.status IN ('claimed','confirmed','processing') OR (o.status='requested' AND "+directMarker+"))) OR (f.state='paid' AND o.status IN ('claimed','confirmed','processing','completed'))) AND NOT EXISTS(SELECT 1 FROM cash_movements WHERE trim(reference)=?)"+(claim?' AND EXISTS(SELECT 1 FROM payment_claims c WHERE c.order_id=f.order_id AND c.reference=? AND c.submitted_at=? AND c.amount=?)':'')+(revision!==undefined?" AND EXISTS(SELECT 1 FROM payment_claims c WHERE c.order_id=f.order_id) AND (SELECT MAX(a.id) FROM audit_events a WHERE a.target_id=f.order_id AND a.action='payment:claim')=?":'')).bind(crypto.randomUUID(),b.amount,ref,user.id,t,id,ref,...(claim?[claim.reference,claim.submitted_at,claim.amount]:[]),...(revision!==undefined?[revision]:[])),user.id,'payment:verified',id,t);}
  catch(e){if(/direct_exact_owner_proof_required|direct_correction_proof_required|receipt_not_allowed|receipt_limit|cash_reference_conflict|cash_period_closed|UNIQUE constraint/.test(String(e.message)))return err('Penerimaan tidak dapat dicatat atau referensi sudah digunakan.',409);throw e;}
 }
 if(action==='evidence'){
  if(user.role==='worker'&&exclusiveDispatch(env))return err('Bukti hasil dibahas di tiket Discord.',403);
  if(user.role!=='worker'||!assigned)return err('Hanya penjoki yang ditugaskan.',403);
  if(order.direct_checkout===1||directCheckoutEnabled(env)&&await db.prepare('SELECT order_id FROM web_ticket_outbox WHERE order_id=?').bind(id).first())return err('Bukti hasil dibahas di tiket Discord dan disimpan oleh arsip otomatis.',409);
  const evidence=typeof b.evidence==='string'?b.evidence.trim():'';
  if(evidence.length<10||evidence.length>500)return err('Catatan bukti 10–500 karakter.',400);
  return mutate(db,db.prepare("INSERT INTO order_work(order_id,worker_id,evidence,submitted_at) SELECT id,?,?,? FROM orders WHERE id=? AND assigned_to=? AND status='processing' ON CONFLICT(order_id) DO UPDATE SET worker_id=excluded.worker_id,evidence=excluded.evidence,submitted_at=excluded.submitted_at").bind(user.id,evidence,t,id,user.id),user.id,'work:evidence',id,t);
 }
 if(action==='assign'){
  if(!over)return err('Akses management diperlukan.',403);
  if(await manualClaimBlocked(db,id,env))return err('Order website hanya dibagikan otomatis; penjoki tidak dapat dipilih.',409);
  if(!validId(b.worker_id)||b.worker_id===order.customer_id||explicitOwner(b.worker_id,env))return err('Penjoki tidak valid.',400);
  if(env.DISCORD_MEMBERSHIP_BOT_TOKEN){const m=await guildMembership(env,b.worker_id,env.DISCORD_MEMBERSHIP_FETCH||fetch);if(m.status===503)return err('Role Discord penjoki belum terverifikasi.',503);if(discordOwnerRole(m))return err('Owner bukan penjoki.',400);if(!discordWorkerRole(m))return err('Role Penjoki Discord tujuan belum terverifikasi.',403);}
  // Reassignment of a paid job must use the audited Owner handoff route.
  if(order.assigned_to&&order.assigned_to!==b.worker_id&&order.payment_state==='paid')return err('Gunakan pengalihan Owner untuk pesanan lunas.',409);
  const checkedAt=now();
  return mutate(db,db.prepare("UPDATE orders SET assigned_to=?,status=CASE WHEN status='requested' THEN 'claimed' ELSE status END,updated_at=? WHERE id=? AND status IN ('requested','claimed','confirmed') AND assigned_to IS ? AND (assigned_to IS NULL OR assigned_to=? OR NOT EXISTS(SELECT 1 FROM order_finance f WHERE f.order_id=orders.id AND f.state='paid')) AND "+legacyWorkerEligibleSQL('orders',env.WORKER_MAX_ACTIVE_TICKETS)).bind(b.worker_id,checkedAt,id,order.assigned_to,b.worker_id,b.worker_id,checkedAt,checkedAt-PRESENCE_TTL),user.id,'order:assign',id,t,autoInvoiceEnabled(env)&&order.status==='requested'?fixedInvoiceStatements(db,{id,worker:b.worker_id,owner:env.OWNER_DISCORD_ID,time:t,requireCanonical:true}):[]);
 }
 if(action==='cancel'){
  if(!owns||order.status!=='requested')return err('Hanya permintaan sendiri yang belum diambil dapat dibatalkan.',403);
  if(order.received_amount>0||order.payment_claimed)return err('Pembayaran atau laporan pembayaran sudah tercatat. Owner harus menyelesaikan pemeriksaan/refund sebelum pembatalan.',409);
  return mutate(db,db.prepare("UPDATE orders SET status='cancelled',updated_at=? WHERE id=? AND customer_id=? AND status='requested' AND NOT EXISTS(SELECT 1 FROM payment_claims WHERE order_id=orders.id) AND NOT EXISTS(SELECT 1 FROM order_finance WHERE order_id=orders.id AND state='paid') AND NOT EXISTS(SELECT 1 FROM order_receipts WHERE order_id=orders.id)").bind(t,id,user.id),user.id,'order:customer_cancel',id,t);
 }
 return err('Endpoint tidak ditemukan.',404);
}
