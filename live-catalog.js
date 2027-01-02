import {catalogParentId,fixedPriceValue,catalogImageRevision,MARKETPLACE_ORIGIN} from './catalog.js';
const rentalIds=new Set(['cherax-rental-standard','cherax-rental-premium']);
// No live stock response means no rental availability, even if the baseline has old data.
export function offlineCatalog(baseline){return baseline.map(s=>rentalIds.has(s.id)?{...s,availability:'unconfigured'}:s);}
// Preserve source descriptions and package contents; live price overrides replace stale monetary rows.
export function mergeLiveCatalog(baseline,response,diagnostics={}){
 diagnostics.quarantined=0;
 if(response?.catalog_revision!==1||response.baseline===true||!Array.isArray(response.services)||!response.services.length)throw Error('Live catalogue unavailable');
 const rows=response.services.filter(s=>{if(!s||typeof s!=='object'||Array.isArray(s)||typeof s.id!=='string'||!s.id.trim()){diagnostics.quarantined++;return false;}return true;});
 const byId=new Map(rows.map(s=>[s.id,s]));
 const known=new Set(baseline.map(s=>s.id)),childrenByParent=new Map();
 for(const item of baseline){if(!item.parent_id)continue;const list=childrenByParent.get(item.parent_id)||[];list.push(item);childrenByParent.set(item.parent_id,list);}
 if(byId.size!==rows.length)throw Error('Duplicate catalogue service');
 const staticItems=baseline.flatMap(s=>{
  const live=byId.get(s.id);
  const parent=catalogParentId(s);
  if(!live||live.enabled!==true||parent&&known.has(parent)&&byId.get(parent)?.enabled!==true)return [];
  if(typeof live.price!=='string'||live.price.length>100)throw Error('Invalid live price');
  const policy={...(live.policy?{policy:live.policy,base_unit_amount:live.base_unit_amount}:{}),...(live.mabar_bonus_enabled===true?{mabar_bonus_enabled:true}:{})};
  if(rentalIds.has(s.id)||live.stock_managed===true)policy.availability=['available','sold_out','unconfigured'].includes(live.availability)?live.availability:'unconfigured';
  if(live.stock_managed===true)policy.stock_managed=true;if(rentalIds.has(s.id)&&live.fulfillment_mode==='on_demand')policy.fulfillment_mode='on_demand';
  const imageRevision=catalogImageRevision(live.image_revision);if(imageRevision)policy.image_revision=imageRevision;
  // A blocked baseline remains informational even if a stale API exposes another price.
  if(s.orderable===false)return [{...s,...policy}];
  if(live.orderable===false)return [{...s,...policy,orderable:false,badge:'BELUM TERSEDIA',price:'Belum tersedia',desc:'Pemesanan belum dibuka.',details:s.details.filter(([k,v])=>!/Rp\s*[\d.]/i.test(String(k)+' '+String(v)))}];
  if(s.id==='gta-heist'){
   const active=id=>{const item=byId.get(id);if(!known.has(id)||item?.enabled!==true||item.orderable===false||['sold_out','unconfigured'].includes(item.availability))return null;if(typeof item.price!=='string'||fixedPriceValue(item.price)===null)throw Error('Invalid heist variant price');return item.price;};
   const details=s.details.flatMap(([label,value])=>{
    const login=label.match(/^(\d+)X HEIST$/i);
    if(login){const price=active('gta-heist-login-'+login[1]);return price===null?[]:[[label,price+value.replace(/^Rp\s*[\d.]+/i,'')]];}
    if(label==='Tarif mabar'){const prices=baseline.filter(v=>catalogParentId(v)===s.id&&v.id.startsWith('gta-heist-mabar-')).flatMap(v=>{const price=active(v.id);return price===null?[]:[v.id.split('-').at(-1)+'x '+price];});return prices.length?[[label,prices.join(' • ')]]:[];}
    return [[label,value]];
   });
   return [{...s,...policy,price:live.price,details}];
  }
  const children=childrenByParent.get(s.id)||[];
  if(children.length){
   const byLabel=new Map(children.map(v=>[v.details[0][0],v]));
   const details=s.details.flatMap(([label,value])=>{
    const child=byLabel.get(label);if(!child)return [[label,value]];
    const active=byId.get(child.id);if(!active||active.enabled!==true||active.orderable===false||['sold_out','unconfigured'].includes(active.availability))return [];
    if(typeof active.price!=='string'||active.price.length>100)throw Error('Invalid variant price');
    return [[label,active.price+value.replace(/^Rp\s*[\d.]+/i,'')]];
   });
   return [{...s,...policy,price:live.price,details}];
  }
  if(live.price===s.price)return [{...s,...policy}];
  return [{...s,...policy,price:live.price,details:[['Harga portal saat ini',live.price],...s.details.filter(([k,v])=>!/Rp\s*[\d.]/i.test(String(k)+' '+String(v)))]}];
 });
 const custom=rows.filter(s=>s.registry_product===true&&!known.has(s.id)).filter(s=>{if(s.enabled!==true||typeof s.id!=='string'||!/^(?:custom|gta-custom)-[a-z0-9]+(?:-[a-z0-9]+)*$/.test(s.id)||s.id.length>100||!['gaming','software','mobile','accounts'].includes(s.category)||typeof s.name!=='string'||s.name.length>120||typeof s.desc!=='string'||s.desc.length>2000||typeof s.price!=='string'||s.price.length>100||!(s.unit_amount===null||Number.isSafeInteger(s.unit_amount)&&s.unit_amount>0)||s.unit_amount!==fixedPriceValue(s.price)){diagnostics.quarantined++;return false;}return true;});
 // Derive family display and orderability from the same visible, eligible exact SKUs.
 const families=new Set(baseline.map(catalogParentId).filter(Boolean));
 const minimums=new Map();
 for(const item of staticItems){
  const parent=catalogParentId(item),amount=fixedPriceValue(item.price);
  if(!parent||item.orderable===false||item.enabled===false||['sold_out','unconfigured'].includes(item.availability)||!Number.isSafeInteger(amount)||amount<=0)continue;
  minimums.set(parent,Math.min(minimums.get(parent)??Infinity,amount));
 }
 const resolved=staticItems.map(item=>{
  if(!families.has(item.id)||item.orderable===false)return item;
  const minimum=minimums.get(item.id);
  return minimum===undefined?{...item,orderable:false,badge:'BELUM TERSEDIA',price:'Belum tersedia'}:{...item,price:'Mulai Rp'+minimum.toString().replace(/\B(?=(\d{3})+(?!\d))/g,'.')};
 });
 if(diagnostics.quarantined&&!resolved.length&&!custom.length)throw Error('No valid live catalog entries');
 return resolved.concat(custom.map(s=>({id:s.id,name:s.name,category:s.category,desc:s.desc,price:s.price,base_unit_amount:s.base_unit_amount??s.unit_amount,unit_amount:s.unit_amount,...(s.policy?{policy:s.policy}:{}),details:[],badge:'',registry_product:true,...(s.orderable===false?{orderable:false}:{}),...(s.stock_managed===true?{stock_managed:true,availability:['available','sold_out','unconfigured'].includes(s.availability)?s.availability:'unconfigured'}:{}),...(catalogImageRevision(s.image_revision)?{image_revision:s.image_revision}:{})})));
}
export async function getLiveCatalog(baseline,location,fetcher=fetch,timeoutMs=6000){
 const hosts=[new URL(MARKETPLACE_ORIGIN).hostname,'nexoraid-id.github.io'];
 if(!hosts.includes(location.hostname))return {services:offlineCatalog(baseline),live:false,production:false};
 const controller=new AbortController();
 let timer;
 const deadline=new Promise((_,reject)=>{timer=setTimeout(()=>{controller.abort();reject(Error('Catalogue timeout'));},timeoutMs);});
 try{
  const data=await Promise.race([deadline,(async()=>{
   const r=await fetcher(MARKETPLACE_ORIGIN+'/api/catalog',{credentials:'omit',cache:'no-store',signal:controller.signal});
   if(!r.ok)throw Error('Catalogue offline');
   return r.json();
  })()]);
  const diagnostics={};const services=mergeLiveCatalog(baseline,data,diagnostics);return {services,live:true,production:true,quarantined:diagnostics.quarantined,content_revision:/^[a-f0-9]{64}$/.test(data.content_revision||'')?data.content_revision:null};
 }catch{return {services:offlineCatalog(baseline),live:false,production:true};}
 finally{clearTimeout(timer);}
}
