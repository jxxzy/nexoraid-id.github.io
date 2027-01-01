import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../v4/worker.mjs';

const origin='https://nexoraid.example';
const state='a'.repeat(72), verifier='b'.repeat(43);
const env={PUBLIC_ORIGIN:origin,DISCORD_CLIENT_ID:'123456789012345678',
 DISCORD_CLIENT_SECRET:'synthetic',DB:{}};

test('callback distinguishes provider failures and missing codes from expired grants',async()=>{
 for(const [query,expected] of [
  ['error=access_denied','access_denied'],
  ['error=temporarily_unavailable','provider_error'],
  ['','invalid_request']
 ]){
  const request=new Request(origin+'/api/auth/callback?state='+state+(query?'&'+query:''),{
   headers:{cookie:'nexo_flow_'+state+'='+verifier}
  });
  const response=await worker.fetch(request,env);
  assert.equal(response.status,303);
  assert.equal(new URL(response.headers.get('location'),origin).searchParams.get('login_error'),expected);
  assert.match(response.headers.get('set-cookie'),/Max-Age=0/);
 }
});
