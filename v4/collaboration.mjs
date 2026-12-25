import {directMarker} from './direct-checkout.mjs';
const idPattern=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const json=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{'content-type':'application/json; charset=utf-8','cache-control':'no-store','x-content-type-options':'nosniff','referrer-policy':'no-referrer'}});
const err=(error,status=400)=>json({error},status);
const now=()=>Math.floor(Date.now()/1000);
// Structural validation, not a full image decoder or malware scan.
const MAX_IMAGE_BYTES=524288;
const dimensions=(w,h)=>w>0&&h>0&&w<=8192&&h<=8192&&w*h<=33554432;
function crc32(bytes,start,end){
 let crc=0xffffffff;
 for(let i=start;i<end;i++){crc^=bytes[i];for(let bit=0;bit<8;bit++)crc=(crc>>>1)^((crc&1)?0xedb88320:0);}
 return (crc^0xffffffff)>>>0;
}
function validPng(bytes){
 const v=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
 let p=8,header=false,data=false,closedData=false;
 while(p+12<=bytes.length){
  const length=v.getUint32(p);
  if(length>bytes.length-p-12)return false;
  const type=String.fromCharCode(...bytes.subarray(p+4,p+8)),next=p+12+length;
  if(!/^[A-Za-z]{4}$/.test(type)||crc32(bytes,p+4,p+8+length)!==v.getUint32(p+8+length))return false;
  if(!header){
   if(type!=='IHDR'||length!==13||!dimensions(v.getUint32(p+8),v.getUint32(p+12)))return false;
   const depth=bytes[p+16],color=bytes[p+17];
   if(!({0:[1,2,4,8,16],2:[8,16],3:[1,2,4,8],4:[8,16],6:[8,16]})[color]?.includes(depth)||bytes[p+18]!==0||bytes[p+19]!==0||bytes[p+20]>1)return false;
   header=true;
  }else if(type==='IHDR')return false;
  else if(type==='IDAT'){if(closedData)return false;if(length>0)data=true;}
  else if(type==='IEND')return length===0&&data&&next===bytes.length;
  else if(data)closedData=true;
  p=next;
 }
 return false;
}
function validJpeg(bytes){
 const v=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
 let p=2,frame=false;
 // Inspect the pre-scan marker segments, and require a scan and terminal EOI.
 while(p+1<bytes.length){
  if(bytes[p++]!==255)return false;
  while(p<bytes.length&&bytes[p]===255)p++;
  if(p>=bytes.length)return false;
  const marker=bytes[p++];
  if(marker===0||marker===216||marker===217||marker===1||(marker>=208&&marker<=215)||p+2>bytes.length)return false;
  const length=v.getUint16(p),next=p+length;
  if(length<2||next>bytes.length)return false;
  if([192,193,194,195,197,198,199,201,202,203,205,206,207].includes(marker)){
   if(frame||length<8||!dimensions(v.getUint16(p+5),v.getUint16(p+3)))return false;
   const components=bytes[p+7];if(components<1||components>4||length!==8+3*components)return false;
   frame=true;
  }
  if(marker===218){
   if(length<6||!frame||next>=bytes.length-2)return false;
   const components=bytes[p+2];
   return components>=1&&components<=4&&length===6+2*components&&bytes.at(-2)===255&&bytes.at(-1)===217;
  }
  p=next;
 }
 return false;
}
export function imageMime(bytes){
 if(!(bytes instanceof Uint8Array)||bytes.length<16||bytes.length>MAX_IMAGE_BYTES)return null;
 if([137,80,78,71,13,10,26,10].every((x,i)=>bytes[i]===x))return validPng(bytes)?'image/png':null;
 if(bytes[0]===255&&bytes[1]===216)return validJpeg(bytes)?'image/jpeg':null;
 return null;
}
// Validate the compressed PNG scanline stream, without allocating a decoded bitmap.
export async function validPngData(bytes){
 if(!validPng(bytes))return false;
 const v=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength),w=v.getUint32(16),h=v.getUint32(20),depth=bytes[24],color=bytes[25],channels=({0:1,2:3,3:1,4:2,6:4})[color];
 const passes=bytes[28]===1?[[0,0,8,8],[4,0,8,8],[0,4,4,8],[2,0,4,4],[0,2,2,4],[1,0,2,2],[0,1,1,2]]:[[0,0,1,1]],rows=[],parts=[];
 let total=0,palette=false;
 for(const [x,y,dx,dy] of passes){const pw=Math.max(0,Math.ceil((w-x)/dx)),ph=Math.max(0,Math.ceil((h-y)/dy));if(!pw||!ph)continue;const len=1+Math.ceil(pw*depth*channels/8);total+=len*ph;if(total>64*1024*1024)return false;for(let i=0;i<ph;i++)rows.push(len);}
 for(let p=8;p+12<=bytes.length;){const n=v.getUint32(p),kind=String.fromCharCode(...bytes.subarray(p+4,p+8));if(kind==='PLTE'&&n>0&&n<=768&&n%3===0)palette=true;if(kind==='IDAT')parts.push(bytes.subarray(p+8,p+8+n));p+=n+12;}
 if(color===3&&!palette)return false;
 let reader,pos=0,next=0,row=0;
 try{
  reader=new Blob(parts).stream().pipeThrough(new DecompressionStream('deflate')).getReader();
  while(true){const {value,done}=await reader.read();if(done)break;const end=pos+value.length;if(end>total){void reader.cancel().catch(()=>{});return false;}while(row<rows.length&&next<end){if(value[next-pos]>4){void reader.cancel().catch(()=>{});return false;}next+=rows[row++];}pos=end;}
  return pos===total&&row===rows.length;
 }catch{return false;}finally{reader?.releaseLock();}
}
export async function boundedImage(r){
 const mime=r.headers.get('content-type')?.toLowerCase();
 if(!['image/png','image/jpeg'].includes(mime))return null;
 const reader=r.body?.getReader();if(!reader)return null;let size=0;const chunks=[];
 try{while(true){const {value,done}=await reader.read();if(done)break;size+=value.length;if(size>524288){await reader.cancel();return null;}chunks.push(value);}const bytes=new Uint8Array(size);let off=0;for(const c of chunks){bytes.set(c,off);off+=c.length;}return imageMime(bytes)===mime&&(mime!=='image/png'||await validPngData(bytes))?{bytes,mime}:null;}catch{return null;}finally{reader.releaseLock();}
}
async function save(db,stmt,user,action,target,t){
 try{
  const [result]=await db.batch([stmt,db.prepare('INSERT INTO audit_events(actor_id,action,target_id,created_at) SELECT ?,?,?,? WHERE changes()=1').bind(user.id,action,target,t)]);
  return result.meta.changes?json({ok:true}):err('Syarat belum terpenuhi atau batas penyimpanan tercapai.',409);
 }catch(e){if(/attachment_quota|CHECK constraint|UNIQUE constraint/.test(String(e?.message)))return err('Syarat belum terpenuhi atau batas penyimpanan tercapai.',409);throw e;}
}
export async function collaboration({p,m,url,user,env,r,readBody}){
 const db=env.DB,t=now(),staff=['owner','management'].includes(user.role);
 if(p==='/api/collaboration/calendar'&&m==='GET'){
  const month=url.searchParams.get('month')||new Date(t*1000+25200000).toISOString().slice(0,7);
  if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)||month<'2000-01'||month>'2100-12')return err('Periode tidak valid.');
  const [y,mo]=month.split('-').map(Number),start=Date.UTC(y,mo-1,1)/1000-25200,end=Date.UTC(y,mo,1)/1000-25200;
  const where=staff?'1=1':user.role==='worker'?'(o.customer_id=? OR o.assigned_to=?)':'o.customer_id=?';
  const args=staff?[]:user.role==='worker'?[user.id,user.id]:[user.id];
  const cursor=url.searchParams.get('after'),parts=cursor?.split(':')||[];
  if(url.searchParams.getAll('after').length>1||cursor!==null&&(parts.length!==2||!/^\d{1,12}$/.test(parts[0])||!idPattern.test(parts[1])||Number(parts[0])<start||Number(parts[0])>=end))return err('Cursor kalender tidak valid.');
  const items=(await db.prepare("SELECT o.id,o.service_id,o.status,p.priority,p.due_at FROM order_plans p JOIN orders o ON o.id=p.order_id WHERE p.due_at>=? AND p.due_at<? AND "+where+(cursor===null?'':' AND (p.due_at>? OR (p.due_at=? AND o.id>?))')+" ORDER BY p.due_at,o.id LIMIT 201").bind(start,end,...args,...(cursor===null?[]:[Number(parts[0]),Number(parts[0]),parts[1]])).all()).results;
  return json({month,items:items.slice(0,200),truncated:items.length>200,next:items.length>200?items[199].due_at+':'+items[199].id:null});
 }
 const match=p.match(/^\/api\/collaboration\/orders\/([a-f0-9-]{36})\/(overview|message|plan|attachment)(?:\/([a-z0-9-]+))?$/);
 if(!match||!idPattern.test(match[1]))return null;
 const [,id,action,tail]=match;
 const o=await db.prepare('SELECT o.customer_id,o.assigned_to,o.status,f.state AS payment_state,f.amount AS invoice_amount,'+directMarker+' AS direct_checkout FROM orders o LEFT JOIN order_finance f ON f.order_id=o.id WHERE o.id=?').bind(id).first();
 if(!o)return err('Order tidak ditemukan.',404);
 const owns=o.customer_id===user.id,assigned=(user.worker_access??(user.role==='worker'))&&o.assigned_to===user.id;
 if(!staff&&!owns&&!assigned)return err('Order tidak ditemukan.',404);
 const canSee=kind=>kind==='payment'?(owns||user.role==='owner'):(staff||assigned);
 if(action==='overview'&&m==='GET'&&!tail){
  const raw=url.searchParams.get('messages_before'),before=raw===null?null:Number(raw);
  if(url.searchParams.getAll('messages_before').length>1||raw!==null&&(!/^\d+$/.test(raw)||!Number.isSafeInteger(before)||before<1))return err('Cursor pesan tidak valid.');
  const read=async()=>(await db.prepare('SELECT id,actor_id,visibility,message,created_at FROM order_messages WHERE order_id=? AND '+(staff?"1=1":"visibility='shared'")+(before===null?'':' AND id<?')+' ORDER BY id DESC LIMIT 101').bind(id,...(before===null?[]:[before])).all()).results;
  const page=rows=>({messages:rows.slice(0,100).reverse(),messages_next:rows.length>100?rows[99].id:null});
  if(before!==null)return json(page(await read()));
  const [messages,attachments,plan]=await Promise.all([
   read(),
   (async()=>(await db.prepare('SELECT id,kind,mime,length(bytes) AS size,created_at FROM order_attachments WHERE order_id=? ORDER BY created_at DESC').bind(id).all()).results.filter(x=>canSee(x.kind)))(),
   (async()=>await db.prepare('SELECT priority,due_at FROM order_plans WHERE order_id=?').bind(id).first())()
  ]);
  return json({...page(messages),attachments,plan});
 }
 if(action==='attachment'&&m==='GET'&&idPattern.test(tail||'')){
  const a=await db.prepare('SELECT kind,mime,bytes FROM order_attachments WHERE id=? AND order_id=?').bind(tail,id).first();
  if(!a||!canSee(a.kind))return err('Lampiran tidak ditemukan.',404);
  const ext=a.mime==='image/png'?'png':'jpg';
  return new Response(new Uint8Array(a.bytes),{headers:{'content-type':'application/octet-stream','content-disposition':'attachment; filename="nexoraid-'+a.kind+'-'+tail+'.'+ext+'"','cache-control':'private, no-store','x-content-type-options':'nosniff','content-security-policy':"default-src 'none'; sandbox",'referrer-policy':'no-referrer'}});
 }
 if(m!=='POST')return err('Metode tidak diizinkan.',405);
 if(action==='attachment'){
  const kind=tail;
  if(!(kind==='payment'&&owns||kind==='work'&&assigned))return err('Akses unggah tidak diizinkan.',403);
  if(kind==='payment'&&o.direct_checkout){
   if(o.payment_state!=='quoted'||!['requested','claimed','confirmed'].includes(o.status))return err('Tagihan tidak menerima bukti pembayaran.',409);
   const image=await boundedImage(r);if(!image)return err('Gunakan PNG/JPEG asli maksimal 512 KiB.',400);
   const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',image.bytes)),x=>x.toString(16).padStart(2,'0')).join('');
   const aid=crypto.randomUUID(),ref='proof:'+digest,dbGuard="o.id=? AND o.customer_id=? AND o.status IN ('requested','claimed','confirmed') AND f.state='quoted' AND "+directMarker;
   const prior=await db.prepare('SELECT reference FROM payment_claims WHERE order_id=? AND customer_id=?').bind(id,user.id).first();
   if(await db.prepare("SELECT 1 FROM audit_events WHERE target_id=? AND action=? LIMIT 1").bind(id,'payment:proof_consumed:'+ref).first())return err('Bukti transfer ini sudah digunakan. Kirim bukti transfer koreksi yang baru.',409);
   if(prior)return prior.reference===ref?json({ok:true,replayed:true}):err('Bukti sudah dikirim. Tunggu pemeriksaan Owner.',409);
   try{
    const result=await db.batch([
     db.prepare("INSERT INTO order_attachments SELECT ?,o.id,?,?,?,?,? FROM orders o JOIN order_finance f ON f.order_id=o.id WHERE "+dbGuard+" AND NOT EXISTS(SELECT 1 FROM payment_claims WHERE order_id=o.id) AND (SELECT COUNT(*) FROM order_attachments WHERE order_id=o.id AND kind='payment')<CASE WHEN EXISTS(SELECT 1 FROM sqlite_master WHERE type='view' AND name='payment_attachment_retry_v37') THEN MIN(20,3+(SELECT COUNT(*) FROM rejected_payment_claims c WHERE c.order_id=o.id)) ELSE 3 END").bind(aid,user.id,'payment',image.mime,image.bytes,t,id,user.id),
     db.prepare("INSERT INTO payment_claims(order_id,customer_id,reference,amount,submitted_at) SELECT o.id,o.customer_id,?,f.amount-COALESCE((SELECT received FROM order_payment_totals WHERE order_id=o.id),0),? FROM orders o JOIN order_finance f ON f.order_id=o.id WHERE "+dbGuard+" AND EXISTS(SELECT 1 FROM order_attachments WHERE id=? AND order_id=o.id) AND NOT EXISTS(SELECT 1 FROM payment_claims WHERE order_id=o.id)").bind(ref,t,id,user.id,aid),
     db.prepare("INSERT INTO audit_events(actor_id,action,target_id,created_at) SELECT ?,'payment:claim',?,? WHERE changes()=1").bind(user.id,id,t)
    ]);
    if(result[1].meta.changes)return json({ok:true});
    const retry=await db.prepare('SELECT reference FROM payment_claims WHERE order_id=? AND customer_id=?').bind(id,user.id).first();
    return retry?.reference===ref?json({ok:true,replayed:true}):err('Bukti belum diterima atau sudah dikirim.',409);
   }catch(e){if(/attachment_quota|direct_payment_proof_required|UNIQUE constraint/.test(String(e.message)))return err('Bukti belum dapat disimpan. Periksa status pesanan.',409);throw e;}
  }
  if(kind==='payment'&&!(o.payment_state==='quoted'&&['claimed','confirmed','processing'].includes(o.status))||kind==='work'&&o.status!=='processing')return err('Order tidak menerima lampiran saat ini.',409);
  const image=await boundedImage(r);if(!image)return err('Gunakan PNG/JPEG asli maksimal 512 KiB.',400);
  const aid=crypto.randomUUID();
  const guard=kind==='payment'?"o.customer_id=? AND o.status IN ('claimed','confirmed','processing') AND EXISTS(SELECT 1 FROM order_finance f WHERE f.order_id=o.id AND f.state='quoted')":"o.assigned_to=? AND o.status='processing' AND EXISTS(SELECT 1 FROM users u WHERE u.id=o.assigned_to AND u.role='worker' AND NOT EXISTS(SELECT 1 FROM account_suspensions a WHERE a.user_id=u.id) AND (?=1 OR NOT EXISTS(SELECT 1 FROM management_grants g WHERE g.user_id=u.id)))";
  return save(db,db.prepare("INSERT INTO order_attachments SELECT ?,o.id,?,?,?,?,? FROM orders o WHERE o.id=? AND "+guard+" AND (SELECT COUNT(*) FROM order_attachments WHERE order_id=o.id AND kind=?)<3").bind(aid,user.id,kind,image.mime,image.bytes,t,id,user.id,...(kind==='work'?[Number(user.role==='management'&&user.worker_access===true)]:[]),kind),user,'attachment:'+kind,id,t);
 }
 if(tail)return err('Rute tidak valid.',404);
 const b=await readBody(r);
 if(action==='message'){
  const message=typeof b?.message==='string'?b.message.trim():'';
  if(!message||message.length>1000||!['shared','internal'].includes(b?.visibility))return err('Pesan 1–1000 karakter wajib.');
  if(b.visibility==='internal'&&!staff)return err('Catatan internal khusus management.',403);
  // Prevent stale assignments from posting after reassignment or on terminal orders (WEB-117).
  const guard=staff?'1=1':owns?'o.customer_id=?':"o.assigned_to=? AND EXISTS(SELECT 1 FROM users u WHERE u.id=o.assigned_to AND u.role='worker' AND NOT EXISTS(SELECT 1 FROM management_grants g WHERE g.user_id=u.id))";
  return save(db,db.prepare("INSERT INTO order_messages(order_id,actor_id,visibility,message,created_at) SELECT o.id,?,?,?,? FROM orders o WHERE o.id=? AND o.status NOT IN ('completed','cancelled') AND "+guard+" AND (SELECT COUNT(*) FROM order_messages WHERE order_id=o.id)<500").bind(user.id,b.visibility,message,t,id,...(staff?[]:[user.id])),user,'message:'+b.visibility,id,t);
 }
 if(action==='plan'){
  if(!staff)return err('Akses management diperlukan.',403);
  if(!['normal','high','urgent'].includes(b?.priority)||!Number.isSafeInteger(b?.due_at)||b.due_at<t-86400||b.due_at>t+366*86400)return err('Deadline dan prioritas tidak valid.');
  return save(db,db.prepare("INSERT INTO order_plans SELECT id,?,?,?,? FROM orders WHERE id=? AND status NOT IN ('completed','cancelled') ON CONFLICT(order_id) DO UPDATE SET priority=excluded.priority,due_at=excluded.due_at,actor_id=excluded.actor_id,updated_at=excluded.updated_at").bind(b.priority,b.due_at,user.id,t,id),user,'order:plan',id,t);
 }
 return null;
}
