const GUILD='1487728359482851348';
const WORKER='1511392414516903966';
const MANAGEMENT='1503411734885568653',SELLER='1553279763223814204';
export const DISCORD_STAFF_ROLES=Object.freeze({worker:WORKER,management:MANAGEMENT,seller:SELLER});
export const OWNER_ROLE_ID='1488312583546212382';
export const ADDITIONAL_OWNER_ID='996796760112513127';
const validId=id=>typeof id==='string'&&/^\d{17,20}$/.test(id);
const validUatId=id=>typeof id==='string'&&/^uat-[a-z0-9-]{3,60}$/.test(id);
const result=(status,reason,upstreamStatus=0)=>({status,reason,upstreamStatus});
async function parseMember(r,id,{oauth=false}={}){
 if(r.status===404){
  const b=await r.json().catch(()=>null);
  return result(b?.code===10007?403:503,b?.code===10007?'NOT_MEMBER':'GUILD_LOOKUP_FAILED',404);
 }
 if(r.status>=300&&r.status<400)return result(503,'UNEXPECTED_REDIRECT',r.status);
 if(!r.ok)return result(503,r.status===401?'UNAUTHORIZED':r.status===403?'FORBIDDEN':r.status===429?'RATE_LIMITED':'UPSTREAM_ERROR',r.status);
 const b=await r.json();
 if((!oauth||b?.user!==undefined)&&(!b?.user||b.user.id!==id||b.user.bot))return result(403,'IDENTITY_MISMATCH',r.status);
 if(!b||typeof b!=='object'||Array.isArray(b)||((oauth||Object.hasOwn(b,'roles'))&&(!Array.isArray(b.roles)||b.roles.some(x=>!validId(x)))))return result(503,'INVALID_RESPONSE',r.status);
 return {...result(200,'VERIFIED',r.status),roles:Array.isArray(b.roles)?b.roles.filter(validId):[]};
}
// Bound the entire lookup, not just response headers. Never cache authority.
async function memberRequest(request,url,options,id,oauth,timeoutMs){
 const controller=new AbortController();let timer;
 const deadline=new Promise(resolve=>{timer=setTimeout(()=>{controller.abort();resolve(result(503,'TRANSPORT'));},timeoutMs);});
 try{return await Promise.race([deadline,(async()=>parseMember(await request(url,{...options,signal:controller.signal}),id,{oauth}))()]);}
 catch{return result(503,'TRANSPORT');}
 finally{clearTimeout(timer);}
}
export async function guildMembership(env,id,request=fetch,timeoutMs=8000){
 if(!validId(id)||typeof env.DISCORD_MEMBERSHIP_BOT_TOKEN!=='string'||!env.DISCORD_MEMBERSHIP_BOT_TOKEN.trim())return result(503,'NOT_CONFIGURED');
 return memberRequest(request,'https://discord.com/api/v10/guilds/'+GUILD+'/members/'+id,{headers:{authorization:'Bot '+env.DISCORD_MEMBERSHIP_BOT_TOKEN.trim(),accept:'application/json','user-agent':'DiscordBot (https://nexoraid-v4.nexoraid.workers.dev, 4.0)'},redirect:'manual'},id,false,timeoutMs);
}
export async function membershipStatus(env,id,request=fetch){
 const check=await guildMembership(env,id,request);
 if(check.status===503)console.warn('discord_membership_unavailable',{reason:check.reason,status:check.upstreamStatus});
 return check.status;
}
export async function oauthGuildMember(id,token,request=fetch,timeoutMs=8000){
 if(!validId(id)||typeof token!=='string'||!token)return result(503,'NOT_CONFIGURED');
 return memberRequest(request,'https://discord.com/api/v10/users/@me/guilds/'+GUILD+'/member',{headers:{authorization:'Bearer '+token,accept:'application/json'},redirect:'manual'},id,true,timeoutMs);
}
// UAT Superadmin is an explicit, temporary internal identity. It is not a
// Discord account and is Owner-equivalent only while maintenance is ON.
export function isUatSuperadminId(id,env={}){
 return validUatId(id)&&validUatId(env.NEXORAID_UAT_SUPERADMIN_ID)&&id===env.NEXORAID_UAT_SUPERADMIN_ID;
}
export function isUatSuperadmin(id,env={}){
 return env.MAINTENANCE_MODE==='true'&&isUatSuperadminId(id,env);
}
export function explicitOwner(id,env){return validId(id)&&(id===ADDITIONAL_OWNER_ID||validId(env?.OWNER_DISCORD_ID)&&id===env.OWNER_DISCORD_ID)||isUatSuperadmin(id,env);}
export function discordOwnerRole(membership){return membership?.status===200&&Array.isArray(membership.roles)&&membership.roles.includes(OWNER_ROLE_ID);}
export function discordWorkerRole(membership){return membership?.status===200&&Array.isArray(membership.roles)&&membership.roles.includes(WORKER)&&!discordOwnerRole(membership);}
export function workerRoleSyncStatements(db,id,verified,t,persistent=false){
 // D1 remains the source of effective permissions. Explicit management and
 // seller grants remain owner-controlled. The worker transition and audit
 // run in the same login transaction; active-order downgrade trigger remains.
 const from=verified?'customer':'worker',to=verified?'worker':'customer';
 const eligible="id=? AND role=?";
 return [
  db.prepare("DELETE FROM sessions WHERE user_id=? AND EXISTS(SELECT 1 FROM users WHERE "+eligible+")").bind(id,id,from),
  db.prepare("UPDATE users SET role=? WHERE "+eligible).bind(to,id,from),
  db.prepare("INSERT INTO audit_events(actor_id,action,target_id,created_at) SELECT ?,'discord_role_sync:"+to+"',?,? WHERE changes()=1").bind(id,id,t),
  // Also limit pre-existing worker sessions even if no role change was needed.
  ...(verified?[db.prepare("DELETE FROM sessions WHERE user_id=? AND expires_at>? AND EXISTS(SELECT 1 FROM users WHERE id=? AND role='worker')"+(persistent?" AND NOT EXISTS(SELECT 1 FROM session_metadata m WHERE m.token_hash=sessions.token_hash AND m.device LIKE 'Persisten: %')":"")).bind(id,t+900,id)]:[])
 ];
}
export function membershipMessage(status){return status===403?'Gabung server Discord NEXORAID terlebih dahulu.':'Verifikasi keanggotaan Discord belum tersedia. Coba lagi nanti.';}
