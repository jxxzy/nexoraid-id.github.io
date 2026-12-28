import {lowInvoiceReady} from '../low-invoice-policy.mjs';
// Candidate data layer; do not expose production endpoints until catalog, cart,
// invoice, outbox, display, and migration gates have been integrated.
import {services} from '../../services-data.js';
const idPattern=/^(?:custom|gta-custom)-[a-z0-9]+(?:-[a-z0-9]+)*$/;
const validId=id=>typeof id==='string'&&id.length>=8&&id.length<=100&&idPattern.test(id)&&!services.some(s=>s.id===id);
const txt=(x,min,max)=>typeof x==='string'&&x.trim().length>=min&&x.trim().length<=max?x.trim():null;
const res=(status,body)=>({status,body});
export const MAX_ACTIVE_REGISTRY_PRODUCTS=1000;
export function validateProduct(input){
 if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).some(k=>!['service_id','name','category','description','kind','unit_amount'].includes(k)))return null;
 const name=txt(input.name,2,120),description=txt(input.description,2,2000);
 if(!validId(input.service_id)||!name||!description||!['gaming','software','mobile','accounts'].includes(input.category)||!['joki','other'].includes(input.kind)||!(input.unit_amount===null||Number.isSafeInteger(input.unit_amount)&&input.unit_amount>=1&&input.unit_amount<=999999499))return null;
 if(input.kind==='joki'?(input.category!=='gaming'||!input.service_id.startsWith('gta-custom-')):!input.service_id.startsWith('custom-'))return null;
 return {...input,name,description};
}
export async function mutateProduct(db,user,action,input,stamp){
 if(user?.role!=='owner')return res(403,{error:'Khusus Owner.'});
 if(!Number.isSafeInteger(stamp)||stamp<1||!['create','edit','archive','publish','restore'].includes(action)||!input||typeof input!=='object'||Array.isArray(input))return res(400,{error:'Permintaan produk tidak valid.'});
 let statement,id=input.service_id;
 if(action==='create'){
  const v=validateProduct(input);if(!v)return res(400,{error:'Data produk tidak valid.'});
  statement=db.prepare("INSERT INTO catalog_product_registry(service_id,name,category,description,kind,unit_amount,state,revision,actor_id,created_at,updated_at) VALUES(?,?,?,?,?,?,'draft',1,?,?,?) ON CONFLICT(service_id) DO NOTHING").bind(id,v.name,v.category,v.description,v.kind,v.unit_amount,user.id,stamp,stamp);
 }else{
  const rev=input.expected_revision;
  if(!validId(id)||!Number.isSafeInteger(rev)||rev<1)return res(400,{error:'SKU atau revisi tidak valid.'});
  if(action==='edit'){
   const {expected_revision,...raw}=input,v=validateProduct(raw);if(!v)return res(400,{error:'Data produk tidak valid.'});
   statement=db.prepare("UPDATE catalog_product_registry SET name=?,category=?,description=?,unit_amount=?,revision=revision+1,actor_id=?,updated_at=? WHERE service_id=? AND revision=? AND kind=? AND state<>'archived'").bind(v.name,v.category,v.description,v.unit_amount,user.id,stamp,id,rev,v.kind);
  }else{
   if(Object.keys(input).some(k=>!['service_id','expected_revision'].includes(k)))return res(400,{error:'Permintaan produk tidak valid.'});
   const [from,to]=action==='publish'?['draft','active']:action==='restore'?['archived','draft']:[null,'archived'];
   statement=db.prepare("UPDATE catalog_product_registry SET state=?,revision=revision+1,actor_id=?,updated_at=? WHERE service_id=? AND revision=? AND (? IS NULL AND state<>'archived' OR state=?)"+(action==='publish'?" AND (SELECT COUNT(*) FROM catalog_product_registry WHERE state='active')<"+MAX_ACTIVE_REGISTRY_PRODUCTS:'')).bind(to,user.id,stamp,id,rev,from,from);
  }
 }
 const [result]=await db.batch([statement,db.prepare("INSERT INTO audit_events(actor_id,action,target_id,created_at) SELECT ?,?,?,? WHERE changes()=1").bind(user.id,'catalog:product:'+action,id,stamp)]);
 return result.meta.changes===1?res(200,{ok:true,service_id:id,revision:action==='create'?1:input.expected_revision+1}):res(409,{error:action==='publish'?'Status atau revisi berubah, atau batas 1.000 produk aktif tercapai. Arsipkan produk lama sebelum menerbitkan lagi.':'SKU sudah digunakan, status atau revisi telah berubah.'});
}
export async function ownerProducts(db,user,after='',images=false){
 if(user?.role!=='owner')return res(403,{error:'Khusus Owner.'});
 if(after!==''&&!validId(after))return res(400,{error:'Cursor produk tidak valid.'});
 const rows=(await db.prepare('SELECT p.service_id,p.name,p.category,p.description,p.kind,p.unit_amount,p.state,p.revision,p.created_at,p.updated_at'+(images?',i.revision AS image_revision':'')+' FROM catalog_product_registry p'+(images?' LEFT JOIN catalog_product_images i ON i.service_id=p.service_id':'')+' WHERE p.service_id>? ORDER BY p.service_id LIMIT 101').bind(after).all()).results;
 return res(200,{items:rows.slice(0,100),next:rows.length>100?rows[99].service_id:null});
}
export async function registryProductExists(db,id,states=['active']){
 if(!validId(id)||!Array.isArray(states)||!states.length||states.some(s=>!['active','draft','archived'].includes(s)))return false;
 const row=await db.prepare('SELECT state FROM catalog_product_registry WHERE service_id=?').bind(id).first();
 return states.includes(row?.state);
}

export const registryEnabled=env=>(env?.PUBLIC_ORIGIN==='https://staging.invalid'&&env?.CATALOG_PRODUCT_REGISTRY_CANDIDATE_ENABLED==='true')||((env?.PUBLIC_ORIGIN==='https://nexoraid-v4.nexoraid.workers.dev'||(/^https:\/\/[a-z0-9.-]+$/i.test(env.NEXORAID_NODE_ORIGIN||'')&&env?.PUBLIC_ORIGIN===env.NEXORAID_NODE_ORIGIN))&&env?.OWNER_CATALOG_RELEASE_ENABLED==='true');
export async function registryReady(db){
 try{
  const row=await db.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE (type='table' AND name='catalog_product_registry' AND instr(sql,'service_id')>0 AND instr(sql,'state')>0 AND instr(sql,'revision')>0) OR (type='index' AND name='catalog_product_registry_state' AND instr(sql,'catalog_product_registry')>0) OR (type='trigger' AND name IN ('catalog_product_registry_insert_guard','catalog_product_registry_update_guard','catalog_product_registry_no_delete') AND instr(sql,'RAISE(ABORT')>0)").first();
  return row?.n===5;
 }catch{return false;}
}
export async function registryServices(db){
 const rows=(await db.prepare("SELECT service_id,name,category,description,unit_amount,revision FROM catalog_product_registry WHERE state='active' ORDER BY service_id LIMIT "+(MAX_ACTIVE_REGISTRY_PRODUCTS+1)).all()).results;
 if(rows.length>MAX_ACTIVE_REGISTRY_PRODUCTS)throw Error('catalog_registry_limit');
 return rows.filter(r=>validId(r.service_id)).map(r=>({id:r.service_id,name:r.name,category:r.category,desc:r.description,price:r.unit_amount===null?'Sesuai Request':'Rp'+r.unit_amount.toLocaleString('id-ID'),unit_amount:r.unit_amount,base_unit_amount:r.unit_amount,enabled:true,registry_product:true,revision:r.revision}));
}
export async function registryProductApi({db,user,m,readBody,r,stamp,images=false}){
 if(user?.role!=='owner')return res(403,{error:'Khusus Owner.'});
 if(!await registryReady(db))return res(503,{error:'Registry produk belum siap.'});
 if(m==='GET'){const q=r?.url?new URL(r.url).searchParams:new URLSearchParams();if(q.getAll('after').length>1)return res(400,{error:'Cursor produk tidak valid.'});return ownerProducts(db,user,q.get('after')??'',images);}
 if(m!=='POST')return res(405,{error:'Metode tidak diizinkan.'});
 const b=await readBody(r);if(!b||Object.keys(b).some(k=>!['action','product'].includes(k)))return res(400,{error:'Permintaan tidak valid.'});
 if(b.action==='publish'||b.action==='edit'){
  const row=await db.prepare('SELECT kind,unit_amount,state,revision FROM catalog_product_registry WHERE service_id=?').bind(b.product?.service_id??'').first();
  const amount=b.action==='edit'?b.product?.unit_amount:row?.unit_amount;
  if(row?.kind==='other'&&(b.action==='publish'||row.state==='active')&&Number.isSafeInteger(amount)&&amount<10000&&!await lowInvoiceReady(db))return res(409,{error:'Invoice non-joki di bawah Rp10.000 masih membutuhkan migrasi.'});
 }
 return mutateProduct(db,user,b.action,b.product,stamp);
}
