import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import worker from '../v4/worker.mjs';
const origin='https://nexoraid.example';
test('maintenance blocks new OAuth login and callback before provider or session writes',async()=>{
 let reads=0,calls=0;
 const env={PUBLIC_ORIGIN:origin,MAINTENANCE_MODE:'true',DISCORD_CLIENT_ID:'123456789012345678',DISCORD_CLIENT_SECRET:'fixture',DB:{prepare(){reads++;throw Error('unexpected DB access');}},DISCORD_OAUTH_FETCH:async()=>{calls++;throw Error('unexpected upstream');}};
 const state=crypto.randomUUID()+crypto.randomUUID(),verifier='a'.repeat(43);
 for(const path of ['/api/auth/login','/api/auth/callback?code=fixture&state='+state]){
  const r=await worker.fetch(new Request(origin+path,{headers:{cookie:'nexo_state='+state+'; nexo_pkce='+verifier}}),env);
  assert.equal(r.status,503);
  const cookies=r.headers.getSetCookie();assert.equal(cookies.length,2);assert.ok(cookies.every(x=>x.includes('Max-Age=0')));
 }
 assert.equal(reads,0);assert.equal(calls,0);
});
test('maintenance leaves existing authenticated read access and health endpoint available',async()=>{
 const env={PUBLIC_ORIGIN:origin,MAINTENANCE_MODE:'true',DB:{prepare(sql){assert.match(sql,/^SELECT /);return {bind(){return this;},async first(){return sql.includes('FROM sessions')?{id:'123456789012345678',role:'customer',display_name:'Fixture'}:null;}};}}};
 const r=await worker.fetch(new Request(origin+'/api/me',{headers:{cookie:'nexo_session='+ 'a'.repeat(72)}}),env);
 assert.equal(r.status,200);assert.equal((await r.json()).user.role,'customer');
 const h=await worker.fetch(new Request(origin+'/api/health'),env);assert.equal((await h.json()).maintenance,true);
});

test('public login status and server-rendered maintenance avoid DB and OAuth',async()=>{
 const env={PUBLIC_ORIGIN:origin,MAINTENANCE_MODE:'true',DISCORD_CLIENT_ID:'fixture',DISCORD_CLIENT_SECRET:'fixture',DB:{prepare(){throw Error('unexpected DB access');}},ASSETS:{fetch:async()=>new Response('<body data-login-state="checking">',{headers:{'content-type':'text/html','cache-control':'public, max-age=3600'}})}};
 const status=await worker.fetch(new Request(origin+'/api/login-status'),env);
 assert.equal(status.status,200);assert.equal(status.headers.get('access-control-allow-origin'),'*');assert.equal(status.headers.get('cache-control'),'no-store');assert.deepEqual(await status.json(),{maintenance:true,login_configured:true,uat_login_enabled:false});
 const page=await worker.fetch(new Request(origin+'/login.html'),env);assert.match(await page.text(),/data-login-state="maintenance"/);assert.equal(page.headers.get('cache-control'),'no-store');
 const portal=await worker.fetch(new Request(origin+'/portal.html'),env);assert.equal(portal.status,303);assert.equal(portal.headers.get('location'),'/login.html');
 const existing=await worker.fetch(new Request(origin+'/portal.html',{headers:{cookie:'nexo_session='+'a'.repeat(72)}}),env);assert.equal(existing.status,200);
 const auth=await worker.fetch(new Request(origin+'/api/auth/login',{headers:{accept:'text/html'}}),env);assert.equal(auth.status,303);assert.equal(auth.headers.get('location'),'/login.html');assert.equal(auth.headers.getSetCookie().length,2);
 const open=await worker.fetch(new Request(origin+'/login.html'),{...env,MAINTENANCE_MODE:'false'});assert.match(await open.text(),/data-login-state="ready"/);
});

test('maintenance UAT form always targets the Worker API from a static host',async()=>{
 const source=await readFile(new URL('../v4/login-status.mjs',import.meta.url),'utf8');
 assert.match(source,/location\.origin!==origin\)\{location\.assign\(origin\+'\/login\.html\?uat=1'/);
 assert.match(source,/fetch\(origin\+'\/api\/auth\/uat'/);
 assert.match(source,/location\.assign\(origin\+'\/portal\.html'/);
 assert.doesNotMatch(source,/fetch\('\/api\/auth\/uat'/);
});
