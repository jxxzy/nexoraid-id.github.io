import { pbkdf2 as nodePbkdf2 } from 'node:crypto';
import {refundPolicyReady} from './refund-commission-policy.mjs';
import {healthSchemaTail} from './health-schema.mjs';
import {reportWebError,reportFrontendError} from './error-webhook.mjs';
import {sharedCartEnabled} from './shared-cart-policy.mjs';
import {directCheckoutEnabled,directMarker} from './direct-checkout.mjs';
import {autoInvoiceEnabled} from './auto-fixed-invoice.mjs';
import {exclusiveDispatch,manualClaimBlocked,workerCapacitySQL,PRESENCE_TTL,persistentPresenceSQL,legacyWorkerEligibleSQL} from './worker-dispatch.mjs';
import { ORDER_TRANSITION_SQL } from './order-transition.mjs';
import { retentionReview } from './retention-review.mjs';
import { services } from '../services-data.js';
import { fixedPriceValue } from '../catalog.js';
import { operations,listOrders } from './operations.mjs';
import {approveSellerEnrollment} from './seller-overview.mjs';
import {sellerProgram,sellerProgramEnabled,sellerProgramStatus} from './seller-program.mjs';
import {sellerAttributions,sellerAttributionEnabled,sellerAttributionReady,sellerHistoryAccess} from './seller-attribution.mjs';
import {sellerCommissionReview,sellerCommissionReviewEnabled} from './seller-commission-review.mjs';
import {sellerLedger,sellerLedgerEnabled} from './seller-ledger.mjs';
import {sellerTransfer,sellerTransferEnabled} from './seller-transfer-simulation.mjs';
import {sellerManualPayout,sellerManualPayoutEnabled,sellerManualPayoutReady} from './seller-payout-manual.mjs';
import {sellerReconciliation} from './seller-financial-reconciliation.mjs';
import { workspace } from './workspace.mjs';
import { business,memberCatalog,rateLimit } from './business.mjs';
import {registryEnabled,registryReady} from './candidates/catalog-product-registry.mjs';
import {catalogImagesEnabled,catalogImagesReady,catalogImageRevisions,publicCatalogImage} from './catalog-product-images.mjs';
import {inventoryEnabled,inventoryReady} from './catalog-inventory.mjs';
import { ticketLinks } from './ticket-links.mjs';
import { collaboration } from './collaboration.mjs';
import { customer,deviceLabel,createCheckout } from './customer.mjs';

import { ticketQueue } from './ticket-queue.mjs';
import { DISCORD_STAFF_ROLES,membershipMessage,discordWorkerRole,discordOwnerRole,explicitOwner,isUatSuperadmin,isUatSuperadminId,oauthGuildMember,workerRoleSyncStatements,guildMembership } from './membership.mjs';
import { cashLedger } from './cash-ledger.mjs';
import { completeTicketOrder } from './ticket-order-done.mjs';
import { publicRateLimit } from './public-rate-limit.mjs';
import { readJsonObject as body } from './request-body.mjs';
import { serveApi } from './api-response.mjs';
import { renewWorkerSession } from './session-renewal.mjs';
const DAY=86400;
const cookie=(name,value,age)=>name+'='+value+'; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age='+age;
const getCookie=(r,name)=>r.headers.get('Cookie')?.split(';').map(s=>s.trim()).find(s=>s.startsWith(name+'='))?.slice(name.length+1)||'';
const hash=async s=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(s))),n=>n.toString(16).padStart(2,'0')).join('');
const random=()=>crypto.randomUUID()+crypto.randomUUID();
const validSessionToken=token=>/^(?:(?:p1|uat)\.)?[a-f0-9-]{72}$/.test(token);
const validUatSessionToken=token=>/^uat\.[a-f0-9-]{72}$/.test(token);
const uatUsername=/^[A-Za-z0-9._-]{3,64}$/;
const uatHash=/^pbkdf2-sha256\$\d{5,6}\$[A-Za-z0-9_-]{16,128}\$[A-Za-z0-9_-]{32,128}$/;
const uatSecretBytes=value=>{try{const raw=atob(value.replaceAll('-','+').replaceAll('_','/')+'='.repeat((4-value.length%4)%4));return Uint8Array.from(raw,c=>c.charCodeAt(0));}catch{return null;}};
const uatBase64Url=bytes=>btoa(String.fromCharCode(...new Uint8Array(bytes))).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'');
const constantEqual=(a,b)=>{if(!(a instanceof Uint8Array)||!(b instanceof Uint8Array)||a.length!==b.length)return false;let diff=0;for(let i=0;i<a.length;i++)diff|=a[i]^b[i];return diff===0;};
const nodePbkdf2Bytes=(password,salt,iterations)=>new Promise((resolve,reject)=>nodePbkdf2(new TextEncoder().encode(password),salt,iterations,32,'sha256',(error,digest)=>error?reject(error):resolve(new Uint8Array(digest))));
export function uatAuthConfigured(env={}){
 return env.MAINTENANCE_MODE==='true'&&isUatSuperadminId(env.NEXORAID_UAT_SUPERADMIN_ID,env)&&uatUsername.test(env.NEXORAID_UAT_USERNAME||'')&&uatHash.test(env.NEXORAID_UAT_PASSWORD_HASH||'');
}
export async function verifyUatPassword(password,encoded){
 if(typeof password!=='string'||password.length<1||password.length>256||typeof encoded!=='string'||!uatHash.test(encoded))return false;
 const [scheme,rawIterations,saltValue,digestValue]=encoded.split(String.fromCharCode(36));
 const iterations=Number(rawIterations),salt=uatSecretBytes(saltValue),expected=uatSecretBytes(digestValue);
 if(scheme!=='pbkdf2-sha256'||!Number.isInteger(iterations)||iterations<100000||iterations>600000||!salt||salt.length<12||!expected||expected.length!==32)return false;
 try{
  const key=await crypto.subtle.importKey('raw',new TextEncoder().encode(password),{name:'PBKDF2'},false,['deriveBits']);
  const bits=await crypto.subtle.deriveBits({name:'PBKDF2',salt,iterations,hash:'SHA-256'},key,256);
  if(constantEqual(new Uint8Array(bits),expected))return true;
 }catch{}
 try{return constantEqual(await nodePbkdf2Bytes(password,salt,iterations),expected);}catch{return false;}
}
async function uatLoginRateLimit(db,id,t=now()){
 const bucket=Math.floor(t/60);
 const result=await db.prepare('INSERT INTO api_rate_limits VALUES(?,?,1) ON CONFLICT(user_id,bucket) DO UPDATE SET hits=hits+1 WHERE hits<10').bind(id,bucket).run();
 await db.prepare('DELETE FROM api_rate_limits WHERE user_id=? AND bucket<?').bind(id,bucket-2).run();
 return Boolean(result.meta?.changes);
}
export const pkceChallenge=async verifier=>btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(verifier))))).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'');
const pkceVerifier=()=>btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32)))).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'');
const now=()=>Math.floor(Date.now()/1000);
const json=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{'content-type':'application/json; charset=utf-8','cache-control':'no-store','x-content-type-options':'nosniff','referrer-policy':'no-referrer'}});
const redirect=(path,cookies=[])=>{const h=new Headers({'location':path,'cache-control':'no-store','referrer-policy':'no-referrer'});for(const c of cookies)h.append('set-cookie',c);return new Response(null,{status:303,headers:h});};
const err=(message,status)=>json({error:message},status);
const validId=s=>typeof s==='string'&&/^\d{17,20}$/.test(s);
export function roleFor(user,env,membership){
 if(explicitOwner(user.id,env)||discordOwnerRole(membership))return 'owner';
 if(user.role==='owner')return 'customer';
 // D1 grants remain necessary for Management/Seller. A confirmed Discord
 // removal restricts every staff role, without mutating orders or grants.
 const staffRole=Object.hasOwn(DISCORD_STAFF_ROLES,user.role)?DISCORD_STAFF_ROLES[user.role]:null;
 if(staffRole&&(membership?.status===403||membership?.status===200&&!membership.roles?.includes(staffRole)))return 'customer';
 if(user.role==='worker'&&membership?.status===200&&!discordWorkerRole(membership))return 'customer';
 return user.role;
}
export function actorCapabilities(user,env,membership){const role=explicitOwner(user.id,env)?'owner':membership?.status===200?roleFor(user,env,membership):'customer';return {role,worker_access:role!=='owner'&&(role==='worker'||user.base_role==='worker'&&role==='management')&&discordWorkerRole(membership)};}
async function resolveActorRole(user,env){if(explicitOwner(user.id,env))return {role:'owner',worker_access:false};return actorCapabilities(user,env,await guildMembership(env,user.id,env.DISCORD_MEMBERSHIP_FETCH||fetch));}
async function ownerTarget(id,env){if(explicitOwner(id,env))return true;if(!env.DISCORD_MEMBERSHIP_BOT_TOKEN)return false;const m=await guildMembership(env,id,env.DISCORD_MEMBERSHIP_FETCH||fetch);return m.status===503?null:discordOwnerRole(m);}
const teamRoleSql="CASE WHEN EXISTS(SELECT 1 FROM management_grants g WHERE g.user_id=u.id) THEN 'management' ELSE u.role END AS role";
export const overseesOrders=role=>role==='owner'||role==='management';
export function estimateOrder(id,quantity){
 const service=services.find(s=>s.id===id);
 if(!service||service.orderable===false||!Number.isInteger(quantity)||quantity<1||quantity>99)return null;
 const fixed=fixedPriceValue(service.price);
 return {service_id:id,quantity,catalog_price:service.price,estimate:fixed===null?null:fixed*quantity};
}
export function mayTransition(role,assigned,actor,from,to){
 if(to==='completed'&&role!=='owner')return false;
 if(overseesOrders(role))return ({requested:['cancelled'],claimed:['confirmed','cancelled'],confirmed:['processing','cancelled'],processing:['completed','cancelled']})[from]?.includes(to)||false;
 return role==='worker'&&assigned===actor&&from==='confirmed'&&to==='processing';
}
async function session(r,env){
 const token=getCookie(r,'nexo_session');
 if(!validSessionToken(token))return null;
 const digest=await hash(token);
 const read=()=>env.DB.prepare('SELECT u.id,u.display_name,u.role AS base_role,'+teamRoleSql+' FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=? AND s.expires_at>? AND NOT EXISTS(SELECT 1 FROM account_suspensions a WHERE a.user_id=u.id)').bind(digest,now()).first();
 const user=await read();
 if(!user)return null;
 if(isUatSuperadminId(user.id,env)&&env.MAINTENANCE_MODE!=='true')return null;
 if(explicitOwner(user.id,env))return {...user,role:'owner',...(isUatSuperadmin(user.id,env)?{is_uat_superadmin:true,privileged_role:'superadmin'}:{})};
 const capabilities=await resolveActorRole(user,env);
 // Recheck revocation, expiry, suspension and D1 grants after upstream lookup.
 const current=await read();
 if(!current||current.id!==user.id||current.role!==user.role||current.base_role!==user.base_role)return null;
 return {...current,...capabilities};
}
export function oauthFailure(status,value){
 const known=['invalid_client','invalid_grant','invalid_request','unauthorized_client','unsupported_grant_type','invalid_scope'];
 return status===429?'rate_limited':known.includes(value?.error)?value.error:status===401?'invalid_client':'provider_error';
}
// Bound both response headers and body. Some embedded browsers or upstream
// connections can stall after sending headers; do not leave OAuth hanging.
export async function boundedDiscordResponse(request,url,options={},timeoutMs=8000){
 const controller=new AbortController();
 const upstream=options.signal;
 let timer,abortUpstream;
 const deadline=new Promise((_,reject)=>{
  const abort=()=>{controller.abort();reject(new DOMException('Discord request timed out','TimeoutError'));};
  abortUpstream=abort;
  timer=setTimeout(abort,timeoutMs);
  if(upstream?.aborted)abort();else upstream?.addEventListener('abort',abort,{once:true});
 });
 try{
  return await Promise.race([deadline,(async()=>{
   if(controller.signal.aborted)throw new DOMException('Discord request aborted','AbortError');
   const response=await request(url,{...options,redirect:'manual',signal:controller.signal});
   // Read while the deadline is active, even for an error response.
   let value;
   try{value=await response.json();}catch(error){if(controller.signal.aborted)throw error;value=null;}
   return {ok:response.ok,status:response.status,json:async()=>value};
  })()]);
 }finally{clearTimeout(timer);upstream?.removeEventListener('abort',abortUpstream);}
}
// Never log the request, response body, authorization code, token or secret.
export async function discordIdentity(env,code,request=fetch,report=(details)=>console.warn('Discord OAuth diagnostic',details),verifier=null,checkGuild=false){
 let stage='token_request';
 const fail=(reason,details={})=>{report({stage,reason,...details});return {error:reason};};
 const kind=e=>['AbortError','TimeoutError','TypeError','NetworkError'].includes(e?.name)?e.name:'Error';
 const deadline=Date.now()+18000;
 async function send(url,options,limit=8000){
  return boundedDiscordResponse(request,url,options,Math.max(1,Math.min(limit,deadline-Date.now())));
 }
 const headers={'accept':'application/json','user-agent':'NEXORAID/4.0 (https://nexoraid-v4.nexoraid.workers.dev)'};
 try{
  const form=new URLSearchParams({client_id:env.DISCORD_CLIENT_ID.trim(),client_secret:env.DISCORD_CLIENT_SECRET.trim(),grant_type:'authorization_code',code,redirect_uri:env.PUBLIC_ORIGIN+'/api/auth/callback',...(verifier?{code_verifier:verifier}:{})}).toString();
  const response=await send('https://discord.com/api/oauth2/token',{method:'POST',headers:{...headers,'content-type':'application/x-www-form-urlencoded'},body:form});
  stage='token_response';
  if(!response.ok){
   const value=await response.json().catch(()=>null);
   const reason=oauthFailure(response.status,value);
   return fail(reason,{status:response.status,format:value?'json':'non-json'});
  }
  const token=await response.json();
  if(typeof token?.access_token!=='string'||!token.access_token)return fail('provider_error');
  stage='identity_request';
  const identityRequest=send('https://discord.com/api/v10/users/@me',{headers:{...headers,authorization:'Bearer '+token.access_token}});
  // The same bearer token authenticates both read-only endpoints; validate
  // membership against the resolved identity before using any returned role.
  const memberAbort=new AbortController();
  const memberResponse=checkGuild?send('https://discord.com/api/v10/users/@me/guilds/1487728359482851348/member',{headers:{...headers,authorization:'Bearer '+token.access_token},signal:memberAbort.signal},5000).catch(()=>null):null;
  let identity;try{identity=await identityRequest;}catch(e){memberAbort.abort();throw e;}
  stage='identity_response';
  if(!identity.ok){memberAbort.abort();return fail(identity.status===429?'rate_limited':'identity_error',{status:identity.status});}
  const user=await identity.json();
  if(!validId(user?.id)){memberAbort.abort();return fail('identity_error');}
  if(checkGuild&&!explicitOwner(user.id,env)){
   stage='guild_member';
   const membership=await oauthGuildMember(user.id,token.access_token,async()=>{const response=await memberResponse;if(!response)throw Error('Membership unavailable');return response;},5000);
   if(membership.status!==200)report({stage,reason:'membership_not_verified',status:membership.upstreamStatus||0,reason_code:membership.reason});
   // Discord identity is independent of guild membership. The callback below
   // may admit an ordinary customer but never grant an unverified staff role.
   return {user,membership};
  }
  memberAbort.abort();return {user};
 }catch(e){return fail(stage.startsWith('token')?'token_transport':stage==='guild_member'?'membership_unavailable':'identity_transport',{exception:kind(e)});}
}
const validOAuthState=x=>typeof x==='string'&&/^[a-f0-9-]{72}$/.test(x);
const validVerifier=x=>typeof x==='string'&&/^[a-zA-Z0-9_-]{43}$/.test(x);
const flowCookie=state=>'nexo_flow_'+state;
const legacyOAuthCookies=['nexo_state','nexo_pkce'];
function flowNames(r){return [...new Set((r.headers.get('Cookie')||'').split(';').map(s=>s.trim().split('=')[0]).filter(n=>/^nexo_flow_[a-f0-9-]{72}$/.test(n)))].slice(0,32);}
function oauthCookies(r){return [...legacyOAuthCookies,...flowNames(r)];}
const loginFailure=(code,names=legacyOAuthCookies)=>redirect('/portal.html?login_error='+encodeURIComponent(code),names.map(n=>cookie(n,'',0)));
function oauthReady(env){return Boolean(env.PUBLIC_ORIGIN&&env.DISCORD_CLIENT_ID&&env.DISCORD_CLIENT_SECRET&&env.DB);}
async function handle(r,env){
 const url=new URL(r.url),m=r.method;let p=url.pathname;
 if(p==='/'&&(m==='GET'||m==='HEAD')){const home=new URL('/index.html',url);return env.ASSETS.fetch(new Request(home,r));}
 if(!p.startsWith('/api/')){
  if(p==='/portal.html'&&['GET','HEAD'].includes(m)&&env.MAINTENANCE_MODE==='true'&&!getCookie(r,'nexo_session'))return redirect('/login.html');
  const asset=await env.ASSETS.fetch(r);
  // Fast anonymous portal: render the login button at the edge, without D1 or Discord.
  // A valid-looking cookie still goes through the complete session authorization flow.
  if(p==='/portal.html'&&['GET','HEAD'].includes(m)&&asset.ok&&!getCookie(r,'nexo_session')&&oauthReady(env)){
   const headers=new Headers(asset.headers);headers.set('cache-control','no-store');headers.delete('etag');headers.delete('content-length');
   if(m==='HEAD')return new Response(null,{status:asset.status,headers});
   const html=(await asset.text()).replace('<body><main>','<body data-guest-ready="true"><main>').replace('Memeriksa sesi akun...','Masuk untuk mengakses dashboard.').replace('id="login" href="/api/auth/login" hidden',url.searchParams.has('view')||url.searchParams.has('from')?'id="login" href="/api/auth/login" hidden':'id="login" href="/api/auth/login"').replace('<script type="module" src="/portal.mjs"></script>','<script type="module" src="/portal-guest.mjs"></script>');
   return new Response(html,{status:asset.status,headers});
  }
  if(p==='/login.html'&&['GET','HEAD'].includes(m)&&asset.ok){
   const headers=new Headers(asset.headers);headers.set('cache-control','no-store');headers.delete('etag');headers.delete('content-length');
   if(m==='HEAD')return new Response(null,{status:asset.status,headers});
   const state=env.MAINTENANCE_MODE==='true'?'maintenance':oauthReady(env)?'ready':'unavailable';
   const html=(await asset.text()).replace('data-login-state="checking"','data-login-state="'+state+'"');
   return new Response(html,{status:asset.status,headers});
  }
  if(asset.status!==404||!['GET','HEAD'].includes(m))return asset;
  const page=await env.ASSETS.fetch(new Request(new URL('/404.html',url),{method:m}));
  return page.ok?new Response(page.body,{status:404,headers:page.headers}):asset;
 }
 if(p==='/api/login-status'&&m==='GET'){
  const response=json({maintenance:env.MAINTENANCE_MODE==='true',login_configured:oauthReady(env),uat_login_enabled:uatAuthConfigured(env)});
  response.headers.set('access-control-allow-origin','*');return response;
 }
 if(p==='/api/health'&&m==='GET'){
  let ready=false;try{if(env.DB){const [check,trigger]=await Promise.all([env.DB.prepare('SELECT (SELECT COUNT(*) FROM users WHERE 0)+(SELECT COUNT(*) FROM order_ticket_links WHERE 0)+(SELECT COUNT(*) FROM rejected_payment_claims WHERE 0)+(SELECT COUNT(*) FROM order_attachments WHERE 0)+(SELECT COUNT(*) FROM order_messages WHERE 0)+(SELECT COUNT(*) FROM order_plans WHERE 0)+(SELECT COUNT(*) FROM checkout_groups WHERE 0)+(SELECT COUNT(*) FROM session_metadata WHERE 0)+(SELECT COUNT(*) FROM completed_refunds WHERE 0)+(SELECT COUNT(*) FROM web_ticket_outbox WHERE 0)+(SELECT COUNT(*) FROM cash_opening WHERE 0)+(SELECT COUNT(*) FROM cash_movements WHERE 0)+(SELECT COUNT(*) FROM rental_reservations WHERE 0)+(SELECT COUNT(*) FROM investor_attestations WHERE 0)+(SELECT COUNT(*) FROM cash_period_closes WHERE 0)+(SELECT COUNT(*) FROM payout_approvals WHERE 0)+(SELECT COUNT(*) FROM order_receipts WHERE 0)+(SELECT COUNT(*) FROM receipt_refunds WHERE 0)+(SELECT COUNT(*) FROM all_order_settlements WHERE 0)+(SELECT COUNT(*) FROM seller_order_fees WHERE 0)+(SELECT COUNT(*) FROM order_cost_basis WHERE 0)+(SELECT COUNT(*) FROM investor_post_policies WHERE 0)+(SELECT COUNT(*) FROM investor_noncash_bonuses WHERE 0)+(SELECT COUNT(*) FROM ticket_closure_fences WHERE 0)+(SELECT COUNT(*) FROM service_policies WHERE 0)+(SELECT COUNT(*) FROM order_policy_snapshots WHERE 0)+(SELECT COUNT(*) FROM account_suspensions WHERE 0)+(SELECT COUNT(*) FROM checkout_fee_charges WHERE 0)+(SELECT COUNT(*) FROM customer_cart_drafts WHERE 0)+(SELECT COUNT(*) FROM order_worker_handoffs WHERE 0) AS probe').first(),env.DB.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE type='trigger' AND name IN ('web_ticket_order_insert','rental_capacity_required','variant_parent_guard','ticket_closure_checkout_fence','ticket_closure_no_relink','seller_fee_guard','payout_balance_guard','order_policy_snapshot','receipt_guard','receipt_apply','receipt_invoice_lock','receipt_refund_guard','receipt_no_update','receipt_no_delete','receipt_refund_no_update','receipt_refund_no_delete','payout_paid_requires_approval','cash_period_close_guard','investor_distribution_post_guard','seller_fee_before_complete','suspension_revoke_sessions','suspended_session_insert','suspended_session_update','direct_invoice_lock','direct_payment_claim_guard','direct_payment_claim_clear','checkout_charge_guard','checkout_charge_audit','checkout_charge_no_update','checkout_charge_no_delete','checkout_charge_seller_guard','checkout_charge_invoice_guard','checkout_charge_invoice_update_guard','order_settlement_after_completion','order_handoff_guard','order_handoff_apply','order_handoff_no_update','order_handoff_no_delete','order_handoff_assignment_guard','direct_correction_guard_v28','order_handoff_policy_v28')").first()]);ready=check?.probe===0&&trigger?.n===41;}}catch{}
  let schema=28;if(ready){try{const manual=await env.DB.prepare("SELECT COUNT(*) n FROM sqlite_master WHERE type='table' AND name='seller_payout_receipts'").first();if(manual?.n===1){ready=await sellerManualPayoutReady(env.DB);schema=29;}else if(manual?.n!==0||sellerManualPayoutEnabled(env))ready=false;}catch{ready=false;}}
  if(ready&&env.OWNER_CATALOG_RELEASE_ENABLED==='true'){try{
   const [rental,registry,inventory,images]=await Promise.all([env.DB.prepare("SELECT COUNT(*) n FROM sqlite_master WHERE (type='table' AND name IN ('rental_on_demand_policy','rental_on_demand_orders')) OR (type='trigger' AND name IN ('rental_on_demand_record','rental_on_demand_identity_guard'))").first(),registryReady(env.DB),inventoryReady(env.DB),catalogImagesReady(env.DB)]);
   ready=schema===29&&registry&&inventory&&images&&rental?.n===4;
   if(ready){const tail=await healthSchemaTail(env.DB);ready=Number.isInteger(tail);if(ready)schema=tail;}
  }catch{ready=false;}}
  return json({status:ready&&oauthReady(env)?'ok':'degraded',version:4,release:env.RELEASE_SHA||null,database_configured:Boolean(env.DB),database_ready:ready,login_configured:oauthReady(env),schema:ready?schema:null,seller_finance_enabled:ready&&schema>=29&&sellerManualPayoutEnabled(env),owner_catalog_enabled:ready&&schema>=30,random_assignment_exclusive:exclusiveDispatch(env),auto_fixed_invoice:autoInvoiceEnabled(env),direct_checkout:directCheckoutEnabled(env),shared_cart:sharedCartEnabled(env),maintenance:env.MAINTENANCE_MODE==='true'},ready&&oauthReady(env)?200:503);
 }
 const imageRoute=p.match(/^\/api\/catalog\/images\/([a-z0-9-]{1,100})$/);
 const limited=await publicRateLimit(r,env,imageRoute?'/api/catalog/images':p,m);if(limited)return limited;
 if(imageRoute&&m==='GET')return publicCatalogImage({db:env.DB,env,r,id:imageRoute[1],revision:url.searchParams.get('rev')});
 if(p==='/api/catalog'&&m==='GET'){const enabled=inventoryEnabled(env),images=catalogImagesEnabled(env),registry=registryEnabled(env);const [registryOK,imagesOK,inventoryOK]=await Promise.all([!registry||Boolean(env.DB)&&registryReady(env.DB),!images||Boolean(env.DB)&&catalogImagesReady(env.DB),!enabled||Boolean(env.DB)&&inventoryReady(env.DB)]);if(!registryOK)return err('Registry produk belum siap.',503);if(!imagesOK)return err('Penyimpanan gambar belum siap.',503);if(!inventoryOK)return err('Inventory belum siap.',503);let response;if(env.DB){const items=await memberCatalog(env.DB,false,enabled,images?await catalogImageRevisions(env.DB):new Map(),registry,env.OWNER_CATALOG_RELEASE_ENABLED==='true');response=json({services:items,catalog_revision:1,content_revision:await hash(JSON.stringify(items))});}else response=json({services:services.map(({id,name,category,desc,price})=>({id,name,category,desc,price})),baseline:true});response.headers.set('access-control-allow-origin','*');return response;}
 if(!env.DB||!env.PUBLIC_ORIGIN||url.origin!==env.PUBLIC_ORIGIN)return err('Layanan akun belum dikonfigurasi untuk domain ini.',503);
 if(p==='/api/bot/ticket-queue'){
 const key=env.NEXORAID_TICKET_MACHINE_KEY||'';
 if(!/^[a-f0-9]{64}$/i.test(key)||key===env.NEXORAID_BOT_API_KEY)return err('Integrasi tiket belum dikonfigurasi.',503);
 const actual=await hash(r.headers.get('authorization')||''),expected=await hash('Bearer '+key);
 let diff=0;for(let i=0;i<expected.length;i++)diff|=actual.charCodeAt(i)^expected.charCodeAt(i);
 if(diff!==0)return err('Bot tidak terotorisasi.',401);
 if(r.headers.get('x-discord-guild-id')!=='1487728359482851348'||r.headers.has('x-discord-user-id'))return err('Identitas mesin tidak valid.',403);
 return ticketQueue({db:env.DB,r,m,readBody:body,maintenance:env.MAINTENANCE_MODE==='true',owner:env.OWNER_DISCORD_ID,exclusive:exclusiveDispatch(env),autoInvoice:autoInvoiceEnabled(env),paymentFirst:directCheckoutEnabled(env),maxTickets:env.WORKER_MAX_ACTIVE_TICKETS,verifyWorker:async id=>{const check=await guildMembership(env,id,env.DISCORD_MEMBERSHIP_FETCH||fetch);return !explicitOwner(id,env)&&check.status===200&&discordWorkerRole(check);}});
 }
 const bot=p.startsWith('/api/bot/');
 let botOwnerOrderAction=false;
 let botPaymentProof=false;
 let botUser=null;
 if(bot){
  if(!/^[a-f0-9]{64}$/i.test(env.NEXORAID_BOT_API_KEY||''))return err('Integrasi bot belum aktif.',503);
  const token=r.headers.get('authorization')||'';
  // Compare fixed-length digests without early exit.
  const actual=await hash(token),expected=await hash('Bearer '+env.NEXORAID_BOT_API_KEY);
  let diff=0;for(let i=0;i<expected.length;i++)diff|=actual.charCodeAt(i)^expected.charCodeAt(i);
  if(diff!==0)return err('Bot tidak terotorisasi.',401);
  const actor=r.headers.get('x-discord-user-id'),guild=r.headers.get('x-discord-guild-id');
  if(!validId(actor)||guild!=='1487728359482851348')return err('Identitas bot tidak valid.',403);
  if(m==='GET'&&p==='/api/bot/health'&&url.searchParams.get('membership')==='1'){
   // Fixed owner-only diagnostic: never accept an arbitrary target or return roles/IDs.
   if(!validId(env.OWNER_DISCORD_ID)||actor!==env.OWNER_DISCORD_ID)return err('Akses owner diperlukan.',403);
   const check=await guildMembership(env,actor,env.DISCORD_MEMBERSHIP_FETCH||fetch);
   return json({ok:check.status===200,reason:check.reason,upstream_status:check.upstreamStatus},check.status===200?200:503);
  }
  if(m==='GET'&&(p==='/api/bot/health'||p==='/api/bot/orders'&&url.searchParams.get('probe')==='1'))return json({ok:true});
  p=p.replace('/api/bot/','/api/');
  botPaymentProof=m==='POST'&&/^\/api\/collaboration\/orders\/[a-f0-9-]{36}\/attachment\/payment$/.test(p);
  botOwnerOrderAction=m==='POST'&&(/^\/api\/orders\/[a-f0-9-]{36}\/(payment|handoff)$/.test(p)||/^\/api\/workspace\/orders\/[a-f0-9-]{36}\/reject-receipt$/.test(p));
  if(!((p==='/api/workspace/presence'&&['GET','POST'].includes(m))||(m==='GET'&&p==='/api/workspace/payouts')||(p==='/api/orders'&&['GET','POST'].includes(m))||(m==='GET'&&/^\/api\/orders\/[a-f0-9-]{36}\/finance$/.test(p))||(m==='POST'&&/^\/api\/orders\/[a-f0-9-]{36}\/(claim|status|evidence|done)$/.test(p))||botOwnerOrderAction||botPaymentProof||(['GET','POST'].includes(m)&&/^\/api\/orders\/[a-f0-9-]{36}\/ticket$/.test(p))))return err('Endpoint bot tidak diizinkan.',404);
  // In maintenance, authenticated bot mutations must stop before any actor provisioning.
  // Existing actors can still read orders; unknown actors cannot create a row via GET.
  if(env.MAINTENANCE_MODE==='true'&&!['GET','HEAD'].includes(m)){const response=err('Sistem sedang dalam pemeliharaan. Tidak ada perubahan yang disimpan.',503);response.headers.set('x-nexo-maintenance-fence','1');return response;}
  // Finance status is strictly read-only: even an unknown actor must not create a user.
  const financeRead=m==='GET'&&(p==='/api/workspace/payouts'||/^\/api\/orders\/[a-f0-9-]{36}\/finance$/.test(p));
  if(env.MAINTENANCE_MODE!=='true'&&!financeRead)await env.DB.prepare("INSERT INTO users(id,display_name,created_at) SELECT ?,?,? WHERE NOT EXISTS(SELECT 1 FROM account_suspensions WHERE user_id=?) ON CONFLICT(id) DO NOTHING").bind(actor,'Discord '+actor,now(),actor).run();
  const readActor=()=>env.DB.prepare('SELECT u.id,u.display_name,u.role AS base_role,'+teamRoleSql+',EXISTS(SELECT 1 FROM account_suspensions a WHERE a.user_id=u.id) AS suspended FROM users u WHERE u.id=?').bind(actor).first();
  const u=await readActor();
  if(u?.suspended)return err('Akun ditangguhkan.',403);
  if(u){
   const capabilities=await resolveActorRole(u,env);
   // One live membership lookup per request, with a fresh D1 grant check.
   // Never cache Discord authority between requests.
   const current=await readActor();
   if(!current||current.suspended||current.role!==u.role||current.base_role!==u.base_role)return err('Akses aktor berubah. Coba lagi.',403);
   botUser={id:current.id,display_name:current.display_name,...capabilities};
  }
 }else if(m!=='GET'&&r.headers.get('origin')!==env.PUBLIC_ORIGIN)return err('Origin tidak diizinkan.',403);
 if(p==='/api/auth/uat'&&m==='POST'){
  // This account is intentionally unavailable outside the maintenance window.
  if(env.MAINTENANCE_MODE!=='true')return err('Akun UAT tidak tersedia.',404);
  if(!uatAuthConfigured(env)||!env.DB)return err('Login Superadmin UAT belum dikonfigurasi.',503);
  const accountId=env.NEXORAID_UAT_SUPERADMIN_ID;
  try{await env.DB.prepare("INSERT INTO users(id,display_name,role,created_at) VALUES(?,?,?,?) ON CONFLICT(id) DO NOTHING").bind(accountId,'NEXORAID UAT Superadmin','customer',now()).run();}catch{return err('Login Superadmin UAT belum tersedia.',503);}
  let allowed=false;try{allowed=await uatLoginRateLimit(env.DB,accountId);}catch{return err('Login Superadmin UAT belum tersedia.',503);}
  if(!allowed){const response=err('Terlalu banyak percobaan login UAT. Coba lagi sebentar.',429);response.headers.set('retry-after','60');return response;}
  const credentials=await body(r,{maxBytes:2048});
  if(!credentials||Object.keys(credentials).some(k=>!['username','password'].includes(k))||typeof credentials.username!=='string'||typeof credentials.password!=='string')return err('Kredensial UAT tidak valid.',400);
  const valid=credentials.username===env.NEXORAID_UAT_USERNAME&&await verifyUatPassword(credentials.password,env.NEXORAID_UAT_PASSWORD_HASH);
  if(!valid)return err('Kredensial UAT tidak valid.',401);
  if(await env.DB.prepare('SELECT 1 AS suspended FROM account_suspensions WHERE user_id=?').bind(accountId).first())return err('Akun UAT ditangguhkan.',403);
  const token='uat.'+random(),sessionHash=await hash(token),t=now(),age=4*60*60;
  try{await env.DB.batch([
   env.DB.prepare("INSERT INTO users(id,display_name,role,created_at) VALUES(?,?,?,?) ON CONFLICT(id) DO UPDATE SET display_name=excluded.display_name,role='customer'").bind(accountId,'NEXORAID UAT Superadmin','customer',t),
   env.DB.prepare('DELETE FROM sessions WHERE user_id=?').bind(accountId),
   env.DB.prepare('INSERT INTO sessions(token_hash,user_id,expires_at) VALUES(?,?,?)').bind(sessionHash,accountId,t+age),
   env.DB.prepare('INSERT INTO session_metadata VALUES(?,?,?,?)').bind(sessionHash,crypto.randomUUID(),'UAT Superadmin',t),
   env.DB.prepare('INSERT INTO audit_events(actor_id,action,target_id,created_at) VALUES(?,?,?,?)').bind(accountId,'uat:login',accountId,t)
  ]);}catch{return err('Sesi Superadmin UAT gagal dibuat.',503);}
  const response=json({ok:true,role:'superadmin',uat:true});response.headers.append('set-cookie',cookie('nexo_session',token,age));return response;
 }
 // OAuth GET endpoints also mutate sessions and roles. Block new login and
 // callback during maintenance; existing authenticated read sessions remain usable.
 if(env.MAINTENANCE_MODE==='true'&&m==='GET'&&(p==='/api/auth/login'||p==='/api/auth/callback')){
  const response=(r.headers.get('accept')||'').includes('text/html')?redirect('/login.html'):err('Sistem sedang dalam pemeliharaan. Login baru sementara dinonaktifkan.',503);
  for(const name of oauthCookies(r))response.headers.append('set-cookie',cookie(name,'',0));
  return response;
 }
 if(p==='/api/auth/login'&&m==='GET'){
  if(!oauthReady(env))return err('Login belum dikonfigurasi.',503);
  if(flowNames(r).length>=4){const response=err('Masih ada percobaan login aktif. Selesaikan salah satu atau coba lagi setelah 10 menit.',429);response.headers.set('retry-after','600');return response;}
  const state=random(),verifier=pkceVerifier(),challenge=await pkceChallenge(verifier);const q=new URLSearchParams({client_id:env.DISCORD_CLIENT_ID.trim(),response_type:'code',redirect_uri:env.PUBLIC_ORIGIN+'/api/auth/callback',scope:'identify guilds.members.read',state,prompt:'consent',code_challenge:challenge,code_challenge_method:'S256'});
  return redirect('https://discord.com/oauth2/authorize?'+q,[cookie(flowCookie(state),verifier,600)]);
 }
 if(p==='/api/auth/callback'&&m==='GET'){
  if(!oauthReady(env))return err('Login belum dikonfigurasi.',503);
  const code=url.searchParams.get('code'),state=url.searchParams.get('state');
  if(!validOAuthState(state)||url.searchParams.getAll('state').length!==1)return loginFailure('invalid_state');
  const scoped=flowCookie(state),scopedValue=getCookie(r,scoped),legacy=state===getCookie(r,'nexo_state');
  const names=scopedValue?[scoped]:legacy?legacyOAuthCookies:[scoped];
  const fail=reason=>loginFailure(reason,names);
  const verifier=scopedValue||(legacy?getCookie(r,'nexo_pkce'):'');
  if(!validVerifier(verifier))return fail('invalid_state');
  if(url.searchParams.getAll('code').length>1||url.searchParams.getAll('error').length>1||code&&url.searchParams.has('error'))return fail('invalid_grant');
  if(url.searchParams.get('error')==='access_denied')return fail('access_denied');
  if(!code||code.length>2048)return fail('invalid_grant');
  const result=await discordIdentity(env,code,env.DISCORD_OAUTH_FETCH||fetch,undefined,verifier,true);
  if(result.error)return fail(result.error);
  const user=result.user;
  if(await env.DB.prepare('SELECT 1 AS suspended FROM account_suspensions WHERE user_id=?').bind(user.id).first())return fail('account_suspended');
  const t=now();
  const isOwner=roleFor({...user,role:'customer'},env,result.membership)==='owner';
  const displayName=String(user.global_name||user.username||'Pelanggan').slice(0,100);
  // Discord's exact PENJOKI role can authorize a worker; management/seller
  // still require existing owner-approved D1 grants. Never infer owner.
  const workerVerified=!isOwner&&discordWorkerRole(result.membership);
  if(!isOwner&&result.membership?.status!==200){
   const previous=await env.DB.prepare('SELECT '+teamRoleSql+' FROM users u WHERE u.id=?').bind(user.id).first();
   // Existing privileged grants must not become accessible on unverifiable membership.
   // A confirmed departure retains the existing worker downgrade transaction.
   if(previous&&roleFor({...previous,id:user.id},env)!=='customer'&&!(previous.role==='worker'&&result.membership?.reason==='NOT_MEMBER'))return fail('membership_unavailable');
  }
  // Long-lived worker cookies require both OAuth and the live bot lookup.
  // The hashed p1 token remains valid across browser restarts, but every
  // authenticated request must freshly verify staff permissions.
  const persistent=workerVerified&&discordWorkerRole(await guildMembership(env,user.id,env.DISCORD_MEMBERSHIP_FETCH||fetch));
  const s=(persistent?'p1.':'')+random(),sessionHash=await hash(s);
  const age=workerVerified&&!persistent?900:7*DAY;
  const sync=isOwner?[]:workerRoleSyncStatements(env.DB,user.id,workerVerified,t,persistent);
  const previousToken=getCookie(r,'nexo_session');
  try{await env.DB.batch([
   env.DB.prepare('INSERT INTO users(id,display_name,created_at) VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET display_name=excluded.display_name').bind(user.id,displayName,t),
   ...sync,
   ...(validSessionToken(previousToken)?[env.DB.prepare('DELETE FROM sessions WHERE token_hash=?').bind(await hash(previousToken))]:[]),
   env.DB.prepare('DELETE FROM sessions WHERE token_hash IN (SELECT token_hash FROM sessions WHERE expires_at<=? ORDER BY token_hash LIMIT 200)').bind(t),
   env.DB.prepare('INSERT INTO sessions(token_hash,user_id,expires_at) VALUES(?,?,?)').bind(sessionHash,user.id,t+age),
   env.DB.prepare('INSERT INTO session_metadata VALUES(?,?,?,?)').bind(sessionHash,crypto.randomUUID(),(persistent?'Persisten: ':'')+deviceLabel(r.headers.get('user-agent')||''),t)
  ]);}catch(e){
   if(String(e?.message).includes('account_suspended'))return fail('account_suspended');
   if(!isOwner&&String(e?.message).includes('worker_has_active_orders')){
    await env.DB.prepare('DELETE FROM sessions WHERE user_id=?').bind(user.id).run();
    return fail('worker_role_review');
   }
   throw e;
  }
  return redirect('/',[...names.map(n=>cookie(n,'',0)),cookie('nexo_session',s,age)]);
 }
 const maintenanceMutation=env.MAINTENANCE_MODE==='true'&&!['GET','HEAD'].includes(m)&&!['/api/auth/logout','/api/auth/logout-all'].includes(p);
 const maintenanceFence=()=>{const response=err('Sistem sedang dalam pemeliharaan. Tidak ada perubahan yang disimpan.',503);response.headers.set('x-nexo-maintenance-fence','1');return response;};
 // Preserve the pre-auth fail-closed boundary. Only a valid session token is
 // allowed to reach the session lookup that can identify Superadmin UAT.
 if(maintenanceMutation&&!bot&&!validUatSessionToken(getCookie(r,'nexo_session')))return maintenanceFence();
 // Logout remains possible after expiration or revocation, with the origin check above.
 if(!bot&&p==='/api/auth/logout'&&m==='POST'){
  const token=getCookie(r,'nexo_session');
  if(validSessionToken(token))await env.DB.prepare('DELETE FROM sessions WHERE token_hash=?').bind(await hash(token)).run();
  const response=json({ok:true});
  for(const name of ['nexo_session',...oauthCookies(r)])response.headers.append('set-cookie',cookie(name,'',0));
  return response;
 }
 const user=bot?botUser:await session(r,env);
 // The internal Superadmin is the only authenticated actor allowed to run
 // mutation/UAT flows during maintenance. Everyone else remains fail-closed.
 if(maintenanceMutation&&!user?.is_uat_superadmin)return maintenanceFence();
 if(!user)return err('Silakan masuk melalui Discord.',401);
 if(botOwnerOrderAction&&user.role!=='owner')return err('Khusus Owner.',403);
 if(p==='/api/auth/refresh'&&m==='POST'&&!bot){
  if(!user.worker_access)return err('Sesi ini tidak memerlukan perpanjangan Penjoki.',403);
  const token=getCookie(r,'nexo_session');
  const renewal=await renewWorkerSession(env.DB,await hash(token),user.id,async()=>discordWorkerRole(await guildMembership(env,user.id,env.DISCORD_MEMBERSHIP_FETCH||fetch)),undefined,user.role==='management');
  if(renewal.status!==200)return err(renewal.status===401?'Sesi sudah berakhir. Masuk kembali.':'Role Penjoki belum dapat diverifikasi.',renewal.status);
  const response=json({ok:true,expires_at:renewal.expires_at,renewed:renewal.renewed});
  if(renewal.renewed)response.headers.append('set-cookie',cookie('nexo_session',token,Math.max(0,renewal.expires_at-now())));
  return response;
 }
 if(p==='/api/me/discord-membership'&&m==='GET'&&!bot){
  const check=await guildMembership(env,user.id,env.DISCORD_MEMBERSHIP_FETCH||fetch);
  return json({membership:check.status===200?'joined':check.reason==='NOT_MEMBER'?'not_joined':'unavailable'});
 }
 if(p==='/api/me'&&m==='GET'){const sellerAccess=user.role==='management'&&sellerProgramEnabled(env)?Boolean(await sellerProgramStatus(env.DB,user,env,id=>guildMembership(env,id,env.DISCORD_MEMBERSHIP_FETCH||fetch))):false;const earned=user.role==='owner'||user.worker_access?null:await env.DB.prepare('SELECT order_id FROM all_order_settlements WHERE worker_id=? LIMIT 1').bind(user.id).first();const sellerHistory=sellerAttributionEnabled(env)&&await sellerAttributionReady(env.DB)&&await sellerHistoryAccess(env.DB,user);return json({user:{...user,seller_history_access:sellerHistory,seller_access:sellerAccess,finance_access:user.role==='owner'||user.worker_access||Boolean(earned),...(sellerProgramEnabled(env)?{seller_program_enabled:true}:{}),...(sellerAttributionEnabled(env)?{seller_attribution_enabled:true}:{}),...(sellerCommissionReviewEnabled(env)?{seller_commission_review_enabled:true}:{}),...(sellerLedgerEnabled(env)?{seller_ledger_enabled:true}:{}),...(sellerTransferEnabled(env)?{seller_transfer_simulation_enabled:true}:{}),...(sellerManualPayoutEnabled(env)?{seller_manual_payout_enabled:true}:{})}});}
 if(p==='/api/auth/logout-all'&&m==='POST'&&!bot){await env.DB.prepare('DELETE FROM sessions WHERE user_id=?').bind(user.id).run();const response=json({ok:true});for(const name of ['nexo_session',...oauthCookies(r)])response.headers.append('set-cookie',cookie(name,'',0));return response;}
 if(m==='POST'&&!(p==='/api/team/role'&&user.role!=='owner')&&!await rateLimit(env.DB,user.id))return err('Terlalu banyak permintaan.',429);
 if(!bot&&p==='/api/team/seller-financial-reconciliation')return sellerReconciliation({p,m,url,user,env});
 if(!bot&&(p==='/api/seller/payout-receipts'||p==='/api/team/seller-payout-receipts'))return sellerManualPayout({p,m,url,user,env,readBody:body,r});
 if(!bot&&(p==='/api/seller/transfer-simulation'||p==='/api/team/seller-transfer-simulation'))return sellerTransfer({p,m,url,user,env,readBody:body,r});
 if(!bot&&(p==='/api/seller/ledger'||p==='/api/team/seller-ledger'))return sellerLedger({p,m,url,user,env,readBody:body,r});
 if(!bot&&(p==='/api/seller/commission-review'||p==='/api/team/seller-commission-review'))return sellerCommissionReview({p,m,url,user,env,readBody:body,r});
 if(!bot&&(p==='/api/seller/attributions'||p==='/api/team/seller-attributions'))return sellerAttributions({p,m,url,user,env,readBody:body,r});
 if(!bot&&(p==='/api/seller/program'||p==='/api/team/seller-program'))return sellerProgram({p,m,url,user,env,readBody:body,r});
 if(!bot&&p.startsWith('/api/customer/')){const extra=await customer({p,m,user,env,r,readBody:body,sessionHash:await hash(getCookie(r,'nexo_session'))});if(extra)return extra;}
 if(!bot&&p.startsWith('/api/business/')){const notification=p==='/api/business/notifications'||p==='/api/business/notifications/read';const actor=notification&&user.role==='management'&&sellerProgramEnabled(env)?{...user,seller_access:Boolean(await sellerProgramStatus(env.DB,user,env,id=>guildMembership(env,id,env.DISCORD_MEMBERSHIP_FETCH||fetch)))}:user;const extra=await business({p,m,url,user:actor,env,readBody:p==='/api/business/products'&&user.role==='owner'?req=>body(req,{maxBytes:16384}):body,r});if(extra)return extra;}
 const done=p.match(/^\/api\/orders\/([a-f0-9-]{36})\/done$/);
 if(done&&m==='POST'){if(!bot)return err('Gunakan order done di tiket Discord.',403);const result=await completeTicketOrder(env.DB,user,done[1],await body(r),env.OWNER_DISCORD_ID,now());return json(result.body,result.status);}
 if(p==='/api/orders'&&m==='GET')return listOrders(env.DB,user,url,exclusiveDispatch(env));
 if(p==='/api/orders'&&m==='POST'){
  const b=await body(r);
  if(!b||Object.keys(b).some(k=>!['service_id','quantity','request_id','expected_prices','recovery_only'].includes(k)))return err('Layanan, jumlah atau ID permintaan tidak valid.',400);
  return createCheckout({env,user,items:[{service_id:b.service_id,quantity:b.quantity}],key:b.request_id,single:true,expectedPrices:b.expected_prices,recoveryOnly:b.recovery_only===undefined?false:b.recovery_only});
 }
 const match=p.match(/^\/api\/orders\/([a-f0-9-]{36})\/(claim|status)$/);
 if(match&&m==='POST'){
  const [_,id,action]=match;const t=now();
  if(action==='claim'){
   if(!user.worker_access)return err('Akses penjoki diperlukan.',403);
   if(exclusiveDispatch(env)||await manualClaimBlocked(env.DB,id,env))return err('Order website dibagikan otomatis. Konfirmasi ON untuk menerima order.',409);
   const results=await env.DB.batch([env.DB.prepare("UPDATE orders SET status='claimed',assigned_to=?,updated_at=? WHERE id=? AND status='requested' AND assigned_to IS NULL AND "+legacyWorkerEligibleSQL('orders',env.WORKER_MAX_ACTIVE_TICKETS)).bind(user.id,t,id,user.id,t,t-PRESENCE_TTL),env.DB.prepare("INSERT INTO audit_events(actor_id,action,target_id,created_at) SELECT ?,'claim',?,? WHERE changes()=1").bind(user.id,id,t)]);
   return results[0].meta.changes?json({ok:true}):err('Order tidak tersedia.',409);
  }
  if(user.role==='worker'&&exclusiveDispatch(env))return err('Penjoki bekerja melalui tiket Discord.',403);
  const b=await body(r);const order=await env.DB.prepare('SELECT o.status,o.assigned_to,'+directMarker+' AS direct_checkout,f.state AS payment_state,w.worker_id AS evidence_worker,EXISTS(SELECT 1 FROM payment_claims c WHERE c.order_id=o.id) AS payment_claimed,COALESCE((SELECT received FROM order_payment_totals WHERE order_id=o.id),0) AS received_amount FROM orders o LEFT JOIN order_finance f ON f.order_id=o.id LEFT JOIN order_work w ON w.order_id=o.id WHERE o.id=?').bind(id).first();
  if(!order||!b||!mayTransition(user.role,order.assigned_to,user.id,order.status,b.status))return err('Perubahan status tidak diizinkan.',403);
  if(b.status!=='cancelled'&&(order.direct_checkout===1||directCheckoutEnabled(env)&&await env.DB.prepare('SELECT order_id FROM web_ticket_outbox WHERE order_id=?').bind(id).first()))return err('Progres order dibahas di tiket; penyelesaian hanya melalui Delete Ticket terverifikasi.',409);
  if(b.status==='completed'&&await env.DB.prepare("SELECT 1 FROM order_finance f WHERE f.order_id=? AND f.kind='seller' AND NOT EXISTS(SELECT 1 FROM seller_order_fees WHERE order_id=f.order_id)").bind(id).first())return err('Owner harus menetapkan fee Join Seller terlebih dahulu.',409);
  if(['processing','completed'].includes(b.status)&&order.payment_state!=='paid')return err('Pembayaran belum diverifikasi owner.',409);
  if(b.status==='completed'&&(!order.assigned_to||order.evidence_worker!==order.assigned_to))return err('Bukti pengerjaan belum dikirim penjoki.',409);
  if(b.status==='cancelled'&&order.payment_state==='paid')return err('Order sudah dibayar. Memerlukan proses refund manual.',409);
  if(b.status==='cancelled'&&order.received_amount>0)return err('Dana sudah diterima. Refund diperlukan.',409);
  if(b.status==='cancelled'&&order.payment_claimed)return err('Laporan pembayaran sedang menunggu pemeriksaan owner.',409);
  const results=await env.DB.batch([env.DB.prepare(ORDER_TRANSITION_SQL).bind(b.status,t,id,order.status,order.assigned_to,b.status,b.status,b.status,user.role,user.id,user.role,user.id,b.status,user.role,user.id,b.status,user.id),env.DB.prepare("INSERT INTO audit_events(actor_id,action,target_id,created_at) SELECT ?,?,?,? WHERE changes()=1").bind(user.id,'status:'+order.status+'->'+b.status,id,t)]);
  return results[0].meta.changes?json({ok:true}):err('Status sudah berubah.',409);
 }
 if(p.endsWith('/ticket')){const linked=await ticketLinks({p,m,user,env,bot,r,readBody:body});if(linked)return linked;}
 if((!bot||botPaymentProof)&&p.startsWith('/api/collaboration/')){const extra=await collaboration({p,m,url,user,env,r,readBody:body});if(extra)return extra;}
 if(!bot&&p==='/api/workspace/cash-ledger')return cashLedger({p,m,user,env,r,readBody:body});
 if(bot&&p==='/api/workspace/payouts'&&!user.worker_access)return err('Khusus penjoki.',403);
 if((!bot||botOwnerOrderAction||p==='/api/workspace/presence'||p==='/api/workspace/payouts'&&m==='GET')&&p.startsWith('/api/workspace/')){const extra=await workspace({p,m,url,user,env,readBody:body,r});if(extra)return extra;}
 if(!bot||botOwnerOrderAction||p.endsWith('/evidence')||p.endsWith('/finance')){const extra=await operations({p,m,url,user,env,readBody:body,r});if(extra)return extra;}
 if(p==='/api/security/retention-review'&&m==='GET'&&!bot){
  if(user.role!=='owner')return err('Akses owner diperlukan.',403);
  return json(await retentionReview(env.DB));
 }
 if(p==='/api/team/membership'&&m==='GET'&&!bot){
  if(user.role!=='owner')return err('Khusus Owner.',403);const id=url.searchParams.get('user_id');if(!validId(id))return err('ID anggota tidak valid.',400);
  const target=await env.DB.prepare('SELECT u.id,u.role AS base_role,'+teamRoleSql+' FROM users u WHERE u.id=?').bind(id).first();if(!target)return err('Anggota belum terdaftar.',404);
  const membership=await guildMembership(env,id,env.DISCORD_MEMBERSHIP_FETCH||fetch);const effective=membership.status===200?roleFor(target,env,membership):'unverified';
  return json({membership:membership.reason,effective_role:effective,worker_eligible:actorCapabilities(target,env,membership).worker_access,worker_ref:(await hash(id)).slice(0,12),dual_role:membership.status===200&&membership.roles.includes(DISCORD_STAFF_ROLES.worker)&&membership.roles.includes(DISCORD_STAFF_ROLES.management)});
 }
 if(p==='/api/team'&&m==='GET'){
  if(user.role!=='owner')return err('Akses owner diperlukan.',403);
  const after=url.searchParams.get('after')||'';
  if(after&&!validId(after))return err('Cursor tidak valid.',400);
  const earnedSource=await refundPolicyReady(env.DB)?'commission_eligible_settlements':'all_order_settlements';
  const rows=(await env.DB.prepare('SELECT u.id,u.display_name,u.role AS base_role,'+teamRoleSql+',EXISTS(SELECT 1 FROM account_suspensions a WHERE a.user_id=u.id) AS suspended,'+workerCapacitySQL('u',env.WORKER_MAX_ACTIVE_TICKETS)+' AS capacity,EXISTS(SELECT 1 FROM worker_presence p WHERE p.worker_id=u.id AND p.available=1 AND p.updated_at<=? AND (p.updated_at>? OR '+persistentPresenceSQL('p')+')) AS attendance_on,(SELECT COUNT(DISTINCT customer_id) FROM orders o WHERE o.assigned_to=u.id AND o.status IN (\'claimed\',\'confirmed\',\'processing\')) AS active_tickets,(SELECT COALESCE(SUM(worker_share),0) FROM '+earnedSource+' s WHERE s.worker_id=u.id) AS worker_earned FROM users u WHERE u.id>? ORDER BY u.id LIMIT 101').bind(now(),now()-PRESENCE_TTL,after).all()).results;
  const page=await Promise.all(rows.slice(0,100).map(async u=>({...u,role:u.id===user.id?user.role:roleFor(u,env),worker_ref:(await hash(u.id)).slice(0,12)})));
  return json({members:page,next:rows.length>100?page.at(-1).id:null});
 }
 if(p==='/api/team/capacity'&&m==='POST'){
  if(user.role!=='owner')return err('Akses owner diperlukan.',403);
  const b=await body(r);
  if(!b||Object.keys(b).some(k=>!['user_id','capacity'].includes(k))||!validId(b.user_id)||!Number.isInteger(b.capacity)||b.capacity<1||b.capacity>5)return err('Kapasitas tiket harus 1–5.',400);
  const protectedOwner=await ownerTarget(b.user_id,env);if(protectedOwner===null)return err('Role Discord target belum terverifikasi.',503);if(protectedOwner)return err('Target Owner tidak dapat diatur.',400);
  const target=await env.DB.prepare("SELECT u.id,"+workerCapacitySQL('u',env.WORKER_MAX_ACTIVE_TICKETS)+" AS capacity FROM users u WHERE u.id=? AND u.role='worker' AND NOT EXISTS(SELECT 1 FROM account_suspensions s WHERE s.user_id=u.id)").bind(b.user_id).first();
  if(!target)return err('Penjoki aktif tidak ditemukan.',404);
  const result=await env.DB.prepare("INSERT INTO audit_events(actor_id,action,target_id,created_at) SELECT ?,?,u.id,? FROM users u WHERE u.id=? AND u.role='worker' AND NOT EXISTS(SELECT 1 FROM account_suspensions s WHERE s.user_id=u.id) AND "+workerCapacitySQL('u',env.WORKER_MAX_ACTIVE_TICKETS)+"<>?").bind(user.id,'worker:capacity:'+b.capacity,now(),b.user_id,b.capacity).run();
  if(!result.meta.changes){const current=await env.DB.prepare("SELECT "+workerCapacitySQL('u',env.WORKER_MAX_ACTIVE_TICKETS)+" AS capacity FROM users u WHERE u.id=? AND u.role='worker' AND NOT EXISTS(SELECT 1 FROM account_suspensions s WHERE s.user_id=u.id)").bind(b.user_id).first();if(current?.capacity!==b.capacity)return err('Kapasitas atau role telah berubah.',409);}
  return json({ok:true,changed:Boolean(result.meta.changes),capacity:b.capacity});
 }
 if(p==='/api/team/suspension'&&m==='POST'){
  if(user.role!=='owner')return err('Akses owner diperlukan.',403);
  const b=await body(r);
  if(!b||Object.keys(b).some(k=>!['user_id','suspended'].includes(k))||!validId(b.user_id)||typeof b.suspended!=='boolean')return err('Target tidak valid.',400);
  const protectedOwner=await ownerTarget(b.user_id,env);if(protectedOwner===null)return err('Role Discord target belum terverifikasi.',503);if(protectedOwner)return err('Target Owner tidak dapat ditangguhkan.',400);
  if(!await env.DB.prepare('SELECT id FROM users WHERE id=?').bind(b.user_id).first())return err('Pengguna belum terdaftar.',404);
  const t=now();
  const change=b.suspended
   ?env.DB.prepare('INSERT INTO account_suspensions(user_id,suspended_by,suspended_at) VALUES(?,?,?) ON CONFLICT(user_id) DO NOTHING').bind(b.user_id,user.id,t)
   :env.DB.prepare('DELETE FROM account_suspensions WHERE user_id=?').bind(b.user_id);
  const result=await env.DB.batch([change,env.DB.prepare("INSERT INTO audit_events(actor_id,action,target_id,created_at) SELECT ?,?,?,? WHERE changes()=1").bind(user.id,b.suspended?'account:active->suspended':'account:suspended->active',b.user_id,t)]);
  return json({ok:true,changed:Boolean(result[0].meta.changes),suspended:b.suspended});
 }
 if(!bot&&p==='/api/team/seller-review/approve'&&m==='POST'){
  if(user.role!=='owner')return err('Khusus Owner.',403);
  const b=await body(r);
  if(!b||Object.keys(b).some(k=>!['user_id','order_id','confirmed'].includes(k))||!validId(b.user_id)||typeof b.order_id!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(b.order_id)||b.confirmed!==true||explicitOwner(b.user_id,env))return err('Pendaftaran atau konfirmasi tidak valid.',400);
  const membership=await guildMembership(env,b.user_id,env.DISCORD_MEMBERSHIP_FETCH||fetch);
  if(membership.status!==200)return err('Role Discord target belum terverifikasi.',membership.status===503?503:409);
  if(discordOwnerRole(membership)||membership.roles.includes(DISCORD_STAFF_ROLES.worker)||membership.roles.includes(DISCORD_STAFF_ROLES.management)||!membership.roles.includes(DISCORD_STAFF_ROLES.seller))return err('Pastikan target memiliki role Seller Discord yang benar dan bukan staff lain.',409);
  return await approveSellerEnrollment(env.DB,user,b.user_id,b.order_id,now())?json({ok:true}):err('Pendaftaran terbaru belum memenuhi syarat atau sudah berubah.',409);
 }
 if(p==='/api/team/role'&&m==='POST'){
  if(user.role!=='owner')return err('Akses owner diperlukan.',403);
  const b=await body(r);if(!b||!validId(b.user_id)||!['customer','worker','seller','management','management_worker'].includes(b.role))return err('Peran atau pengguna tidak valid.',400);
  const protectedOwner=await ownerTarget(b.user_id,env);if(protectedOwner===null)return err('Role Discord target belum terverifikasi.',503);if(protectedOwner)return err('Role Owner dikelola melalui Discord.',400);
  const target=await env.DB.prepare('SELECT id FROM users WHERE id=?').bind(b.user_id).first();
  if(!target)return err('Pengguna belum terdaftar.',404);
  if(b.role==='management_worker'){
   const member=await guildMembership(env,b.user_id,env.DISCORD_MEMBERSHIP_FETCH||fetch);
   if(member.status!==200||!discordWorkerRole(member)||!member.roles.includes(DISCORD_STAFF_ROLES.management))return err('Kedua role Discord harus terverifikasi.',member.status===503?503:403);
   const t=now();const before="u.role||':'||CASE WHEN EXISTS(SELECT 1 FROM management_grants g WHERE g.user_id=u.id) THEN 'management' ELSE '' END";
   try{await env.DB.batch([
    env.DB.prepare("INSERT INTO audit_events(actor_id,action,target_id,created_at) SELECT ?,'role:'||("+before+")||'->management_worker',u.id,? FROM users u WHERE u.id=? AND u.role IN ('customer','worker') AND ("+before+")<>'worker:management' AND NOT EXISTS(SELECT 1 FROM account_suspensions a WHERE a.user_id=u.id)").bind(user.id,t,b.user_id),
    env.DB.prepare("DELETE FROM sessions WHERE user_id=? AND changes()=1").bind(b.user_id),
    env.DB.prepare("INSERT INTO management_grants(user_id,granted_at) SELECT u.id,? FROM users u WHERE u.id=? AND u.role IN ('customer','worker') AND NOT EXISTS(SELECT 1 FROM account_suspensions a WHERE a.user_id=u.id) AND NOT EXISTS(SELECT 1 FROM management_grants g WHERE g.user_id=u.id)").bind(t,b.user_id),
    env.DB.prepare("UPDATE users SET role='worker' WHERE id=? AND role IN ('customer','worker') AND EXISTS(SELECT 1 FROM management_grants g WHERE g.user_id=users.id) AND NOT EXISTS(SELECT 1 FROM account_suspensions a WHERE a.user_id=users.id)").bind(b.user_id)
   ]);}catch(e){if(String(e.message).includes('worker_has_active_orders'))return err('Grant Management baru masih dibatasi skema saat ada order aktif.',409);throw e;}
   const actual=await env.DB.prepare("SELECT 1 AS ok FROM users u JOIN management_grants g ON g.user_id=u.id WHERE u.id=? AND u.role='worker' AND NOT EXISTS(SELECT 1 FROM account_suspensions a WHERE a.user_id=u.id)").bind(b.user_id).first();return actual?json({ok:true}):err('Akun tidak memenuhi syarat; role Seller atau akun ditangguhkan tidak diubah.',409);
  }
  if(b.role!=='worker'&&await env.DB.prepare("SELECT id FROM orders WHERE assigned_to=? AND status IN ('claimed','confirmed','processing') LIMIT 1").bind(b.user_id).first())return err('Selesaikan atau alihkan pekerjaan aktif sebelum mencabut role penjoki.',409);
  const grant=b.role==='management'?env.DB.prepare('INSERT INTO management_grants(user_id,granted_at) VALUES(?,?) ON CONFLICT(user_id) DO UPDATE SET granted_at=excluded.granted_at').bind(b.user_id,now()):env.DB.prepare('DELETE FROM management_grants WHERE user_id=?').bind(b.user_id);
  try{await env.DB.batch([
   // Record the actual effective role before mutation, not a stale pre-read.
   env.DB.prepare("INSERT INTO audit_events(actor_id,action,target_id,created_at) SELECT ?,'role:'||("+teamRoleSql.replace(' AS role','')+")||'->'||?,u.id,? FROM users u WHERE u.id=? AND ("+teamRoleSql.replace(' AS role','')+")<>?").bind(user.id,b.role,now(),b.user_id,b.role),
   env.DB.prepare("DELETE FROM sessions WHERE user_id=? AND EXISTS(SELECT 1 FROM users u WHERE u.id=? AND ("+teamRoleSql.replace(' AS role','')+")<>?)").bind(b.user_id,b.user_id,b.role),
   env.DB.prepare('UPDATE users SET role=? WHERE id=?').bind(b.role==='management'?'customer':b.role,b.user_id),grant
  ]);}catch(e){if(String(e.message).includes('worker_has_active_orders'))return err('Penjoki masih memiliki order aktif.',409);throw e;}
  return json({ok:true});
 }
 return err('Endpoint tidak ditemukan.',404);
}
// frame-ancestors is enforced only in an HTTP CSP, not in a meta tag.
export function documentPolicy(path){
 const portal=['/portal.html','/portal-offline.html'].includes(path);
 const common="default-src 'self'; script-src 'self'; script-src-attr 'none'; object-src 'none'; frame-ancestors 'none'; frame-src 'none'; form-action 'self'; manifest-src 'self'; worker-src 'self'";
 return portal?common+"; base-uri 'none'; connect-src 'self'; style-src 'self'; font-src 'self'; img-src 'self'":
  common+"; base-uri 'self'; connect-src 'self' https://nexoraid-v4.nexoraid.workers.dev; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data: https://nexoraid-v4.nexoraid.workers.dev";
}
function documentSecurity(response,path){
 if(!/^text\/html(?:;|$)/i.test(response.headers.get('content-type')||''))return response;
 const headers=new Headers(response.headers);
 // Append (intersection), rather than replacing any existing asset policy.
 headers.append('content-security-policy',documentPolicy(path));
 headers.set('permissions-policy','camera=(), microphone=(), geolocation=(), payment=(), usb=()');

 headers.set('strict-transport-security','max-age=86400');
 headers.set('cross-origin-opener-policy','same-origin');
 headers.set('x-frame-options','DENY');
 headers.set('x-content-type-options','nosniff');
 headers.set('referrer-policy','no-referrer');
 return new Response(response.body,{status:response.status,statusText:response.statusText,headers});
}
export default {async fetch(r,env,ctx){const path=new URL(r.url).pathname;let response;if(path.startsWith('/api/diagnostics/frontend-'))return reportFrontendError(r,env,ctx);if(path.startsWith('/api/'))response=await serveApi(r,env,async(request,bindings)=>documentSecurity(await handle(request,bindings),path));else{try{response=documentSecurity(await handle(r,env),path);}catch{const requestId=crypto.randomUUID();console.error('nexoraid_request_failed',{method:r.method,request_id:requestId});const failure=err('Terjadi kesalahan layanan. Coba kembali.',500);const headers=new Headers(failure.headers);headers.set('x-request-id',requestId);response=new Response(failure.body,{status:failure.status,statusText:failure.statusText,headers});}}reportWebError(env,r,response,ctx);return response;}};
);
 const iterations=Number(rawIterations),salt=uatSecretBytes(saltValue),expected=uatSecretBytes(digestValue);
 if(scheme!=='pbkdf2-sha256'||!Number.isInteger(iterations)||iterations<100000||iterations>600000||!salt||salt.length<12||!expected||expected.length!==32)return false;
 try{
  const key=await crypto.subtle.importKey('raw',new TextEncoder().encode(password),{name:'PBKDF2'},false,['deriveBits']);
  const bits=await crypto.subtle.deriveBits({name:'PBKDF2',salt,iterations,hash:'SHA-256'},key,256);
  if(constantEqual(new Uint8Array(bits),expected))return true;
 }catch{}
 try{return constantEqual(await nodePbkdf2Bytes(password,salt,iterations),expected);}catch{return false;}
}
async function uatLoginRateLimit(db,id,t=now()){
 const bucket=Math.floor(t/60);
 const result=await db.prepare('INSERT INTO api_rate_limits VALUES(?,?,1) ON CONFLICT(user_id,bucket) DO UPDATE SET hits=hits+1 WHERE hits<10').bind(id,bucket).run();
 await db.prepare('DELETE FROM api_rate_limits WHERE user_id=? AND bucket<?').bind(id,bucket-2).run();
 return Boolean(result.meta?.changes);
}
export const pkceChallenge=async verifier=>btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(verifier))))).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'');
const pkceVerifier=()=>btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32)))).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'');
const now=()=>Math.floor(Date.now()/1000);
const json=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{'content-type':'application/json; charset=utf-8','cache-control':'no-store','x-content-type-options':'nosniff','referrer-policy':'no-referrer'}});
const redirect=(path,cookies=[])=>{const h=new Headers({'location':path,'cache-control':'no-store','referrer-policy':'no-referrer'});for(const c of cookies)h.append('set-cookie',c);return new Response(null,{status:303,headers:h});};
const err=(message,status)=>json({error:message},status);
const validId=s=>typeof s==='string'&&/^\d{17,20}$/.test(s);
export function roleFor(user,env,membership){
 if(explicitOwner(user.id,env)||discordOwnerRole(membership))return 'owner';
 if(user.role==='owner')return 'customer';
 // D1 grants remain necessary for Management/Seller. A confirmed Discord
 // removal restricts every staff role, without mutating orders or grants.
 const staffRole=Object.hasOwn(DISCORD_STAFF_ROLES,user.role)?DISCORD_STAFF_ROLES[user.role]:null;
 if(staffRole&&(membership?.status===403||membership?.status===200&&!membership.roles?.includes(staffRole)))return 'customer';
 if(user.role==='worker'&&membership?.status===200&&!discordWorkerRole(membership))return 'customer';
 return user.role;
}
export function actorCapabilities(user,env,membership){const role=explicitOwner(user.id,env)?'owner':membership?.status===200?roleFor(user,env,membership):'customer';return {role,worker_access:role!=='owner'&&(role==='worker'||user.base_role==='worker'&&role==='management')&&discordWorkerRole(membership)};}
async function resolveActorRole(user,env){if(explicitOwner(user.id,env))return {role:'owner',worker_access:false};return actorCapabilities(user,env,await guildMembership(env,user.id,env.DISCORD_MEMBERSHIP_FETCH||fetch));}
async function ownerTarget(id,env){if(explicitOwner(id,env))return true;if(!env.DISCORD_MEMBERSHIP_BOT_TOKEN)return false;const m=await guildMembership(env,id,env.DISCORD_MEMBERSHIP_FETCH||fetch);return m.status===503?null:discordOwnerRole(m);}
const teamRoleSql="CASE WHEN EXISTS(SELECT 1 FROM management_grants g WHERE g.user_id=u.id) THEN 'management' ELSE u.role END AS role";
export const overseesOrders=role=>role==='owner'||role==='management';
export function estimateOrder(id,quantity){
 const service=services.find(s=>s.id===id);
 if(!service||service.orderable===false||!Number.isInteger(quantity)||quantity<1||quantity>99)return null;
 const fixed=fixedPriceValue(service.price);
 return {service_id:id,quantity,catalog_price:service.price,estimate:fixed===null?null:fixed*quantity};
}
export function mayTransition(role,assigned,actor,from,to){
 if(to==='completed'&&role!=='owner')return false;
 if(overseesOrders(role))return ({requested:['cancelled'],claimed:['confirmed','cancelled'],confirmed:['processing','cancelled'],processing:['completed','cancelled']})[from]?.includes(to)||false;
 return role==='worker'&&assigned===actor&&from==='confirmed'&&to==='processing';
}
async function session(r,env){
 const token=getCookie(r,'nexo_session');
 if(!validSessionToken(token))return null;
 const digest=await hash(token);
 const read=()=>env.DB.prepare('SELECT u.id,u.display_name,u.role AS base_role,'+teamRoleSql+' FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=? AND s.expires_at>? AND NOT EXISTS(SELECT 1 FROM account_suspensions a WHERE a.user_id=u.id)').bind(digest,now()).first();
 const user=await read();
 if(!user)return null;
 if(isUatSuperadminId(user.id,env)&&env.MAINTENANCE_MODE!=='true')return null;
 if(explicitOwner(user.id,env))return {...user,role:'owner',...(isUatSuperadmin(user.id,env)?{is_uat_superadmin:true,privileged_role:'superadmin'}:{})};
 const capabilities=await resolveActorRole(user,env);
 // Recheck revocation, expiry, suspension and D1 grants after upstream lookup.
 const current=await read();
 if(!current||current.id!==user.id||current.role!==user.role||current.base_role!==user.base_role)return null;
 return {...current,...capabilities};
}
export function oauthFailure(status,value){
 const known=['invalid_client','invalid_grant','invalid_request','unauthorized_client','unsupported_grant_type','invalid_scope'];
 return status===429?'rate_limited':known.includes(value?.error)?value.error:status===401?'invalid_client':'provider_error';
}
// Bound both response headers and body. Some embedded browsers or upstream
// connections can stall after sending headers; do not leave OAuth hanging.
export async function boundedDiscordResponse(request,url,options={},timeoutMs=8000){
 const controller=new AbortController();
 const upstream=options.signal;
 let timer,abortUpstream;
 const deadline=new Promise((_,reject)=>{
  const abort=()=>{controller.abort();reject(new DOMException('Discord request timed out','TimeoutError'));};
  abortUpstream=abort;
  timer=setTimeout(abort,timeoutMs);
  if(upstream?.aborted)abort();else upstream?.addEventListener('abort',abort,{once:true});
 });
 try{
  return await Promise.race([deadline,(async()=>{
   if(controller.signal.aborted)throw new DOMException('Discord request aborted','AbortError');
   const response=await request(url,{...options,redirect:'manual',signal:controller.signal});
   // Read while the deadline is active, even for an error response.
   let value;
   try{value=await response.json();}catch(error){if(controller.signal.aborted)throw error;value=null;}
   return {ok:response.ok,status:response.status,json:async()=>value};
  })()]);
 }finally{clearTimeout(timer);upstream?.removeEventListener('abort',abortUpstream);}
}
// Never log the request, response body, authorization code, token or secret.
export async function discordIdentity(env,code,request=fetch,report=(details)=>console.warn('Discord OAuth diagnostic',details),verifier=null,checkGuild=false){
 let stage='token_request';
 const fail=(reason,details={})=>{report({stage,reason,...details});return {error:reason};};
 const kind=e=>['AbortError','TimeoutError','TypeError','NetworkError'].includes(e?.name)?e.name:'Error';
 const deadline=Date.now()+18000;
 async function send(url,options,limit=8000){
  return boundedDiscordResponse(request,url,options,Math.max(1,Math.min(limit,deadline-Date.now())));
 }
 const headers={'accept':'application/json','user-agent':'NEXORAID/4.0 (https://nexoraid-v4.nexoraid.workers.dev)'};
 try{
  const form=new URLSearchParams({client_id:env.DISCORD_CLIENT_ID.trim(),client_secret:env.DISCORD_CLIENT_SECRET.trim(),grant_type:'authorization_code',code,redirect_uri:env.PUBLIC_ORIGIN+'/api/auth/callback',...(verifier?{code_verifier:verifier}:{})}).toString();
  const response=await send('https://discord.com/api/oauth2/token',{method:'POST',headers:{...headers,'content-type':'application/x-www-form-urlencoded'},body:form});
  stage='token_response';
  if(!response.ok){
   const value=await response.json().catch(()=>null);
   const reason=oauthFailure(response.status,value);
   return fail(reason,{status:response.status,format:value?'json':'non-json'});
  }
  const token=await response.json();
  if(typeof token?.access_token!=='string'||!token.access_token)return fail('provider_error');
  stage='identity_request';
  const identityRequest=send('https://discord.com/api/v10/users/@me',{headers:{...headers,authorization:'Bearer '+token.access_token}});
  // The same bearer token authenticates both read-only endpoints; validate
  // membership against the resolved identity before using any returned role.
  const memberAbort=new AbortController();
  const memberResponse=checkGuild?send('https://discord.com/api/v10/users/@me/guilds/1487728359482851348/member',{headers:{...headers,authorization:'Bearer '+token.access_token},signal:memberAbort.signal},5000).catch(()=>null):null;
  let identity;try{identity=await identityRequest;}catch(e){memberAbort.abort();throw e;}
  stage='identity_response';
  if(!identity.ok){memberAbort.abort();return fail(identity.status===429?'rate_limited':'identity_error',{status:identity.status});}
  const user=await identity.json();
  if(!validId(user?.id)){memberAbort.abort();return fail('identity_error');}
  if(checkGuild&&!explicitOwner(user.id,env)){
   stage='guild_member';
   const membership=await oauthGuildMember(user.id,token.access_token,async()=>{const response=await memberResponse;if(!response)throw Error('Membership unavailable');return response;},5000);
   if(membership.status!==200)report({stage,reason:'membership_not_verified',status:membership.upstreamStatus||0,reason_code:membership.reason});
   // Discord identity is independent of guild membership. The callback below
   // may admit an ordinary customer but never grant an unverified staff role.
   return {user,membership};
  }
  memberAbort.abort();return {user};
 }catch(e){return fail(stage.startsWith('token')?'token_transport':stage==='guild_member'?'membership_unavailable':'identity_transport',{exception:kind(e)});}
}
const validOAuthState=x=>typeof x==='string'&&/^[a-f0-9-]{72}$/.test(x);
const validVerifier=x=>typeof x==='string'&&/^[a-zA-Z0-9_-]{43}$/.test(x);
const flowCookie=state=>'nexo_flow_'+state;
const legacyOAuthCookies=['nexo_state','nexo_pkce'];
function flowNames(r){return [...new Set((r.headers.get('Cookie')||'').split(';').map(s=>s.trim().split('=')[0]).filter(n=>/^nexo_flow_[a-f0-9-]{72}$/.test(n)))].slice(0,32);}
function oauthCookies(r){return [...legacyOAuthCookies,...flowNames(r)];}
const loginFailure=(code,names=legacyOAuthCookies)=>redirect('/portal.html?login_error='+encodeURIComponent(code),names.map(n=>cookie(n,'',0)));
function oauthReady(env){return Boolean(env.PUBLIC_ORIGIN&&env.DISCORD_CLIENT_ID&&env.DISCORD_CLIENT_SECRET&&env.DB);}
async function handle(r,env){
 const url=new URL(r.url),m=r.method;let p=url.pathname;
 if(p==='/'&&(m==='GET'||m==='HEAD')){const home=new URL('/index.html',url);return env.ASSETS.fetch(new Request(home,r));}
 if(!p.startsWith('/api/')){
  if(p==='/portal.html'&&['GET','HEAD'].includes(m)&&env.MAINTENANCE_MODE==='true'&&!getCookie(r,'nexo_session'))return redirect('/login.html');
  const asset=await env.ASSETS.fetch(r);
  // Fast anonymous portal: render the login button at the edge, without D1 or Discord.
  // A valid-looking cookie still goes through the complete session authorization flow.
  if(p==='/portal.html'&&['GET','HEAD'].includes(m)&&asset.ok&&!getCookie(r,'nexo_session')&&oauthReady(env)){
   const headers=new Headers(asset.headers);headers.set('cache-control','no-store');headers.delete('etag');headers.delete('content-length');
   if(m==='HEAD')return new Response(null,{status:asset.status,headers});
   const html=(await asset.text()).replace('<body><main>','<body data-guest-ready="true"><main>').replace('Memeriksa sesi akun...','Masuk untuk mengakses dashboard.').replace('id="login" href="/api/auth/login" hidden',url.searchParams.has('view')||url.searchParams.has('from')?'id="login" href="/api/auth/login" hidden':'id="login" href="/api/auth/login"').replace('<script type="module" src="/portal.mjs"></script>','<script type="module" src="/portal-guest.mjs"></script>');
   return new Response(html,{status:asset.status,headers});
  }
  if(p==='/login.html'&&['GET','HEAD'].includes(m)&&asset.ok){
   const headers=new Headers(asset.headers);headers.set('cache-control','no-store');headers.delete('etag');headers.delete('content-length');
   if(m==='HEAD')return new Response(null,{status:asset.status,headers});
   const state=env.MAINTENANCE_MODE==='true'?'maintenance':oauthReady(env)?'ready':'unavailable';
   const html=(await asset.text()).replace('data-login-state="checking"','data-login-state="'+state+'"');
   return new Response(html,{status:asset.status,headers});
  }
  if(asset.status!==404||!['GET','HEAD'].includes(m))return asset;
  const page=await env.ASSETS.fetch(new Request(new URL('/404.html',url),{method:m}));
  return page.ok?new Response(page.body,{status:404,headers:page.headers}):asset;
 }
 if(p==='/api/login-status'&&m==='GET'){
  const response=json({maintenance:env.MAINTENANCE_MODE==='true',login_configured:oauthReady(env),uat_login_enabled:uatAuthConfigured(env)});
  response.headers.set('access-control-allow-origin','*');return response;
 }
 if(p==='/api/health'&&m==='GET'){
  let ready=false;try{if(env.DB){const [check,trigger]=await Promise.all([env.DB.prepare('SELECT (SELECT COUNT(*) FROM users WHERE 0)+(SELECT COUNT(*) FROM order_ticket_links WHERE 0)+(SELECT COUNT(*) FROM rejected_payment_claims WHERE 0)+(SELECT COUNT(*) FROM order_attachments WHERE 0)+(SELECT COUNT(*) FROM order_messages WHERE 0)+(SELECT COUNT(*) FROM order_plans WHERE 0)+(SELECT COUNT(*) FROM checkout_groups WHERE 0)+(SELECT COUNT(*) FROM session_metadata WHERE 0)+(SELECT COUNT(*) FROM completed_refunds WHERE 0)+(SELECT COUNT(*) FROM web_ticket_outbox WHERE 0)+(SELECT COUNT(*) FROM cash_opening WHERE 0)+(SELECT COUNT(*) FROM cash_movements WHERE 0)+(SELECT COUNT(*) FROM rental_reservations WHERE 0)+(SELECT COUNT(*) FROM investor_attestations WHERE 0)+(SELECT COUNT(*) FROM cash_period_closes WHERE 0)+(SELECT COUNT(*) FROM payout_approvals WHERE 0)+(SELECT COUNT(*) FROM order_receipts WHERE 0)+(SELECT COUNT(*) FROM receipt_refunds WHERE 0)+(SELECT COUNT(*) FROM all_order_settlements WHERE 0)+(SELECT COUNT(*) FROM seller_order_fees WHERE 0)+(SELECT COUNT(*) FROM order_cost_basis WHERE 0)+(SELECT COUNT(*) FROM investor_post_policies WHERE 0)+(SELECT COUNT(*) FROM investor_noncash_bonuses WHERE 0)+(SELECT COUNT(*) FROM ticket_closure_fences WHERE 0)+(SELECT COUNT(*) FROM service_policies WHERE 0)+(SELECT COUNT(*) FROM order_policy_snapshots WHERE 0)+(SELECT COUNT(*) FROM account_suspensions WHERE 0)+(SELECT COUNT(*) FROM checkout_fee_charges WHERE 0)+(SELECT COUNT(*) FROM customer_cart_drafts WHERE 0)+(SELECT COUNT(*) FROM order_worker_handoffs WHERE 0) AS probe').first(),env.DB.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE type='trigger' AND name IN ('web_ticket_order_insert','rental_capacity_required','variant_parent_guard','ticket_closure_checkout_fence','ticket_closure_no_relink','seller_fee_guard','payout_balance_guard','order_policy_snapshot','receipt_guard','receipt_apply','receipt_invoice_lock','receipt_refund_guard','receipt_no_update','receipt_no_delete','receipt_refund_no_update','receipt_refund_no_delete','payout_paid_requires_approval','cash_period_close_guard','investor_distribution_post_guard','seller_fee_before_complete','suspension_revoke_sessions','suspended_session_insert','suspended_session_update','direct_invoice_lock','direct_payment_claim_guard','direct_payment_claim_clear','checkout_charge_guard','checkout_charge_audit','checkout_charge_no_update','checkout_charge_no_delete','checkout_charge_seller_guard','checkout_charge_invoice_guard','checkout_charge_invoice_update_guard','order_settlement_after_completion','order_handoff_guard','order_handoff_apply','order_handoff_no_update','order_handoff_no_delete','order_handoff_assignment_guard','direct_correction_guard_v28','order_handoff_policy_v28')").first()]);ready=check?.probe===0&&trigger?.n===41;}}catch{}
  let schema=28;if(ready){try{const manual=await env.DB.prepare("SELECT COUNT(*) n FROM sqlite_master WHERE type='table' AND name='seller_payout_receipts'").first();if(manual?.n===1){ready=await sellerManualPayoutReady(env.DB);schema=29;}else if(manual?.n!==0||sellerManualPayoutEnabled(env))ready=false;}catch{ready=false;}}
  if(ready&&env.OWNER_CATALOG_RELEASE_ENABLED==='true'){try{
   const [rental,registry,inventory,images]=await Promise.all([env.DB.prepare("SELECT COUNT(*) n FROM sqlite_master WHERE (type='table' AND name IN ('rental_on_demand_policy','rental_on_demand_orders')) OR (type='trigger' AND name IN ('rental_on_demand_record','rental_on_demand_identity_guard'))").first(),registryReady(env.DB),inventoryReady(env.DB),catalogImagesReady(env.DB)]);
   ready=schema===29&&registry&&inventory&&images&&rental?.n===4;
   if(ready){const tail=await healthSchemaTail(env.DB);ready=Number.isInteger(tail);if(ready)schema=tail;}
  }catch{ready=false;}}
  return json({status:ready&&oauthReady(env)?'ok':'degraded',version:4,release:env.RELEASE_SHA||null,database_configured:Boolean(env.DB),database_ready:ready,login_configured:oauthReady(env),schema:ready?schema:null,seller_finance_enabled:ready&&schema>=29&&sellerManualPayoutEnabled(env),owner_catalog_enabled:ready&&schema>=30,random_assignment_exclusive:exclusiveDispatch(env),auto_fixed_invoice:autoInvoiceEnabled(env),direct_checkout:directCheckoutEnabled(env),shared_cart:sharedCartEnabled(env),maintenance:env.MAINTENANCE_MODE==='true'},ready&&oauthReady(env)?200:503);
 }
 const imageRoute=p.match(/^\/api\/catalog\/images\/([a-z0-9-]{1,100})$/);
 const limited=await publicRateLimit(r,env,imageRoute?'/api/catalog/images':p,m);if(limited)return limited;
 if(imageRoute&&m==='GET')return publicCatalogImage({db:env.DB,env,r,id:imageRoute[1],revision:url.searchParams.get('rev')});
 if(p==='/api/catalog'&&m==='GET'){const enabled=inventoryEnabled(env),images=catalogImagesEnabled(env),registry=registryEnabled(env);const [registryOK,imagesOK,inventoryOK]=await Promise.all([!registry||Boolean(env.DB)&&registryReady(env.DB),!images||Boolean(env.DB)&&catalogImagesReady(env.DB),!enabled||Boolean(env.DB)&&inventoryReady(env.DB)]);if(!registryOK)return err('Registry produk belum siap.',503);if(!imagesOK)return err('Penyimpanan gambar belum siap.',503);if(!inventoryOK)return err('Inventory belum siap.',503);let response;if(env.DB){const items=await memberCatalog(env.DB,false,enabled,images?await catalogImageRevisions(env.DB):new Map(),registry,env.OWNER_CATALOG_RELEASE_ENABLED==='true');response=json({services:items,catalog_revision:1,content_revision:await hash(JSON.stringify(items))});}else response=json({services:services.map(({id,name,category,desc,price})=>({id,name,category,desc,price})),baseline:true});response.headers.set('access-control-allow-origin','*');return response;}
 if(!env.DB||!env.PUBLIC_ORIGIN||url.origin!==env.PUBLIC_ORIGIN)return err('Layanan akun belum dikonfigurasi untuk domain ini.',503);
 if(p==='/api/bot/ticket-queue'){
 const key=env.NEXORAID_TICKET_MACHINE_KEY||'';
 if(!/^[a-f0-9]{64}$/i.test(key)||key===env.NEXORAID_BOT_API_KEY)return err('Integrasi tiket belum dikonfigurasi.',503);
 const actual=await hash(r.headers.get('authorization')||''),expected=await hash('Bearer '+key);
 let diff=0;for(let i=0;i<expected.length;i++)diff|=actual.charCodeAt(i)^expected.charCodeAt(i);
 if(diff!==0)return err('Bot tidak terotorisasi.',401);
 if(r.headers.get('x-discord-guild-id')!=='1487728359482851348'||r.headers.has('x-discord-user-id'))return err('Identitas mesin tidak valid.',403);
 return ticketQueue({db:env.DB,r,m,readBody:body,maintenance:env.MAINTENANCE_MODE==='true',owner:env.OWNER_DISCORD_ID,exclusive:exclusiveDispatch(env),autoInvoice:autoInvoiceEnabled(env),paymentFirst:directCheckoutEnabled(env),maxTickets:env.WORKER_MAX_ACTIVE_TICKETS,verifyWorker:async id=>{const check=await guildMembership(env,id,env.DISCORD_MEMBERSHIP_FETCH||fetch);return !explicitOwner(id,env)&&check.status===200&&discordWorkerRole(check);}});
 }
 const bot=p.startsWith('/api/bot/');
 let botOwnerOrderAction=false;
 let botPaymentProof=false;
 let botUser=null;
 if(bot){
  if(!/^[a-f0-9]{64}$/i.test(env.NEXORAID_BOT_API_KEY||''))return err('Integrasi bot belum aktif.',503);
  const token=r.headers.get('authorization')||'';
  // Compare fixed-length digests without early exit.
  const actual=await hash(token),expected=await hash('Bearer '+env.NEXORAID_BOT_API_KEY);
  let diff=0;for(let i=0;i<expected.length;i++)diff|=actual.charCodeAt(i)^expected.charCodeAt(i);
  if(diff!==0)return err('Bot tidak terotorisasi.',401);
  const actor=r.headers.get('x-discord-user-id'),guild=r.headers.get('x-discord-guild-id');
  if(!validId(actor)||guild!=='1487728359482851348')return err('Identitas bot tidak valid.',403);
  if(m==='GET'&&p==='/api/bot/health'&&url.searchParams.get('membership')==='1'){
   // Fixed owner-only diagnostic: never accept an arbitrary target or return roles/IDs.
   if(!validId(env.OWNER_DISCORD_ID)||actor!==env.OWNER_DISCORD_ID)return err('Akses owner diperlukan.',403);
   const check=await guildMembership(env,actor,env.DISCORD_MEMBERSHIP_FETCH||fetch);
   return json({ok:check.status===200,reason:check.reason,upstream_status:check.upstreamStatus},check.status===200?200:503);
  }
  if(m==='GET'&&(p==='/api/bot/health'||p==='/api/bot/orders'&&url.searchParams.get('probe')==='1'))return json({ok:true});
  p=p.replace('/api/bot/','/api/');
  botPaymentProof=m==='POST'&&/^\/api\/collaboration\/orders\/[a-f0-9-]{36}\/attachment\/payment$/.test(p);
  botOwnerOrderAction=m==='POST'&&(/^\/api\/orders\/[a-f0-9-]{36}\/(payment|handoff)$/.test(p)||/^\/api\/workspace\/orders\/[a-f0-9-]{36}\/reject-receipt$/.test(p));
  if(!((p==='/api/workspace/presence'&&['GET','POST'].includes(m))||(m==='GET'&&p==='/api/workspace/payouts')||(p==='/api/orders'&&['GET','POST'].includes(m))||(m==='GET'&&/^\/api\/orders\/[a-f0-9-]{36}\/finance$/.test(p))||(m==='POST'&&/^\/api\/orders\/[a-f0-9-]{36}\/(claim|status|evidence|done)$/.test(p))||botOwnerOrderAction||botPaymentProof||(['GET','POST'].includes(m)&&/^\/api\/orders\/[a-f0-9-]{36}\/ticket$/.test(p))))return err('Endpoint bot tidak diizinkan.',404);
  // In maintenance, authenticated bot mutations must stop before any actor provisioning.
  // Existing actors can still read orders; unknown actors cannot create a row via GET.
  if(env.MAINTENANCE_MODE==='true'&&!['GET','HEAD'].includes(m)){const response=err('Sistem sedang dalam pemeliharaan. Tidak ada perubahan yang disimpan.',503);response.headers.set('x-nexo-maintenance-fence','1');return response;}
  // Finance status is strictly read-only: even an unknown actor must not create a user.
  const financeRead=m==='GET'&&(p==='/api/workspace/payouts'||/^\/api\/orders\/[a-f0-9-]{36}\/finance$/.test(p));
  if(env.MAINTENANCE_MODE!=='true'&&!financeRead)await env.DB.prepare("INSERT INTO users(id,display_name,created_at) SELECT ?,?,? WHERE NOT EXISTS(SELECT 1 FROM account_suspensions WHERE user_id=?) ON CONFLICT(id) DO NOTHING").bind(actor,'Discord '+actor,now(),actor).run();
  const readActor=()=>env.DB.prepare('SELECT u.id,u.display_name,u.role AS base_role,'+teamRoleSql+',EXISTS(SELECT 1 FROM account_suspensions a WHERE a.user_id=u.id) AS suspended FROM users u WHERE u.id=?').bind(actor).first();
  const u=await readActor();
  if(u?.suspended)return err('Akun ditangguhkan.',403);
  if(u){
   const capabilities=await resolveActorRole(u,env);
   // One live membership lookup per request, with a fresh D1 grant check.
   // Never cache Discord authority between requests.
   const current=await readActor();
   if(!current||current.suspended||current.role!==u.role||current.base_role!==u.base_role)return err('Akses aktor berubah. Coba lagi.',403);
   botUser={id:current.id,display_name:current.display_name,...capabilities};
  }
 }else if(m!=='GET'&&r.headers.get('origin')!==env.PUBLIC_ORIGIN)return err('Origin tidak diizinkan.',403);
 if(p==='/api/auth/uat'&&m==='POST'){
  // This account is intentionally unavailable outside the maintenance window.
  if(env.MAINTENANCE_MODE!=='true')return err('Akun UAT tidak tersedia.',404);
  if(!uatAuthConfigured(env)||!env.DB)return err('Login Superadmin UAT belum dikonfigurasi.',503);
  const accountId=env.NEXORAID_UAT_SUPERADMIN_ID;
  try{await env.DB.prepare("INSERT INTO users(id,display_name,role,created_at) VALUES(?,?,?,?) ON CONFLICT(id) DO NOTHING").bind(accountId,'NEXORAID UAT Superadmin','customer',now()).run();}catch{return err('Login Superadmin UAT belum tersedia.',503);}
  let allowed=false;try{allowed=await uatLoginRateLimit(env.DB,accountId);}catch{return err('Login Superadmin UAT belum tersedia.',503);}
  if(!allowed){const response=err('Terlalu banyak percobaan login UAT. Coba lagi sebentar.',429);response.headers.set('retry-after','60');return response;}
  const credentials=await body(r,{maxBytes:2048});
  if(!credentials||Object.keys(credentials).some(k=>!['username','password'].includes(k))||typeof credentials.username!=='string'||typeof credentials.password!=='string')return err('Kredensial UAT tidak valid.',400);
  const valid=credentials.username===env.NEXORAID_UAT_USERNAME&&await verifyUatPassword(credentials.password,env.NEXORAID_UAT_PASSWORD_HASH);
  if(!valid)return err('Kredensial UAT tidak valid.',401);
  if(await env.DB.prepare('SELECT 1 AS suspended FROM account_suspensions WHERE user_id=?').bind(accountId).first())return err('Akun UAT ditangguhkan.',403);
  const token='uat.'+random(),sessionHash=await hash(token),t=now(),age=4*60*60;
  try{await env.DB.batch([
   env.DB.prepare("INSERT INTO users(id,display_name,role,created_at) VALUES(?,?,?,?) ON CONFLICT(id) DO UPDATE SET display_name=excluded.display_name,role='customer'").bind(accountId,'NEXORAID UAT Superadmin','customer',t),
   env.DB.prepare('DELETE FROM sessions WHERE user_id=?').bind(accountId),
   env.DB.prepare('INSERT INTO sessions(token_hash,user_id,expires_at) VALUES(?,?,?)').bind(sessionHash,accountId,t+age),
   env.DB.prepare('INSERT INTO session_metadata VALUES(?,?,?,?)').bind(sessionHash,crypto.randomUUID(),'UAT Superadmin',t),
   env.DB.prepare('INSERT INTO audit_events(actor_id,action,target_id,created_at) VALUES(?,?,?,?)').bind(accountId,'uat:login',accountId,t)
  ]);}catch{return err('Sesi Superadmin UAT gagal dibuat.',503);}
  const response=json({ok:true,role:'superadmin',uat:true});response.headers.append('set-cookie',cookie('nexo_session',token,age));return response;
 }
 // OAuth GET endpoints also mutate sessions and roles. Block new login and
 // callback during maintenance; existing authenticated read sessions remain usable.
 if(env.MAINTENANCE_MODE==='true'&&m==='GET'&&(p==='/api/auth/login'||p==='/api/auth/callback')){
  const response=(r.headers.get('accept')||'').includes('text/html')?redirect('/login.html'):err('Sistem sedang dalam pemeliharaan. Login baru sementara dinonaktifkan.',503);
  for(const name of oauthCookies(r))response.headers.append('set-cookie',cookie(name,'',0));
  return response;
 }
 if(p==='/api/auth/login'&&m==='GET'){
  if(!oauthReady(env))return err('Login belum dikonfigurasi.',503);
  if(flowNames(r).length>=4){const response=err('Masih ada percobaan login aktif. Selesaikan salah satu atau coba lagi setelah 10 menit.',429);response.headers.set('retry-after','600');return response;}
  const state=random(),verifier=pkceVerifier(),challenge=await pkceChallenge(verifier);const q=new URLSearchParams({client_id:env.DISCORD_CLIENT_ID.trim(),response_type:'code',redirect_uri:env.PUBLIC_ORIGIN+'/api/auth/callback',scope:'identify guilds.members.read',state,prompt:'consent',code_challenge:challenge,code_challenge_method:'S256'});
  return redirect('https://discord.com/oauth2/authorize?'+q,[cookie(flowCookie(state),verifier,600)]);
 }
 if(p==='/api/auth/callback'&&m==='GET'){
  if(!oauthReady(env))return err('Login belum dikonfigurasi.',503);
  const code=url.searchParams.get('code'),state=url.searchParams.get('state');
  if(!validOAuthState(state)||url.searchParams.getAll('state').length!==1)return loginFailure('invalid_state');
  const scoped=flowCookie(state),scopedValue=getCookie(r,scoped),legacy=state===getCookie(r,'nexo_state');
  const names=scopedValue?[scoped]:legacy?legacyOAuthCookies:[scoped];
  const fail=reason=>loginFailure(reason,names);
  const verifier=scopedValue||(legacy?getCookie(r,'nexo_pkce'):'');
  if(!validVerifier(verifier))return fail('invalid_state');
  if(url.searchParams.getAll('code').length>1||url.searchParams.getAll('error').length>1||code&&url.searchParams.has('error'))return fail('invalid_grant');
  if(url.searchParams.get('error')==='access_denied')return fail('access_denied');
  if(!code||code.length>2048)return fail('invalid_grant');
  const result=await discordIdentity(env,code,env.DISCORD_OAUTH_FETCH||fetch,undefined,verifier,true);
  if(result.error)return fail(result.error);
  const user=result.user;
  if(await env.DB.prepare('SELECT 1 AS suspended FROM account_suspensions WHERE user_id=?').bind(user.id).first())return fail('account_suspended');
  const t=now();
  const isOwner=roleFor({...user,role:'customer'},env,result.membership)==='owner';
  const displayName=String(user.global_name||user.username||'Pelanggan').slice(0,100);
  // Discord's exact PENJOKI role can authorize a worker; management/seller
  // still require existing owner-approved D1 grants. Never infer owner.
  const workerVerified=!isOwner&&discordWorkerRole(result.membership);
  if(!isOwner&&result.membership?.status!==200){
   const previous=await env.DB.prepare('SELECT '+teamRoleSql+' FROM users u WHERE u.id=?').bind(user.id).first();
   // Existing privileged grants must not become accessible on unverifiable membership.
   // A confirmed departure retains the existing worker downgrade transaction.
   if(previous&&roleFor({...previous,id:user.id},env)!=='customer'&&!(previous.role==='worker'&&result.membership?.reason==='NOT_MEMBER'))return fail('membership_unavailable');
  }
  // Long-lived worker cookies require both OAuth and the live bot lookup.
  // The hashed p1 token remains valid across browser restarts, but every
  // authenticated request must freshly verify staff permissions.
  const persistent=workerVerified&&discordWorkerRole(await guildMembership(env,user.id,env.DISCORD_MEMBERSHIP_FETCH||fetch));
  const s=(persistent?'p1.':'')+random(),sessionHash=await hash(s);
  const age=workerVerified&&!persistent?900:7*DAY;
  const sync=isOwner?[]:workerRoleSyncStatements(env.DB,user.id,workerVerified,t,persistent);
  const previousToken=getCookie(r,'nexo_session');
  try{await env.DB.batch([
   env.DB.prepare('INSERT INTO users(id,display_name,created_at) VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET display_name=excluded.display_name').bind(user.id,displayName,t),
   ...sync,
   ...(validSessionToken(previousToken)?[env.DB.prepare('DELETE FROM sessions WHERE token_hash=?').bind(await hash(previousToken))]:[]),
   env.DB.prepare('DELETE FROM sessions WHERE token_hash IN (SELECT token_hash FROM sessions WHERE expires_at<=? ORDER BY token_hash LIMIT 200)').bind(t),
   env.DB.prepare('INSERT INTO sessions(token_hash,user_id,expires_at) VALUES(?,?,?)').bind(sessionHash,user.id,t+age),
   env.DB.prepare('INSERT INTO session_metadata VALUES(?,?,?,?)').bind(sessionHash,crypto.randomUUID(),(persistent?'Persisten: ':'')+deviceLabel(r.headers.get('user-agent')||''),t)
  ]);}catch(e){
   if(String(e?.message).includes('account_suspended'))return fail('account_suspended');
   if(!isOwner&&String(e?.message).includes('worker_has_active_orders')){
    await env.DB.prepare('DELETE FROM sessions WHERE user_id=?').bind(user.id).run();
    return fail('worker_role_review');
   }
   throw e;
  }
  return redirect('/',[...names.map(n=>cookie(n,'',0)),cookie('nexo_session',s,age)]);
 }
 const maintenanceMutation=env.MAINTENANCE_MODE==='true'&&!['GET','HEAD'].includes(m)&&!['/api/auth/logout','/api/auth/logout-all'].includes(p);
 const maintenanceFence=()=>{const response=err('Sistem sedang dalam pemeliharaan. Tidak ada perubahan yang disimpan.',503);response.headers.set('x-nexo-maintenance-fence','1');return response;};
 // Preserve the pre-auth fail-closed boundary. Only a valid session token is
 // allowed to reach the session lookup that can identify Superadmin UAT.
 if(maintenanceMutation&&!bot&&!validUatSessionToken(getCookie(r,'nexo_session')))return maintenanceFence();
 // Logout remains possible after expiration or revocation, with the origin check above.
 if(!bot&&p==='/api/auth/logout'&&m==='POST'){
  const token=getCookie(r,'nexo_session');
  if(validSessionToken(token))await env.DB.prepare('DELETE FROM sessions WHERE token_hash=?').bind(await hash(token)).run();
  const response=json({ok:true});
  for(const name of ['nexo_session',...oauthCookies(r)])response.headers.append('set-cookie',cookie(name,'',0));
  return response;
 }
 const user=bot?botUser:await session(r,env);
 // The internal Superadmin is the only authenticated actor allowed to run
 // mutation/UAT flows during maintenance. Everyone else remains fail-closed.
 if(maintenanceMutation&&!user?.is_uat_superadmin)return maintenanceFence();
 if(!user)return err('Silakan masuk melalui Discord.',401);
 if(botOwnerOrderAction&&user.role!=='owner')return err('Khusus Owner.',403);
 if(p==='/api/auth/refresh'&&m==='POST'&&!bot){
  if(!user.worker_access)return err('Sesi ini tidak memerlukan perpanjangan Penjoki.',403);
  const token=getCookie(r,'nexo_session');
  const renewal=await renewWorkerSession(env.DB,await hash(token),user.id,async()=>discordWorkerRole(await guildMembership(env,user.id,env.DISCORD_MEMBERSHIP_FETCH||fetch)),undefined,user.role==='management');
  if(renewal.status!==200)return err(renewal.status===401?'Sesi sudah berakhir. Masuk kembali.':'Role Penjoki belum dapat diverifikasi.',renewal.status);
  const response=json({ok:true,expires_at:renewal.expires_at,renewed:renewal.renewed});
  if(renewal.renewed)response.headers.append('set-cookie',cookie('nexo_session',token,Math.max(0,renewal.expires_at-now())));
  return response;
 }
 if(p==='/api/me/discord-membership'&&m==='GET'&&!bot){
  const check=await guildMembership(env,user.id,env.DISCORD_MEMBERSHIP_FETCH||fetch);
  return json({membership:check.status===200?'joined':check.reason==='NOT_MEMBER'?'not_joined':'unavailable'});
 }
 if(p==='/api/me'&&m==='GET'){const sellerAccess=user.role==='management'&&sellerProgramEnabled(env)?Boolean(await sellerProgramStatus(env.DB,user,env,id=>guildMembership(env,id,env.DISCORD_MEMBERSHIP_FETCH||fetch))):false;const earned=user.role==='owner'||user.worker_access?null:await env.DB.prepare('SELECT order_id FROM all_order_settlements WHERE worker_id=? LIMIT 1').bind(user.id).first();const sellerHistory=sellerAttributionEnabled(env)&&await sellerAttributionReady(env.DB)&&await sellerHistoryAccess(env.DB,user);return json({user:{...user,seller_history_access:sellerHistory,seller_access:sellerAccess,finance_access:user.role==='owner'||user.worker_access||Boolean(earned),...(sellerProgramEnabled(env)?{seller_program_enabled:true}:{}),...(sellerAttributionEnabled(env)?{seller_attribution_enabled:true}:{}),...(sellerCommissionReviewEnabled(env)?{seller_commission_review_enabled:true}:{}),...(sellerLedgerEnabled(env)?{seller_ledger_enabled:true}:{}),...(sellerTransferEnabled(env)?{seller_transfer_simulation_enabled:true}:{}),...(sellerManualPayoutEnabled(env)?{seller_manual_payout_enabled:true}:{})}});}
 if(p==='/api/auth/logout-all'&&m==='POST'&&!bot){await env.DB.prepare('DELETE FROM sessions WHERE user_id=?').bind(user.id).run();const response=json({ok:true});for(const name of ['nexo_session',...oauthCookies(r)])response.headers.append('set-cookie',cookie(name,'',0));return response;}
 if(m==='POST'&&!(p==='/api/team/role'&&user.role!=='owner')&&!await rateLimit(env.DB,user.id))return err('Terlalu banyak permintaan.',429);
 if(!bot&&p==='/api/team/seller-financial-reconciliation')return sellerReconciliation({p,m,url,user,env});
 if(!bot&&(p==='/api/seller/payout-receipts'||p==='/api/team/seller-payout-receipts'))return sellerManualPayout({p,m,url,user,env,readBody:body,r});
 if(!bot&&(p==='/api/seller/transfer-simulation'||p==='/api/team/seller-transfer-simulation'))return sellerTransfer({p,m,url,user,env,readBody:body,r});
 if(!bot&&(p==='/api/seller/ledger'||p==='/api/team/seller-ledger'))return sellerLedger({p,m,url,user,env,readBody:body,r});
 if(!bot&&(p==='/api/seller/commission-review'||p==='/api/team/seller-commission-review'))return sellerCommissionReview({p,m,url,user,env,readBody:body,r});
 if(!bot&&(p==='/api/seller/attributions'||p==='/api/team/seller-attributions'))return sellerAttributions({p,m,url,user,env,readBody:body,r});
 if(!bot&&(p==='/api/seller/program'||p==='/api/team/seller-program'))return sellerProgram({p,m,url,user,env,readBody:body,r});
 if(!bot&&p.startsWith('/api/customer/')){const extra=await customer({p,m,user,env,r,readBody:body,sessionHash:await hash(getCookie(r,'nexo_session'))});if(extra)return extra;}
 if(!bot&&p.startsWith('/api/business/')){const notification=p==='/api/business/notifications'||p==='/api/business/notifications/read';const actor=notification&&user.role==='management'&&sellerProgramEnabled(env)?{...user,seller_access:Boolean(await sellerProgramStatus(env.DB,user,env,id=>guildMembership(env,id,env.DISCORD_MEMBERSHIP_FETCH||fetch)))}:user;const extra=await business({p,m,url,user:actor,env,readBody:p==='/api/business/products'&&user.role==='owner'?req=>body(req,{maxBytes:16384}):body,r});if(extra)return extra;}
 const done=p.match(/^\/api\/orders\/([a-f0-9-]{36})\/done$/);
 if(done&&m==='POST'){if(!bot)return err('Gunakan order done di tiket Discord.',403);const result=await completeTicketOrder(env.DB,user,done[1],await body(r),env.OWNER_DISCORD_ID,now());return json(result.body,result.status);}
 if(p==='/api/orders'&&m==='GET')return listOrders(env.DB,user,url,exclusiveDispatch(env));
 if(p==='/api/orders'&&m==='POST'){
  const b=await body(r);
  if(!b||Object.keys(b).some(k=>!['service_id','quantity','request_id','expected_prices','recovery_only'].includes(k)))return err('Layanan, jumlah atau ID permintaan tidak valid.',400);
  return createCheckout({env,user,items:[{service_id:b.service_id,quantity:b.quantity}],key:b.request_id,single:true,expectedPrices:b.expected_prices,recoveryOnly:b.recovery_only===undefined?false:b.recovery_only});
 }
 const match=p.match(/^\/api\/orders\/([a-f0-9-]{36})\/(claim|status)$/);
 if(match&&m==='POST'){
  const [_,id,action]=match;const t=now();
  if(action==='claim'){
   if(!user.worker_access)return err('Akses penjoki diperlukan.',403);
   if(exclusiveDispatch(env)||await manualClaimBlocked(env.DB,id,env))return err('Order website dibagikan otomatis. Konfirmasi ON untuk menerima order.',409);
   const results=await env.DB.batch([env.DB.prepare("UPDATE orders SET status='claimed',assigned_to=?,updated_at=? WHERE id=? AND status='requested' AND assigned_to IS NULL AND "+legacyWorkerEligibleSQL('orders',env.WORKER_MAX_ACTIVE_TICKETS)).bind(user.id,t,id,user.id,t,t-PRESENCE_TTL),env.DB.prepare("INSERT INTO audit_events(actor_id,action,target_id,created_at) SELECT ?,'claim',?,? WHERE changes()=1").bind(user.id,id,t)]);
   return results[0].meta.changes?json({ok:true}):err('Order tidak tersedia.',409);
  }
  if(user.role==='worker'&&exclusiveDispatch(env))return err('Penjoki bekerja melalui tiket Discord.',403);
  const b=await body(r);const order=await env.DB.prepare('SELECT o.status,o.assigned_to,'+directMarker+' AS direct_checkout,f.state AS payment_state,w.worker_id AS evidence_worker,EXISTS(SELECT 1 FROM payment_claims c WHERE c.order_id=o.id) AS payment_claimed,COALESCE((SELECT received FROM order_payment_totals WHERE order_id=o.id),0) AS received_amount FROM orders o LEFT JOIN order_finance f ON f.order_id=o.id LEFT JOIN order_work w ON w.order_id=o.id WHERE o.id=?').bind(id).first();
  if(!order||!b||!mayTransition(user.role,order.assigned_to,user.id,order.status,b.status))return err('Perubahan status tidak diizinkan.',403);
  if(b.status!=='cancelled'&&(order.direct_checkout===1||directCheckoutEnabled(env)&&await env.DB.prepare('SELECT order_id FROM web_ticket_outbox WHERE order_id=?').bind(id).first()))return err('Progres order dibahas di tiket; penyelesaian hanya melalui Delete Ticket terverifikasi.',409);
  if(b.status==='completed'&&await env.DB.prepare("SELECT 1 FROM order_finance f WHERE f.order_id=? AND f.kind='seller' AND NOT EXISTS(SELECT 1 FROM seller_order_fees WHERE order_id=f.order_id)").bind(id).first())return err('Owner harus menetapkan fee Join Seller terlebih dahulu.',409);
  if(['processing','completed'].includes(b.status)&&order.payment_state!=='paid')return err('Pembayaran belum diverifikasi owner.',409);
  if(b.status==='completed'&&(!order.assigned_to||order.evidence_worker!==order.assigned_to))return err('Bukti pengerjaan belum dikirim penjoki.',409);
  if(b.status==='cancelled'&&order.payment_state==='paid')return err('Order sudah dibayar. Memerlukan proses refund manual.',409);
  if(b.status==='cancelled'&&order.received_amount>0)return err('Dana sudah diterima. Refund diperlukan.',409);
  if(b.status==='cancelled'&&order.payment_claimed)return err('Laporan pembayaran sedang menunggu pemeriksaan owner.',409);
  const results=await env.DB.batch([env.DB.prepare(ORDER_TRANSITION_SQL).bind(b.status,t,id,order.status,order.assigned_to,b.status,b.status,b.status,user.role,user.id,user.role,user.id,b.status,user.role,user.id,b.status,user.id),env.DB.prepare("INSERT INTO audit_events(actor_id,action,target_id,created_at) SELECT ?,?,?,? WHERE changes()=1").bind(user.id,'status:'+order.status+'->'+b.status,id,t)]);
  return results[0].meta.changes?json({ok:true}):err('Status sudah berubah.',409);
 }
 if(p.endsWith('/ticket')){const linked=await ticketLinks({p,m,user,env,bot,r,readBody:body});if(linked)return linked;}
 if((!bot||botPaymentProof)&&p.startsWith('/api/collaboration/')){const extra=await collaboration({p,m,url,user,env,r,readBody:body});if(extra)return extra;}
 if(!bot&&p==='/api/workspace/cash-ledger')return cashLedger({p,m,user,env,r,readBody:body});
 if(bot&&p==='/api/workspace/payouts'&&!user.worker_access)return err('Khusus penjoki.',403);
 if((!bot||botOwnerOrderAction||p==='/api/workspace/presence'||p==='/api/workspace/payouts'&&m==='GET')&&p.startsWith('/api/workspace/')){const extra=await workspace({p,m,url,user,env,readBody:body,r});if(extra)return extra;}
 if(!bot||botOwnerOrderAction||p.endsWith('/evidence')||p.endsWith('/finance')){const extra=await operations({p,m,url,user,env,readBody:body,r});if(extra)return extra;}
 if(p==='/api/security/retention-review'&&m==='GET'&&!bot){
  if(user.role!=='owner')return err('Akses owner diperlukan.',403);
  return json(await retentionReview(env.DB));
 }
 if(p==='/api/team/membership'&&m==='GET'&&!bot){
  if(user.role!=='owner')return err('Khusus Owner.',403);const id=url.searchParams.get('user_id');if(!validId(id))return err('ID anggota tidak valid.',400);
  const target=await env.DB.prepare('SELECT u.id,u.role AS base_role,'+teamRoleSql+' FROM users u WHERE u.id=?').bind(id).first();if(!target)return err('Anggota belum terdaftar.',404);
  const membership=await guildMembership(env,id,env.DISCORD_MEMBERSHIP_FETCH||fetch);const effective=membership.status===200?roleFor(target,env,membership):'unverified';
  return json({membership:membership.reason,effective_role:effective,worker_eligible:actorCapabilities(target,env,membership).worker_access,worker_ref:(await hash(id)).slice(0,12),dual_role:membership.status===200&&membership.roles.includes(DISCORD_STAFF_ROLES.worker)&&membership.roles.includes(DISCORD_STAFF_ROLES.management)});
 }
 if(p==='/api/team'&&m==='GET'){
  if(user.role!=='owner')return err('Akses owner diperlukan.',403);
  const after=url.searchParams.get('after')||'';
  if(after&&!validId(after))return err('Cursor tidak valid.',400);
  const earnedSource=await refundPolicyReady(env.DB)?'commission_eligible_settlements':'all_order_settlements';
  const rows=(await env.DB.prepare('SELECT u.id,u.display_name,u.role AS base_role,'+teamRoleSql+',EXISTS(SELECT 1 FROM account_suspensions a WHERE a.user_id=u.id) AS suspended,'+workerCapacitySQL('u',env.WORKER_MAX_ACTIVE_TICKETS)+' AS capacity,EXISTS(SELECT 1 FROM worker_presence p WHERE p.worker_id=u.id AND p.available=1 AND p.updated_at<=? AND (p.updated_at>? OR '+persistentPresenceSQL('p')+')) AS attendance_on,(SELECT COUNT(DISTINCT customer_id) FROM orders o WHERE o.assigned_to=u.id AND o.status IN (\'claimed\',\'confirmed\',\'processing\')) AS active_tickets,(SELECT COALESCE(SUM(worker_share),0) FROM '+earnedSource+' s WHERE s.worker_id=u.id) AS worker_earned FROM users u WHERE u.id>? ORDER BY u.id LIMIT 101').bind(now(),now()-PRESENCE_TTL,after).all()).results;
  const page=await Promise.all(rows.slice(0,100).map(async u=>({...u,role:u.id===user.id?user.role:roleFor(u,env),worker_ref:(await hash(u.id)).slice(0,12)})));
  return json({members:page,next:rows.length>100?page.at(-1).id:null});
 }
 if(p==='/api/team/capacity'&&m==='POST'){
  if(user.role!=='owner')return err('Akses owner diperlukan.',403);
  const b=await body(r);
  if(!b||Object.keys(b).some(k=>!['user_id','capacity'].includes(k))||!validId(b.user_id)||!Number.isInteger(b.capacity)||b.capacity<1||b.capacity>5)return err('Kapasitas tiket harus 1–5.',400);
  const protectedOwner=await ownerTarget(b.user_id,env);if(protectedOwner===null)return err('Role Discord target belum terverifikasi.',503);if(protectedOwner)return err('Target Owner tidak dapat diatur.',400);
  const target=await env.DB.prepare("SELECT u.id,"+workerCapacitySQL('u',env.WORKER_MAX_ACTIVE_TICKETS)+" AS capacity FROM users u WHERE u.id=? AND u.role='worker' AND NOT EXISTS(SELECT 1 FROM account_suspensions s WHERE s.user_id=u.id)").bind(b.user_id).first();
  if(!target)return err('Penjoki aktif tidak ditemukan.',404);
  const result=await env.DB.prepare("INSERT INTO audit_events(actor_id,action,target_id,created_at) SELECT ?,?,u.id,? FROM users u WHERE u.id=? AND u.role='worker' AND NOT EXISTS(SELECT 1 FROM account_suspensions s WHERE s.user_id=u.id) AND "+workerCapacitySQL('u',env.WORKER_MAX_ACTIVE_TICKETS)+"<>?").bind(user.id,'worker:capacity:'+b.capacity,now(),b.user_id,b.capacity).run();
  if(!result.meta.changes){const current=await env.DB.prepare("SELECT "+workerCapacitySQL('u',env.WORKER_MAX_ACTIVE_TICKETS)+" AS capacity FROM users u WHERE u.id=? AND u.role='worker' AND NOT EXISTS(SELECT 1 FROM account_suspensions s WHERE s.user_id=u.id)").bind(b.user_id).first();if(current?.capacity!==b.capacity)return err('Kapasitas atau role telah berubah.',409);}
  return json({ok:true,changed:Boolean(result.meta.changes),capacity:b.capacity});
 }
 if(p==='/api/team/suspension'&&m==='POST'){
  if(user.role!=='owner')return err('Akses owner diperlukan.',403);
  const b=await body(r);
  if(!b||Object.keys(b).some(k=>!['user_id','suspended'].includes(k))||!validId(b.user_id)||typeof b.suspended!=='boolean')return err('Target tidak valid.',400);
  const protectedOwner=await ownerTarget(b.user_id,env);if(protectedOwner===null)return err('Role Discord target belum terverifikasi.',503);if(protectedOwner)return err('Target Owner tidak dapat ditangguhkan.',400);
  if(!await env.DB.prepare('SELECT id FROM users WHERE id=?').bind(b.user_id).first())return err('Pengguna belum terdaftar.',404);
  const t=now();
  const change=b.suspended
   ?env.DB.prepare('INSERT INTO account_suspensions(user_id,suspended_by,suspended_at) VALUES(?,?,?) ON CONFLICT(user_id) DO NOTHING').bind(b.user_id,user.id,t)
   :env.DB.prepare('DELETE FROM account_suspensions WHERE user_id=?').bind(b.user_id);
  const result=await env.DB.batch([change,env.DB.prepare("INSERT INTO audit_events(actor_id,action,target_id,created_at) SELECT ?,?,?,? WHERE changes()=1").bind(user.id,b.suspended?'account:active->suspended':'account:suspended->active',b.user_id,t)]);
  return json({ok:true,changed:Boolean(result[0].meta.changes),suspended:b.suspended});
 }
 if(!bot&&p==='/api/team/seller-review/approve'&&m==='POST'){
  if(user.role!=='owner')return err('Khusus Owner.',403);
  const b=await body(r);
  if(!b||Object.keys(b).some(k=>!['user_id','order_id','confirmed'].includes(k))||!validId(b.user_id)||typeof b.order_id!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(b.order_id)||b.confirmed!==true||explicitOwner(b.user_id,env))return err('Pendaftaran atau konfirmasi tidak valid.',400);
  const membership=await guildMembership(env,b.user_id,env.DISCORD_MEMBERSHIP_FETCH||fetch);
  if(membership.status!==200)return err('Role Discord target belum terverifikasi.',membership.status===503?503:409);
  if(discordOwnerRole(membership)||membership.roles.includes(DISCORD_STAFF_ROLES.worker)||membership.roles.includes(DISCORD_STAFF_ROLES.management)||!membership.roles.includes(DISCORD_STAFF_ROLES.seller))return err('Pastikan target memiliki role Seller Discord yang benar dan bukan staff lain.',409);
  return await approveSellerEnrollment(env.DB,user,b.user_id,b.order_id,now())?json({ok:true}):err('Pendaftaran terbaru belum memenuhi syarat atau sudah berubah.',409);
 }
 if(p==='/api/team/role'&&m==='POST'){
  if(user.role!=='owner')return err('Akses owner diperlukan.',403);
  const b=await body(r);if(!b||!validId(b.user_id)||!['customer','worker','seller','management','management_worker'].includes(b.role))return err('Peran atau pengguna tidak valid.',400);
  const protectedOwner=await ownerTarget(b.user_id,env);if(protectedOwner===null)return err('Role Discord target belum terverifikasi.',503);if(protectedOwner)return err('Role Owner dikelola melalui Discord.',400);
  const target=await env.DB.prepare('SELECT id FROM users WHERE id=?').bind(b.user_id).first();
  if(!target)return err('Pengguna belum terdaftar.',404);
  if(b.role==='management_worker'){
   const member=await guildMembership(env,b.user_id,env.DISCORD_MEMBERSHIP_FETCH||fetch);
   if(member.status!==200||!discordWorkerRole(member)||!member.roles.includes(DISCORD_STAFF_ROLES.management))return err('Kedua role Discord harus terverifikasi.',member.status===503?503:403);
   const t=now();const before="u.role||':'||CASE WHEN EXISTS(SELECT 1 FROM management_grants g WHERE g.user_id=u.id) THEN 'management' ELSE '' END";
   try{await env.DB.batch([
    env.DB.prepare("INSERT INTO audit_events(actor_id,action,target_id,created_at) SELECT ?,'role:'||("+before+")||'->management_worker',u.id,? FROM users u WHERE u.id=? AND u.role IN ('customer','worker') AND ("+before+")<>'worker:management' AND NOT EXISTS(SELECT 1 FROM account_suspensions a WHERE a.user_id=u.id)").bind(user.id,t,b.user_id),
    env.DB.prepare("DELETE FROM sessions WHERE user_id=? AND changes()=1").bind(b.user_id),
    env.DB.prepare("INSERT INTO management_grants(user_id,granted_at) SELECT u.id,? FROM users u WHERE u.id=? AND u.role IN ('customer','worker') AND NOT EXISTS(SELECT 1 FROM account_suspensions a WHERE a.user_id=u.id) AND NOT EXISTS(SELECT 1 FROM management_grants g WHERE g.user_id=u.id)").bind(t,b.user_id),
    env.DB.prepare("UPDATE users SET role='worker' WHERE id=? AND role IN ('customer','worker') AND EXISTS(SELECT 1 FROM management_grants g WHERE g.user_id=users.id) AND NOT EXISTS(SELECT 1 FROM account_suspensions a WHERE a.user_id=users.id)").bind(b.user_id)
   ]);}catch(e){if(String(e.message).includes('worker_has_active_orders'))return err('Grant Management baru masih dibatasi skema saat ada order aktif.',409);throw e;}
   const actual=await env.DB.prepare("SELECT 1 AS ok FROM users u JOIN management_grants g ON g.user_id=u.id WHERE u.id=? AND u.role='worker' AND NOT EXISTS(SELECT 1 FROM account_suspensions a WHERE a.user_id=u.id)").bind(b.user_id).first();return actual?json({ok:true}):err('Akun tidak memenuhi syarat; role Seller atau akun ditangguhkan tidak diubah.',409);
  }
  if(b.role!=='worker'&&await env.DB.prepare("SELECT id FROM orders WHERE assigned_to=? AND status IN ('claimed','confirmed','processing') LIMIT 1").bind(b.user_id).first())return err('Selesaikan atau alihkan pekerjaan aktif sebelum mencabut role penjoki.',409);
  const grant=b.role==='management'?env.DB.prepare('INSERT INTO management_grants(user_id,granted_at) VALUES(?,?) ON CONFLICT(user_id) DO UPDATE SET granted_at=excluded.granted_at').bind(b.user_id,now()):env.DB.prepare('DELETE FROM management_grants WHERE user_id=?').bind(b.user_id);
  try{await env.DB.batch([
   // Record the actual effective role before mutation, not a stale pre-read.
   env.DB.prepare("INSERT INTO audit_events(actor_id,action,target_id,created_at) SELECT ?,'role:'||("+teamRoleSql.replace(' AS role','')+")||'->'||?,u.id,? FROM users u WHERE u.id=? AND ("+teamRoleSql.replace(' AS role','')+")<>?").bind(user.id,b.role,now(),b.user_id,b.role),
   env.DB.prepare("DELETE FROM sessions WHERE user_id=? AND EXISTS(SELECT 1 FROM users u WHERE u.id=? AND ("+teamRoleSql.replace(' AS role','')+")<>?)").bind(b.user_id,b.user_id,b.role),
   env.DB.prepare('UPDATE users SET role=? WHERE id=?').bind(b.role==='management'?'customer':b.role,b.user_id),grant
  ]);}catch(e){if(String(e.message).includes('worker_has_active_orders'))return err('Penjoki masih memiliki order aktif.',409);throw e;}
  return json({ok:true});
 }
 return err('Endpoint tidak ditemukan.',404);
}
// frame-ancestors is enforced only in an HTTP CSP, not in a meta tag.
export function documentPolicy(path){
 const portal=['/portal.html','/portal-offline.html'].includes(path);
 const common="default-src 'self'; script-src 'self'; script-src-attr 'none'; object-src 'none'; frame-ancestors 'none'; frame-src 'none'; form-action 'self'; manifest-src 'self'; worker-src 'self'";
 return portal?common+"; base-uri 'none'; connect-src 'self'; style-src 'self'; font-src 'self'; img-src 'self'":
  common+"; base-uri 'self'; connect-src 'self' https://nexoraid-v4.nexoraid.workers.dev; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data: https://nexoraid-v4.nexoraid.workers.dev";
}
function documentSecurity(response,path){
 if(!/^text\/html(?:;|$)/i.test(response.headers.get('content-type')||''))return response;
 const headers=new Headers(response.headers);
 // Append (intersection), rather than replacing any existing asset policy.
 headers.append('content-security-policy',documentPolicy(path));
 headers.set('permissions-policy','camera=(), microphone=(), geolocation=(), payment=(), usb=()');

 headers.set('strict-transport-security','max-age=86400');
 headers.set('cross-origin-opener-policy','same-origin');
 headers.set('x-frame-options','DENY');
 headers.set('x-content-type-options','nosniff');
 headers.set('referrer-policy','no-referrer');
 return new Response(response.body,{status:response.status,statusText:response.statusText,headers});
}
export default {async fetch(r,env,ctx){const path=new URL(r.url).pathname;let response;if(path.startsWith('/api/diagnostics/frontend-'))return reportFrontendError(r,env,ctx);if(path.startsWith('/api/'))response=await serveApi(r,env,async(request,bindings)=>documentSecurity(await handle(request,bindings),path));else{try{response=documentSecurity(await handle(r,env),path);}catch{const requestId=crypto.randomUUID();console.error('nexoraid_request_failed',{method:r.method,request_id:requestId});const failure=err('Terjadi kesalahan layanan. Coba kembali.',500);const headers=new Headers(failure.headers);headers.set('x-request-id',requestId);response=new Response(failure.body,{status:failure.status,statusText:failure.statusText,headers});}}reportWebError(env,r,response,ctx);return response;}};
