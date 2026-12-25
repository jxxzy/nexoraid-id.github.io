import {services} from '../services-data.js';
import {registryEnabled,registryProductExists} from './candidates/catalog-product-registry.mjs';
import {catalogParentId} from '../catalog.js';
import {boundedImage,imageMime} from './collaboration.mjs';
const idRe=/^[a-z0-9-]{1,100}$/;
const revisionRe=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const json=(data,status=200)=>Response.json(data,{status,headers:{'cache-control':'no-store','x-content-type-options':'nosniff','referrer-policy':'no-referrer'}});
const err=(error,status=400)=>json({error},status);
export const catalogImagesEnabled=env=>env.CATALOG_IMAGES_ENABLED==='true';
const imagesReadyCache=new WeakMap();
export async function catalogImagesReady(db){
 if(db&&typeof db==='object'&&imagesReadyCache.get(db)===true)return true;
 try{
  const ok=(await db.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE (type='table' AND name='catalog_product_images') OR (type='trigger' AND name IN ('catalog_image_insert_budget','catalog_image_update_budget'))").first())?.n===3;
  if(ok&&db&&typeof db==='object')imagesReadyCache.set(db,true);
  return ok;
 }catch{return false;}
}
export async function catalogImageRevisions(db){
 const rows=(await db.prepare('SELECT service_id,revision FROM catalog_product_images').all()).results;
 return new Map(rows.filter(r=>idRe.test(r.service_id)&&revisionRe.test(r.revision)).map(r=>[r.service_id,r.revision]));
}
export async function publicCatalogImage({db,env,r,id,revision}){
 if(!catalogImagesEnabled(env))return err('Gambar tidak tersedia.',404);
 if(!db||!await catalogImagesReady(db))return err('Penyimpanan gambar belum siap.',503);
 const service=idRe.test(id)&&(services.find(s=>s.id===id)||(registryEnabled(env)?(await registryProductExists(db,id)?{id,registry_product:true}:null):null));
 if(!service||!revisionRe.test(revision||''))return err('Gambar tidak tersedia.',404);
 const parent=catalogParentId(service);
 const registryGuard=service.registry_product?" AND EXISTS(SELECT 1 FROM catalog_product_registry p WHERE p.service_id=i.service_id AND p.state='active')":"";
 const row=await db.prepare("SELECT mime,bytes FROM catalog_product_images i WHERE i.service_id=? AND i.revision=? AND (?=1 OR NOT EXISTS(SELECT 1 FROM catalog_overrides o WHERE o.service_id=i.service_id AND o.enabled=0)) AND NOT EXISTS(SELECT 1 FROM catalog_overrides o WHERE o.service_id=? AND o.enabled=0)"+registryGuard).bind(id,revision,Number(service.orderable===false),parent||'').first();
 if(!row)return err('Gambar tidak tersedia.',404);
 const bytes=new Uint8Array(row.bytes);if(imageMime(bytes)!==row.mime)return err('Gambar tidak tersedia.',404);
 return new Response(bytes,{headers:{'content-type':row.mime,'content-length':String(bytes.byteLength),'cache-control':'no-store','x-content-type-options':'nosniff','referrer-policy':'no-referrer','content-security-policy':"default-src 'none'; sandbox",'cross-origin-resource-policy':'cross-origin','access-control-allow-origin':'*'}});
}
export async function ownerCatalogImage({db,env,user,r,id,remove=false,time=Math.floor(Date.now()/1000)}){
 if(user?.role!=='owner')return err('Khusus Owner.',403);
 if(!catalogImagesEnabled(env)||!await catalogImagesReady(db))return err('Pengelolaan gambar belum diaktifkan.',503);
 const registered=!services.some(s=>s.id===id);
 if(!idRe.test(id)||registered&&!(registryEnabled(env)&&await registryProductExists(db,id,remove?['active','draft','archived']:['active','draft'])))return err('Layanan tidak valid.',404);
 const expected=r.headers.get('x-catalog-image-revision');
 if(expected!=='none'&&!revisionRe.test(expected||''))return err('Revisi gambar tidak valid.',400);
 if(r.headers.get('x-catalog-image-approved')!=='yes')return err('Konfirmasi publikasi atau penghapusan wajib.',400);
 let stmt,action,revision=null;
 if(remove){
  if(expected==='none')return err('Tidak ada gambar untuk dihapus.',409);
  stmt=db.prepare('DELETE FROM catalog_product_images WHERE service_id=? AND revision=?').bind(id,expected);action='catalog:image_removed';
 }else{
  const image=await boundedImage(r);if(!image)return err('Gunakan PNG/JPEG valid maksimal 512 KiB.',400);
  revision=crypto.randomUUID();
  // Archive may race with image validation; check the registry state again in the write transaction.
  const guard=registered?" AND EXISTS(SELECT 1 FROM catalog_product_registry WHERE service_id=? AND state IN ('active','draft'))":"";
  stmt=db.prepare("INSERT INTO catalog_product_images(service_id,revision,mime,bytes,actor_id,updated_at) SELECT ?,?,?,?,?,? WHERE ((?='none' AND NOT EXISTS(SELECT 1 FROM catalog_product_images WHERE service_id=?)) OR EXISTS(SELECT 1 FROM catalog_product_images WHERE service_id=? AND revision=?))"+guard+" ON CONFLICT(service_id) DO UPDATE SET revision=excluded.revision,mime=excluded.mime,bytes=excluded.bytes,actor_id=excluded.actor_id,updated_at=excluded.updated_at").bind(id,revision,image.mime,image.bytes,user.id,time,expected,id,id,expected,...(registered?[id]:[]));
  action='catalog:image_published';
 }
 try{
  const [result]=await db.batch([stmt,db.prepare('INSERT INTO audit_events(actor_id,action,target_id,created_at) SELECT ?,?,?,? WHERE changes()=1').bind(user.id,action,id,time)]);
  return result.meta.changes===1?json({ok:true,revision}):err('Gambar sudah berubah. Muat ulang katalog.',409);
 }catch(e){if(/catalog_image_budget/.test(String(e.message)))return err('Batas total penyimpanan gambar tercapai (16 MiB).',409);throw e;}
}
