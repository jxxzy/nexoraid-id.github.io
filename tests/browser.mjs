// Run after npm run build, with playwright and Chromium installed.
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import assert from 'node:assert/strict';
const port=4173;const url='http://127.0.0.1:'+port+'/';
const server=spawn(process.execPath,['scripts/serve.mjs'],{env:{...process.env,PORT:String(port)},stdio:'ignore'});
let browser;
try{
  for(let i=0;i<40;i++){try{if((await fetch(url)).ok)break;}catch{}await new Promise(r=>setTimeout(r,250));}
  browser=await chromium.launch({headless:true});
  // Exercise HTTP CSP in Chromium, not just string/header assertions.
  const {documentPolicy}=await import('../v4/worker.mjs');
  const cspContext=await browser.newContext();
  try{
   const cspPage=await cspContext.newPage(),origin='http://127.0.0.1:'+port;
   await cspContext.route(origin+'/csp-probe.js',route=>route.fulfill({contentType:'text/javascript',body:'window.allowedScript=true;'}));
   await cspContext.route(origin+'/portal.html',route=>route.fulfill({contentType:'text/html',headers:{'content-security-policy':documentPolicy('/portal.html')},body:'<!doctype html><script src="/csp-probe.js"></script><script>window.blockedInline=true;</script><button id="probe" onclick="window.blockedHandler=true">Probe</button><iframe src="/index.html"></iframe>'}));
   await cspPage.goto(origin+'/portal.html');
   await cspPage.waitForFunction(()=>window.allowedScript===true);
   await cspPage.locator('#probe').click();
   assert.equal(await cspPage.evaluate(()=>typeof window.blockedInline),'undefined');
   assert.equal(await cspPage.evaluate(()=>typeof window.blockedHandler),'undefined');
   assert.ok(!cspPage.frames().some(f=>f.url()===origin+'/index.html'));
   await cspContext.unroute(origin+'/portal.html');
   await cspContext.route(origin+'/index.html',async route=>{
    const response=await route.fetch();
    await route.fulfill({response,headers:{...response.headers(),'content-security-policy':documentPolicy('/index.html')}});
   });
   await cspPage.goto(origin+'/index.html');
   await cspPage.locator('#homeSearchInput').fill('OptiWindows');
   await cspPage.locator('#homeSearchResults [data-suggestion]').first().waitFor();
   console.log('A71 Chromium: same-origin script works, inline scripts/handlers and frames denied; public search works under HTTP policy.');
  }finally{await cspContext.close();}


  const context=await browser.newContext({viewport:{width:390,height:844},reducedMotion:'reduce'});
  const page=await context.newPage();const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.goto(url+'index.html');await page.locator('#homeSearchInput').waitFor({timeout:10000});assert.equal(await page.locator('#navMenu > a').count(),8);assert.equal(await page.locator('#navMenu a[href="hypehostx.html"]').count(),1);assert.deepEqual(errors,[]);assert.equal(await page.locator('#featuredServices [data-compare]').count(),0);assert.equal(await page.locator('.ticker-track a').count(),4);assert.equal(await page.locator('.ticker-copy').isVisible(),false);await page.emulateMedia({reducedMotion:'no-preference'});await page.evaluate(()=>document.documentElement.classList.remove('motion-paused'));const ribbon=await page.locator('.ticker-track').evaluate(el=>{const [a,b]=el.children;return {animation:getComputedStyle(el).animationName,widthA:a.getBoundingClientRect().width,widthB:b.getBoundingClientRect().width,copy:getComputedStyle(b).display,nowrap:getComputedStyle(a).whiteSpace};});assert.equal(ribbon.animation,'category-scroll');assert.ok(Math.abs(ribbon.widthA-ribbon.widthB)<1,JSON.stringify(ribbon));assert.equal(ribbon.nowrap,'nowrap');assert.notEqual(ribbon.copy,'none');await page.emulateMedia({reducedMotion:'reduce'});assert.equal(await page.locator('#copyDialog').isVisible(),false);assert.deepEqual(await page.locator('#showcaseSection .showcase-card').evaluateAll(els=>els.map(el=>el.getAttribute('href'))),await page.locator('#featuredServices h3 a').evaluateAll(els=>els.map(el=>el.getAttribute('href'))));assert.ok((await page.locator('.directory-copy small').allTextContents()).every(s=>!/^0\d/.test(s)));assert.match(await page.locator('.home-price-note').innerText(),/Rp500/);assert.match(await page.locator('.showcase-disclaimer').innerText(),/Butuh bantuan memilih paket/);assert.equal(await page.locator('.showcase-disclaimer a').getAttribute('href'),'kontak.html');assert.doesNotMatch(await page.locator('main').innerText(),/Ilustrasi kategori, bukan bukti pengerjaan/);
  await page.locator('#homeSearchInput').fill('OptiWindows');await page.locator('#homeSearchResults [data-suggestion]').first().waitFor();assert.match(await page.locator('#homeSearchResults').innerText(),/OptiWindows/i);await page.keyboard.press('Escape');
  await page.locator('#navToggle').click();assert.equal(await page.locator('#navToggle').getAttribute('aria-expanded'),'true');assert.ok(await page.locator('#accountNav').isVisible());assert.equal(await page.locator('#accountNav').getAttribute('href'),'https://nexoraid-v4.nexoraid.workers.dev/portal.html');await page.keyboard.press('Escape');
  await context.route('**/api/login-status',r=>r.fulfill({headers:{'access-control-allow-origin':'*'},json:{maintenance:false,login_configured:true}}));
  await page.goto(url+'login.html');await page.locator('#login').waitFor();assert.ok(await page.locator('#login').isVisible());assert.equal(await page.locator('#login').getAttribute('href'),'https://nexoraid-v4.nexoraid.workers.dev/api/auth/login');assert.deepEqual(await page.locator('.role-grid strong').allTextContents(),['Pelanggan','Penjoki','Manajemen','Pemilik','Penjual']);assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await page.goto(url+'layanan.html?category=gaming&sub=gta-heists');await page.locator('#serviceSubcategory').waitFor();assert.equal(await page.locator('#serviceSubcategory').inputValue(),'gta-heists');assert.equal(await page.locator('#serviceGrid article').count(),1);await page.locator('#serviceSubcategory').selectOption('gta-bundles');assert.match(page.url(),/sub=gta-bundles/);await page.goBack();assert.equal(await page.locator('#serviceSubcategory').inputValue(),'gta-heists');
  await page.goto(url+'layanan.html?category=software');
  await page.locator('#serviceGrid [data-basket="optiwindows"]').waitFor();
  assert.equal(await page.locator('#serviceGrid [data-compare]').count(),0);await page.locator('.catalog-options > summary').click();await page.locator('#compareMode').check();await page.locator('#serviceGrid [data-compare="optiwindows"]').click();
  await page.reload();await page.locator('.catalog-options > summary').click();await page.locator('#compareMode').check();await page.locator('#serviceGrid [data-compare="optiwindows"][aria-pressed="true"]').waitFor();
  await page.locator('#serviceGrid [data-favorite="optiwindows"]').click();
  // Cross-tab changes must not be overwritten by catalog render or discard custom IDs absent from fallback.
  const otherTab=await context.newPage();
  try{
   await otherTab.goto(url+'layanan.html?category=software');
   await otherTab.locator('#serviceGrid [data-favorite="optiwindows"]').waitFor();
   await otherTab.evaluate(()=>{localStorage.setItem('nexoraid-compare',JSON.stringify(['optiwindows','custom-offline-test']));localStorage.setItem('nexoraid-favorites',JSON.stringify(['custom-offline-test']));});
   await page.locator('#compareTable [data-remove-compare="custom-offline-test"]').waitFor();
   await page.locator('#serviceGrid [data-favorite="optiwindows"][aria-pressed="false"]').waitFor();
   await page.locator('#serviceGrid [data-favorite="optiwindows"]').click();
   assert.deepEqual(await page.evaluate(()=>JSON.parse(localStorage.getItem('nexoraid-favorites'))),['custom-offline-test','optiwindows']);
   await page.locator('#compareTable [data-remove-compare="custom-offline-test"]').click();
   assert.deepEqual(await page.evaluate(()=>JSON.parse(localStorage.getItem('nexoraid-compare'))),['optiwindows']);
   // WEB-295: the 51st favorite is explicitly rejected rather than silently evicting one.
   const full=Array.from({length:50},(_,i)=>'custom-test-'+i);
   await otherTab.evaluate(ids=>localStorage.setItem('nexoraid-favorites',JSON.stringify(ids)),full);
   await page.locator('#serviceGrid [data-favorite="optiwindows"][aria-pressed="false"]').waitFor();
   await page.locator('#serviceGrid [data-favorite="optiwindows"]').click();
   await page.locator('#toast.visible').filter({hasText:'Batas 50 favorit'}).waitFor();
   assert.deepEqual(await page.evaluate(()=>JSON.parse(localStorage.getItem('nexoraid-favorites'))),full);
   await otherTab.evaluate(()=>localStorage.setItem('nexoraid-favorites',JSON.stringify(['custom-offline-test','optiwindows'])));
   await page.locator('#serviceGrid [data-favorite="optiwindows"][aria-pressed="true"]').waitFor();
  }finally{await otherTab.close();}
  await page.locator('#savedOnly').check();await page.locator('#serviceGrid [data-basket="optiwindows"]').waitFor();assert.equal(await page.locator('#serviceGrid article').count(),1);
  await page.locator('#serviceGrid [data-basket="optiwindows"]').click();await page.goto(url+'keranjang.html');await page.locator('[data-quantity="optiwindows"]').waitFor();
  await page.locator('[data-quantity="optiwindows"]').fill('2');await page.locator('[data-quantity="optiwindows"]').press('Tab');
  assert.match(await page.locator('#basketTotal').innerText(),/300\.000/);assert.match(await page.locator('#basketTotal').innerText(),/300\.500/);assert.equal(await page.locator('#basketCheckoutReason').isVisible(),true);
  // WEB-300: actual basket quantity changes in a second tab update totals in the first.
  const basketTab=await context.newPage();
  try{
   await basketTab.goto(url+'keranjang.html');
   await basketTab.locator('[data-quantity="optiwindows"]').waitFor();
   await basketTab.locator('[data-quantity="optiwindows"]').fill('3');await basketTab.locator('[data-quantity="optiwindows"]').press('Tab');
   await page.waitForFunction(()=>document.querySelector('[data-quantity="optiwindows"]')?.value==='3');
   assert.match(await page.locator('#basketTotal').innerText(),/450\.000/);assert.match(await page.locator('#basketNav').innerText(),/\(3\)/);
   await basketTab.locator('[data-quantity="optiwindows"]').fill('2');await basketTab.locator('[data-quantity="optiwindows"]').press('Tab');
   await page.waitForFunction(()=>document.querySelector('[data-quantity="optiwindows"]')?.value==='2');
   assert.match(await page.locator('#basketTotal').innerText(),/300\.000/);
  }finally{await basketTab.close();}
  // Mobile product detail must stay expanded across the static-to-interactive transition.
  let releaseSparkApp;
  const sparkAppGate=new Promise(resolve=>{releaseSparkApp=resolve;});
  const delaySparkApp=async route=>{await sparkAppGate;await route.continue();};
  await page.route('**/app.js',delaySparkApp);
  try{
   await page.goto(url+'layanan-gta-nexo-spark.html',{waitUntil:'commit'});
   await page.locator('#detailContent .spec-list').waitFor({state:'visible'});
   assert.match(await page.locator('#detailContent .spec-list').innerText(),/5X HEIST/);
  }finally{releaseSparkApp();}
  await page.locator('#buyNow').waitFor();
  await page.unroute('**/app.js',delaySparkApp);
  for(const width of [320,390,600]){
   await page.setViewportSize({width,height:844});
   const details=page.locator('#detailContent .detail-info .spec-list');
   assert.equal(await details.isVisible(),true,'NEXO SPARK detail hidden after hydration at '+width);
   assert.match(await details.innerText(),/5X HEIST/);
   assert.match(await details.innerText(),/Bonus \+50 RANK/);
   assert.ok(await page.evaluate(()=>document.querySelector('.detail-main').getBoundingClientRect().bottom<=document.querySelector('#pesan').getBoundingClientRect().top+1),'Order panel must follow detail on mobile at '+width);
  }
  await page.setViewportSize({width:390,height:844});
  assert.equal(await page.locator('#buyNow').isEnabled(),true);
  assert.ok(!new URL(page.url()).hash,'Detail navigation must not jump to order anchor');
  await page.goto(url+'layanan-gta-heist.html');await page.locator('#orderVariant').waitFor();await page.locator('#orderVariant').selectOption('gta-heist-login-40');assert.match(await page.locator('#orderEstimate').innerText(),/100\.000/);assert.equal(await page.locator('#buyNow').isEnabled(),true);assert.equal(await page.locator('#detailContent [data-basket="gta-heist-login-40"]').count(),1);await page.locator('#orderVariant').selectOption('gta-heist-mabar-40');assert.match(await page.locator('#orderEstimate').innerText(),/120\.000/);
  await page.goto(url+'layanan-gta-rank.html');await page.locator('#orderVariant').selectOption('gta-rank-v-100-rank');await page.locator('#orderQuantity').fill('2');assert.match(await page.locator('#orderEstimate').innerText(),/25\.998/);
  await page.locator('#detailContent [data-basket="gta-rank-v-100-rank"]').click();await page.goto(url+'keranjang.html');await page.locator('[data-quantity="gta-rank-v-100-rank"]').waitFor();assert.equal(await page.locator('[data-quantity="gta-rank-v-100-rank"]').inputValue(),'2');await page.locator('[data-basket-select="optiwindows"]').uncheck();assert.equal(await page.locator('#basketCheckout').innerText(),'Checkout (1)');assert.equal(await page.locator('#basketGrand').innerText(),'Rp26.498');await page.locator('[data-step-id="gta-rank-v-100-rank"][data-basket-step="1"]').click();assert.equal(await page.locator('[data-quantity="gta-rank-v-100-rank"]').inputValue(),'3');await page.locator('#basketSelectAll').check();assert.equal(await page.locator('#basketCheckout').innerText(),'Checkout (2)');assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await page.goto(url+'detail.html?id=optiwindows');await page.locator('#orderQuantity').waitFor();assert.match(await page.locator('h1').innerText(),/OptiWindows/);assert.equal(await page.locator('.related-section [data-compare]').count(),0);assert.equal(await page.locator('#buyNow').isVisible(),true);assert.equal(await page.locator('#orderPlatform').isVisible(),false);assert.equal(await page.locator('#orderRequest').isVisible(),false);await page.locator('.purchase-help > summary').click();assert.equal(await page.locator('#orderPlatform').isVisible(),true);await page.locator('.purchase-help > summary').click();
  for(const name of ['harga','promo','tentang','kontak','kebijakan','cara-order','seller','faq']){const response=await page.goto(url+name+'.html');assert.ok(response.ok(),name);await page.locator('h1').waitFor();}
  assert.deepEqual(errors,[]);
  const desktop=await browser.newContext({viewport:{width:1440,height:900},reducedMotion:'reduce'});const desktopPage=await desktop.newPage();desktopPage.on('pageerror',e=>errors.push(e.message));
  await desktopPage.goto(url+'index.html');await desktopPage.locator('#homeSearchInput').waitFor();assert.ok(await desktopPage.locator('#navMenu').isVisible());assert.ok(await desktopPage.locator('#accountNav').isVisible());assert.equal(await desktopPage.locator('#accountNav').getAttribute('href'),'https://nexoraid-v4.nexoraid.workers.dev/portal.html');
  await desktop.route('**/api/login-status',r=>r.fulfill({headers:{'access-control-allow-origin':'*'},json:{maintenance:false,login_configured:true}}));
  await desktopPage.goto(url+'login.html');await desktopPage.locator('#login').waitFor();assert.ok(await desktopPage.locator('#login').isVisible());assert.ok(await desktopPage.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  // Public login switches full-screen states with no active OAuth link during maintenance.
  for(const [ctx,p] of [[context,page],[desktop,desktopPage]]){
   await ctx.unroute('**/api/login-status');
   await ctx.route('**/api/login-status',r=>r.fulfill({headers:{'access-control-allow-origin':'*'},json:{maintenance:true,login_configured:true}}));
   await p.goto(url+'login.html');await p.locator('body[data-login-state=maintenance]').waitFor();
   assert.equal(await p.locator('#login').isVisible(),false);assert.ok(await p.locator('[data-availability=maintenance] h1').isVisible());assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
   await ctx.unroute('**/api/login-status');await ctx.route('**/api/login-status',r=>r.fulfill({headers:{'access-control-allow-origin':'*'},status:503,body:'unavailable'}));
   await p.locator('.availability-retry').click();await p.locator('body[data-login-state=unavailable]').waitFor();assert.equal(await p.locator('#login').isVisible(),false);
   await ctx.unroute('**/api/login-status');await ctx.route('**/api/login-status',r=>r.fulfill({headers:{'access-control-allow-origin':'*'},json:{maintenance:false,login_configured:true}}));
   await p.locator('.availability-retry').click();await p.locator('#login').waitFor();assert.equal(await p.locator('#loginAvailability').isVisible(),false);
  }
  // Exercise the authenticated portal with controlled API fixtures, never production user data.
  const {readFile}=await import('node:fs/promises');
  const portalFiles=Object.fromEntries(await Promise.all(['portal.html','portal.css','portal.mjs','portal-ui.mjs','portal-core.mjs'].map(async name=>[name,await readFile(new URL('../v4/'+name,import.meta.url),'utf8')])));
  // Deterministic raw portal-shell budget; no claim about production network speed or Lighthouse.
  const portalBytes=Object.values(portalFiles).reduce((n,s)=>n+Buffer.byteLength(s),0);
  assert.ok(portalBytes<=153*1024,'Portal shell exceeds 153 KiB raw budget: '+portalBytes);
  console.log('Portal raw shell bytes:',portalBytes);
  for(const name of ['portal-customer-sync.mjs','portal-history.mjs','portal-business.mjs','portal-products.mjs','portal-owner.mjs','portal-inventory.mjs','portal-catalog-images.mjs','portal-seller-review.mjs','portal-seller-payout.mjs','portal-xlsx.mjs','portal-downloads.mjs']){portalFiles[name]=await readFile(new URL('../v4/'+name,import.meta.url),'utf8');assert.ok(Buffer.byteLength(portalFiles[name])<=16*1024,'Owner lazy module budget '+name);}
  // Login must become available before a slow health probe completes.
  // A failed identity check must offer recovery instead of hiding the login indefinitely.
  {
   const ctx=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,deviceScaleFactor:2,reducedMotion:'reduce'});
   try{
    const p=await ctx.newPage();p.on('pageerror',e=>errors.push(e.message));
    for(const name of ['portal.html','portal.css','portal.mjs','portal-ui.mjs','portal-core.mjs'])
     await p.route(target=>target.pathname==='/'+name,r=>r.fulfill({contentType:name.endsWith('.mjs')?'text/javascript':name.endsWith('.css')?'text/css':'text/html',body:portalFiles[name]}));
    let releaseHealth;const healthGate=new Promise(resolve=>releaseHealth=resolve);
    await p.route('**/api/health',async r=>{await healthGate;await r.fulfill({json:{login_configured:true,maintenance:false}});});
    await p.route('**/api/me',r=>r.fulfill({status:401,json:{error:'Unauthenticated fixture'}}));
    try{
     await p.goto(url+'portal.html?login_error=invalid_state');
     await p.locator('#login').waitFor({timeout:5000});
     assert.match(await p.locator('#status').innerText(),/Sesi login kedaluwarsa/);
     assert.equal(await p.locator('#login').getAttribute('href'),'/api/auth/login');
     const geometry=await p.evaluate(()=>({width:innerWidth,scroll:document.documentElement.scrollWidth,login:document.querySelector('#loginPanel').getBoundingClientRect().top,info:document.querySelector('.login-brand-panel').getBoundingClientRect().top,button:document.querySelector('#login').getBoundingClientRect().bottom,height:innerHeight}));
     assert.equal(geometry.width,390);assert.ok(geometry.scroll<=geometry.width,JSON.stringify(geometry));assert.ok(geometry.login<geometry.info&&geometry.button<=geometry.height,JSON.stringify(geometry));
    }finally{releaseHealth();}
    await p.unroute('**/api/me');
    await p.route('**/api/me',r=>r.fulfill({status:503,json:{error:'Koneksi sementara gagal.'}}));
    await p.goto(url+'portal.html');
    await p.getByRole('button',{name:'Coba lagi',exact:true}).waitFor();
    assert.match(await p.locator('#status').innerText(),/Koneksi sementara gagal/);
    assert.equal(await p.locator('#login').isVisible(),false);
    await p.unroute('**/api/me');
    await p.route('**/api/me',r=>r.fulfill({status:401,json:{error:'Unauthenticated fixture'}}));
    await p.getByRole('button',{name:'Coba lagi',exact:true}).click();
    await p.locator('#login').waitFor();
    assert.deepEqual(errors,[]);
   }finally{await ctx.close();}
  }
  for(const role of ['owner','management','worker','seller','customer']){
   const ctx=await browser.newContext({viewport:{width:390,height:844},reducedMotion:'reduce'});
   const p=await ctx.newPage();p.on('pageerror',e=>errors.push(e.message));
   await p.route('**/portal.html',r=>r.fulfill({contentType:'text/html',body:portalFiles['portal.html']}));
   await p.route('**/portal.css',r=>r.fulfill({contentType:'text/css',body:portalFiles['portal.css']}));
   await p.route('**/portal.mjs',r=>r.fulfill({contentType:'text/javascript',body:portalFiles['portal.mjs']}));
   await p.route('**/portal-ui.mjs',r=>r.fulfill({contentType:'text/javascript',body:portalFiles['portal-ui.mjs']}));
   await p.route('**/portal-core.mjs',r=>r.fulfill({contentType:'text/javascript',body:portalFiles['portal-core.mjs']}));
   for(const name of ['portal-customer-sync.mjs','portal-history.mjs','portal-business.mjs','portal-products.mjs','portal-owner.mjs','portal-inventory.mjs','portal-catalog-images.mjs','portal-seller-review.mjs','portal-seller-payout.mjs','portal-xlsx.mjs','portal-downloads.mjs'])await p.route('**/'+name,r=>r.fulfill({contentType:'text/javascript',body:portalFiles[name]}));
   let xlsxRequests=0;p.on('request',r=>{if(new URL(r.url()).pathname.endsWith('/portal-xlsx.mjs'))xlsxRequests++;});
   const order={id:'11111111-1111-4111-8111-111111111111',service_id:'gta-heist',quantity:1,status:'requested',customer_id:role==='seller'?'seller-id':'customer-id',created_at:1,estimate:15000,invoice_amount:null,payment_state:null};
   await p.route('**/api/**',r=>{const path=new URL(r.request().url()).pathname;let data;
    if(path==='/api/health')data={login_configured:true};else if(path==='/api/me')data={user:{id:role+'-id',role,display_name:'Test '+role}};else if(path==='/api/catalog'||path==='/api/business/catalog')data={services:[{id:'gta-heist',name:'Heist',price:'Rp15.000',base_unit_amount:15000,enabled:true,promo_percent:0,...(role==='owner'&&new URL(r.request().url()).searchParams.get('all')==='1'?{owner_override:{amount:15000,enabled:false}}:{}),policy:{configured:true,warranty_days:null,warranty_terms:null,promo:null}},...(role==='owner'&&new URL(r.request().url()).searchParams.get('all')==='1'?[{id:'optiwindows',name:'OptiWindows',price:'Rp150.000',enabled:true,base_unit_amount:150000}]:[])],inventory_enabled:role==='owner'&&new URL(r.request().url()).searchParams.get('all')==='1'};else if(path==='/api/business/catalog-inventory')data={eligible:['optiwindows'],items:[{service_id:'optiwindows',on_hand:5,reserved:2,available:3}]};else if(path==='/api/team')data={members:[],next:null};else if(path==='/api/settlements')data={settlements:[],next:null,...(role==='owner'?{payments:{received:100500,refunded:0,net_received:100500,active_received:100500,active_received_orders:1}}:{})};else if(path==='/api/audit')data={events:[],next:null};else if(path==='/api/business/suppliers')data={suppliers:[]};else if(path==='/api/business/investors')data={capital:[],distributions:[]};else if(path==='/api/business/rental-stock')data={items:[]};else if(path==='/api/business/catalog-costs')data={items:[{service_id:'gta-heist',unit_cost:5000}]};else if(path==='/api/orders')data={orders:[order],next:null};else if(path==='/api/customer/saved')data={saved:[]};else if(path==='/api/customer/sessions')data={sessions:[{public_id:'session-1',device:'Windows · Chrome',current:true,expires_at:1900000000}]};else if(path==='/api/performance')data={items:[],scope:role==='worker'?'personal':'team'};else if(path==='/api/business/notifications')data={items:[],unread:0,latest:0};else if(path==='/api/dashboard')data={counts:{requested:1},total:1};else if(path==='/api/orders/'+order.id)data={order,evidence:null};else if(path.endsWith('/assignable'))data={workers:[{id:'111111111111111111',display_name:'Penjoki Uji',available:1}],truncated:false};else if(path.endsWith('/overview'))data={messages:[],attachments:[],plan:null};else if(path.endsWith('/ticket'))data={ticket:null,can_link:['customer','seller'].includes(role)};else if(path.endsWith('/timeline'))data={events:[{action:'order:create',created_at:1}],receipt:null,review:null,refund:null};else if(path==='/api/workspace/support')data={items:[],next:null};else if(path==='/api/workspace/payouts')data={items:[],next:null,balance:{earned:0,pending:0,paid:0,available:0}};else if(path==='/api/workspace/presence')data={available:true};else if(path==='/api/workspace/cash-ledger')data={opening:null,incoming:0,outgoing:0,estimated_balance:null,items:[],duplicate_references:[],requires_reconciliation:true};else if(path==='/api/workspace/expenses')data={items:[],next:null};else if(path==='/api/collaboration/calendar')data={items:[],truncated:false};else if(path==='/api/downloads/catalog')data={maintenance:false,categories:[{id:'cat-gta-vi-pc-port',slug:'gta-vi-pc-port',name:'GTA VI PC Port'}],items:[{id:'prod-gta-vi-pc-port',slug:'gta-vi-pc-port',name:'GTA VI PC Port',label:'experimental',status:'quarantined',visibility:'member',can_download:false,access_reason:'File dikarantina.'}],pagination:{page:1,limit:50,total:1,pages:1}};else if(path==='/api/downloads/history')data={history:[]};else if(path==='/api/downloads/admin/overview')data={products:[],reports:[],mirrors:[],stats:{total_authorizations:0,total_denials:0,open_reports:0},announcements:[],audits:[],r2_configured:false};else if(path==='/api/workspace/report')data={month:'2026-11',counts:[],workers:[],...(role==='owner'?{finance:{daily:[],received:0,refunded:0,paid_out:0,gross:0,owner_share:0,expenses:0,recorded_margin:0}}:{})};else return r.fulfill({status:404,json:{error:'Missing fixture'}});return r.fulfill({json:data});});
   const portalStart=Date.now();await p.goto(url+'portal.html');await p.locator('#orders article').waitFor();
   console.log('Fixture dashboard ready ms:',role,Date.now()-portalStart);
   assert.equal(await p.locator('html').getAttribute('lang'),'id');
   assert.equal(await p.getByRole('navigation',{name:'Menu dasbor'}).count(),1);
   assert.equal(await p.locator('#request').getByLabel('Layanan',{exact:true}).count(),1);
   assert.equal(await p.locator('#request').getByLabel('Jumlah',{exact:true}).count(),1);
   const navIntegrity=await p.locator('.dashboard-nav button[data-view]').evaluateAll(buttons=>buttons.every(b=>b.textContent.trim()&&document.getElementById(b.getAttribute('aria-controls'))));
   assert.equal(navIntegrity,true,'Navigation accessible relationship '+role);
   assert.equal(await p.locator('.dashboard-nav button[aria-pressed=true]').count(),1);assert.deepEqual(await p.locator('.role-grid strong').allTextContents(),['Pelanggan','Penjoki','Manajemen','Pemilik','Penjual']);
   // Shared controls exercise actual DOM events without creating orders or mutating the fixture.
   // A synthetic submit must not bypass required/range validation on the static request form.
   await p.evaluate(()=>{const form=document.querySelector('#request'),qty=form.querySelector('#quantity');qty.value='0';form.dispatchEvent(new Event('submit',{cancelable:true,bubbles:true}));qty.value='1';});
   assert.equal(await p.locator('#request').getAttribute('aria-busy'),null);
   if(role==='owner'){
    await p.locator('[data-view="team"]').click();
    await p.evaluate(()=>document.querySelector('#team').dispatchEvent(new Event('submit',{cancelable:true,bubbles:true})));
    assert.equal(await p.locator('#team').getAttribute('aria-busy'),null);
    await p.locator('[data-view="orders"]').click();
   }
   const controlResult=await p.evaluate(async()=>{
    const {createControls}=await import('/portal-ui.mjs'),errors=[],values=[],host=document.createElement('section');document.body.append(host);
    let release;const controls=createControls({onError:e=>errors.push(e.message)});
    const form=controls.fields(host,'Uji formulir',[{key:'name',label:'Nama',max:20},{key:'qty',label:'Jumlah',type:'number',min:1,upper:5},{key:'choice',label:'Pilihan',options:[['x','X'],['y','Y']],value:'y'}],async data=>{values.push(data);if(values.length===1){await new Promise(r=>release=r);throw Error('Uji validasi server');}});
    const submit=form.querySelector('button'),send=()=>form.dispatchEvent(new Event('submit',{cancelable:true,bubbles:true}));
    try{
     send();if(values.length!==0)throw Error('Invalid form submitted');
     form.elements.name.value='  Contoh  ';form.elements.qty.value='2';send();send();
     if(values.length!==1||!submit.disabled||form.getAttribute('aria-busy')!=='true')throw Error('Duplicate submission or busy state');
     release();await new Promise(r=>setTimeout(r,0));
     if(form.querySelector('[role=alert]')?.textContent!=='Uji validasi server'||submit.disabled)throw Error('Missing recoverable error');
     send();await new Promise(r=>setTimeout(r,0));
     if(form.querySelector('[role=alert]')||form.hasAttribute('aria-busy')||submit.disabled)throw Error('Stale form state');
     let actions=0,finish;const action=controls.button(host,'Uji aksi',async()=>{actions++;await new Promise(r=>finish=r);});
     const first=action.onclick();await action.onclick();if(actions!==1||!action.disabled)throw Error('Duplicate action');finish();await first;if(action.disabled||action.hasAttribute('aria-busy'))throw Error('Action not recovered');
     return {values,errors,actions};
    }finally{host.remove();}
   });
   assert.deepEqual(controlResult,{values:[{name:'Contoh',qty:2,choice:'y'},{name:'Contoh',qty:2,choice:'y'}],errors:['Uji validasi server'],actions:1});
   for(const width of [320,390,768,1024,1440]){await p.setViewportSize({width,height:900});assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'portal width '+width);assert.ok(await p.locator('#request').evaluate(el=>[...el.querySelectorAll('input,select,button')].every(c=>c.getBoundingClientRect().right<=el.getBoundingClientRect().right+1)),'form overflow '+width);}
   await p.setViewportSize({width:390,height:844});
   const skip=p.getByRole('link',{name:'Lewati menu dasbor'});await skip.focus();await skip.press('Enter');assert.equal(await p.locator('#globalSearchPanel').evaluate(el=>el===document.activeElement),true);
   await p.locator('#globalSearch').fill('Heist');await p.locator('#globalSearch').press('ArrowDown');assert.equal(await p.locator('#globalResults button').first().evaluate(el=>el===document.activeElement),true);
   await p.keyboard.press('Escape');assert.equal(await p.locator('#globalResults').isHidden(),true);assert.equal(await p.locator('#globalSearch').evaluate(el=>el===document.activeElement),true);assert.equal(await p.locator('#globalSearch').getAttribute('aria-expanded'),'false');
   await p.locator('#globalSearch').press('Enter');assert.equal(await p.locator('#globalResults').isVisible(),true);await p.getByRole('button',{name:'Layanan: Heist'}).click();if(['customer','seller'].includes(role)){await p.getByRole('heading',{name:'Isi keranjang'}).waitFor();await p.getByRole('button',{name:'Hapus',exact:true}).click();await p.locator('#exitCheckout').click();}else assert.equal(await p.locator('#service').inputValue(),'gta-heist');
   await p.locator('[data-view="calendar"]').click();await p.getByText('Tidak ada tenggat pada bulan ini.').waitFor();await p.locator('[data-view="orders"]').click();
   await p.keyboard.press('Control+k');assert.equal(await p.locator('#globalSearch').evaluate(el=>el===document.activeElement),true);
   assert.equal(await p.locator('#roleBadge').innerText(),{owner:'Pemilik',management:'Manajemen',worker:'Penjoki',seller:'Penjual',customer:'Pelanggan'}[role]);
   assert.equal(await p.locator('[data-view="finance"]').isVisible(),['owner','worker'].includes(role));assert.equal(await p.locator('[data-view="team"]').isVisible(),role==='owner');
   assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
   // Hold the authorized detail response: modal must open before the API completes.
   let releaseDetail;const detailGate=new Promise(resolve=>releaseDetail=resolve);
   const detailPattern='**/api/orders/'+order.id;
   const holdDetail=async r=>{await detailGate;await r.fallback();};
   await p.route(detailPattern,holdDetail);
   try{
    await p.getByRole('button',{name:['customer','seller'].includes(role)?'Lihat pesanan':'Detail & tindakan',exact:true}).click();
    await p.locator('#orderDialog[open]').waitFor();
    assert.equal(await p.locator('#orderDetail').getAttribute('aria-busy'),'true');
    assert.equal(await p.locator('#orderDetail form').count(),0);
   }finally{releaseDetail();await p.unroute(detailPattern,holdDetail);}
   await p.locator('#orderDetail[data-order-mode]').waitFor();
   assert.equal(await p.getByRole('button',{name:'Ambil pesanan',exact:true}).isVisible(),role==='worker');assert.equal(await p.getByRole('button',{name:'Batalkan permintaan',exact:true}).isVisible(),['customer','seller'].includes(role));assert.equal(await p.getByRole('heading',{name:'Tugaskan penjoki'}).isVisible(),['owner','management'].includes(role));if(['owner','management'].includes(role)){assert.equal(await p.getByLabel('Pilih penjoki').locator('option').count(),2);assert.equal(await p.getByRole('heading',{name:'Kirim pesan',exact:true,includeHidden:true}).count(),1);assert.equal(await p.getByRole('heading',{name:'Kirim pesan',exact:true}).count(),0);if(role==='owner')await p.locator('details[data-order-group=admin] > summary').click();await p.locator('details[data-order-group=operations] > summary').click();assert.equal(await p.getByRole('heading',{name:'Kirim pesan',exact:true}).count(),1);if(role==='owner')await p.locator('details[data-order-group=admin] > summary').click();}
   assert.equal(await p.locator('.qris-payment').count(),0);
   if(role==='owner'){
    assert.equal(await p.locator('#orderDetail .owner-order-summary').count(),1);
    const saved={...order};Object.assign(order,{direct_checkout:1,invoice_amount:15499,payment_state:'quoted',payment_claimed:0});
    await p.locator('#orderDetail .owner-order-summary').getByRole('button',{name:'Perbarui status'}).click();
    await p.getByRole('heading',{name:'Menunggu pembayaran',exact:true}).waitFor();
    assert.equal(await p.getByRole('heading',{name:'Verifikasi pembayaran manual',exact:true}).count(),0);
    assert.equal(await p.locator('#orderDetail details[data-order-group=details]').getAttribute('open'),null);
    assert.equal(await p.locator('#orderDetail details[data-order-group=admin]').getAttribute('open'),null);
    assert.equal(await p.locator('#orderDetail details[data-order-group=operations] > summary').isVisible(),false);
    assert.equal(await p.getByRole('heading',{name:'Atur tenggat',exact:true}).count(),0);
    assert.equal(await p.getByRole('button',{name:'Batalkan pesanan',exact:true}).count(),0);
    order.payment_claimed=1;
    await p.locator('#orderDetail .owner-order-summary').getByRole('button',{name:'Perbarui status'}).click();
    await p.getByRole('heading',{name:'Periksa pembayaran',exact:true}).waitFor();
    assert.equal(await p.getByRole('heading',{name:'Verifikasi pembayaran manual',exact:true}).isVisible(),true);
    assert.equal(await p.getByRole('button',{name:'Verifikasi pembayaran QRIS',exact:true}).isVisible(),true);
    assert.equal(await p.locator('#orderDetail details[data-order-group=admin]').getAttribute('open'),null);
    assert.equal(await p.getByRole('heading',{name:'Tiket Discord',exact:true}).count(),1);
    const keys=await p.locator('#orderDetail details[data-order-group]').evaluateAll(ds=>ds.map(d=>d.dataset.orderGroup));
    assert.equal(new Set(keys).size,keys.length);
    for(const k of Object.keys(order))delete order[k];Object.assign(order,saved);
   }
   await p.keyboard.press('Escape');await p.locator('#orderDialog').waitFor({state:'hidden'});order.status='confirmed';order.payment_state='quoted';order.invoice_amount=15000;
   await p.getByRole('button',{name:['customer','seller'].includes(role)?'Lihat pesanan':'Detail & tindakan',exact:true}).click();await p.locator('#orderDetail[data-order-mode]').waitFor();
   assert.equal(await p.locator('.qris-payment').isVisible(),['customer','seller'].includes(role));if(['customer','seller'].includes(role)){assert.equal(await p.locator('.customer-step h3').innerText(),'Bayar tagihan');assert.equal(await p.getByRole('button',{name:'Kirim laporan pembayaran'}).isVisible(),true);assert.equal(await p.locator('.customer-order-extra').getAttribute('open'),null);assert.equal(await p.locator('#requestPane').isHidden(),true);}
   if(['customer','seller'].includes(role)){const img=p.locator('.qris-payment img');await img.waitFor();assert.ok(await img.evaluate(e=>e.complete&&e.naturalWidth>0)||await img.evaluate(e=>new Promise(resolve=>{e.onload=()=>resolve(true);e.onerror=()=>resolve(false);})));assert.match(await p.locator('.qris-amount').innerText(),/15\.000/);}
   // Personal direct checkout must stay a buyer screen even for privileged accounts.
   await p.locator('#closeDetail').click();
   const savedOrder={...order};Object.assign(order,{customer_id:role+'-id',direct_checkout:1,status:'requested',payment_state:'quoted',invoice_amount:15500,base_amount:15000,service_fee:500,outstanding_amount:15500,payment_claimed:0});
   await p.getByRole('button',{name:['customer','seller'].includes(role)?'Lihat pesanan':'Detail & tindakan',exact:true}).click();
   await p.locator('#orderDetail[data-order-mode="buyer"] .qris-payment').waitFor();
   assert.equal(await p.locator('#orderDetail form:visible').count(),1);
   assert.equal(await p.locator('#orderDetail input[type=file]').count(),1);
   assert.equal(await p.locator('#orderDetail .customer-progress li').count(),4);
   assert.equal(await p.getByRole('button',{name:'Kirim bukti pembayaran'}).isVisible(),true);assert.equal(await p.locator('#orderDetail details.timeline').getAttribute('open'),null);assert.equal(await p.locator('#orderDetail details.timeline a:visible').count(),0);
   assert.equal(await p.getByRole('heading',{name:'Kirim pesan',exact:true}).count(),0);
   assert.equal(await p.getByRole('heading',{name:'Catat harga modal order',exact:true}).count(),0);
   await p.locator('#orderDetail .customer-order-extra > summary').click();
   assert.equal(await p.getByRole('heading',{name:'Riwayat pesanan & transaksi',exact:true}).isVisible(),true);
   assert.equal(await p.locator('#orderDetail .customer-order-extra').getByText(/Pesanan dibuat.*WIB/).isVisible(),true);
   assert.equal(await p.getByRole('heading',{name:'Ajukan bantuan',exact:true}).isVisible(),true);
   assert.equal(await p.getByRole('button',{name:'Batalkan permintaan',exact:true}).isVisible(),true);
   assert.equal(await p.getByRole('heading',{name:'Beri ulasan',exact:true}).count(),0);
   await p.locator('#orderDetail .customer-order-extra > summary').click();
   if(role==='customer'){
    // Generate a large synthetic screenshot locally; only the compressed image may leave the browser.
    const bytes=await p.evaluate(async()=>{const c=document.createElement('canvas');c.width=1200;c.height=1200;const ctx=c.getContext('2d'),im=ctx.createImageData(c.width,c.height);let n=123456;for(let i=0;i<im.data.length;i+=4){n=(Math.imul(n,1664525)+1013904223)>>>0;im.data[i]=n>>>24;im.data[i+1]=n>>>16;im.data[i+2]=n>>>8;im.data[i+3]=255;}ctx.putImageData(im,0,0);const b=await new Promise(r=>c.toBlob(r,'image/png'));return Array.from(new Uint8Array(await b.arrayBuffer()));});
    assert.ok(bytes.length>524288);
    let uploaded=false;
    await p.route('**/api/collaboration/orders/'+order.id+'/attachment/payment',async r=>{const body=r.request().postDataBuffer();assert.ok(body.length<=524288);assert.equal(r.request().headers()['content-type'],'image/jpeg');assert.equal(body[0],255);assert.equal(body[1],216);uploaded=true;order.payment_claimed=1;await r.fulfill({json:{ok:true}});});
    await p.locator('#orderDetail input[type=file]').setInputFiles({name:'large.png',mimeType:'image/png',buffer:Buffer.from(bytes)});
    await p.getByRole('button',{name:'Kirim bukti pembayaran'}).click();
    await p.getByRole('heading',{name:'Menunggu verifikasi pembayaran',exact:true}).waitFor();
    assert.equal(uploaded,true);
    order.payment_claimed=0;await p.getByRole('button',{name:'Perbarui status',exact:true}).click();
    await p.locator('#orderDetail .qris-payment').waitFor();
   }
   if(['owner','management','worker'].includes(role)){
    await p.getByRole('button',{name:'Pengelolaan internal',exact:true}).click();
    await p.locator('#orderDetail[data-order-mode="staff"]').waitFor();
    assert.equal(await p.locator('#orderDetail .qris-payment').count(),0);
    await p.getByRole('button',{name:'Kembali ke tampilan pembeli',exact:true}).click();
    await p.locator('#orderDetail[data-order-mode="buyer"] .qris-payment').waitFor();
   }
   order.payment_claimed=1;await p.getByRole('button',{name:'Perbarui status',exact:true}).click();
   await p.getByRole('heading',{name:'Menunggu verifikasi pembayaran',exact:true}).waitFor();
   assert.equal(await p.locator('#orderDetail input[type=file]').count(),0);
   assert.equal(await p.getByRole('button',{name:'Batalkan permintaan',exact:true,includeHidden:true}).count(),0);
   Object.assign(order,{status:'completed',payment_state:'paid',payment_claimed:0});
   await p.getByRole('button',{name:'Perbarui status',exact:true}).click();
   await p.getByRole('heading',{name:'Pesanan selesai',exact:true}).waitFor();
   await p.getByRole('button',{name:'Beri ulasan',exact:true}).click();
   await p.getByRole('heading',{name:'Beri ulasan',exact:true}).waitFor();
   assert.equal(await p.getByLabel('Penilaian 1–5').evaluate(el=>el===document.activeElement),true);
   await p.locator('#closeDetail').click();
   Object.assign(order,{direct_checkout:0,status:'confirmed',payment_state:'quoted',payment_claimed:0});
   await p.getByRole('button',{name:['customer','seller'].includes(role)?'Lihat pesanan':'Detail & tindakan',exact:true}).click();
   await p.locator('#orderDetail[data-order-mode="buyer"] .qris-payment').waitFor();
   assert.equal(await p.getByRole('heading',{name:'Tugaskan penjoki',exact:true}).count(),0);
   assert.equal(await p.getByRole('heading',{name:'Verifikasi pembayaran manual',exact:true}).count(),0);
   assert.equal(await p.getByRole('heading',{name:'Atur tenggat',exact:true}).count(),0);
   await p.locator('#closeDetail').click();for(const key of Object.keys(order))delete order[key];Object.assign(order,savedOrder);
   await p.locator('#themeToggle').click();assert.ok(await p.locator('body.light-theme').count());await p.locator('#themeToggle').click();
   await p.locator('#layoutToggle').click();assert.equal(await p.locator('#orders.kanban .kanban-column').count(),6);await p.locator('#layoutToggle').click();
   await p.locator('[data-view="shop"]').click();await p.getByRole('heading',{name:'Isi keranjang'}).waitFor();await p.locator('#shopBody form').first().getByRole('button',{name:'Simpan'}).click();await p.getByRole('button',{name:'Buat pesanan'}).waitFor();
   await p.locator('[data-view="account"]').click();await p.getByText('Windows · Chrome · Sesi ini').waitFor();
   if(['owner','management','worker'].includes(role)){await p.locator('[data-view="performance"]').click();await p.getByText('Belum ada pekerjaan tercatat.').waitFor();}
   await p.locator('[data-view="support"]').click();await p.getByText('Belum ada kasus bantuan.').waitFor();
   // Explicit loading/error/retry/empty and toast deduplication against the live DOM.
   let failSupport=true;const supportRoute=url=>url.pathname==='/api/workspace/support';await p.route(supportRoute,async route=>{
    if(failSupport){await new Promise(resolve=>setTimeout(resolve,350));await route.fulfill({status:503,json:{error:'Uji gangguan layanan'}});}
    else await route.fulfill({json:{items:[],next:null}});
   });
   await p.locator('[data-view="support"]').click();await p.locator('#supportBody[aria-busy="true"] .loading-skeleton').waitFor();
   await p.getByRole('button',{name:'Coba lagi',exact:true}).waitFor();assert.equal(await p.locator('#supportBody').getAttribute('aria-busy'),null);
   await p.locator('#toastRegion .toast-error').filter({hasText:'Uji gangguan layanan'}).waitFor();
   await p.getByRole('button',{name:'Coba lagi',exact:true}).click();await p.getByRole('button',{name:'Coba lagi',exact:true}).waitFor();
   assert.equal(await p.locator('#toastRegion .toast-error').filter({hasText:'Uji gangguan layanan'}).count(),1);
   failSupport=false;await p.getByRole('button',{name:'Coba lagi',exact:true}).click();await p.getByText('Belum ada kasus bantuan.').waitFor();
   assert.equal(await p.locator('#supportBody').getAttribute('aria-busy'),null);
   await p.unroute(supportRoute);
   if(['owner','worker'].includes(role)){await p.locator('[data-view="workspace"]').click();await p.getByText('Tersedia untuk diajukan: Rp0').waitFor();}
   if(['owner','management'].includes(role)){await p.locator('[data-view="report"]').click();await p.getByRole('button',{name:'Unduh CSV laporan ini'}).waitFor();assert.equal(xlsxRequests,0,'XLSX must not load before export');const downloaded=p.waitForEvent('download');await p.getByRole('button',{name:'Unduh Excel (.xlsx)'}).click();const dl=await downloaded;assert.equal(xlsxRequests,1,'XLSX loads on first export');assert.equal(dl.suggestedFilename(),'NEXORAID-2026-11.xlsx');const bytes=await readFile(await dl.path());assert.equal(bytes.readUInt32LE(0),0x04034b50);assert.ok(bytes.includes(Buffer.from('xl/worksheets/sheet1.xml')));await p.evaluate(()=>{window.print=()=>{window.__printedReport=document.querySelector('.print-invoice')?.textContent;window.__printedReportHTML=document.querySelector('.print-invoice')?.outerHTML;};});await p.getByRole('button',{name:'Cetak / simpan PDF'}).click();assert.match(await p.evaluate(()=>window.__printedReport),/NEXORAID — Laporan 2026-11/);await p.evaluate(()=>{const tmp=document.createElement('template');tmp.innerHTML=window.__printedReportHTML;document.body.append(tmp.content);});const pdf=await p.pdf({format:'A4'});assert.equal(pdf.subarray(0,5).toString(),'%PDF-');await p.locator('.print-invoice').evaluate(el=>el.remove());}
   // Every role-visible navigation entry must lead to its named view; no privileged writes.
   const expectedMenus=['orders','support','notifications','shop','calendar','account','downloads',...(['owner','worker'].includes(role)?['finance','workspace']:[]),...(['owner','management'].includes(role)?['report']:[]),...(['owner','management','worker'].includes(role)?['performance']:[]),...(role==='owner'?['audit','team','business']:[])].sort();
   const visibleMenus=await p.locator('.dashboard-nav button[data-view]:visible').evaluateAll(bs=>bs.map(b=>b.dataset.view).sort());
   assert.deepEqual(visibleMenus,expectedMenus,role+' navigation permissions');
   const ready={orders:'#orders article',finance:'#financeRows .empty',audit:'#auditRows .empty',team:'#members .empty',workspace:'#workspaceBody .mini-kpis',support:'#supportBody p',report:'#reportBody button',business:'#businessBody form',notifications:'#notificationBody button',account:'#accountBody article',downloads:'#downloadsBody article',calendar:'#calendarBody p',shop:'#shopBody .checkout-review',performance:'#performanceBody p'};
   for(const menu of visibleMenus){
    const nav=p.locator('.dashboard-nav button[data-view="'+menu+'"]');
    await nav.click();const panel=p.locator('#'+await nav.getAttribute('aria-controls'));
    await panel.waitFor();await p.locator(ready[menu]).first().waitFor();
    if(menu==='business'){assert.equal(await p.locator('#businessBody input[name="amount"]').first().inputValue(),'15000');assert.equal(await p.locator('#businessBody select[name="enabled"]').first().inputValue(),'no');assert.equal(await p.locator('#businessBody input[name="unit_cost"]').inputValue(),'5000');await p.getByText('Modal satuan: Rp5.000 · Selisih harga dasar: Rp10.000').waitFor();await p.locator('#catalogInventory input[name="on_hand"]').waitFor();assert.equal(await p.locator('#catalogInventory input[name="on_hand"]').inputValue(),'5');assert.equal(await p.locator('#catalogInventory select[name="service_id"]').inputValue(),'optiwindows');await p.locator('#catalogInventory').getByText('Stok 5 · Reservasi 2 · Tersedia 3',{exact:true}).waitFor();}
    assert.equal(await nav.getAttribute('aria-pressed'),'true');
    assert.equal(await p.locator('.dashboard-nav button[aria-pressed=true]').count(),1);
    for(const width of [320,768,1440]){
     await p.setViewportSize({width,height:900});assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),role+' '+menu+' overflow '+width);
    }
    await p.setViewportSize({width:390,height:844});
   }
   if(role==='worker'){
    // Real production assignment mode must still permit the visible notification menu.
    await p.route('**/api/health',r=>r.fulfill({json:{login_configured:true,random_assignment_exclusive:true}}));
    await p.reload();await p.locator('#orders article').waitFor();
    await p.locator('[data-view="notifications"]').click();
    await p.locator('#notificationsView').waitFor();await p.locator('#notificationBody button').waitFor();
    assert.equal(await p.locator('[data-view="notifications"]').getAttribute('aria-pressed'),'true');
   }
   if(role==='management'){
    // An independent Seller capability augments Management without exposing Owner controls.
    await p.route('**/api/me',r=>r.fulfill({json:{user:{id:'management-id',role:'management',display_name:'Dual role fixture',seller_access:true,seller_program_enabled:true}}}));
    await p.route('**/api/seller/program',r=>r.fulfill({json:{access:{seller:true,worker:false,mode:'management_seller',mod_menu_entitlement:0}}}));
    await p.reload();await p.locator('#orders article').waitFor();
    assert.equal(await p.locator('#roleBadge').innerText(),'Management + Seller');
    assert.equal(await p.locator('[data-view="team"]').isVisible(),false);
    assert.equal(await p.locator('[data-view="finance"]').isVisible(),false);
    await p.locator('[data-view="account"]').click();
    await p.getByRole('button',{name:'Periksa hak Seller',exact:true}).click();
    // Wait for the asynchronous Seller API response, not the already-visible role badge.
    const sellerPanel=p.locator('#accountBody');
    await sellerPanel.getByText('Hak fasilitas mod menu: 0',{exact:true}).waitFor({state:'visible'});
    assert.equal(await sellerPanel.getByText('Management + Seller',{exact:true}).isVisible(),true);
   }
   console.log('Role menu acceptance passed:',role,visibleMenus.length,visibleMenus.join(','));
   await p.setViewportSize({width:1440,height:900});assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
   await ctx.close();
  }
  // Browser calls the actual Worker and isolated database, not fabricated API responses.
  const {runPortalBackendE2E}=await import('./portal-backend-e2e.mjs');
  await runPortalBackendE2E({browser,url,portalFiles});
  const {runPortalOfflineE2E}=await import('./portal-offline-e2e.mjs');await runPortalOfflineE2E(browser);
  // Check every public page at phone, tablet and desktop widths. No real login or live order.
  for(const name of ['index.html','layanan.html','download-center.html','detail.html?id=optiwindows','cara-order.html','seller.html','faq.html','tentang.html','kontak.html','kebijakan.html','promo.html','harga.html','keranjang.html','login.html']){
   const response=await desktopPage.goto(url+name);assert.ok(response.ok(),name);await desktopPage.locator('h1').first().waitFor();
    for(const width of [320,390,768,1024,1440]){await desktopPage.setViewportSize({width,height:900});await desktopPage.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));const layout=await desktopPage.evaluate(()=>({viewport:innerWidth,scrollWidth:document.documentElement.scrollWidth,sections:[...document.querySelectorAll('body > *,main > *')].map(el=>{const r=el.getBoundingClientRect(),s=getComputedStyle(el);return {tag:el.tagName,id:el.id,className:String(el.className),left:Math.round(r.left),right:Math.round(r.right),width:Math.round(r.width),clientWidth:el.clientWidth,scrollWidth:el.scrollWidth,overflowX:s.overflowX};}).filter(el=>el.left< -1||el.right>innerWidth+1||el.scrollWidth>el.clientWidth+1)}));assert.ok(layout.scrollWidth<=layout.viewport,name+' overflow at '+width+'px: '+JSON.stringify(layout));}
  }
  const {services}=await import('../services-data.js');await desktopPage.goto(url+'harga.html');assert.equal(await desktopPage.locator('.price-table tbody tr').count(),services.length);const csv=await desktopPage.request.get(url+'pricelist.csv');assert.ok(csv.ok());assert.match(await csv.text(),/OptiWindows/);
  for(const s of services){
   const response=await desktopPage.goto(url+'layanan-'+s.id+'.html');assert.ok(response.ok(),s.id);
   assert.equal(await desktopPage.locator('h1').innerText(),s.name);
   for(const width of [320,390,768,1440]){
    await desktopPage.setViewportSize({width,height:900});
    await desktopPage.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    assert.ok(await desktopPage.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),s.id+' detail overflow '+width);
    if(s.details.length)assert.ok(await desktopPage.locator('#detailContent .spec-list').isVisible(),s.id+' detail not visible '+width);
   }
  }
  console.log('All '+services.length+' generated service details checked at four viewport widths.');
  assert.deepEqual(errors,[]);await desktop.close();
  // Session 20: check both the public legacy origin and the Worker-only shopping dock.
  // Intercept Worker traffic completely: built local assets and anonymous API
  // fixtures, never the real production API, session or Discord credentials.
  const {MARKETPLACE_ORIGIN}=await import('../catalog.js');
  const shortScreen=await browser.newContext({reducedMotion:'reduce',serviceWorkers:'block'});
  try{
    const fixtureOrigin=new URL(url).origin;
    await shortScreen.route('**/*',async route=>{
      const target=new URL(route.request().url());
      if(target.origin===fixtureOrigin)return route.continue();
      if(target.origin!==MARKETPLACE_ORIGIN)return route.abort();
      if(target.pathname==='/api/me')return route.fulfill({status:401,json:{error:'Unauthenticated fixture'}});
      if(target.pathname.startsWith('/api/'))return route.fulfill({status:503,json:{error:'Offline fixture'}});
      if(route.request().method()!=='GET')return route.abort();
      const local=new URL(url);local.pathname=target.pathname;local.search=target.search;
      const response=await fetch(local,{redirect:'error'});
      return route.fulfill({status:response.status,contentType:response.headers.get('content-type')||'application/octet-stream',body:Buffer.from(await response.arrayBuffer())});
    });
    const shortPage=await shortScreen.newPage();
    // The navigation and account request must not wait for a stalled catalog.
    let releaseCatalog,accountSeen=false;
    const catalogGate=new Promise(resolve=>releaseCatalog=resolve);
    await shortPage.route('**/api/catalog',async route=>{await catalogGate;await route.fulfill({status:503,json:{error:'Offline fixture'}});});
    await shortPage.route('**/api/me',route=>{accountSeen=true;return route.fulfill({status:401,json:{error:'Unauthenticated fixture'}});});
    try{
     await shortPage.goto(MARKETPLACE_ORIGIN+'/index.html',{waitUntil:'domcontentloaded'});
     await shortPage.locator('html.nav-ready').waitFor({state:'attached',timeout:2000});
     await shortPage.waitForFunction(()=>document.querySelector('#accountNav')?.textContent==='Masuk / Dasbor',null,{timeout:2000});
     assert.equal(accountSeen,true);
     assert.equal(await shortPage.locator('#featuredServices article').count(),4);
    }finally{releaseCatalog();}
    await shortPage.unroute('**/api/catalog');await shortPage.unroute('**/api/me');
    // WEB-091: an orderable on-demand rental must expose its public
    // availability status on the detail page without private capacity.
    await shortScreen.route('**/api/catalog',r=>r.fulfill({headers:{'access-control-allow-origin':'*'},json:{catalog_revision:1,services:services.map(s=>s.id==='cherax-rental-standard'?{id:s.id,price:s.price,enabled:true,availability:'available',fulfillment_mode:'on_demand'}:{id:s.id,price:s.price,enabled:true})}}));
    await shortPage.goto(MARKETPLACE_ORIGIN+'/detail.html?id=cherax-rental-standard',{waitUntil:'domcontentloaded'});
    await shortPage.locator('[data-service-availability]').waitFor();
    assert.match(await shortPage.locator('[data-service-availability]').innerText(),/Tersedia untuk dipesan/);
    assert.doesNotMatch(await shortPage.locator('[data-service-availability]').innerText(),/\\d+\\s*(?:unit|stok)/i);
    await shortScreen.unroute('**/api/catalog');
    // Real-phone regression: first viewport must start with hero, not an
    // asynchronously injected notice clipped by the fixed navigation.
    await shortPage.setViewportSize({width:390,height:700});
    for(const live of [false,true]){
     if(live)await shortPage.route('**/api/catalog',r=>r.fulfill({json:{catalog_revision:1,services:services.map(s=>({id:s.id,price:s.price,enabled:true}))}}));
     await shortPage.goto(MARKETPLACE_ORIGIN+'/index.html');
     await shortPage.locator('#homeSearchInput').waitFor();
     const layout=await shortPage.evaluate(()=>{const rect=s=>document.querySelector(s).getBoundingClientRect();return {gap:rect('.hero-eyebrow').top-rect('.site-header').bottom,heroTitle:rect('.hero h1').top,actionsBottom:rect('.hero-actions').bottom,dockTop:rect('.marketplace-mobile-nav').top,noticeCount:document.querySelectorAll('.catalog-source-notice').length,noticeInHero:!!document.querySelector('.hero .catalog-source-notice'),first:document.querySelector('main').firstElementChild.className};});
     assert.ok(layout.gap>=0&&layout.gap<=32,JSON.stringify(layout));
     assert.ok(layout.actionsBottom<=layout.dockTop,JSON.stringify(layout));
     assert.equal(layout.first,'hero');assert.equal(layout.noticeInHero,false);assert.equal(layout.noticeCount,live?0:1);
     await shortPage.goto(MARKETPLACE_ORIGIN+'/layanan.html');
     await shortPage.locator('.marketplace-mobile-nav').waitFor({state:'attached'});
     assert.equal(await shortPage.locator('.catalog-source-notice').count(),live?0:1);
     if(!live)assert.ok(await shortPage.evaluate(()=>document.querySelector('.catalog-source-notice').getBoundingClientRect().top>=document.querySelector('.page-heading').getBoundingClientRect().bottom),'catalog warning follows heading');
     for(const name of ['kebijakan.html','kontak.html','faq.html','cara-order.html','tentang.html']){
      await shortPage.goto(MARKETPLACE_ORIGIN+'/'+name);
      await shortPage.locator('.marketplace-mobile-nav').waitFor({state:'attached'});
      assert.equal(await shortPage.locator('.catalog-source-notice').count(),0,name+' must not show catalog warning');
     }
     if(live)await shortPage.unroute('**/api/catalog');
    }
    // Owner-created products must survive navigation and a catalog outage, without authorizing checkout.
    const customId='custom-browser-audit',customProduct={id:customId,name:'Fixture dynamic product',category:'software',desc:'Fixture only',price:'Rp12.345',unit_amount:12345,enabled:true,registry_product:true};
    await shortPage.route('**/api/catalog',r=>r.fulfill({json:{catalog_revision:1,services:[...services.map(s=>({id:s.id,price:s.price,enabled:true})),customProduct]}}));
    await shortPage.goto(MARKETPLACE_ORIGIN+'/layanan.html?q=Fixture%20dynamic%20product');
    const customCard=shortPage.locator('#serviceGrid article').filter({hasText:customProduct.name});
    await customCard.waitFor();
    assert.equal(await customCard.locator('h3 a').getAttribute('href'),'detail.html?id='+customId);
    await customCard.locator('h3 a').click();
    await shortPage.locator('#buyNow').waitFor();
    assert.equal(await shortPage.locator('h1').innerText(),customProduct.name);
    await shortPage.locator('#detailContent [data-basket="'+customId+'"]').click();
    await shortPage.goto(MARKETPLACE_ORIGIN+'/kontak.html');
    await shortPage.locator('.marketplace-mobile-nav').waitFor({state:'attached'});
    assert.match(await shortPage.locator('#basketNav').textContent(),/\(1\)/);
    await shortPage.goto(MARKETPLACE_ORIGIN+'/keranjang.html');
    await shortPage.locator('[data-quantity="'+customId+'"]').waitFor();
    assert.equal(await shortPage.locator('#basketGrand').innerText(),'Rp12.845');
    await shortPage.unroute('**/api/catalog');
    await shortPage.reload();
    await shortPage.locator('[data-quantity="'+customId+'"]').waitFor();
    assert.equal(await shortPage.locator('[data-basket-select="'+customId+'"]').isDisabled(),true);
    assert.equal(await shortPage.locator('#basketCheckout').isDisabled(),true);
    await shortPage.locator('[data-remove-basket="'+customId+'"]').click();
    assert.equal(await shortPage.locator('[data-quantity="'+customId+'"]').count(),0);
    console.log('Dynamic product navigation, cart restoration and offline checkout guard passed.');
    for(const origin of [fixtureOrigin,MARKETPLACE_ORIGIN]){
      for(const [width,height] of [[320,400],[390,480],[600,400],[768,450],[900,480]]){
        await shortPage.setViewportSize({width,height});
        await shortPage.goto(origin+'/index.html');
        await shortPage.locator('html.nav-ready').waitFor({state:'attached'});
        const brand=await shortPage.evaluate(()=>{
          const b=document.querySelector('.site-header .brand'),image=b.querySelector('img').getBoundingClientRect(),word=b.querySelector(':scope > span').getBoundingClientRect(),rect=b.getBoundingClientRect(),ring=getComputedStyle(b,'::before'),toggle=document.querySelector('#navToggle').getBoundingClientRect();
          const left=rect.left+parseFloat(ring.left),size=parseFloat(ring.width);
          return {gap:word.left-left-size,centerDelta:Math.abs((image.left+image.right)/2-left-size/2),navGap:toggle.left-rect.right};
        });
        assert.ok(brand.gap>=8&&brand.centerDelta<=1&&brand.navGap>=0,JSON.stringify({width,...brand}));
        const dock=shortPage.locator('.marketplace-mobile-nav');
        if(origin===MARKETPLACE_ORIGIN){
          await dock.waitFor({state:'attached'});
          assert.equal(await dock.isVisible(),width<=760,'shopping dock breakpoint '+width);
        }else assert.equal(await dock.count(),0,'legacy origin must not mount Worker dock');
        await shortPage.locator('#navToggle').click();
        const menu=shortPage.locator('#navMenu');
        assert.equal(await menu.evaluate(el=>getComputedStyle(el).backgroundColor),'rgb(11, 22, 39)');
        if(origin===MARKETPLACE_ORIGIN&&width<=760)assert.equal(await dock.isVisible(),false,'dock hidden while navigation open');
        assert.ok(await menu.evaluate(el=>el.getBoundingClientRect().bottom<=innerHeight),'menu outside viewport '+width);
        await shortPage.locator('#accountNav').scrollIntoViewIfNeeded();
        assert.ok(await shortPage.locator('#accountNav').evaluate(el=>el.getBoundingClientRect().bottom<=innerHeight),'account CTA unreachable '+width);
        await shortPage.keyboard.press('Escape');
        if(origin===MARKETPLACE_ORIGIN&&width<=760){
          await dock.waitFor();
          await shortPage.locator('#toast').evaluate(el=>{el.textContent='Ditambahkan ke keranjang';el.classList.add('visible');});
          assert.ok(await shortPage.evaluate(()=>document.querySelector('#toast').getBoundingClientRect().bottom<=document.querySelector('.marketplace-mobile-nav').getBoundingClientRect().top),'toast overlaps shopping navigation '+width);
        }
        assert.ok(await shortPage.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'short viewport overflow '+width);
      }
    }
  }finally{await shortScreen.close();}
  const noJS=await browser.newContext({javaScriptEnabled:false,viewport:{width:390,height:844}});const staticPage=await noJS.newPage();
  await staticPage.goto(url+'index.html');assert.equal(await staticPage.locator('#featuredServices article').count(),4);assert.equal(await staticPage.locator('.ticker-track a').count(),4);assert.ok(await staticPage.locator('#featuredServices .service-price strong').first().isVisible());assert.equal(await staticPage.locator('#copyDialog').isVisible(),false);assert.equal(await staticPage.locator('#featuredServices a').first().getAttribute('href'),'layanan-gta-nexo-spark.html');assert.ok(await staticPage.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  assert.ok(await staticPage.evaluate(()=>document.querySelector('.hero-eyebrow').getBoundingClientRect().top>=document.querySelector('.site-header').getBoundingClientRect().bottom),'no-JS hero is not behind header');
  await staticPage.goto(url+'faq.html');assert.match(await staticPage.locator('main').textContent(),/QRIS resmi/);
  await staticPage.goto(url+'kebijakan.html');assert.match(await staticPage.locator('main').textContent(),/riwayat transaksi server/);
  await staticPage.goto(url+'layanan.html');assert.equal(await staticPage.locator('.static-catalog li').count(),services.length);assert.equal(await staticPage.locator('main .catalog-note').count(),0);
  assert.ok(await staticPage.locator('#navMenu').isVisible());await staticPage.goto(url+'layanan-optiwindows.html');assert.match(await staticPage.locator('h1').innerText(),/OptiWindows/);
  await staticPage.goto(url+'kontak.html');assert.match(await staticPage.locator('[data-discord-invite]').getAttribute('href'),/^https:\/\/discord\.gg\//);assert.equal(await staticPage.locator('.contact-options article').count(),5);assert.equal(await staticPage.locator('.contact-direct a[href="https://wa.me/6281374347075"]').count(),1);assert.equal(await staticPage.locator('.contact-direct a[href="tel:+6281374347075"]').count(),2);assert.match(await staticPage.locator('.contact-email').innerText(),/Coming Soon/);assert.equal(await staticPage.locator('.contact-email a').count(),0);assert.match(await staticPage.locator('.contact-card [data-discord-link]').getAttribute('href'),/^https:\/\/discord\.com\/channels\//);assert.equal(await staticPage.locator('.contact-card a[href="login.html"]').count(),1);assert.equal(await staticPage.locator('.contact-card a[href="kebijakan.html"]').count(),1);assert.match(await staticPage.locator('#contactSafety').innerText(),/transaksi resmi/);assert.ok(await staticPage.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  // Download Center E2E (catalog, quarantined GTA VI PC Port detail, disclaimer, locked download, zero overflow).
  await context.route('**/api/downloads/status',r=>r.fulfill({headers:{'access-control-allow-origin':'*'},json:{maintenance:false,download_center_maintenance:false,r2_configured:false,products_by_status:{quarantined:1,coming_soon:2},mirrors_by_status:{quarantined:3},open_reports:0,announcements:[]}}));
  await context.route('**/api/downloads/catalog*',r=>r.fulfill({headers:{'access-control-allow-origin':'*'},json:{maintenance:false,categories:[{id:'cat-gta-vi-pc-port',slug:'gta-vi-pc-port',name:'GTA VI PC Port',badge:'Unofficial / Experimental'}],items:[{id:'prod-gta-vi-pc-port',slug:'gta-vi-pc-port',name:'GTA VI PC Port (Community Intake)',short_desc:'Arsip intake komunitas GTA VI PC Port (Unofficial / Experimental) — dikarantina.',category_slug:'gta-vi-pc-port',category_name:'GTA VI PC Port',product_type:'game_files',label:'experimental',status:'quarantined',visibility:'member',disclaimer:'UNOFFICIAL / EXPERIMENTAL — Bukan produk resmi Rockstar Games.',latest_version:'Intake-2026-12-25',can_download:false,access_reason:'File dikarantina: menunggu verifikasi izin distribusi dan keamanan Owner.'}],pagination:{page:1,limit:12,total:1,pages:1}}}));
  await context.route('**/api/downloads/products/gta-vi-pc-port',r=>r.fulfill({headers:{'access-control-allow-origin':'*'},json:{product:{id:'prod-gta-vi-pc-port',slug:'gta-vi-pc-port',name:'GTA VI PC Port (Community Intake)',short_desc:'Arsip intake komunitas.',description:'Kategori eksperimental komunitas.',category_name:'GTA VI PC Port',product_type:'game_files',label:'experimental',status:'quarantined',visibility:'member',disclaimer:'UNOFFICIAL / EXPERIMENTAL — Bukan produk resmi Rockstar Games.',installation_guide:'File dikarantina.',min_requirements:'Belum terverifikasi.',rec_requirements:'Belum terverifikasi.',compatibility_info:'Windows 64-bit.',known_issues:'Quarantined.',troubleshooting:'Hubungi Owner.',download_manager_note:'Gunakan FDM/IDM.',download_count:0,can_download:false,access_reason:'File dikarantina: menunggu verifikasi izin distribusi dan keamanan Owner.'},releases:[{id:'rel-gta-vi-intake',version:'Intake-2026-12-25',build_number:'unverified',release_type:'game_files',stability_label:'experimental',status:'quarantined',release_date:'2026-12-25',changelog:'Intake awal.',is_latest:true,files:[{id:'file-gta6-by-nexora',file_name:'GTA VI BY NEXORA.zip',file_role:'game_part',part_number:3,total_parts:3,file_size_bytes:0,file_size_display:'≈214,75 GB (Ditahan)',sha256:null,malware_scan_status:'pending',distribution_verified:false,downloadable:false,mirrors:[{id:'mir-gta6-nexora-gd',provider:'gdrive',label:'Google Drive Archive (Quarantined / Held)',supports_range:false,status:'quarantined'}]}]}]}}));
  await page.goto(url+'downloads.html');await page.locator('.dl-card').first().waitFor();assert.match(await page.locator('#dlGrid').innerText(),/GTA VI PC Port/);assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'downloads mobile overflow');
  await page.goto(url+'download-detail.html?slug=gta-vi-pc-port');await page.locator('#dlDetailContent').waitFor();assert.match(await page.locator('#dlDisclaimerBox').innerText(),/Rockstar Games/);assert.equal(await page.locator('.dl-mirror-row button').first().isDisabled(),true);assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'download-detail mobile overflow');
  await context.close();await noJS.close();console.log('Browser smoke test passed (mobile, cart, comparison, variants, legacy URL, static fallback, Download Center).');
}finally{await browser?.close();server.kill();}
