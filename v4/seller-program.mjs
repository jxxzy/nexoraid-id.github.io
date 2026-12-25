import {DISCORD_STAFF_ROLES,discordOwnerRole,explicitOwner,guildMembership} from './membership.mjs';
import {json,err} from './seller-program-response.mjs';
export const sellerProgramEnabled=env=>env.SELLER_PROGRAM_CANDIDATE_ENABLED==='true';
export async function sellerProgramReady(db){
 try{return (await db.prepare("SELECT COUNT(*) n FROM sqlite_master WHERE (type='table' AND name='seller_program_versions') OR (type='index' AND name='seller_program_latest') OR (type='trigger' AND name IN ('seller_program_no_update','seller_program_no_delete'))").first())?.n===4;}catch{return false;}
}
const validId=x=>typeof x==='string'&&/^\d{17,20}$/.test(x);
export function validProgramChange(b){
 if(!b||typeof b!=='object'||Array.isArray(b)||Object.keys(b).some(k=>!['user_id','active','expected_revision','reference','confirmed'].includes(k))||!validId(b.user_id)||typeof b.active!=='boolean'||!Number.isSafeInteger(b.expected_revision)||b.expected_revision<0||typeof b.reference!=='string'||b.reference.trim().length<4||b.reference.trim().length>120||b.confirmed!==true)return null;
 return {...b,reference:b.reference.trim()};
}
const latest=(db,id)=>db.prepare('SELECT id,active FROM seller_program_versions WHERE user_id=? ORDER BY id DESC LIMIT 1').bind(id).first();

export const sellerEffectiveRoleSql="CASE WHEN EXISTS(SELECT 1 FROM management_grants g WHERE g.user_id=u.id) THEN 'management' ELSE u.role END";
export const sellerActiveSql="COALESCE((SELECT active FROM seller_program_versions WHERE user_id=u.id ORDER BY id DESC LIMIT 1),CASE WHEN u.role='seller' AND NOT EXISTS(SELECT 1 FROM management_grants g WHERE g.user_id=u.id) THEN 1 ELSE 0 END)";
export const sellerProgramTarget=(db,id)=>db.prepare("SELECT u.id,u.role AS base_role,"+sellerEffectiveRoleSql+" AS role FROM users u WHERE u.id=? AND u.role IN ('customer','worker','seller') AND NOT EXISTS(SELECT 1 FROM account_suspensions s WHERE s.user_id=u.id)").bind(id).first();
const primary=sellerProgramTarget;
export async function managementSellerReady(db){
 try{return (await db.prepare("SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type='view' AND name='management_seller_policy_v36') AND EXISTS(SELECT 1 FROM sqlite_master WHERE type='trigger' AND name='seller_attribution_insert_guard' AND instr(sql,'management_seller_policy_v36')>0 AND instr(sql,'WHERE version=36')>0 AND instr(sql,'management_grants')>0 AND instr(sql,'seller_program_versions')>0 AND instr(sql,'seller_rate_versions')>0) AS ok").first())?.ok===1;}catch{return false;}
}
const supported=role=>['worker','seller','management'].includes(role);
const defaultActive=target=>target?.role==='seller';
export function sellerMembershipAllowed(role,m){
 
 if(m?.status!==200||!Array.isArray(m.roles)||discordOwnerRole(m)||!m.roles.includes(DISCORD_STAFF_ROLES.seller))return false;
 if(role==='management')return m.roles.includes(DISCORD_STAFF_ROLES.management);
 if(m.roles.includes(DISCORD_STAFF_ROLES.management))return false;
 return role==='seller'?!m.roles.includes(DISCORD_STAFF_ROLES.worker):role==='worker'&&m.roles.includes(DISCORD_STAFF_ROLES.worker);
}
export async function sellerProgramStatus(db,user,env,verify){
 if(!supported(user.role)||explicitOwner(user.id,env)||user.role==='management'&&!await managementSellerReady(db))return null;
 const before=await primary(db,user.id),v=await latest(db,user.id);
 if(before?.role!==user.role||(!defaultActive(before)&&v?.active!==1)||(v&&v.active!==1))return null;
 const member=await verify(user.id);
 if(!sellerMembershipAllowed(user.role,member))return null;
 const after=await primary(db,user.id),current=await latest(db,user.id);
 if(after?.role!==user.role||after.base_role!==before.base_role||(current?.id??0)!==(v?.id??0)||(current&&current.active!==1))return null;
 const worker=after.base_role==='worker'&&member.roles.includes(DISCORD_STAFF_ROLES.worker);
 return {seller:true,worker,mode:user.role==='management'?(worker?'management_seller_worker':'management_seller'):worker?'seller_worker':'seller_only',mod_menu_entitlement:worker?1:0,revision:current?.id??0,base_role:after.base_role};
}
export async function sellerProgram({p,m,url,user,env,readBody,r,verify=id=>guildMembership(env,id,env.DISCORD_MEMBERSHIP_FETCH||fetch),time=Math.floor(Date.now()/1000)}){
 const self=p==='/api/seller/program',admin=p==='/api/team/seller-program';
 if(!self&&!admin)return null;
 if(admin&&user.role!=='owner')return err('Khusus Owner.',403);
 if(self&&m!=='GET'||admin&&!['GET','POST'].includes(m))return err('Metode tidak diizinkan.',405);
 const db=env.DB;if(!sellerProgramEnabled(env)||!await sellerProgramReady(db))return err('Program Seller belum diaktifkan.',503);
 if(self){const access=await sellerProgramStatus(db,user,env,verify);return access?json({access}):err('Hak Seller belum terverifikasi.',403);}
 if(m==='GET'){
  const id=url.searchParams.get('user_id')||'';if(!validId(id))return err('Target tidak valid.',400);
  const target=await primary(db,id);if(!target)return err('Target tidak tersedia.',404);
  if(!supported(target.role)||target.role==='management'&&!await managementSellerReady(db))return err('Target belum memenuhi syarat program Seller.',409);
  const current=await latest(db,id);
  return json({user_id:id,role:target.role,active:current?current.active===1:defaultActive(target),revision:current?.id??0});
 }
 const b=validProgramChange(await readBody(r));if(!b||explicitOwner(b.user_id,env))return err('Target atau konfirmasi tidak valid.',400);
 const target=await primary(db,b.user_id);
 if(!target||!supported(target.role)||target.role==='management'&&!await managementSellerReady(db))return err('Target bukan Seller/Penjoki/Management yang memenuhi syarat.',409);
 if(b.active){const member=await verify(b.user_id);if(member?.status===503)return err('Verifikasi Discord belum tersedia.',503);if(!sellerMembershipAllowed(target.role,member))return err('Role Seller/Penjoki Discord belum sesuai.',409);}
 // CAS, current primary role and suspension checked inside atomic batch. Never change role or orders.
 const prior=await latest(db,b.user_id);
 if((prior?.id??0)!==b.expected_revision)return err('Revisi sudah berubah.',409);
 if((prior?prior.active===1:defaultActive(target))===b.active)return json({ok:true,changed:false});
 const rows=await db.batch([
  db.prepare("INSERT INTO seller_program_versions(user_id,active,actor_id,reference,created_at) SELECT u.id,?,?,?,? FROM users u WHERE u.id=? AND ("+sellerEffectiveRoleSql+")=? AND u.role=? AND NOT EXISTS(SELECT 1 FROM account_suspensions s WHERE s.user_id=u.id) AND COALESCE((SELECT MAX(id) FROM seller_program_versions WHERE user_id=u.id),0)=?").bind(Number(b.active),user.id,b.reference,time,b.user_id,target.role,target.base_role,b.expected_revision),
  db.prepare("INSERT INTO audit_events(actor_id,action,target_id,created_at) SELECT ?,?,?,? WHERE changes()=1").bind(user.id,b.active?'seller:program_granted':'seller:program_revoked',b.user_id,time),
  db.prepare('DELETE FROM sessions WHERE user_id=? AND changes()=1').bind(b.user_id)
 ]);
 return rows[0].meta.changes?json({ok:true,changed:true}):err('Data sudah berubah.',409);
}
