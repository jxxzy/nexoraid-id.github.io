import test from 'node:test';
import assert from 'node:assert/strict';
import worker,{estimateOrder,roleFor,mayTransition} from '../v4/worker.mjs';
import {bashSyntax} from './platform-bash.mjs';
const req=(path,init)=>new Request('https://nexoraid.example'+path,init);
test('V4 public API serves actual catalog and reports unconfigured login',async()=>{const c=await worker.fetch(req('/api/catalog'),{});assert.equal(c.status,200);assert.equal((await c.json()).services.length,501);const h=await worker.fetch(req('/api/health'),{});assert.equal((await h.json()).login_configured,false);});
test('V4 server calculates exact price and rejects manipulated quantities',()=>{assert.equal(estimateOrder('optiwindows',2).estimate,300000);assert.equal(estimateOrder('gta-heist',1).estimate,null);assert.equal(estimateOrder('missing',1),null);assert.equal(estimateOrder('optiwindows',100),null);assert.equal(estimateOrder('optiwindows','2'),null);});
test('V4 private API fails closed without bindings or valid session',async()=>{assert.equal((await worker.fetch(req('/api/orders'),{})).status,503);const env={DB:{},PUBLIC_ORIGIN:'https://nexoraid.example'};assert.equal((await worker.fetch(req('/api/orders'),env)).status,401);assert.equal((await worker.fetch(req('/api/orders',{method:'POST',headers:{origin:'https://other.example'}}),env)).status,403);});
test('V4 role escalation and status transitions are restricted',()=>{const id='123456789012345678';assert.equal(roleFor({id,role:'customer'},{OWNER_DISCORD_ID:id}),'owner');assert.equal(roleFor({id:'other',role:'worker'},{OWNER_DISCORD_ID:id}),'worker');assert.equal(mayTransition('worker','a','b','processing','completed'),false);assert.equal(mayTransition('worker','a','a','claimed','confirmed'),false);assert.equal(mayTransition('owner',null,'o','claimed','confirmed'),true);assert.equal(mayTransition('owner',null,'o','completed','processing'),false);});
test('UAT Superadmin is Owner-equivalent only while maintenance is enabled',()=>{const id='uat-superadmin';const on={MAINTENANCE_MODE:'true',NEXORAID_UAT_SUPERADMIN_ID:id};const off={...on,MAINTENANCE_MODE:'false'};assert.equal(roleFor({id,role:'customer'},on),'owner');assert.equal(roleFor({id,role:'customer'},off),'customer');assert.equal(roleFor({id:'uat-other',role:'customer'},on),'customer');});
test('V4 migration creates order and session tables',async()=>{const {DatabaseSync}=await import('node:sqlite');const {readFile}=await import('node:fs/promises');const db=new DatabaseSync(':memory:');db.exec(await readFile(new URL('../v4/migrations/0001_initial.sql',import.meta.url),'utf8'));const tables=db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(x=>x.name);for(const name of ['users','sessions','orders','audit_events'])assert.ok(tables.includes(name));db.close();});

test('V4 interactive setup script passes shell syntax check',()=>{const result=bashSyntax(new URL('../v4/scripts/setup.sh',import.meta.url));assert.equal(result.status,0,result.stderr);});

test('V4 serves assets and explicit HTML 404 without swallowing API routes',async()=>{const ASSETS={fetch:async r=>{const p=new URL(r.url).pathname;return new Response(p==='/index.html'?'home':p==='/404.html'?'not found':'missing',{status:['/index.html','/404.html'].includes(p)?200:404,headers:{'content-type':'text/html'}});}};const env={ASSETS};assert.equal(await (await worker.fetch(req('/'),env)).text(),'home');const missing=await worker.fetch(req('/missing'),env);assert.equal(missing.status,404);assert.equal(await missing.text(),'not found');assert.equal((await worker.fetch(req('/api/health',{headers:{'Sec-Fetch-Mode':'navigate'}}),env)).status,503);});

test('Bot endpoint rejects missing key, invalid key, wrong guild and unauthorized route',async()=>{const env={DB:{},PUBLIC_ORIGIN:'https://nexoraid.example'};assert.equal((await worker.fetch(req('/api/bot/orders'),env)).status,503);env.NEXORAID_BOT_API_KEY='a'.repeat(64);assert.equal((await worker.fetch(req('/api/bot/orders'),env)).status,401);const headers={authorization:'Bearer '+env.NEXORAID_BOT_API_KEY,'x-discord-user-id':'996796760112513127','x-discord-guild-id':'0'};assert.equal((await worker.fetch(req('/api/bot/orders',{headers}),env)).status,403);headers['x-discord-guild-id']='1487728359482851348';assert.equal((await worker.fetch(req('/api/bot/team/role',{method:'POST',headers}),env)).status,404);});

test('Management grants migrate non-destructively and owner remains exclusive',async()=>{
 const {DatabaseSync}=await import('node:sqlite');const {readFile}=await import('node:fs/promises');const db=new DatabaseSync(':memory:');db.exec(await readFile(new URL('../v4/migrations/0001_initial.sql',import.meta.url),'utf8'));db.exec("INSERT INTO users(id,display_name,role,created_at) VALUES('123456789012345678','Existing','worker',1)");db.exec(await readFile(new URL('../v4/migrations/0002_management.sql',import.meta.url),'utf8'));assert.equal(db.prepare('SELECT role FROM users').get().role,'worker');assert.equal(db.prepare('SELECT COUNT(*) AS n FROM management_grants').get().n,0);assert.equal(roleFor({id:'other',role:'owner'},{OWNER_DISCORD_ID:'123456789012345678'}),'customer');assert.equal(mayTransition('management',null,'m','claimed','confirmed'),true);assert.equal(mayTransition('management',null,'m','processing','cancelled'),true);assert.equal(mayTransition('customer',null,'c','claimed','confirmed'),false);db.close();
});
test('Owner-only team endpoints reject management, worker and customer and protect owner',async()=>{
 const id='123456789012345678';let role='management';const DB={prepare(sql){return {bind(){return this;},first:async()=>({id:'223456789012345678',display_name:'Test',role})};}};
 const env={DB,PUBLIC_ORIGIN:'https://nexoraid.example',OWNER_DISCORD_ID:id};const headers={cookie:'nexo_session='+'a'.repeat(72),origin:env.PUBLIC_ORIGIN,'content-type':'application/json'};
 for(const r of ['management','worker','customer','seller']){role=r;assert.equal((await worker.fetch(req('/api/team',{headers}),env)).status,403);assert.equal((await worker.fetch(req('/api/team/role',{method:'POST',headers,body:JSON.stringify({user_id:id,role:'management'})}),env)).status,403);}
});

test('OAuth error classification never echoes arbitrary provider response or secrets',async()=>{const {oauthFailure}=await import('../v4/worker.mjs');assert.equal(oauthFailure(400,{error:'invalid_grant'}),'invalid_grant');assert.equal(oauthFailure(401,{error:'invalid_client'}),'invalid_client');assert.equal(oauthFailure(400,{error:'secret-value'}),'provider_error');assert.equal(oauthFailure(429,null),'rate_limited');});
test('Invalid OAuth state redirects to portal and clears state without contacting Discord',async()=>{const env={DB:{},PUBLIC_ORIGIN:'https://nexoraid.example',DISCORD_CLIENT_ID:'123456789012345678',DISCORD_CLIENT_SECRET:'test-secret'};const r=await worker.fetch(req('/api/auth/callback?code=example&state=bad'),env);assert.equal(r.status,303);assert.equal(r.headers.get('location'),'/portal.html?login_error=invalid_state');assert.match(r.headers.get('set-cookie'),/Max-Age=0/);});

test('Discord OAuth uses official form-encoded token endpoint and verifies identity',async()=>{const {discordIdentity}=await import('../v4/worker.mjs');const env={DISCORD_CLIENT_ID:'123456789012345678',DISCORD_CLIENT_SECRET:'test-secret',PUBLIC_ORIGIN:'https://nexoraid.example'};const calls=[];const result=await discordIdentity(env,'test-code',async(url,options)=>{calls.push({url,options});return calls.length===1?Response.json({access_token:'test-token'}):Response.json({id:'123456789012345678',username:'Test'});},()=>{});assert.equal(result.user.id,'123456789012345678');assert.equal(calls[0].url,'https://discord.com/api/oauth2/token');assert.equal(typeof calls[0].options.body,'string');assert.equal(new URLSearchParams(calls[0].options.body).get('redirect_uri'),env.PUBLIC_ORIGIN+'/api/auth/callback');assert.equal(calls[0].options.redirect,'manual');assert.equal(calls[1].options.headers.authorization,'Bearer test-token');});
test('Discord OAuth transport errors are separated by stage without leaking exception messages',async()=>{const {discordIdentity}=await import('../v4/worker.mjs');const env={DISCORD_CLIENT_ID:'123456789012345678',DISCORD_CLIENT_SECRET:'test-secret',PUBLIC_ORIGIN:'https://nexoraid.example'};const logs=[];const report=x=>logs.push(x);let r=await discordIdentity(env,'test-code',async()=>{throw new TypeError('test-secret');},report);assert.equal(r.error,'token_transport');assert.equal(logs.at(-1).stage,'token_request');let count=0;r=await discordIdentity(env,'test-code',async()=>{if(++count===1)return Response.json({access_token:'test-token'});throw new Error('test-token');},report);assert.equal(r.error,'identity_transport');assert.equal(logs.at(-1).stage,'identity_request');assert.doesNotMatch(JSON.stringify(logs),/test-secret|test-token|test-code/);});
test('Discord OAuth reports non-JSON upstream response without raw body',async()=>{const {discordIdentity}=await import('../v4/worker.mjs');const logs=[];const result=await discordIdentity({DISCORD_CLIENT_ID:'123456789012345678',DISCORD_CLIENT_SECRET:'secret',PUBLIC_ORIGIN:'https://nexoraid.example'},'code',async()=>new Response('private detail',{status:403}),x=>logs.push(x));assert.equal(result.error,'provider_error');assert.deepEqual(logs,[{stage:'token_response',reason:'provider_error',status:403,format:'non-json'}]);});

test('Operations migration gates payment and evidence, records exact settlement once, preserves old rows',async()=>{
 const {DatabaseSync}=await import('node:sqlite');const {readFile}=await import('node:fs/promises');const db=new DatabaseSync(':memory:');db.exec('PRAGMA foreign_keys=ON');for(const name of ['0001_initial.sql','0002_management.sql','0003_operations.sql'])db.exec(await readFile(new URL('../v4/migrations/'+name,import.meta.url),'utf8'));
 db.exec("INSERT INTO users(id,display_name,role,created_at) VALUES('c','Customer','customer',1),('w','Worker','worker',1),('o','Owner','customer',1); INSERT INTO orders(id,customer_id,service_id,quantity,catalog_price,status,assigned_to,created_at,updated_at) VALUES('test','c','gta-heist',1,'Rp','confirmed','w',1,1)");
 assert.throws(()=>db.exec("UPDATE orders SET status='processing' WHERE id='test'"),/payment_required/);
 db.exec("INSERT INTO order_finance(order_id,amount,kind,quoted_by,quoted_at) VALUES('test',14999,'joki','o',1); UPDATE order_finance SET state='paid',paid_by='o',paid_at=2,payment_ref='ref1' WHERE order_id='test'; UPDATE orders SET status='processing' WHERE id='test'");
 assert.throws(()=>db.exec("UPDATE orders SET status='completed' WHERE id='test'"),/evidence_required/);
 assert.throws(()=>db.exec("UPDATE orders SET status='cancelled' WHERE id='test'"),/refund_review_required/);
 db.exec("INSERT INTO order_work VALUES('test','w','Verified work',3); UPDATE orders SET status='completed',updated_at=4 WHERE id='test'; UPDATE orders SET status='completed' WHERE id='test'");
 const s=db.prepare('SELECT gross,worker_share,owner_share FROM order_settlements').get();assert.equal(s.gross,14999);assert.equal(s.worker_share,8999);assert.equal(s.owner_share,6000);assert.equal(db.prepare('SELECT COUNT(*) AS n FROM order_settlements').get().n,1);db.close();
});
test('Operations scope and seller settlement policy are explicit',async()=>{const {scopeFor,financeKind}=await import('../v4/operations.mjs');assert.deepEqual(scopeFor({role:'customer',id:'c'}).args,['c']);assert.deepEqual(scopeFor({role:'worker',id:'w'}).args,['w','w']);assert.equal(financeKind('cherax'),'other');assert.equal(financeKind('seller'),'seller');assert.equal(financeKind('gta-heist'),'joki');assert.equal(mayTransition('worker','w','w','processing','completed'),false);});

test('Four-role API lifecycle with SQLite D1 adapter and real persisted records',async()=>{
 const {DatabaseSync}=await import('node:sqlite');const {readFile}=await import('node:fs/promises');
 const db=new DatabaseSync(':memory:');db.exec('PRAGMA foreign_keys=ON');
 for(const name of ['0001_initial.sql','0002_management.sql','0003_operations.sql','0004_payment_reference.sql','0005_workspace.sql','0006_business.sql','0007_ticket_links.sql','0008_integrity.sql','0009_order_collaboration.sql','0010_checkout.sql','0011_refund_ledger.sql','0012_web_ticket_outbox.sql','0013_processing_refund.sql','0014_cash_ledger.sql','0015_rental_investor_guard.sql','0016_rental_capacity_required.sql','0017_variant_parent_guard.sql','0018_catalog_policy.sql','0019_cash_period_controls.sql','0020_payout_approval.sql','0021_order_receipts.sql','0022_ticket_closure_fence.sql','0023_business_accounting.sql','0024_account_suspension.sql','0025_direct_checkout.sql','0026_customer_cart_drafts.sql','0027_worker_handoffs.sql','0028_direct_payment_corrections.sql'])db.exec(await readFile(new URL('../v4/migrations/'+name,import.meta.url),'utf8'));
 const ids={owner:'111111111111111111',management:'222222222222222222',worker:'333333333333333333',customer:'444444444444444444',other:'555555555555555555'};
 const cookies={};
 for(const [role,id] of Object.entries(ids)){
  db.prepare('INSERT INTO users VALUES(?,?,?,?)').run(id,role,role==='worker'?'worker':'customer',1);
  if(role==='management')db.prepare('INSERT INTO management_grants VALUES(?,?)').run(id,1);
  const token=crypto.randomUUID()+crypto.randomUUID();cookies[role]='nexo_session='+token;
  const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(token))),n=>n.toString(16).padStart(2,'0')).join('');
  db.prepare('INSERT INTO sessions VALUES(?,?,?)').run(hash,id,Math.floor(Date.now()/1000)+3600);
 }
 const DB={prepare(sql){return {args:[],bind(...args){this.args=args;return this;},async first(){return db.prepare(sql).get(...this.args)||null;},async all(){return {results:db.prepare(sql).all(...this.args)};},async run(){return {meta:{changes:Number(db.prepare(sql).run(...this.args).changes)}};}};},async batch(statements){db.exec('BEGIN');try{const out=[];for(const stmt of statements)out.push(await stmt.run());db.exec('COMMIT');return out;}catch(e){db.exec('ROLLBACK');throw e;}}};
 const env={DB,PUBLIC_ORIGIN:'https://nexoraid.example',OWNER_DISCORD_ID:ids.owner,NEXORAID_BOT_API_KEY:'b'.repeat(64),DISCORD_MEMBERSHIP_BOT_TOKEN:'fixture',DISCORD_MEMBERSHIP_FETCH:async url=>{const id=url.split('/').at(-1);return Response.json({user:{id},roles:id===ids.worker?['1511392414516903966']:id===ids.management?['1503411734885568653']:[]});}};
 let fixtureRequest=0;
 const call=async(role,path,data)=>{if(path==='orders'&&data&&data.request_id===undefined)data={...data,request_id:'fixture-order-'+String(++fixtureRequest).padStart(8,'0')};const headers={cookie:cookies[role],origin:env.PUBLIC_ORIGIN,'content-type':'application/json'};return worker.fetch(req('/api/'+path,{headers,...(data===undefined?{}:{method:'POST',body:JSON.stringify(data)})}),env);};
 try{
  for(const role of ['owner','management','worker','customer'])assert.equal((await (await call(role,'me')).json()).user.role,role);
  const memberLookup=env.DISCORD_MEMBERSHIP_FETCH;
  env.DISCORD_MEMBERSHIP_FETCH=async url=>{const id=url.split('/').at(-1);return id===ids.management?Response.json({user:{id},roles:[]}):memberLookup(url);};
  assert.equal((await (await call('management','me')).json()).user.role,'customer');
  assert.equal((await call('management','audit')).status,403);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM management_grants WHERE user_id=?').get(ids.management).n,1);
  env.DISCORD_MEMBERSHIP_FETCH=memberLookup;
  assert.equal((await (await call('management','me')).json()).user.role,'management');
  const created=await call('customer','orders',{service_id:'gta-heist',quantity:1,request_id:'test-order-request-001'});assert.equal(created.status,201);const {order}=await created.json();const id=order.id;
  const replay=await call('customer','orders',{service_id:'gta-heist',quantity:1,request_id:'test-order-request-001'});assert.equal(replay.status,200);assert.equal((await replay.json()).order.id,id);assert.equal((await call('customer','orders',{service_id:'gta-heist',quantity:2,request_id:'test-order-request-001'})).status,409);
  const cartReplay=await call('customer','customer/checkout',{request_id:'test-order-request-001',items:[{service_id:'gta-heist',quantity:1}]});assert.equal(cartReplay.status,200);assert.equal((await cartReplay.json()).orders[0].id,id);
  const botReplay=await worker.fetch(req('/api/bot/orders',{method:'POST',headers:{authorization:'Bearer '+env.NEXORAID_BOT_API_KEY,'x-discord-user-id':ids.customer,'x-discord-guild-id':'1487728359482851348','content-type':'application/json'},body:JSON.stringify({service_id:'gta-heist',quantity:1,request_id:'test-order-request-001'})}),env);assert.equal(botReplay.status,200);assert.equal((await botReplay.json()).order.id,id);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM web_ticket_outbox WHERE order_id=?').get(id).n,1);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM audit_events WHERE action='order:create' AND target_id=?").get(id).n,1);
  assert.equal((await (await call('other','orders')).json()).orders.length,0);
  assert.equal((await call('other','orders/'+id)).status,404);
  assert.equal((await call('other','orders/'+id+'/ticket')).status,404);
  assert.equal((await call('customer','orders/'+id+'/ticket',{guild_id:'1487728359482851348',channel_id:'666666666666666666',ticket_id:'0001'})).status,403);
  const ticketBridge=await worker.fetch(req('/api/bot/orders/'+id+'/ticket',{method:'POST',headers:{authorization:'Bearer '+env.NEXORAID_BOT_API_KEY,'x-discord-user-id':ids.customer,'x-discord-guild-id':'1487728359482851348','content-type':'application/json'},body:JSON.stringify({guild_id:'1487728359482851348',channel_id:'666666666666666666',ticket_id:'0001'})}),env);
  assert.equal(ticketBridge.status,403);
  const noLink=await (await call('customer','orders/'+id+'/ticket')).json();assert.equal(noLink.ticket,null);assert.equal(noLink.sync,'queued');
  const managerTicket=await call('management','orders/'+id+'/ticket');assert.equal(managerTicket.status,200);
  const managerTicketBody=await managerTicket.json();assert.equal(managerTicketBody.sync,'queued');assert.equal(managerTicketBody.ticket,null);assert.equal('owner_lifecycle' in managerTicketBody,false);
  assert.equal((await call('management','orders/'+id+'/ticket',{action:'delete'})).status,403);

  assert.equal((await (await call('worker','orders')).json()).orders[0].customer_id,null);
  assert.equal((await call('management','team')).status,403);
  assert.equal((await call('customer','orders/'+id+'/claim',{})).status,403);
  assert.equal((await call('worker','orders/'+id+'/claim',{})).status,409);
  db.prepare('INSERT INTO worker_presence VALUES(?,1,?)').run(ids.worker,Math.floor(Date.now()/1000)-20000);
  assert.equal((await call('worker','orders/'+id+'/claim',{})).status,409);
  assert.equal((await call('worker','workspace/presence',{available:false})).status,200);
  assert.equal((await call('worker','orders/'+id+'/claim',{})).status,409);
  assert.equal((await call('worker','workspace/presence',{available:true})).status,200);
  assert.deepEqual(await (await call('worker','workspace/presence')).json(),{available:true,persistent:true,expires_at:null,capacity:1,active_tickets:0});
  assert.equal((await call('worker','workspace/presence',{available:true})).status,200);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM audit_events WHERE actor_id=? AND action='worker:attendance:on'").get(ids.worker).n,1);
  assert.equal((await call('customer','workspace/presence',{available:true})).status,403);
  assert.equal((await call('worker','orders/'+id+'/claim',{})).status,200);
  assert.equal((await call('worker','orders/'+id+'/claim',{})).status,409);
  assert.equal((await(await call('worker','workspace/presence')).json()).active_tickets,1);
  const managerAttendance=await call('management','workspace/report');assert.equal(managerAttendance.status,200);
  const managerAttendanceBody=await managerAttendance.json();const managerWorker=managerAttendanceBody.workers.find(x=>x.id===ids.worker);
  assert.equal(managerWorker.available,1);assert.equal(managerWorker.active,1);assert.ok(Number.isFinite(managerWorker.attendance_seconds));assert.equal('finance' in managerAttendanceBody,false);
  assert.equal((await call('management','workspace/presence',{available:false})).status,403);
  assert.equal((await call('customer','workspace/report')).status,403);

  const deadline=Math.floor(Date.now()/1000)+3600;
  assert.equal((await call('management','collaboration/orders/'+id+'/plan',{priority:'high',due_at:deadline})).status,200);
  assert.equal((await call('customer','collaboration/orders/'+id+'/message',{visibility:'internal',message:'Private'})).status,403);
  assert.equal((await call('management','collaboration/orders/'+id+'/message',{visibility:'internal',message:'Internal note'})).status,200);
  assert.equal((await call('customer','collaboration/orders/'+id+'/message',{visibility:'shared',message:'Hello team'})).status,200);
  const cv=await (await call('customer','collaboration/orders/'+id+'/overview')).json();assert.equal(cv.messages.length,1);assert.equal(cv.plan.priority,'high');
  assert.equal((await call('other','collaboration/orders/'+id+'/overview')).status,404);
  assert.equal((await call('owner','team/role',{user_id:ids.worker,role:'customer'})).status,409);
  assert.equal((await call('management','orders/'+id+'/quote',{amount:15000})).status,200);
  assert.equal((await call('management','orders/'+id+'/status',{status:'confirmed'})).status,200);
  assert.equal((await call('worker','orders/'+id+'/status',{status:'processing'})).status,409);
  assert.equal((await call('management','orders/'+id+'/payment',{amount:15000,reference:'transfer-001'})).status,403);
  assert.equal((await call('owner','orders/'+id+'/payment',{amount:0,reference:'transfer-001'})).status,400);
  assert.equal((await call('other','workspace/orders/'+id+'/receipt',{amount:15000,reference:'claim-001'})).status,404);
  assert.equal((await call('customer','workspace/orders/'+id+'/receipt',{amount:15000,reference:'claim-001'})).status,200);
  assert.equal((await (await call('customer','workspace/orders/'+id+'/timeline')).json()).receipt.reference,'claim-001');
  assert.equal((await call('management','orders/'+id+'/status',{status:'cancelled'})).status,409);
  assert.equal((await call('owner','orders/'+id+'/status',{status:'cancelled'})).status,409);
  assert.equal(db.prepare('SELECT status FROM orders WHERE id=?').get(id).status,'confirmed');
  assert.equal((await call('management','orders/'+id+'/quote',{amount:20000})).status,409);assert.equal((await call('management','workspace/orders/'+id+'/reject-receipt',{reason:'Not found in provider'})).status,403);assert.equal((await call('owner','workspace/orders/'+id+'/reject-receipt',{reason:'Not found in provider'})).status,200);assert.equal(db.prepare('SELECT COUNT(*) AS n FROM rejected_payment_claims').get().n,1);assert.equal((await call('customer','workspace/orders/'+id+'/receipt',{amount:15000,reference:'claim-002'})).status,200);
  const bytes=Uint8Array.from(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC','base64'));
  const upload=async(role)=>worker.fetch(req('/api/collaboration/orders/'+id+'/attachment/payment',{method:'POST',headers:{cookie:cookies[role],origin:env.PUBLIC_ORIGIN,'content-type':'image/png'},body:bytes}),env);
  assert.equal((await upload('other')).status,404);assert.equal((await upload('customer')).status,200);
  const attached=(await (await call('customer','collaboration/orders/'+id+'/overview')).json()).attachments[0];
  const download=await call('owner','collaboration/orders/'+id+'/attachment/'+attached.id);assert.equal(download.status,200);assert.equal(download.headers.get('content-type'),'application/octet-stream');assert.equal((await call('worker','collaboration/orders/'+id+'/attachment/'+attached.id)).status,404);
  assert.equal((await call('owner','orders/'+id+'/payment',{amount:5000,reference:'transfer-part-001'})).status,200);
  assert.equal((await call('owner','orders/'+id+'/payment',{amount:5000,reference:'transfer-part-001'})).status,409);
  assert.equal((await call('worker','orders/'+id+'/status',{status:'processing'})).status,409);
  assert.equal((await call('owner','orders/'+id+'/status',{status:'cancelled'})).status,409);
  assert.equal((await call('owner','orders/'+id+'/quote',{amount:20000})).status,409);
  assert.equal((await call('customer','orders/'+id)).status,200);
  assert.equal((await call('owner','orders/'+id+'/payment',{amount:11000,reference:'transfer-001'})).status,200);
  const paidOrder=(await (await call('customer','orders/'+id)).json()).order;
  const botEarnings=(role,method='GET')=>worker.fetch(req('/api/bot/workspace/payouts',{method,headers:{authorization:'Bearer '+env.NEXORAID_BOT_API_KEY,'x-discord-user-id':ids[role],'x-discord-guild-id':'1487728359482851348'}}),env);
  const earnings=await botEarnings('worker');assert.equal(earnings.status,200);const earningsReport=await earnings.json();assert.equal(typeof earningsReport.balance.earned,'number');assert.equal(earningsReport.balance.owner_share,undefined);
  assert.equal((await botEarnings('worker','POST')).status,404);
  assert.equal((await botEarnings('customer')).status,403);
  const botFinance=async(role,method='GET')=>worker.fetch(req('/api/bot/orders/'+id+'/finance',{method,headers:{authorization:'Bearer '+env.NEXORAID_BOT_API_KEY,'x-discord-user-id':ids[role],'x-discord-guild-id':'1487728359482851348'}}),env);
  const bf=await botFinance('customer');assert.equal(bf.status,200);const fin=(await bf.json()).finance;assert.equal(fin.received_amount,16000);assert.equal(fin.overpayment_due,1000);assert.equal('reference' in fin,false);
  assert.equal((await botFinance('other')).status,404);assert.equal((await botFinance('owner','POST')).status,404);
  assert.equal(paidOrder.received_amount,16000);assert.equal(paidOrder.overpayment_due,1000);assert.equal(paidOrder.payment_state,'paid');
  assert.equal((await call('owner','workspace/orders/'+id+'/receipt-refund',{kind:'overpayment',amount:1001,reference:'over-ref-001',confirmed:true})).status,409);
  assert.equal((await call('owner','workspace/orders/'+id+'/receipt-refund',{kind:'overpayment',amount:1000,reference:'over-ref-001',confirmed:true})).status,200);
  assert.equal((await call('worker','orders/'+id+'/status',{status:'processing'})).status,200);
  assert.equal((await call('management','orders/'+id+'/status',{status:'completed'})).status,403);
  assert.equal((await call('owner','orders/'+id+'/status',{status:'completed'})).status,409);
  const bridge=await worker.fetch(req('/api/bot/orders/'+id+'/evidence',{method:'POST',headers:{authorization:'Bearer '+env.NEXORAID_BOT_API_KEY,'x-discord-user-id':ids.worker,'x-discord-guild-id':'1487728359482851348','content-type':'application/json'},body:JSON.stringify({evidence:'Work completed; reference #1'})}),env);assert.equal(bridge.status,200);
  assert.equal((await call('worker','orders/'+id+'/status',{status:'completed'})).status,403);
  assert.equal((await call('management','orders/'+id+'/status',{status:'completed'})).status,403);
  assert.equal((await call('owner','orders/'+id+'/status',{status:'completed'})).status,200);
  const finance=await (await call('owner','settlements')).json();assert.equal(finance.settlements[0].worker_share,9000);assert.equal(finance.settlements[0].owner_share,6000);
  assert.equal((await call('customer','settlements')).status,403);assert.equal((await call('management','audit')).status,403);
  const personal=await (await call('worker','settlements')).json();assert.equal(personal.settlements[0].worker_share,9000);assert.equal('owner_share' in personal.settlements[0],false);
  const detail=await (await call('customer','orders/'+id)).json();assert.equal(detail.evidence,null);assert.equal('payment_ref' in detail.order,false);
  const summary=await (await call('owner','dashboard')).json();assert.equal(summary.counts.completed,1);
  const wp=await call('worker','workspace/payouts',{amount:9001});assert.equal(wp.status,409);
  const requested=await call('worker','workspace/payouts',{amount:8000});assert.equal(requested.status,200);const payoutId=(await requested.json()).id;
  assert.equal((await call('worker','workspace/payouts',{amount:1001})).status,409);
  assert.equal((await call('management','workspace/payouts/'+payoutId,{state:'paid',reference:'bank-001'})).status,403);
  assert.equal((await call('owner','workspace/payouts/'+payoutId,{state:'paid',reference:'bank-001'})).status,409);
  assert.equal((await call('owner','workspace/payouts/'+payoutId,{state:'approved',reference:'approve-001'})).status,200);
  assert.equal((await call('owner','workspace/payouts/'+payoutId,{state:'approved',reference:'approve-002'})).status,409);
  const approved=(await (await call('worker','workspace/payouts')).json());
  assert.equal(approved.balance.paid,0);assert.equal(approved.balance.pending,8000);assert.ok(approved.items.find(x=>x.id===payoutId).approved_at);
  assert.equal((await call('owner','workspace/payouts/'+payoutId,{state:'paid',reference:'bank-001'})).status,200);
  assert.equal((await call('owner','workspace/payouts/'+payoutId,{state:'paid',reference:'bank-002'})).status,409);
  assert.equal((await (await call('worker','workspace/payouts')).json()).balance.available,1000);
  assert.equal((await call('other','workspace/orders/'+id+'/review',{rating:5,note:'OK'})).status,404);
  assert.equal((await call('customer','workspace/orders/'+id+'/review',{rating:5,note:'OK'})).status,200);
  assert.equal((await call('customer','workspace/orders/'+id+'/review',{rating:4,note:'Again'})).status,409);
  assert.equal((await call('customer','workspace/orders/'+id+'/support',{kind:'question',message:'Please check the result'})).status,200);
  const cases=await (await call('management','workspace/support')).json();assert.equal(cases.items.length,1);
  assert.equal((await call('management','workspace/support/'+cases.items[0].id,{resolution:'Checked and resolved'})).status,200);
  assert.equal((await call('worker','workspace/expenses',{category:'hosting',amount:500,note:'Hosting',reference:'exp-1'})).status,403);
  assert.equal((await call('owner','workspace/expenses',{category:'hosting',amount:500,note:'Hosting',reference:'exp-1'})).status,200);
  const second=(await (await call('other','orders',{service_id:'gta-heist',quantity:1})).json()).order.id;
  assert.equal((await call('worker','orders/'+second+'/claim',{})).status,200);
  assert.equal((await call('management','orders/'+second+'/quote',{amount:20000})).status,200);
  assert.equal((await call('owner','orders/'+second+'/payment',{amount:20000,reference:'transfer-002'})).status,200);
  assert.equal((await call('management','workspace/orders/'+second+'/refund',{amount:20000,reference:'refund-001'})).status,403);
  assert.equal((await call('owner','workspace/orders/'+second+'/refund',{amount:20000,reference:'refund-001'})).status,200);
  const refunded=(await (await call('other','orders/'+second)).json()).order;assert.equal(refunded.status,'cancelled');assert.equal(refunded.refunded_amount,20000);
  const cancelledFinance=(await (await call('other','orders/'+second+'/finance')).json()).finance;assert.equal(cancelledFinance.status,'cancelled');assert.equal(cancelledFinance.invoice_refunded_amount,20000);assert.equal(cancelledFinance.outstanding_amount,0);assert.equal(cancelledFinance.received_amount,20000);assert.equal('payment_ref' in cancelledFinance,false);
  assert.equal((await call('owner','workspace/orders/'+second+'/refund',{amount:20000,reference:'refund-002'})).status,409);
  assert.equal((await call('owner','orders/'+second+'/archive',{})).status,409);

  const report=await (await call('owner','workspace/report')).json();assert.equal(report.finance.refunded,21000);assert.equal(report.finance.recorded_margin,5500);
  const cm=report.finance.cash_month;assert.equal(cm.incoming,36000);assert.equal(cm.outgoing,29500);assert.equal(cm.net,6500);
  assert.equal(cm.movement_count,7);assert.equal(report.finance.cash_daily.reduce((n,d)=>n+d.net,0),cm.net);
  const emptyReport=await (await call('owner','workspace/report?month=2000-01')).json();assert.deepEqual(emptyReport.finance.cash_month,{incoming:0,outgoing:0,net:0,movement_count:0});assert.deepEqual(emptyReport.finance.cash_daily,[]);
  assert.equal((await (await call('management','workspace/report')).json()).finance,undefined);
  assert.equal((await call('customer','business/catalog',{service_id:'gta-heist',amount:20000,enabled:true,promo_percent:10})).status,403);
  assert.equal((await call('owner','business/catalog',{service_id:'gta-heist',amount:20000,enabled:true,promo_percent:10})).status,400);
  assert.equal((await call('owner','business/catalog',{service_id:'gta-heist',amount:20000,enabled:true,promo_percent:0})).status,200);
  db.prepare('UPDATE catalog_overrides SET promo_percent=5 WHERE service_id=?').run('gta-heist');
  assert.equal((await call('owner','business/catalog',{service_id:'gta-heist',amount:20000,enabled:false,preserve_promo:true})).status,200);
  assert.equal(db.prepare('SELECT promo_percent FROM catalog_overrides WHERE service_id=?').get('gta-heist').promo_percent,5);
  const ownerCatalog=await (await call('owner','business/catalog?all=1')).json();assert.deepEqual(ownerCatalog.services.find(s=>s.id==='gta-heist').owner_override,{amount:20000,enabled:false});
  const publicRows=await (await call('customer','business/catalog?all=1')).json();assert.ok(!publicRows.services.some(s=>s.id==='gta-heist'));assert.ok(publicRows.services.every(s=>s.owner_override===undefined));
  assert.equal((await call('owner','business/catalog',{service_id:'gta-heist',amount:20000,enabled:true,promo_percent:0})).status,200);
  const at=Math.floor(Date.now()/1000);assert.equal((await call('owner','business/policies',{service_id:'gta-heist',warranty_days:7,warranty_terms:'Fixture terms only',promo_percent:10,promo_start:at-60,promo_end:at+3600,promo_terms:'Fixture promotion',promo_min_quantity:1,eligibility_confirmed:true,unit_cost:5000})).status,200);
  assert.equal((await call('customer','business/catalog-costs')).status,403);
  assert.equal((await call('management','business/catalog-costs')).status,403);
  assert.equal((await call('worker','business/catalog-costs')).status,403);
  const costs=await (await call('owner','business/catalog-costs')).json();assert.equal(costs.items.find(x=>x.service_id==='gta-heist').unit_cost,5000);
  const customerCatalog=await (await call('customer','business/catalog')).json();assert.equal(customerCatalog.services.find(x=>x.id==='gta-heist').unit_cost,undefined);assert.equal(customerCatalog.services.find(x=>x.id==='gta-heist').policy.unit_cost,undefined);
  const adjusted=await (await call('customer','orders',{service_id:'gta-heist',quantity:2})).json();assert.equal(adjusted.order.estimate,36000);
  const adjustedDetail=await (await call('customer','orders/'+adjusted.order.id)).json();assert.equal(adjustedDetail.policy.warranty_days,7);assert.equal(adjustedDetail.policy.promo_percent,10);assert.equal(adjustedDetail.policy.unit_cost,undefined);assert.equal(db.prepare('SELECT unit_cost FROM order_policy_snapshots WHERE order_id=?').get(adjusted.order.id).unit_cost,5000);
  const supplier=(await (await call('owner','business/suppliers',{name:'Test supplier'})).json()).id;
  assert.equal((await call('owner','business/suppliers/'+supplier,{kind:'deposit',amount:500000,reference:'dep-01',note:'Initial deposit'})).status,200);
  assert.equal((await call('owner','business/suppliers/'+supplier,{kind:'usage',amount:600000,reference:'use-01',note:'Too much'})).status,409);
  assert.equal((await call('owner','business/suppliers/'+supplier,{kind:'usage',amount:100000,reference:'use-02',note:'Purchase'})).status,200);
  assert.equal((await (await call('owner','business/suppliers')).json()).suppliers[0].balance,400000);
  assert.equal((await call('owner','business/investors',{name:'Test investor',amount:10000000,reference:'capital-01'})).status,400);
  // Model a real completed month for the historical synthetic investor, not
  // a freshly received capital record falsely allocated to a prior month.
  const realNow=Date.now, wib=new Date(realNow()+25200000);
  const lastMonth=new Date(Date.UTC(wib.getUTCFullYear(),wib.getUTCMonth()-1,1)),month=lastMonth.toISOString().slice(0,7);
  const beforeMonth=new Date(Date.UTC(lastMonth.getUTCFullYear(),lastMonth.getUTCMonth()-1,1)).toISOString().slice(0,7);
  const currentMonth=wib.toISOString().slice(0,7);
  const capitalStart=lastMonth.getTime()-25200000;
  let cap;
  try{
   Date.now=()=>capitalStart-60000;
   const received=await call('owner','business/investors',{name:'Test investor',amount:10000000,reference:'capital-01',agreement_reference:'signed-test-agreement',received_confirmed:true});
   assert.equal(received.status,200);cap=(await received.json()).id;
  }finally{Date.now=realNow;}
  for(const invalidMonth of [beforeMonth,currentMonth])assert.equal((await call('owner','business/distributions',{capital_id:cap,period:invalidMonth,profit:1000000,reference:'distribution-invalid-'+invalidMonth})).status,409);
  assert.equal((await call('owner','business/distributions',{capital_id:cap,period:month,profit:1000000,reference:'distribution-01'})).status,200);
  assert.equal((await call('owner','business/distributions',{capital_id:cap,period:month,profit:1000000,reference:'distribution-repeat'})).status,409);
  const inv=await (await call('owner','business/investors')).json();assert.equal(inv.capital[0].returned,50000);assert.equal(inv.distributions[0].investor_share,250000);
  assert.equal((await call('customer','business/investors')).status,403);
  assert.equal((await call('owner','business/investors/post-policy',{capital_id:cap,investor_percent:0,agreement_reference:'signed-after-repayment',confirmed:true})).status,409);
  assert.equal((await call('customer','business/investors/bonus',{capital_id:cap,item:'Streaming gear',quantity:1,value_amount:800000,reference:'bonus-001',confirmed:true})).status,403);
  assert.equal((await call('owner','business/investors/bonus',{capital_id:cap,item:'Streaming gear',quantity:1,value_amount:1000000,reference:'bonus-limit',confirmed:true})).status,400);
  assert.equal((await call('owner','business/investors/bonus',{capital_id:cap,item:'Streaming gear',quantity:2,value_amount:800000,reference:'bonus-batch',confirmed:true})).status,400);
  const directBonus=db.prepare('INSERT INTO investor_noncash_bonuses(id,capital_id,item,quantity,value_amount,reference,expense_id,actor_id,created_at) VALUES(?,?,?,?,?,?,NULL,?,?)');
  assert.throws(()=>directBonus.run(crypto.randomUUID(),cap,'Streaming gear',1,1000000,'bonus-direct-limit',ids.owner,at),/bonus_set_budget_invalid/);
  assert.throws(()=>directBonus.run(crypto.randomUUID(),cap,'Streaming gear',2,800000,'bonus-direct-batch',ids.owner,at),/bonus_set_budget_invalid/);
  assert.equal((await call('owner','business/investors/bonus',{capital_id:cap,item:'Streaming gear',quantity:1,value_amount:800000,reference:'bonus-001',confirmed:true})).status,200);
  assert.equal((await call('owner','business/investors/bonus',{capital_id:cap,item:'Streaming gear',quantity:1,value_amount:800000,reference:'bonus-001',confirmed:true})).status,409);
  assert.equal((await call('owner','orders/'+id+'/cost-basis',{amount:2000,reference:'cost-001',note:'Actual supplier cost'})).status,200);
  assert.equal((await call('owner','orders/'+id+'/cost-basis',{amount:1,reference:'cost-002',note:'Duplicate cost'})).status,409);
  const notices=await (await call('customer','business/notifications')).json();assert.ok(notices.items.every(x=>x.target_id!==second));
  assert.equal((await call('customer','business/notifications/read',{last_id:notices.latest})).status,200);
  assert.equal((await (await call('customer','business/notifications')).json()).unread,0);
  assert.equal((await call('owner','team/role',{user_id:ids.worker,role:'customer'})).status,200);
  assert.equal((await call('worker','settlements')).status,401);
  const renewed=crypto.randomUUID()+crypto.randomUUID();
  const renewedHash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(renewed))),n=>n.toString(16).padStart(2,'0')).join('');
  db.prepare('INSERT INTO sessions VALUES(?,?,?)').run(renewedHash,ids.worker,Math.floor(Date.now()/1000)+3600);
  cookies.worker='nexo_session='+renewed;
  assert.equal((await call('worker','settlements')).status,200);assert.equal((await (await call('worker','workspace/payouts')).json()).balance.available,1000);assert.equal((await (await call('worker','me')).json()).user.finance_access,true);
  assert.equal((await call('customer','customer/saved',{service_id:'gta-heist',saved:true})).status,200);
  assert.deepEqual((await (await call('other','customer/saved')).json()).saved,[]);
  const basket={request_id:'checkout-test-001',items:[{service_id:'gta-heist',quantity:1},{service_id:'optiwindows',quantity:1}]};
  const checkout=await call('other','customer/checkout',basket);assert.equal(checkout.status,201);const result=await checkout.json();assert.equal(result.orders.length,2);
  const again=await call('other','customer/checkout',basket);assert.equal(again.status,200);assert.equal((await again.json()).checkout_id,result.checkout_id);
  assert.equal((await call('other','customer/checkout',{...basket,items:[{service_id:'gta-heist',quantity:2}]})).status,409);
  assert.equal((await call('other','customer/checkout',{...basket,request_id:'checkout-test-002',items:[...basket.items,{service_id:'cherax',quantity:1}]})).status,429);
  assert.equal((await call('other','orders',{request_id:basket.request_id,service_id:'gta-heist',quantity:1})).status,409);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM checkout_groups WHERE customer_id=? AND request_id=?").get(ids.other,basket.request_id).n,1);
  const refundData={amount:3000,reference:'refund-completed-1',reason:'Customer agreed partial refund',owner_bears_cost:true};
  assert.equal((await call('management','workspace/orders/'+id+'/completed-refund',refundData)).status,403);
  assert.equal((await call('owner','workspace/orders/'+id+'/completed-refund',{...refundData,owner_bears_cost:false})).status,400);
  assert.equal((await call('owner','workspace/orders/'+id+'/completed-refund',refundData)).status,200);
  assert.equal((await call('owner','workspace/orders/'+id+'/completed-refund',refundData)).status,409);
  assert.equal((await call('owner','workspace/orders/'+id+'/completed-refund',{...refundData,amount:13000,reference:'refund-completed-2'})).status,409);
  assert.equal((await (await call('customer','orders/'+id)).json()).order.refunded_amount,3000);
  assert.equal((await (await call('worker','workspace/payouts')).json()).balance.available,1000);
  assert.equal((await (await call('owner','workspace/report')).json()).finance.recorded_margin,2500);
  assert.equal((await call('customer','performance')).status,403);const perf=await (await call('management','performance')).json();assert.equal(perf.items[0].completed,1);assert.equal(perf.items[0].rating,5);
  const hashes=db.prepare('SELECT token_hash,user_id FROM sessions').all();for(const x of hashes)db.prepare('INSERT INTO session_metadata VALUES(?,?,?,?)').run(x.token_hash,crypto.randomUUID(),'Test',1);
  const sessions=await (await call('customer','customer/sessions')).json();assert.equal(sessions.sessions.length,1);assert.equal(sessions.sessions[0].current,true);assert.equal('token_hash' in sessions.sessions[0],false);
  const otherSessions=await (await call('other','customer/sessions')).json();assert.equal((await call('customer','customer/sessions/revoke',{id:otherSessions.sessions[0].public_id})).status,404);
  // Supplier withdrawal uses actual migrated schema and API, not an inferred bank transfer.
  assert.equal((await call('management','business/suppliers/'+supplier,{kind:'withdrawal',amount:1000,reference:'withdraw-denied',note:'Fixture withdrawal'})).status,403);
  assert.equal((await call('owner','business/suppliers/'+supplier,{kind:'withdrawal',amount:400001,reference:'withdraw-too-much',note:'Fixture withdrawal'})).status,409);
  assert.equal((await call('owner','business/suppliers/'+supplier,{kind:'withdrawal',amount:1000,reference:'withdraw-01',note:'Fixture withdrawal'})).status,200);
  assert.equal((await call('owner','business/suppliers/'+supplier,{kind:'withdrawal',amount:1000,reference:'withdraw-01',note:'Replay withdrawal'})).status,409);
  assert.equal((await (await call('owner','business/suppliers')).json()).suppliers[0].balance,399000);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM audit_events WHERE action='supplier:withdrawal'").get().n,1);
  // Archive only: use a new synthetic unpaid cancelled row and preserve its history.
  const archivedId=crypto.randomUUID();
  db.prepare("INSERT INTO orders(id,customer_id,service_id,quantity,catalog_price,estimate,status,created_at,updated_at) VALUES(?,?,?,1,'Rp100.000',100000,'cancelled',?,?)").run(archivedId,ids.customer,'gta-heist',at,at);
  assert.equal((await call('management','orders/'+archivedId+'/archive',{})).status,403);
  assert.equal((await call('customer','orders/'+archivedId+'/archive',{})).status,403);
  assert.equal((await call('owner','orders/'+archivedId+'/archive',{delete:true})).status,400);
  assert.equal((await call('owner','orders/'+archivedId+'/archive',{})).status,200);
  assert.equal((await call('owner','orders/'+archivedId+'/archive',{})).status,200);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM audit_events WHERE action='order:archive_unpaid' AND target_id=?").get(archivedId).n,1);
  assert.equal(db.prepare('SELECT status FROM orders WHERE id=?').get(archivedId).status,'cancelled');
  assert.equal((await (await call('owner','orders')).json()).orders.some(x=>x.id===archivedId),false);
  assert.equal((await (await call('owner','orders?status=archived')).json()).orders.some(x=>x.id===archivedId),true);
  assert.equal((await call('management','orders?status=archived')).status,403);


 }finally{db.close();}
});

test('PKCE uses RFC S256 challenge and keeps verifier in secure HTTP-only cookie',async()=>{
 const {pkceChallenge,discordIdentity}=await import('../v4/worker.mjs');
 assert.equal(await pkceChallenge('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk'),'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM');
 const env={DB:{},PUBLIC_ORIGIN:'https://nexoraid.example',DISCORD_CLIENT_ID:'123456789012345678',DISCORD_CLIENT_SECRET:'test-secret'};
 const response=await worker.fetch(req('/api/auth/login'),env);assert.equal(response.status,303);const u=new URL(response.headers.get('location'));assert.equal(u.searchParams.get('code_challenge_method'),'S256');
 const cookies=response.headers.get('set-cookie'),verifier=cookies.match(/nexo_flow_[a-f0-9-]{72}=([A-Za-z0-9_-]{43})/)?.[1];assert.ok(verifier);assert.match(cookies,/HttpOnly; Secure; SameSite=Lax/);assert.equal(await pkceChallenge(verifier),u.searchParams.get('code_challenge'));assert.equal(u.search.includes(verifier),false);
 let count=0;const result=await discordIdentity(env,'test-code',async(url,options)=>{if(++count===1){assert.equal(new URLSearchParams(options.body).get('code_verifier'),verifier);return Response.json({access_token:'test-token'});}return Response.json({id:'123456789012345678'});},()=>{},verifier);assert.ok(result.user);
 const state=u.searchParams.get('state');const missing=await worker.fetch(req('/api/auth/callback?code=x&state='+state,{headers:{cookie:'nexo_state='+state}}),env);assert.equal(missing.headers.get('location'),'/portal.html?login_error=invalid_state');
});
test('maintenance rejects write requests without accessing database',async()=>{const env={DB:{},PUBLIC_ORIGIN:'https://nexoraid.example',MAINTENANCE_MODE:'true'};const res=await worker.fetch(req('/api/orders',{method:'POST',headers:{origin:env.PUBLIC_ORIGIN}}),env);assert.equal(res.status,503);});

test('combined release health requires closure, catalog and finance schema guards',async()=>{
 const {DatabaseSync}=await import('node:sqlite');const {readdir,readFile}=await import('node:fs/promises');
 const sql=new DatabaseSync(':memory:');try{
 const dir=new URL('../v4/migrations/',import.meta.url);for(const n of (await readdir(dir)).filter(x=>x.endsWith('.sql')).sort())sql.exec(await readFile(new URL(n,dir),'utf8'));
 const DB={prepare(q){return {first:async()=>sql.prepare(q).get()}}};const env={DB,PUBLIC_ORIGIN:'https://nexoraid.example',DISCORD_CLIENT_ID:'123',DISCORD_CLIENT_SECRET:'synthetic'};
 const health=()=>worker.fetch(req('/api/health'),env);
 let response=await health();assert.equal(response.status,200);assert.equal((await response.json()).schema,29);
 for(const name of ["ticket_closure_checkout_fence","receipt_guard","receipt_apply","receipt_invoice_lock","receipt_refund_guard","receipt_no_update","receipt_no_delete","receipt_refund_no_update","receipt_refund_no_delete","payout_paid_requires_approval","cash_period_close_guard","investor_distribution_post_guard","seller_fee_before_complete","suspension_revoke_sessions","suspended_session_insert","suspended_session_update","direct_invoice_lock","direct_payment_claim_guard","direct_payment_claim_clear","direct_correction_guard_v28","order_handoff_policy_v28","seller_manual_payout_guard","seller_candidate_investor_distribution_hold"]){
  sql.exec('SAVEPOINT health_probe');
  try{
   sql.exec('DROP TRIGGER '+name);response=await health();assert.equal(response.status,503,name);assert.equal((await response.json()).schema,null,name);
  }finally{sql.exec('ROLLBACK TO health_probe; RELEASE health_probe');}
 }
 response=await health();assert.equal(response.status,200);
 }finally{sql.close();}
});

test('owner role is exact and freshly verified; an untrusted stored owner role cannot elevate',()=>{const env={OWNER_DISCORD_ID:'111111111111111111'},u={id:'222222222222222222',role:'worker'};assert.equal(roleFor({id:'996796760112513127',role:'customer'},env),'owner');assert.equal(roleFor(u,env,{status:200,roles:['1488312583546212382']}),'owner');assert.equal(roleFor(u,env,{status:503,roles:['1488312583546212382']}),'worker');assert.equal(roleFor({...u,role:'owner'},env,{status:200,roles:['1511392414516903966']}),'customer');});

test('exclusive dispatch worker scope excludes unassigned customer orders',async()=>{const {scopeFor}=await import('../v4/operations.mjs');assert.deepEqual(scopeFor({role:'worker',id:'w'},true),{where:'(o.customer_id=? OR o.assigned_to=?)',args:['w','w']});});


test('stage 05 role and completion permission matrix',()=>{
 const owner='996796760112513127',other='444444444444444444';
 assert.equal(roleFor({id:owner,role:'customer'},{},null),'owner');
 assert.equal(roleFor({id:other,role:'customer'},{},{status:200,roles:['1488312583546212382']}),'owner');
 assert.equal(roleFor({id:other,role:'worker'},{},{status:200,roles:[]}), 'customer');
 assert.equal(roleFor({id:other,role:'worker'},{},{status:403,roles:[]}), 'customer');
 assert.equal(roleFor({id:other,role:'worker'},{},{status:200,roles:['1511392414516903966']}), 'worker');
 for(const role of ['owner','management','worker','seller','customer'])assert.equal(mayTransition(role,other,other,'processing','completed'),role==='owner',role);
});


test('stage 05 every verified staff role requires its exact Discord role without elevating an ungranted customer',()=>{
 const id='444444444444444444',env={},roleIds={worker:'1511392414516903966',management:'1503411734885568653',seller:'1553279763223814204'};
 for(const [role,discord] of Object.entries(roleIds)){
  assert.equal(roleFor({id,role},env,{status:200,roles:[discord]}),role);
  assert.equal(roleFor({id,role},env,{status:200,roles:[]}), 'customer');
  assert.equal(roleFor({id,role},env,{status:403,reason:'NOT_MEMBER'}), 'customer');
  assert.equal(roleFor({id,role:'customer'},env,{status:200,roles:[discord]}), 'customer');
  assert.equal(roleFor({id,role},env,{status:200,roles:['1488312583546212382',discord]}), 'owner');
 }
});

test('OAuth state-specific cookies isolate parallel browser tabs and clear only the selected attempt',async()=>{const env={DB:{},PUBLIC_ORIGIN:'https://nexoraid.example',DISCORD_CLIENT_ID:'fixture',DISCORD_CLIENT_SECRET:'fixture'};const start=async cookies=>worker.fetch(req('/api/auth/login',{headers:{cookie:cookies}}),env);const a=await start(''),ca=a.headers.getSetCookie()[0].split(';')[0],sa=new URL(a.headers.get('location')).searchParams.get('state');const b=await start(ca),cb=b.headers.getSetCookie()[0].split(';')[0],sb=new URL(b.headers.get('location')).searchParams.get('state');assert.notEqual(sa,sb);assert.ok(ca.startsWith('nexo_flow_'+sa+'='));assert.ok(cb.startsWith('nexo_flow_'+sb+'='));const cancel=async state=>worker.fetch(req('/api/auth/callback?error=access_denied&state='+state,{headers:{cookie:ca+'; '+cb}}),env);for(const state of [sa,sb]){const r=await cancel(state);assert.equal(r.headers.get('location'),'/portal.html?login_error=access_denied');assert.equal(r.headers.getSetCookie().length,1);assert.ok(r.headers.getSetCookie()[0].startsWith('nexo_flow_'+state+'='));}const wrong=await worker.fetch(req('/api/auth/callback?error=access_denied&state='+sa,{headers:{cookie:cb}}),env);assert.equal(wrong.headers.get('location'),'/portal.html?login_error=invalid_state');const dup=await worker.fetch(req('/api/auth/callback?error=access_denied&state='+sa+'&state='+sb,{headers:{cookie:ca+'; '+cb}}),env);assert.equal(dup.headers.get('location'),'/portal.html?login_error=invalid_state');const c=await start(ca+'; '+cb),cc=c.headers.getSetCookie()[0].split(';')[0],d=await start(ca+'; '+cb+'; '+cc),cd=d.headers.getSetCookie()[0].split(';')[0];assert.equal((await start([ca,cb,cc,cd].join('; '))).status,429);});

test('WEB-188: health schema tail reads one metadata snapshot and fails closed on missing intermediate migration or trigger',async()=>{
 const {DatabaseSync}=await import('node:sqlite'),{readdir,readFile}=await import('node:fs/promises'),{healthSchemaTail}=await import('../v4/health-schema.mjs');
 const sql=new DatabaseSync(':memory:');try{
  const dir=new URL('../v4/migrations/',import.meta.url),files=(await readdir(dir)).filter(n=>n.endsWith('.sql')).sort();
  let reads=0;const DB={prepare(q){return {first:async()=>{reads++;return sql.prepare(q).get();}}}};
  for(const name of files){
   sql.exec(await readFile(new URL(name,dir),'utf8'));
   const n=Number(name.slice(0,4));if(n>=30){const before=reads;assert.equal(await healthSchemaTail(DB),n,name);assert.equal(reads-before,1);}
  }
  const env={DB,PUBLIC_ORIGIN:'https://nexoraid.example',DISCORD_CLIENT_ID:'123',DISCORD_CLIENT_SECRET:'fixture',OWNER_CATALOG_RELEASE_ENABLED:'true',MAINTENANCE_MODE:'true'};
  const h=()=>worker.fetch(req('/api/health'),env);
  const healthy=await h();assert.equal(healthy.status,200);const hJson=await healthy.json();assert.equal(hJson.schema,38);assert.equal(hJson.download_center_enabled,true);
  for(const [kind,name] of [['VIEW','low_invoice_schema_v31'],['VIEW','non_joki_no_fee_v32'],['VIEW','investor_paused_v33'],['VIEW','refund_commission_policy_v34'],['VIEW','mabar_bonus_policy_v35'],['VIEW','management_seller_policy_v36'],['VIEW','paid_requested_refund_v37'],['VIEW','payment_attachment_retry_v37'],['VIEW','download_center_v38'],['TRIGGER','download_release_publish_guard'],['TRIGGER','refund_only_before_work'],['TRIGGER','attachment_quota'],['TRIGGER','mabar_bonus_snapshot'],['TRIGGER','seller_refunded_review_guard_v34']]){
   sql.exec('SAVEPOINT health_tail');try{
    sql.exec('DROP '+kind+' '+name);assert.equal(await healthSchemaTail(DB),null,name);const r=await h();assert.equal(r.status,503,name);assert.equal((await r.json()).schema,null,name);
   }finally{sql.exec('ROLLBACK TO health_tail; RELEASE health_tail');}
  }
  sql.exec('SAVEPOINT health_tail');try{sql.exec('DROP VIEW paid_requested_refund_v37; DROP VIEW payment_attachment_retry_v37');assert.equal(await healthSchemaTail(DB),null);}finally{sql.exec('ROLLBACK TO health_tail; RELEASE health_tail');}
  assert.equal(await healthSchemaTail({prepare(){throw Error('unavailable');}}),null);
 }finally{sql.close();}
});
