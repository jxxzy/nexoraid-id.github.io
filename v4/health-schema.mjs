// Read only, fresh metadata snapshot. No schema mutation, no cached grant.
const groups=[
 ['low_invoice_schema_v31',[]],
 ['non_joki_no_fee_v32',[]],
 ['investor_paused_v33',['pause_investor_capital_v33','pause_investor_attestations_v33','pause_investor_post_policies_v33','pause_investor_noncash_bonuses_v33','seller_candidate_investor_distribution_hold']],
 ['refund_commission_policy_v34',['commission_eligible_settlements','refund_commission_reversals','refunded_commission_orders','worker_commission_balance_v34','payout_refund_approval_guard_v34','payout_refund_paid_guard_v34','seller_refunded_review_guard_v34','seller_refunded_earning_guard_v34']],
 ['mabar_bonus_policy_v35',['order_mabar_bonuses','mabar_bonus_snapshot','mabar_bonus_no_update','mabar_bonus_no_delete','mabar_bonus_identity_guard','mabar_bonus_invoice_guard','mabar_bonus_invoice_update_guard','mabar_bonus_insert_guard']],
 ['management_seller_policy_v36',[]],
 ['paid_requested_refund_v37',['payment_attachment_retry_v37']],
 ['download_center_v38',['download_categories','download_products','download_releases','download_files','download_mirrors','download_permissions','download_events','download_reports','download_health_checks','download_announcements','download_audit_logs','download_release_publish_guard','download_release_insert_publish_guard']]
];
const extra=['order_settlement_after_completion','seller_attribution_insert_guard','refund_only_before_work','attachment_quota'];
const names=[...new Set([...groups.flatMap(([marker,guards])=>[marker,...guards]),...extra])];
// Names are constant internal SQL identifiers, never request input.
const sql="SELECT json_group_object(name,json_object('type',type,'sql',sql)) AS objects FROM sqlite_master WHERE name IN ("+names.map(x=>"'"+x+"'").join(',')+")";
export async function healthSchemaTail(db){
 try{
  const result=await db.prepare(sql).first();
  if(typeof result?.objects!=='string')return null;
  const objects=JSON.parse(result.objects);
  if(!objects||typeof objects!=='object'||Array.isArray(objects))return null;
  const type=(name,want)=>objects[name]?.type===want;
  const has=(name,fragment)=>type(name,'trigger')&&typeof objects[name].sql==='string'&&objects[name].sql.includes(fragment);
  let schema=30,missing=false;
  for(const [i,[marker,guards]] of groups.entries()){
   const installed=type(marker,'view');
   if(!installed){if(Object.hasOwn(objects,marker))return null;missing=true;continue;}
   if(missing)return null; // A later marker cannot hide an earlier missing migration.
   const n=i+31;
   const tableSet=new Set(['order_mabar_bonuses','download_categories','download_products','download_releases','download_files','download_mirrors','download_permissions','download_events','download_reports','download_health_checks','download_announcements','download_audit_logs']);
   const valid=guards.every(name=>type(name,tableSet.has(name)?'table':name==='payment_attachment_retry_v37'||['commission_eligible_settlements','refund_commission_reversals','refunded_commission_orders','worker_commission_balance_v34'].includes(name)?'view':'trigger'));
   if(!valid)return null;
   if(n===32&&(!has('order_settlement_after_completion','ELSE 0 END')||has('order_settlement_after_completion','MIN(10000')))return null;
   if(n===36&&!['management_seller_policy_v36','WHERE version=36','management_grants','seller_program_versions','seller_rate_versions'].every(f=>has('seller_attribution_insert_guard',f)))return null;
   if(n===37&&(!has('refund_only_before_work','o.assigned_to IS NULL')||!has('refund_only_before_work','invoice:direct_checkout')||!has('attachment_quota','MIN(20,3+')||!has('attachment_quota','rejected_payment_claims')))return null;
   schema=n;
  }
  // Detect partial installations even if the final marker was lost.
  if(schema<33&&groups[2][1].slice(0,4).some(n=>Object.hasOwn(objects,n)))return null;
  if(schema<34&&groups[3][1].some(n=>Object.hasOwn(objects,n)))return null;
  if(schema<35&&groups[4][1].some(n=>Object.hasOwn(objects,n)))return null;
  if(schema<36&&has('seller_attribution_insert_guard','management_seller_policy_v36'))return null;
  if(schema<37&&(Object.hasOwn(objects,'payment_attachment_retry_v37')||has('refund_only_before_work','o.assigned_to IS NULL')||has('attachment_quota','MIN(20,3+')))return null;
  if(schema<38&&groups[7][1].some(n=>Object.hasOwn(objects,n)))return null;
  if(schema>=36&&(!type('refund_only_before_work','trigger')||!type('attachment_quota','trigger')))return null;
  return schema;
 }catch{return null;}
}
