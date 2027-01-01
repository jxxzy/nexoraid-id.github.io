import test from 'node:test';
import assert from 'node:assert/strict';
import worker,{discordIdentity,oauthGrantDetail} from '../v4/worker.mjs';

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


test('S256 exchanges use the verifier without relying on a client secret',async()=>{
 const calls=[];
 const fetcher=async(url,options)=>{
  calls.push({url,options});
  return calls.length===1?Response.json({access_token:'synthetic'}):Response.json({id:'123456789012345678'});
 };
 const result=await discordIdentity(env,'synthetic-code',fetcher,()=>{},verifier);
 assert.ok(result.user);
 const form=new URLSearchParams(calls[0].options.body);
 assert.equal(form.get('code_verifier'),verifier);
 assert.equal(form.get('client_id'),env.DISCORD_CLIENT_ID);
 assert.equal(form.has('client_secret'),false);
});

test('grant diagnostics contain only fixed categories',async()=>{
 for(const [description,category] of [
  ['Invalid code_verifier: sensitive-value','verifier'],
  ['Invalid redirect_uri: sensitive-value','redirect'],
  ['Authorization code already used','expired_or_used'],
  ['Invalid "code" in request.','code'],
  ['sensitive-value','unspecified']
 ])assert.equal(oauthGrantDetail({error_description:description}),category);
 const reports=[];
 const result=await discordIdentity(env,'synthetic-code',async()=>Response.json({
  error:'invalid_grant',error_description:'Invalid code_verifier: sensitive-value'
 },{status:400}),details=>reports.push(details),verifier);
 assert.equal(result.error,'invalid_grant');
 assert.equal(reports[0].grant_detail,'verifier');
 assert.doesNotMatch(JSON.stringify(reports),/sensitive-value|synthetic-code/);
});
