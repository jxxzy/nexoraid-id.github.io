import {sellerAttributionEnabled,sellerAttributionReady,sellerHistoryAccess,principalRefundSQL,excessReturnedSQL} from './seller-attribution.mjs';
import {sellerProgramStatus} from './seller-program.mjs';
import {guildMembership} from './membership.mjs';
import {json,err} from './seller-program-response.mjs';
const uuid=x=>typeof x==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(x);
export const sellerCommissionReviewEnabled=env=>env.SELLER_COMMISSION_REVIEW_CANDIDATE_ENABLED==='true'&&sellerAttributionEnabled(env);
export async function sellerCommissionReviewReady(db){try{return await sellerAttributionReady(db)&&(await db.prepare("SELECT COUNT(*) n FROM sqlite_master WHERE (type='view' AND name IN ('seller_commission_review_source','seller_commission_review_ready')) OR (type='table' AND name='seller_commission_reviews') OR (type='index' AND name='seller_commission_review_seller') OR (type='trigger' AND name IN ('seller_commission_review_guard','seller_commission_review_no_update','seller_commission_review_no_delete'))").first())?.n===7;}catch{return false;}}
const projection="SELECT v.order_id,v.seller_id,v.service_id,v.base_amount,v.rate_bps,v.rate_revision,v.status,v.payment_state,"+principalRefundSQL('v')+" AS refund_review,("+excessReturnedSQL('v')+">0) AS overpayment_corrected,v.exact_commission,CASE WHEN __V34_REFUND__ THEN 0 ELSE v.retained_commission END AS retained_commission,v.completed_refund_total,r.commission AS reviewed_commission,r.created_at AS reviewed_at,CASE WHEN q.order_id IS NULL THEN 'eligibility_hold' WHEN r.order_id IS NOT NULL AND "+principalRefundSQL('v')+" THEN 'reviewed_refund_adjusted' WHEN r.order_id IS NOT NULL THEN 'reviewed_not_payable' WHEN __V34_REFUND__ THEN 'refund_commission_cancelled' WHEN "+principalRefundSQL('v')+" THEN 'ready_for_adjusted_review' ELSE 'ready_for_review' END AS review_state FROM seller_commission_review_source v LEFT JOIN seller_commission_review_ready q ON q.order_id=v.order_id LEFT JOIN seller_commission_reviews r ON r.order_id=v.order_id ";
const hasV34=async db=>Boolean((await db.prepare("SELECT 1 AS ok FROM sqlite_master WHERE type='view' AND name='refunded_commission_orders'").first())?.ok);
const sqlProjection=v34=>projection.replaceAll('__V34_REFUND__',v34?"EXISTS(SELECT 1 FROM refunded_commission_orders rc WHERE rc.order_id=v.order_id)":'0');
const hideSeller=({seller_id,...item})=>item;
export async function sellerCommissionReview({p,m,url,user,env,readBody,r,verify=id=>guildMembership(env,id,env.DISCORD_MEMBERSHIP_FETCH||fetch),time=Math.floor(Date.now()/1000)}){
 const self=p==='/api/seller/commission-review',admin=p==='/api/team/seller-commission-review';
 if(!self&&!admin)return null;
 if(admin&&user.role!=='owner')return err('Khusus Owner.',403);
 if(self&&m!=='GET'||admin&&!['GET','POST'].includes(m))return err('Metode tidak diizinkan.',405);
 const db=env.DB;
 if(!sellerCommissionReviewEnabled(env)||!await sellerCommissionReviewReady(db))return err('Review komisi belum diaktifkan.',503);
 if(self){
  if(!await sellerProgramStatus(db,user,env,verify)&&!await sellerHistoryAccess(db,user))return err('Hak Seller belum terverifikasi.',403);
  const after=url.searchParams.get('after')||'';if(url.searchParams.getAll('after').length>1||after&&!uuid(after))return err('Cursor tidak valid.',400);
  const proj=sqlProjection(await hasV34(db));
  const rows=(await db.prepare(proj+'WHERE v.seller_id=? AND v.order_id>? ORDER BY v.order_id LIMIT 51').bind(user.id,after).all()).results;
  return json({items:rows.slice(0,50).map(hideSeller),next:rows.length>50?rows[49].order_id:null,payout_enabled:false});
 }
 if(m==='GET'){
  const id=url.searchParams.get('order_id');if(url.searchParams.getAll('order_id').length!==1||!uuid(id))return err('Order tidak valid.',400);
  const row=await db.prepare(sqlProjection(await hasV34(db))+'WHERE v.order_id=?').bind(id).first();
  return row?json({item:row,payout_enabled:false}):err('Atribusi tidak ditemukan.',404);
 }
 const b=await readBody(r);
 if(!b||typeof b!=='object'||Array.isArray(b)||Object.keys(b).some(k=>!['order_id','reference','confirmed'].includes(k))||!uuid(b.order_id)||typeof b.reference!=='string'||b.reference.trim().length<4||b.reference.trim().length>120||b.confirmed!==true)return err('Order, referensi dan konfirmasi wajib.');
 try{
  const rows=await db.batch([
   db.prepare("INSERT INTO seller_commission_reviews(order_id,seller_id,base_amount,rate_bps,commission,actor_id,reference,created_at) SELECT order_id,seller_id,base_amount,rate_bps,exact_commission,?,?,? FROM seller_commission_review_ready WHERE order_id=? AND attributed_at<=? ON CONFLICT(order_id) DO NOTHING").bind(user.id,b.reference.trim(),time,b.order_id,time),
   db.prepare("INSERT INTO audit_events(actor_id,action,target_id,created_at) SELECT ?,'seller:commission_reviewed',?,? WHERE changes()=1").bind(user.id,b.order_id,time)
  ]);
  return rows[0].meta.changes?json({ok:true,payout_enabled:false}):err('Order belum layak review atau sudah dicatat.',409);
 }catch(e){if(String(e?.message).includes('seller_refunded_order'))return err('Order telah mengalami refund sehingga komisi dibatalkan.',409);throw e;}
}
