const accessFlags=['finance_access','worker_access','seller_access','seller_history_access','seller_program_enabled','seller_attribution_enabled','seller_commission_review_enabled','seller_ledger_enabled','seller_transfer_simulation_enabled','seller_manual_payout_enabled'];
export function accessChanged(before,after){return !after||before.id!==after.id||before.role!==after.role||Boolean(before.is_uat_superadmin)!==Boolean(after.is_uat_superadmin)||accessFlags.some(k=>Boolean(before[k])!==Boolean(after[k]));}
export const VIEW_IDS=Object.freeze({orders:'orderLayout',finance:'financeView',audit:'auditView',team:'teamPanel',workspace:'workspaceView',support:'supportView',report:'reportView',business:'businessView',notifications:'notificationsView',account:'accountView',downloads:'downloadsView',calendar:'calendarView',shop:'shopView',performance:'performanceView'});
export function canOpenView(name,buttons){return Object.hasOwn(VIEW_IDS,name)&&Array.from(buttons).some(b=>!b.hidden&&b.dataset.view===name);}
export function createNavigator({get,buttons,allowed,loaders}){
return async name=>{const items=buttons();if(!allowed()||!canOpenView(name,items))return false;
for(const b of items)b.setAttribute('aria-pressed',String(b.dataset.view===name));
for(const [key,id] of Object.entries(VIEW_IDS))get(id).hidden=key!==name;
if(loaders[name])await loaders[name]();return true;
};
}
export function createPortalApi({isExpired,expiredError,hasUser,expireSession,isOnline,fetcher=fetch,clock=Date.now}){
let backgroundUntil=0;
const run=async (path,opts,ms)=>{
if(isExpired())throw expiredError();
if(!isOnline())throw Error('Tidak ada koneksi internet. Coba lagi setelah terhubung.');
const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),ms);
try{
const r=await fetcher('/api/'+path,{cache:'no-store',...opts,signal:controller.signal});
if(r.status===401&&hasUser()){expireSession();throw expiredError();}
const j=await r.json().catch(error=>{if(controller.signal.aborted)throw error;return null;});
if(isExpired())throw expiredError();
if(r.status===429||r.status===503&&j?.code==='D1_DAILY_QUOTA_EXHAUSTED'){
const header=r.headers?.get?.('retry-after'),raw=Number(header),date=Date.parse(header||'');
const retry=header&&Number.isFinite(raw)?raw:Number.isFinite(date)?Math.ceil((date-clock())/1000):null;
const min=r.status===429?1:60, fallback=r.status===429?30:300;
const seconds=retry!==null&&retry>=0?Math.max(min,Math.min(86400,retry)):fallback;
backgroundUntil=Math.max(backgroundUntil,clock()+seconds*1000);
}
if(!r.ok||!j){const e=Error(j?.error||'Respons server tidak valid.');e.status=r.status;e.validError=typeof j?.error==='string';throw e;}
return j;
}catch(error){if(controller.signal.aborted)throw Error('Server terlalu lama merespons. Coba lagi.');throw error;}
finally{clearTimeout(timer);}
};
const request=(path,data)=>run(path,data===undefined?{}:{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(data)},data===undefined?20000:30000);
request.send=(path,opts={})=>run(path,opts,30000);
// Only periodic refresh is paused; explicit user requests and server-side authorization remain unchanged.
request.backgroundAllowed=()=>clock()>=backgroundUntil;
return request;
}

export function shouldClearPendingCheckout({sent,retry,error}){
return !retry&&(!sent||([400,403,409,429].includes(error?.status)&&error.validError===true&&!String(error.message).includes('ID permintaan sudah')));
}
export function validateCheckoutReceipt(result,items,{single=false}={}){
const fail=()=>{throw Error('Respons pesanan belum dapat dipastikan.');};
if(!Array.isArray(items)||items.length<1||items.length>5||(single&&items.length!==1)||items.some(x=>typeof x?.service_id!=='string'||!x.service_id.trim()||!Number.isSafeInteger(x.quantity)||x.quantity<1||x.quantity>99))fail();
const rows=single?[result?.order]:result?.orders;
if(!Array.isArray(rows)||rows.length!==items.length||(!single&&!orderHandoff(result?.checkout_id)))fail();
const expected=new Map(items.map(x=>[x.service_id,x.quantity])),ids=new Set();
if(expected.size!==items.length)fail();
for(const row of rows){
if(!row||!orderHandoff(row.id)||ids.has(orderHandoff(row.id))||!expected.has(row.service_id)||expected.get(row.service_id)!==row.quantity)throw Error('Respons pesanan belum dapat dipastikan.');
ids.add(orderHandoff(row.id));expected.delete(row.service_id);
}
if(expected.size!==0)fail();
return result;
}

export function latestRequest(){let sequence=0;return ()=>{const ticket=++sequence;return ()=>ticket===sequence;};}

export function checkoutPricingPreview(pricing){
if(pricing?.status!=='estimate_only')return '';
const {known_subtotal,unknown_count,service_fee,total}=pricing;
if(!Number.isSafeInteger(known_subtotal)||known_subtotal<0||!Number.isInteger(unknown_count)||unknown_count<0||unknown_count>5||![0,500].includes(service_fee)||(!unknown_count&&(!Number.isSafeInteger(total)||total!==known_subtotal+service_fee))||(unknown_count&&total!==null))return '';
const rupiah=n=>'Rp'+n.toLocaleString('id-ID');
return ' Estimasi saja (bukan tagihan): subtotal '+rupiah(known_subtotal)+(unknown_count?' + '+unknown_count+' penawaran tertunda':'')+'; biaya layanan '+rupiah(service_fee)+'; total '+(total===null?'menunggu penawaran':rupiah(total))+'.';
}

export function parseStorefrontCart(raw){
if(typeof raw!=='string'||raw.length>2048)return null;
try{const rows=JSON.parse(raw);if(!Array.isArray(rows)||rows.length<1||rows.length>5||rows.some(x=>!x||Object.keys(x).length!==2||typeof x.service_id!=='string'||!/^[a-zA-Z0-9_-]{1,128}$/.test(x.service_id)||!Number.isSafeInteger(x.quantity)||x.quantity<1||x.quantity>99)||new Set(rows.map(x=>x.service_id)).size!==rows.length)return null;return rows.map(x=>({service_id:x.service_id,quantity:x.quantity}));}catch{return null;}
}

// Navigation only: an order ID is never proof of ownership or authorization.
export function orderHandoff(value){return typeof value==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(value)?value.toLowerCase():null;}
export function customerTicketUrl(linked){return linked?.sync==='delivered'&&/^\d{17,20}$/.test(linked.ticket?.guild_id||'')&&/^\d{17,20}$/.test(linked.ticket?.channel_id||'')?'https://discord.com/channels/'+linked.ticket.guild_id+'/'+linked.ticket.channel_id:null;}
export function storefrontView(value){return ['orders','account','shop','notifications','support'].includes(value)?value:null;}

export function sameStorefrontCart(a,b){
if(!Array.isArray(a)||!Array.isArray(b)||a.length!==b.length)return false;
const valid=x=>x&&typeof x.service_id==='string'&&x.service_id.length>0&&Number.isSafeInteger(x.quantity)&&x.quantity>=1&&x.quantity<=99;
if(!a.every(valid)||!b.every(valid))return false;
const byId=new Map(b.map(x=>[x.service_id,x.quantity]));
return byId.size===b.length&&new Set(a.map(x=>x.service_id)).size===a.length&&a.every(x=>byId.get(x.service_id)===x.quantity);
}

export function confirmedBasketRemoval(raw,submitted,source){
if(!source||typeof raw!=='string'||!Array.isArray(submitted)||!submitted.length)return null;
try{const rows=JSON.parse(raw);if(!Array.isArray(rows)||rows.some(x=>!x||typeof x.id!=='string'||!Number.isSafeInteger(x.quantity)||x.quantity<1||x.quantity>99)||new Set(rows.map(x=>x.id)).size!==rows.length)return null;
return submitted.every(s=>rows.some(r=>r.id===s.service_id&&r.quantity===s.quantity))?rows.filter(r=>!submitted.some(s=>s.service_id===r.id)):null;}catch{return null;}
}

// Preserve terminal and partial-refund states on printed invoices.
export function customerInvoiceStatus(o){
if(o.refunded_amount>0||o.partial_refunded_amount>0)return 'Pengembalian dana tercatat';
if(o.status==='cancelled')return 'Pesanan dibatalkan';
if(o.payment_state==='paid')return 'Terverifikasi';
return 'Menunggu pembayaran';
}

export function customerOrderStep(o){
if(o.status==='cancelled')return {step:0,label:'Pesanan dibatalkan',hint:(o.refunded_amount>0||o.partial_refunded_amount>0)?'Pengembalian dana tercatat.':'Tidak perlu membayar.'};
if(o.status==='completed')return {step:4,label:'Pesanan selesai',hint:'Lihat hasil atau beri ulasan.'};
if(o.status==='processing')return o.payment_state==='paid'?{step:3,label:'Sedang dikerjakan',hint:'Pantau perkembangan melalui tiket atau pesan.'}:{step:2,label:'Status perlu diperiksa',hint:'Pembayaran belum terverifikasi. Hubungi tim; jangan transfer ulang.'};
if(o.payment_state==='paid')return {step:3,label:'Pembayaran terverifikasi',hint:o.direct_checkout&&o.status==='requested'?'Menunggu penjoki ON yang sedang tidak sibuk.':'Tim akan melanjutkan pengerjaan.'};
if(o.payment_claimed)return {step:2,label:'Menunggu verifikasi pembayaran',hint:'Laporan diterima. Jangan transfer lagi sebelum diperiksa.'};
if(o.payment_state==='quoted'&&Number.isSafeInteger(o.invoice_amount)&&o.invoice_amount>0&&(o.outstanding_amount??o.invoice_amount)>0&&(['claimed','confirmed'].includes(o.status)||o.direct_checkout&&o.status==='requested'))return {step:2,label:'Bayar tagihan',hint:o.received_amount>0?'Dana belum lunas. Bayar hanya kekurangan yang tercatat, bukan ulang total tagihan.':'Scan QRIS dan laporkan pembayaran penuh.'};
return {step:1,label:'Menunggu tagihan',hint:'Tunggu tagihan resmi dari sistem atau Owner. Jangan transfer dulu.'};
}

export function sharedCheckoutAction(cart,known,live){
if(known&&known.revision!==live.revision)throw Error('Keranjang akun berubah. Muat ulang sebelum checkout.');
if(live.revision&&sameStorefrontCart(cart,live.items))return 'reuse';
return !known&&live.items.length?'confirm':'save';
}

export function checkoutUnit(s,q,at=Math.floor(Date.now()/1000)){const p=s?.policy?.promo,n=s?.base_unit_amount,pct=p&&(p.legacy||p.start<=at&&at<p.end&&q>=p.min_quantity)?p.percent:0;return Number.isSafeInteger(n)&&n>0?Math.max(1,Math.floor(n*(100-pct)/100)):s?.unit_amount??null;}
const checkoutUuid=x=>typeof x==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(x);
export function checkoutDraftMode(key,mode,items,snapshot,prices){
const validPrices=Array.isArray(prices)&&prices.length===items.length&&new Set(prices.map(p=>p?.service_id)).size===items.length&&prices.every(p=>p&&Object.keys(p).length===2&&items.some(i=>i.service_id===p.service_id)&&(p.unit_amount===null||Number.isSafeInteger(p.unit_amount)&&p.unit_amount>0&&p.unit_amount<=999999999));
if(mode==='shared'&&checkoutUuid(key)&&snapshot?.revision===key&&Array.isArray(snapshot.items)&&sameStorefrontCart(items,snapshot.items)&&validPrices)return {cart_revision:key,expected_prices:prices};
if(mode==='local'&&snapshot?.revision!==key&&validPrices)return {expected_prices:prices};
// Old, damaged or incomplete pending drafts must not silently become new writes.
return {recovery_only:true};
}

// Customer explicitly opens WhatsApp; never send a message automatically.
export function orderWhatsAppUrl(id,assigned){
if(typeof id!=='string'||!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id))return null;
const direct=typeof assigned==='string'&&/^62[1-9]\d{7,12}$/.test(assigned);
const phone=direct?assigned:'6281374347075';
return 'https://wa.me/'+phone+'?text='+encodeURIComponent('Halo NEXORAID, saya ingin menghubungi penjoki untuk pesanan '+id+'.');
}

export function mabarCartExtra(s,q){const m=s?.mabar_bonus_enabled===true&&typeof s.id==='string'&&s.id.match(/^gta-heist-mabar-(1|5|10|20|30|40|50|80|100|120|150)$/);if(!m||!Number.isSafeInteger(q)||q<1||q>99)return 0;return (Math.floor(Number(m[1])*q/10)-Math.floor(Number(m[1])/10)*q)*5000;}

// An explicit invalid query must override redirect storage.
function queryValue(q,n,parse){const a=q.getAll(n);return a.length===0?undefined:a.length===1?parse(a[0]):null;}
export function captureQueryHandoff(s,k,q,n,parse){const v=queryValue(q,n,parse);try{if(v===null)s?.removeItem(k);else if(v)s?.setItem(k,v);}catch{}}
export function takeQueryHandoff(s,k,q,n,parse){let v=queryValue(q,n,parse);try{if(v===undefined)v=parse(s?.getItem(k));s?.removeItem(k);}catch{}return v??null;}

export const detailActionCurrent=(id,stamp,current,serial,open,expired)=>!expired&&open===true&&id===current&&stamp===serial;

export const basketHandoffSource=q=>q.getAll('from').length===1&&q.get('from')==='basket';
export function clearCartHandoff(s,k){let ok=true;for(const key of [k,k+':source'])try{s.removeItem(key);}catch{ok=false;}return ok;}
export function storeCartHandoff(s,k,rows,q){try{s.setItem(k,JSON.stringify(rows));s.setItem(k+':source',basketHandoffSource(q)?'basket':'direct');return true;}catch{clearCartHandoff(s,k);return false;}}
