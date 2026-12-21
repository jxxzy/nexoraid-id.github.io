import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFile,readdir} from 'node:fs/promises';
import worker,{verifyUatPassword,uatAuthConfigured} from '../v4/worker.mjs';

const origin='https://nexoraid.example';
const b64=bytes=>btoa(String.fromCharCode(...bytes)).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'');
async function passwordHash(password){
 const salt=Uint8Array.from({length:16},(_,i)=>i+1),iterations=120000;
 const key=await crypto.subtle.importKey('raw',new TextEncoder().encode(password),{name:'PBKDF2'},false,['deriveBits']);
 const digest=await crypto.subtle.deriveBits({name:'PBKDF2',salt,iterations,hash:'SHA-256'},key,256);
 return `pbkdf2-sha256$${iterations}$${b64(salt)}$${b64(new Uint8Array(digest))}`;
}
async function database(){
 const db=new DatabaseSync(':memory:');db.exec('PRAGMA foreign_keys=ON');
 for(const name of (await readdir(new URL('../v4/migrations/',import.meta.url))).filter(x=>x.endsWith('.sql')).sort())db.exec(await readFile(new URL('../v4/migrations/'+name,import.meta.url),'utf8'));
 return {prepare(sql){return {bind(...args){return {async first(){return db.prepare(sql).get(...args)||null;},async run(){const result=db.prepare(sql).run(...args);return {meta:{changes:Number(result.changes)}};},async all(){return {results:db.prepare(sql).all(...args)};}};}}},async batch(statements){db.exec('BEGIN');try{const result=[];for(const statement of statements)result.push(await statement.run());db.exec('COMMIT');return result;}catch(error){db.exec('ROLLBACK');throw error;}}};
}

test('internal Superadmin UAT login is maintenance-only and Owner-equivalent',async()=>{
 const password='UAT-test-password-2026';
 const env={DB:await database(),PUBLIC_ORIGIN:origin,MAINTENANCE_MODE:'true',NEXORAID_UAT_SUPERADMIN_ID:'uat-superadmin',NEXORAID_UAT_USERNAME:'superadmin-uat',NEXORAID_UAT_PASSWORD_HASH:await passwordHash(password)};
 assert.equal(uatAuthConfigured(env),true);assert.equal(await verifyUatPassword(password,env.NEXORAID_UAT_PASSWORD_HASH),true);assert.equal(await verifyUatPassword('wrong',env.NEXORAID_UAT_PASSWORD_HASH),false);
 const status=await worker.fetch(new Request(origin+'/api/login-status'),env);assert.deepEqual(await status.json(),{maintenance:true,login_configured:false,uat_login_enabled:true});
 const login=await worker.fetch(new Request(origin+'/api/auth/uat',{method:'POST',headers:{origin,'content-type':'application/json'},body:JSON.stringify({username:'superadmin-uat',password})}),env);
 assert.equal(login.status,200);const session=login.headers.getSetCookie().find(x=>x.startsWith('nexo_session='));assert.ok(session);
 const me=await worker.fetch(new Request(origin+'/api/me',{headers:{cookie:session.split(';')[0]}}),env);const data=await me.json();assert.equal(me.status,200);assert.equal(data.user.role,'owner');assert.equal(data.user.is_uat_superadmin,true);assert.equal(data.user.privileged_role,'superadmin');
 const privilegedMutation=await worker.fetch(new Request(origin+'/api/customer/saved',{method:'POST',headers:{origin,'content-type':'application/json',cookie:session.split(';')[0]},body:JSON.stringify({saved:true,service_id:'gta-nexo-spark'})}),env);
 assert.equal(privilegedMutation.status,200);
 const off={...env,MAINTENANCE_MODE:'false'};
 assert.equal((await worker.fetch(new Request(origin+'/api/me',{headers:{cookie:session.split(';')[0]}}),off)).status,401);
 assert.equal((await worker.fetch(new Request(origin+'/api/auth/uat',{method:'POST',headers:{origin,'content-type':'application/json'},body:JSON.stringify({username:'superadmin-uat',password})}),off)).status,404);
});
