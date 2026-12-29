import test from 'node:test';
import assert from 'node:assert/strict';
import {createMembershipBridge,membershipBridgeFetch} from '../v4/node/membership-bridge.mjs';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
test('bridge restricts destination and returns only membership data',async()=>{
 const dir=mkdtempSync(path.join(tmpdir(),'nexo-bridge-')),sock=path.join(dir,'bridge.sock');
 const id='996796760112513127',role='1511392414516903966';let calls=0;
 const server=createMembershipBridge('fixture',async(url,opts)=>{calls++;assert.equal(url,'https://discord.com/api/v10/guilds/1487728359482851348/members/'+id);assert.equal(opts.headers.authorization,'Bot fixture');return Response.json({user:{id,username:'private'},roles:[role],nick:'private'});});
 await new Promise(r=>server.listen(sock,r));
 try{const req=membershipBridgeFetch(sock);assert.equal((await req('https://example.com')).status,503);const r=await req('https://discord.com/api/v10/guilds/1487728359482851348/members/'+id);assert.deepEqual(await r.json(),{user:{id,bot:false},roles:[role]});assert.equal(calls,1);}finally{await new Promise(r=>server.close(r));rmSync(dir,{recursive:true,force:true});}
});
test('bridge fails closed on upstream errors',async()=>{
 const dir=mkdtempSync(path.join(tmpdir(),'nexo-bridge-')),sock=path.join(dir,'bridge.sock');
 const server=createMembershipBridge('fixture',async()=>new Response('{}',{status:403}));await new Promise(r=>server.listen(sock,r));
 try{assert.equal((await membershipBridgeFetch(sock)('https://discord.com/api/v10/guilds/1487728359482851348/members/996796760112513127')).status,503);}finally{await new Promise(r=>server.close(r));rmSync(dir,{recursive:true,force:true});}
});
