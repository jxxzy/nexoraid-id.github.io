// Read-only summary of the seller's own purchases, not resale revenue.
// The effective role must have been resolved by the authenticated session.
export async function sellerOverview(db,user){
 if(user.role!=='seller')return null;
 const totals=await db.prepare("WITH own AS (SELECT o.status,o.service_id,o.created_at,o.id,f.state AS payment_state,f.amount FROM orders o LEFT JOIN order_finance f ON f.order_id=o.id WHERE o.customer_id=?) SELECT COUNT(CASE WHEN payment_state='paid' THEN 1 END) AS paid_invoices,COALESCE(SUM(CASE WHEN payment_state='paid' THEN amount ELSE 0 END),0) AS verified_invoice_total,(SELECT json_object('status',status,'payment_state',payment_state) FROM own WHERE service_id='seller' ORDER BY created_at DESC,id DESC LIMIT 1) AS enrollment FROM own").bind(user.id).first();
 return {profile:{id:user.id,display_name:user.display_name,role:'seller'},paid_invoices:totals.paid_invoices,verified_invoice_total:totals.verified_invoice_total,enrollment:totals.enrollment?JSON.parse(totals.enrollment):null};
}

// Join Seller purchases are the existing enrollment record; they are not
// resale earnings or automatic permission grants.
export async function sellerEnrollment(db,user){
 if(!['customer','seller'].includes(user.role))return null;
 const enrollment=await db.prepare("SELECT o.id AS order_id,o.status,f.state AS payment_state,o.created_at FROM orders o LEFT JOIN order_finance f ON f.order_id=o.id WHERE o.customer_id=? AND o.service_id='seller' ORDER BY o.created_at DESC,o.id DESC LIMIT 1").bind(user.id).first();
 return {role:user.role,enrollment:enrollment||null};
}
const queueOrderSql=userExpr=>"(SELECT j.id FROM orders j LEFT JOIN order_finance jf ON jf.order_id=j.id WHERE j.customer_id="+userExpr+" AND j.service_id='seller' ORDER BY CASE WHEN j.status='completed' AND jf.state='paid' THEN 0 ELSE 1 END,j.created_at DESC,j.id DESC LIMIT 1)";
const enrollmentOrderSql=userExpr=>"(SELECT j.id FROM orders j LEFT JOIN order_finance jf ON jf.order_id=j.id WHERE j.customer_id="+userExpr+" AND j.service_id='seller' ORDER BY CASE WHEN j.status='completed' AND jf.state='paid' AND NOT EXISTS(SELECT 1 FROM completed_refunds WHERE order_id=j.id) AND NOT EXISTS(SELECT 1 FROM order_refunds WHERE order_id=j.id) AND NOT EXISTS(SELECT 1 FROM receipt_refunds WHERE order_id=j.id AND kind='partial_cancel') THEN 0 ELSE 1 END,j.created_at DESC,j.id DESC LIMIT 1)";
export async function sellerReviewQueue(db,user,after=''){
 if(user.role!=='owner')return null;
 const rows=(await db.prepare(`SELECT u.id AS user_id,u.display_name,CASE WHEN EXISTS(SELECT 1 FROM management_grants g WHERE g.user_id=u.id) THEN 'management' ELSE u.role END AS role,
 EXISTS(SELECT 1 FROM account_suspensions a WHERE a.user_id=u.id) AS suspended,
 o.id AS order_id,o.status,f.state AS payment_state,o.created_at
 FROM users u JOIN orders o ON o.id=${queueOrderSql('u.id')}
 LEFT JOIN order_finance f ON f.order_id=o.id
 WHERE u.id>? ORDER BY u.id LIMIT 51`).bind(after).all()).results;
 return {items:rows.slice(0,50),next:rows.length>50?rows[49].user_id:null};
}

// Enrollment approval is distinct from an Owner's general role administration.
// The latest eligible completed and paid enrollment must still match at commit time.
export async function approveSellerEnrollment(db,actor,target,order,time){
 if(actor.role!=='owner')return false;
 const result=await db.batch([
  db.prepare("UPDATE users SET role='seller' WHERE id=? AND role='customer' AND NOT EXISTS(SELECT 1 FROM management_grants WHERE user_id=users.id) AND NOT EXISTS(SELECT 1 FROM account_suspensions WHERE user_id=users.id) AND NOT EXISTS(SELECT 1 FROM orders WHERE assigned_to=users.id AND status IN ('claimed','confirmed','processing')) AND EXISTS(SELECT 1 FROM orders o JOIN order_finance f ON f.order_id=o.id WHERE o.id=? AND o.customer_id=users.id AND o.service_id='seller' AND o.status='completed' AND f.state='paid' AND o.id="+enrollmentOrderSql('users.id')+" AND NOT EXISTS(SELECT 1 FROM completed_refunds WHERE order_id=o.id) AND NOT EXISTS(SELECT 1 FROM order_refunds WHERE order_id=o.id) AND NOT EXISTS(SELECT 1 FROM receipt_refunds WHERE order_id=o.id AND kind='partial_cancel'))").bind(target,order),
  db.prepare("INSERT INTO audit_events(actor_id,action,target_id,created_at) SELECT ?,'role:customer->seller',?,? WHERE changes()=1").bind(actor.id,target,time),
  db.prepare("INSERT INTO audit_events(actor_id,action,target_id,created_at) SELECT ?,'seller:enrollment_approved',?,? WHERE changes()=1").bind(actor.id,order,time),
  db.prepare('DELETE FROM sessions WHERE user_id=? AND changes()=1').bind(target)
 ]);
 return result[0].meta.changes===1;
}
