// Optional, best-effort Discord alerts. Never forward raw log or request data.
const methods=new Set(['GET','POST','PUT','PATCH','DELETE','HEAD','OPTIONS']);
const operations=new Set(['order_detail','order_payment','order_status','order_ticket','order_assign','order_quote','order_evidence','order_cancel','order_archive','order_handoff','order_finance','order_cost_basis','order_seller_fee','workspace_refund','workspace_receipt_refund','workspace_completed_refund','workspace_reject_receipt','workspace_support','workspace_review','workspace_timeline','workspace_receipt','attachment_payment','attachment_work','collaboration_read','collaboration_message','collaboration_plan','customer_checkout','customer_cart','customer_saved','catalog_read','catalog_image','health','oauth_login','oauth_callback','oauth_token_transport','oauth_identity_transport','oauth_identity_error','oauth_membership_unavailable','oauth_rate_limited','oauth_invalid_client','oauth_provider_error','oauth_invalid_redirect_uri','oauth_discord_unavailable']);
function createReporter({fetcher=(...args)=>fetch(...args),clock=()=>Date.now(),dedupStore}={}){
 const seen=new Map(),inFlight=new Set(); let windowStart=0,count=0,blockedUntil=0;
 const isSeen=(k,n)=>dedupStore?dedupStore.has(k,n):(seen.has(k)&&n-seen.get(k)<60000);
 const markSeen=(k,n)=>{if(dedupStore){dedupStore.set(k,n);return;}if(seen.size>=128)seen.delete(seen.keys().next().value);seen.set(k,n);};
 const allowed=new Set(['website','api','oauth','checkout','payments','dashboard','tickets','finance','sync','database','security','catalog','bot','discord','music','ai','startup','shutdown','assignment','interaction','frontend_js','frontend_promise','frontend_script','general']);
 return async function report(url,{source,level='ERROR',category='general',status,method,requestId,operation}={}){
  if(typeof url!=='string'||!/^https:\/\/discord\.com\/api\/(?:v\d+\/)?webhooks\/\d{17,20}\/[A-Za-z0-9_-]+$/.test(url))return false;
  if(!['WEB','BOT'].includes(source)||!['ERROR','WARN','CRITICAL'].includes(level))return false;
  category=allowed.has(category)?category:'general';
  const now=clock();if(now<blockedUntil)return false;
  if(now-windowStart>=60000){windowStart=now;count=0;}
  const safeStatus=Number.isInteger(status)&&status>=500&&status<=599?status:0;
 const safeMethod=methods.has(method)?method:'',safeOperation=operations.has(operation)?operation:'';
 const key=[source,level,category,safeStatus,safeMethod,safeOperation].join(':');
  if(count>=8||inFlight.has(key)||isSeen(key,now))return false;
  inFlight.add(key);count++;
  const fields=[{name:'Source',value:source,inline:true},{name:'Category',value:category,inline:true},{name:'Severity',value:level,inline:true}];
  if(Number.isInteger(status)&&status>=500&&status<=599)fields.push({name:'HTTP',value:String(status),inline:true});
  if(safeMethod)fields.push({name:'Method',value:safeMethod,inline:true});
  if(safeOperation)fields.push({name:'Operation',value:safeOperation,inline:true});
  if(typeof requestId==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(requestId))fields.push({name:'Request ID',value:requestId});
  try{
   const response=await fetcher(url,{method:'POST',redirect:'error',headers:{'content-type':'application/json'},signal:AbortSignal.timeout(2500),body:JSON.stringify({username:'NEXORAID '+source+' Monitor',allowed_mentions:{parse:[]},embeds:[{title:'NEXORAID '+source+' | '+level,color:level==='WARN'?0xf59e0b:0xdc2626,fields,timestamp:new Date(now).toISOString(),footer:{text:'See private runtime logs for details'}}]})});
   if(response.status===429){const delay=Number(response.headers?.get('retry-after'));blockedUntil=Math.max(blockedUntil,clock()+Math.max(60000,Number.isFinite(delay)?delay*1000:0));}
   if(response.ok===true){markSeen(key,clock());return true;}return false;
  }catch{return false;}finally{inFlight.delete(key);}
 };
}

const report=createReporter();
function categoryFor(path){
 if(/^\/(?:api\/)?(?:auth|oauth|login)(?:\/|$)/i.test(path))return 'oauth';
 if(/checkout/i.test(path))return 'checkout';
 if(/payment/i.test(path))return 'payments';
 if(/ticket/i.test(path))return 'tickets';
 if(/finance|payout|ledger/i.test(path))return 'finance';
 if(/\/api\/(?:workspace|team|owner|portal)/i.test(path))return 'dashboard';
 if(/\/api\/(?:bot|sync)/i.test(path))return 'sync';
 if(/catalog/i.test(path))return 'catalog';
 return path.startsWith('/api/')?'api':'website';
}
// Map exact route shapes to finite internal labels; never include IDs, paths, query values or raw errors.
function operationFor(path){
 const exact={'/api/customer/checkout':'customer_checkout','/api/customer/cart':'customer_cart','/api/customer/saved':'customer_saved','/api/catalog':'catalog_read','/api/health':'health','/api/auth/login':'oauth_login','/api/auth/callback':'oauth_callback'};
 if(Object.hasOwn(exact,path))return exact[path];
 if(/^\/api\/catalog\/images\/[a-z0-9-]{1,100}$/.test(path))return 'catalog_image';
 const match=path.match(/^\/api\/orders\/[a-f0-9-]{36}(?:\/(payment|status|ticket|assign|quote|evidence|cancel|archive|handoff|finance|cost-basis|seller-fee))?$/i);
 if(match)return 'order_'+(match[1]?.toLowerCase().replaceAll('-','_')||'detail');
 const workspace=path.match(/^\/api\/workspace\/orders\/[a-f0-9-]{36}\/(receipt|support|review|refund|timeline|reject-receipt|completed-refund|receipt-refund)$/i);
 if(workspace)return 'workspace_'+workspace[1].toLowerCase().replaceAll('-','_');
 const collaboration=path.match(/^\/api\/collaboration\/orders\/[a-f0-9-]{36}(?:\/(message|plan|attachment\/(payment|work)))?$/i);
 if(collaboration)return collaboration[2]?'attachment_'+collaboration[2].toLowerCase():'collaboration_'+(collaboration[1]?.toLowerCase()||'read');
 return undefined;
}
// Only a fixed internal redirect code is recognized; no URL/query values are sent.
const providerFailures=new Set(['invalid_client','provider_error','token_transport','identity_transport','identity_error','membership_unavailable','rate_limited','invalid_redirect_uri','discord_unavailable']);
export function classifyWebError(request,response,maintenance=false){
 const path=new URL(request.url).pathname;
 if(response.status>=500){
  if(maintenance&&response.status===503&&(/^\/api\/auth\/(?:login|callback)$/.test(path)||response.headers.get('x-nexo-maintenance-fence')==='1'))return null;
  return {source:'WEB',category:categoryFor(path),operation:operationFor(path),status:response.status,method:request.method,requestId:response.headers.get('x-request-id')};
 }
 if(path==='/api/auth/callback'&&response.status===303){
  const location=response.headers.get('location')||'';
  if(location.startsWith('/portal.html?')){
   const code=new URL(location,'https://local.invalid').searchParams.get('login_error');
   if(providerFailures.has(code))return {source:'WEB',category:'oauth',level:'WARN',operation:'oauth_'+code,method:request.method,requestId:response.headers.get('x-request-id')};
  }
 }
 return null;
}
export function reportWebError(env,request,response,ctx,send=report){
 if(!env?.NEXORAID_WEB_ERROR_WEBHOOK_URL||typeof ctx?.waitUntil!=='function')return;
 const event=classifyWebError(request,response,env.MAINTENANCE_MODE==='true');
 if(!event)return;
 try{ctx.waitUntil(Promise.resolve().then(()=>send(env.NEXORAID_WEB_ERROR_WEBHOOK_URL,event)).catch(()=>false));}catch{/* Best-effort only. */}
}
export {createReporter,categoryFor};

// Anonymous browser signals are untrusted diagnostics, never acceptance evidence.
// No request body, session lookup, D1 write, URL, IP or error text is forwarded.
const frontendKinds=new Map([['/api/diagnostics/frontend-js','frontend_js'],['/api/diagnostics/frontend-promise','frontend_promise'],['/api/diagnostics/frontend-script','frontend_script']]);
export async function reportFrontendError(request,env,ctx,send=report){
 const result=status=>new Response(null,{status,headers:{'cache-control':'no-store','x-content-type-options':'nosniff','referrer-policy':'no-referrer'}});
 const url=new URL(request.url),kind=frontendKinds.get(url.pathname);
 if(!kind)return result(404);
 if(request.method!=='POST')return result(405);
 if(!env?.PUBLIC_ORIGIN||url.origin!==env.PUBLIC_ORIGIN||url.search||request.headers.get('origin')!==url.origin||request.headers.get('sec-fetch-site')!=='same-origin')return result(403);
 const length=request.headers.get('content-length');
 if(request.body!==null||(length!==null&&length!=='0'))return result(400);
 if(!env.NEXORAID_WEB_ERROR_WEBHOOK_URL||typeof ctx?.waitUntil!=='function')return result(204);
 const ip=request.headers.get(env.NEXORAID_CLIENT_IP_HEADER||'cf-connecting-ip')||'',limiter=env.PUBLIC_CATALOG_LIMIT;
 if(!/^[0-9a-f:.]{2,64}$/i.test(ip)||typeof limiter?.limit!=='function')return result(204);
 try{
  const hash=new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode('nexoraid:frontend:'+ip.toLowerCase())));
  const key='frontend:'+Array.from(hash,n=>n.toString(16).padStart(2,'0')).join('');
  if((await limiter.limit({key}))?.success!==true)return result(204);
 }catch{return result(204);}
 try{ctx.waitUntil(Promise.resolve().then(()=>send(env.NEXORAID_WEB_ERROR_WEBHOOK_URL,{source:'WEB',category:kind,level:'WARN'})).catch(()=>false));}catch{}
 return result(204);
}
