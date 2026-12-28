import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import worker,{documentPolicy} from '../v4/worker.mjs';
const origin='https://nexoraid.example';
const ASSETS={fetch:async r=>{
 const path=new URL(r.url).pathname;
 if(path==='/app.js')return new Response('export {};',{headers:{'content-type':'text/javascript'}});
 const exists=['/index.html','/login.html','/portal.html','/404.html'].includes(path);
 return new Response(r.method==='HEAD'?null:path,{status:exists?200:404,headers:{'content-type':'text/html; charset=utf-8','content-security-policy':"default-src 'self'",'cache-control':'max-age=60'}});
}};
test('HTML responses deny embedding and preserve existing CSP and cache policy',async()=>{
 for(const p of ['/','/login.html','/portal.html','/not-found']){
  const r=await worker.fetch(new Request(origin+p),{ASSETS});
  assert.equal(r.status,p==='/not-found'?404:200);
  assert.equal(r.headers.get('x-frame-options'),'DENY');
  assert.equal(r.headers.get('strict-transport-security'),'max-age=86400');
  assert.equal(r.headers.get('cross-origin-opener-policy'),'same-origin');
  assert.match(r.headers.get('content-security-policy'),/frame-ancestors 'none'/);
  assert.match(r.headers.get('content-security-policy'),/default-src 'self'/);
  assert.equal(r.headers.get('x-content-type-options'),'nosniff');
  assert.equal(r.headers.get('referrer-policy'),'no-referrer');
  // Login availability is rendered from live maintenance state, never cached.
  assert.equal(r.headers.get('cache-control'),p==='/login.html'?'no-store':'max-age=60');
  assert.equal(await r.text(),p==='/'?'/index.html':p==='/not-found'?'/404.html':p);
 }
 const h=await worker.fetch(new Request(origin+'/portal.html',{method:'HEAD'}),{ASSETS});
 assert.equal(h.headers.get('x-frame-options'),'DENY');
 assert.equal(await h.text(),'');
});
test('non-HTML assets and public JSON do not receive document policy',async()=>{
 const js=await worker.fetch(new Request(origin+'/app.js'),{ASSETS});
 assert.equal(js.headers.get('x-frame-options'),null);
 const api=await worker.fetch(new Request(origin+'/api/catalog'),{});
 assert.equal(api.status,200);
 assert.equal(api.headers.get('access-control-allow-origin'),'*');
 assert.equal(api.headers.get('x-frame-options'),null);
});

test('A71 HTTP policy distinguishes portal and public resource requirements',async()=>{
 const portal=documentPolicy('/portal.html'),offline=documentPolicy('/portal-offline.html'),catalog=documentPolicy('/layanan.html');
 assert.equal(portal,offline);
 for(const policy of [portal,catalog]){
  for(const part of ["default-src 'self'","script-src 'self'","script-src-attr 'none'","frame-src 'none'","frame-ancestors 'none'","object-src 'none'","form-action 'self'","worker-src 'self'"])assert.ok(policy.includes(part),part);
  assert.doesNotMatch(policy,/script-src[^;]*unsafe-inline|unsafe-eval/);
 }
 assert.ok(portal.includes("base-uri 'none'"));
 assert.ok(portal.includes("connect-src 'self';"));
 assert.doesNotMatch(portal,/unsafe-inline|fonts.googleapis|workers.dev/);
 assert.ok(catalog.includes("connect-src 'self';"));
 assert.doesNotMatch(catalog,/workers\.dev/);
 assert.ok(catalog.includes("https://fonts.googleapis.com"));
 assert.ok(catalog.includes("https://fonts.gstatic.com"));
 const r=await worker.fetch(new Request(origin+'/portal.html'),{ASSETS});
 assert.ok(r.headers.get('content-security-policy').includes(portal));
 assert.equal(r.headers.get('permissions-policy'),'camera=(), microphone=(), geolocation=(), payment=(), usb=()');
});

test('anonymous portal renders login immediately without DB or upstream; cookie keeps full session path',async()=>{
 const html='<body><main><script type="module" src="/portal.mjs"></script><p>Memeriksa sesi akun...</p><a id="login" href="/api/auth/login" hidden>Login</a></main></body>';
 const env={PUBLIC_ORIGIN:origin,DISCORD_CLIENT_ID:'fixture',DISCORD_CLIENT_SECRET:'fixture',DB:{prepare(){throw Error('no DB access');}},ASSETS:{fetch:async r=>new Response(r.method==='HEAD'?null:html,{headers:{'content-type':'text/html','cache-control':'max-age=60'}})}};
 const fast=await worker.fetch(new Request(origin+'/portal.html?login_error=invalid_state'),env);
 assert.equal(fast.headers.get('cache-control'),'no-store');const body=await fast.text();assert.match(body,/data-guest-ready="true"/);assert.match(body,/portal-guest\.mjs/);assert.doesNotMatch(body,/src="\/portal\.mjs"/);assert.doesNotMatch(body,/Memeriksa sesi akun|auth\/login" hidden/);
 const checkout=await worker.fetch(new Request(origin+'/portal.html?view=shop&from=basket'),env);assert.match(await checkout.text(),/auth\/login" hidden/);
 const existing=await worker.fetch(new Request(origin+'/portal.html',{headers:{cookie:'nexo_session='+'a'.repeat(72)}}),env);assert.doesNotMatch(await existing.text(),/data-guest-ready/);
 const maintenance=await worker.fetch(new Request(origin+'/portal.html'),{...env,MAINTENANCE_MODE:'true'});assert.equal(maintenance.status,303);assert.equal(maintenance.headers.get('location'),'/login.html');
});

test('all public HTML pages including download-center and hypehostx enforce CSP parity with zero inline scripts',async()=>{
 const publicPages=['index.html','layanan.html','detail.html','cara-order.html','seller.html','faq.html','tentang.html','kontak.html','kebijakan.html','promo.html','harga.html','keranjang.html','hypehostx.html','download-center.html'];
 for(const file of publicPages){
  const html=await readFile(new URL('../'+file,import.meta.url),'utf8');
  assert.doesNotMatch(html,/<script(?![^>]*\bsrc=)[^>]*>/i,file+' must not contain inline scripts blocked by HTTP CSP');
  assert.match(html,/<script[^>]*type="module"[^>]*src="app\.js"/i,file+' must load external app.js');
  const csp=html.match(/<meta http-equiv="Content-Security-Policy" content="([^"]+)"/i)?.[1]||'';
  assert.ok(csp.includes("script-src 'self'"),file+' missing script-src self CSP');
  assert.ok(csp.includes("connect-src 'self' https://nexoraid-v4.nexoraid.workers.dev"),file+' missing Worker connect-src CSP');
  assert.ok(html.includes('id="backToTop"')&&html.includes('id="toast"')&&html.includes('id="copyDialog"'),file+' missing shared UI shell controls');
 }
 const dcCss=await readFile(new URL('../download-center.css',import.meta.url),'utf8');
 assert.match(dcCss,/\.release-card \.text-link\{[^}]*color:#175cd3/);
 assert.match(dcCss,/\.guide-grid h2\{[^}]*color:#101828/);
});
