import http from 'node:http';
import {readFileSync, chmodSync} from 'node:fs';
import {parseEnv} from 'node:util';
import {pathToFileURL} from 'node:url';
import path from 'node:path';

const GUILD='1487728359482851348';
const ID=/^\d{17,20}$/;
const SOCKET='/run/nexoraid-membership/bridge.sock';
const PREFIX='https://discord.com/api/v10/guilds/'+GUILD+'/members/';
export function membershipBridgeFetch(socketPath=SOCKET) {
 return async (url, options={})=>{
  const s=String(url);
  if((options.method||'GET')!=='GET'||!s.startsWith(PREFIX)||!ID.test(s.slice(PREFIX.length))) return new Response('{}',{status:503});
  const id=s.slice(PREFIX.length);
  return await new Promise(resolve=>{
   const req=http.request({socketPath,path:'/members/'+id,method:'GET'},res=>{
    const chunks=[];let size=0;
    res.on('data',c=>{size+=c.length;if(size>16384){req.destroy();resolve(new Response('{}',{status:503}));}else chunks.push(c);});
    res.on('end',()=>{try{resolve(new Response(Buffer.concat(chunks),{status:res.statusCode||503,headers:{'content-type':'application/json'}}));}catch{resolve(new Response('{}',{status:503}));}});
    res.on('error',()=>resolve(new Response('{}',{status:503})));
   });
   req.setTimeout(7000,()=>req.destroy(Error('timeout')));
   req.on('error',()=>resolve(new Response('{}',{status:503})));req.end();
  });
 };
}
export function createMembershipBridge(token,request=fetch) {
 if(typeof token!=='string'||!token.trim())throw Error('Bot credential required');
 let active=0,windowStart=Date.now(),count=0;
 return http.createServer(async(req,res)=>{
  const send=(status,body={})=>{res.writeHead(status,{'content-type':'application/json','cache-control':'no-store'});res.end(JSON.stringify(body));};
  const id=req.url?.match(/^\/members\/(\d{17,20})$/)?.[1];
  if(req.method!=='GET'||!id)return send(404);
  if(Date.now()-windowStart>=60000){windowStart=Date.now();count=0;}
  if(active>=4||++count>120)return send(429);
  active++;
  try{
   const r=await request(PREFIX+id,{headers:{authorization:'Bot '+token,'user-agent':'DiscordBot (https://nexoraid.com, 1.0)'},redirect:'error',signal:AbortSignal.timeout(6000)});
   if(r.status===404){const b=await r.json().catch(()=>null);return send(404,b?.code===10007?{code:10007}:{});}
   if(!r.ok)return send(r.status===429?429:503);
   const b=await r.json();
   if(b?.user?.id!==id||!Array.isArray(b.roles)||b.roles.some(x=>typeof x!=='string'||!ID.test(x)))return send(503);
   return send(200,{user:{id,bot:b.user.bot===true},roles:b.roles});
  }catch{return send(503);}finally{active--;}
 });
}
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href){
 try{
  const env=parseEnv(readFileSync('/home/nexoraid/apps/nexoraid-bot/.env','utf8'));
  const server=createMembershipBridge(env.DISCORD_TOKEN);
  process.umask(0o007);
  server.listen(SOCKET,()=>{chmodSync(SOCKET,0o660);console.log('Membership bridge ready');});
  process.on('SIGTERM',()=>server.close(()=>process.exit(0)));
 }catch{console.error('Membership bridge configuration unavailable');process.exitCode=1;}
}
