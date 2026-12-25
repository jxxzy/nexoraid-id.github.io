import {accessChanged,createNavigator,createPortalApi,latestRequest,shouldClearPendingCheckout,validateCheckoutReceipt,checkoutPricingPreview,parseStorefrontCart,storefrontView,orderHandoff,sameStorefrontCart,sharedCheckoutAction,confirmedBasketRemoval,customerOrderStep,customerInvoiceStatus,checkoutDraftMode,checkoutUnit,mabarCartExtra,captureQueryHandoff,takeQueryHandoff,detailActionCurrent,clearCartHandoff,storeCartHandoff} from './portal-core.mjs';
import {exportRows,searchKey,searchCatalog,deadlineLabel,createToast,loading,finishLoading,showLoadError,createViewData,node,createControls,actionBlocked,supportKindLabel,expenseCategoryLabel} from './portal-ui.mjs';
const $=id=>document.getElementById(id),wib=(ms,opt={})=>new Date(ms).toLocaleString('id-ID',{timeZone:'Asia/Jakarta',...opt})+' WIB';
const pn=(text,cls)=>node('p',text,cls),sn=(text,cls)=>node('strong',text,cls),hn=(text,cls)=>node('h3',text,cls),smn=(text,cls)=>node('small',text,cls),an=()=>node('article','');
let user,catalog=[],catalogById=new Map(),orders=[],summary={},cursor=null,teamCursor=null,financeCursor=null,auditCursor=null,detailId=null,serial=0,detailSerial=0,requestKey=null;
const roles={owner:'Pemilik',management:'Manajemen',worker:'Penjoki',customer:'Pelanggan',seller:'Penjual'};
const statuses={requested:'Menunggu penjoki',claimed:'Diambil penjoki',confirmed:'Dikonfirmasi',processing:'Dikerjakan',completed:'Selesai',cancelled:'Dibatalkan'};
const descriptions={owner:'Verifikasi pembayaran dan pantau bisnis.',management:'Pantau operasional dan tiket.',worker:'Absen, terima order, buka tiket Discord.',customer:'Pilih produk, bayar, buka tiket.',seller:'Profil mitra, pesanan pribadi dan status invoice. Pendapatan hanya berdasarkan ledger yang disetujui.'};
const oversees=()=>['owner','management'].includes(user?.role),money=n=>n==null?'Belum ditetapkan':'Rp'+Number(n).toLocaleString('id-ID');
const isSuperadmin=()=>user?.is_uat_superadmin===true&&user?.privileged_role==='superadmin';
const roleLabel=()=>isSuperadmin()?'Superadmin UAT · Owner Override':roles[user?.role]||'Pelanggan';
let sessionInvalid=false,randomAssignmentExclusive=false,directCheckoutActive=false;
const expiredMessage='Sesi sudah berakhir atau akses dicabut. Masuk kembali dengan Discord.';
function expiredError(){const e=Error(expiredMessage);e.status=401;return e;}
function expireSession(){
if(sessionInvalid)return;
sessionInvalid=true;serial++;detailSerial++;


if($('orderDialog').open)$('orderDialog').close();
$('toastRegion').replaceChildren();
$('sessionExpired').hidden=false;
document.body.classList.add('session-expired');
$('sessionExpiredLink').focus();
}
const api=createPortalApi({isExpired:()=>sessionInvalid,expiredError,hasUser:()=>Boolean(user),expireSession,isOnline:()=>navigator.onLine!==false});
const publishToast=createToast($('toastRegion'));function toast(message,error=false){if(!sessionInvalid&&document.body.classList.contains('dashboard-mode'))publishToast(message,error);}
const status=(s,error=false)=>{if(sessionInvalid||s==='Data sedang dimuat.')return;$('status').textContent=s;if(s!=='Terhubung.')toast(s,error);};
const roleMsg='Akses belum dapat diperbarui.';
let roleBusy=false,renewAt=0,roleTimer;
async function refreshRole(){if(!user||sessionInvalid||roleBusy||document.hidden||navigator.onLine===false||!api.backgroundAllowed())return;roleBusy=true;try{const {user:next}=await api('me');clearTimeout(roleTimer);roleTimer=0;if(!sessionInvalid&&accessChanged(user,next)){expireSession();location.reload();return;}if((user.worker_access||user.role==='worker')&&Date.now()>=renewAt){await api('auth/refresh',{});renewAt=Date.now()+120000;}if($('status').textContent===roleMsg)status('Terhubung.');}catch{renewAt=Date.now()+15000;if(!sessionInvalid){if($('status').textContent!==roleMsg)status(roleMsg);if(!roleTimer&&api.backgroundAllowed())roleTimer=setTimeout(()=>{roleTimer=0;return refreshRole();},15000);}}finally{roleBusy=false;}}
let presenceBusy=false,presenceFingerprint=null;
async function refreshWorkerAvailability(){
const panel=$('workerAvailability');if(!(user?.worker_access||user?.role==='worker')||sessionInvalid||presenceBusy||navigator.onLine===false)return;
presenceBusy=true;panel.hidden=false;if(!panel.childElementCount)panel.replaceChildren(pn('Memeriksa status kesiapan...'));
try{
const p=await api('workspace/presence');if(sessionInvalid)return;
if(typeof p.available!=='boolean')throw Error('Status kesiapan tidak valid.');
const fingerprint=JSON.stringify(p);
if(presenceFingerprint===fingerprint)return;
presenceFingerprint=fingerprint;
panel.replaceChildren(sn((p.available?'ON':'OFF')+(p.capacity?' · '+p.active_tickets+'/'+p.capacity+' tiket aktif':'')),pn(p.persistent?'Aktif hingga absen keluar.':p.available?'Absen masuk kembali.':'Absen masuk untuk order baru.'));
const changePresence=async available=>{
if(presenceBusy)return;
presenceBusy=true;
try{await api('workspace/presence',{available});}finally{presenceBusy=false;presenceFingerprint=null;await refreshWorkerAvailability();}
};
if(!p.persistent)button(panel,'Absen masuk (ON)',()=>changePresence(true));
if(p.available)button(panel,'Absen keluar (OFF)',()=>changePresence(false));
}catch(e){if(!sessionInvalid){presenceFingerprint=null;panel.replaceChildren(pn('Status kesiapan belum dapat diperiksa.'));button(panel,'Coba lagi',refreshWorkerAvailability);}}finally{presenceBusy=false;}
}
addEventListener('focus',()=>{if(api.backgroundAllowed()){refreshRole();refreshWorkerAvailability();}});
document.addEventListener('visibilitychange',()=>{if(api.backgroundAllowed()&&!document.hidden&&!sessionInvalid&&navigator.onLine!==false){refreshRole();refreshWorkerAvailability();}});
function syncConnection(){const offline=navigator.onLine===false;$('connectionNotice').hidden=!offline;}
addEventListener('online',syncConnection);addEventListener('offline',syncConnection);

addEventListener('pageshow',event=>{if(event.persisted&&user){expireSession();location.reload();}});
const viewData=createViewData({isExpired:()=>sessionInvalid,onError:e=>status(e.message,true)});
const {button,fields}=createControls({canAct:()=>!sessionInvalid,onError:e=>status(e.message,true),onActionError:e=>{status(e.message,true);if($('orderDialog').open)$('orderDetail').prepend(pn(e.message,'action-error'));}});
const title=o=>(catalogById.get(o.service_id)?.name||o.service_id)+' × '+o.quantity;
let kanban=false;
const customerMode=()=>['customer','seller'].includes(user?.role);
function customerOrderFingerprint(o){return JSON.stringify([o.status,o.payment_state,o.invoice_amount,o.outstanding_amount,o.payment_claimed,o.payment_claim_revision,o.assigned_to,o.refunded_amount,o.received_amount,o.partial_refunded_amount,o.overpayment_due,o.due_at,o.priority,o.archived,o.full_refund_ready]);}
let customerPollBusy=false;
async function pollCustomerOrder(){if(customerPollBusy||sessionInvalid||document.hidden||navigator.onLine===false||!$('orderDialog').open||!detailId)return;const id=detailId,banner=$('orderDetail').querySelector('.customer-step'),renderSerial=detailSerial;if(!banner||banner.dataset.orderId!==id)return;customerPollBusy=true;const live=banner.querySelector('.customer-live-status');try{const {order}=await api('orders/'+id);if(detailId!==id||renderSerial!==detailSerial||!banner.isConnected||sessionInvalid)return;if(banner.classList.contains('owner-order-summary')){if(customerOrderFingerprint(order)===banner.dataset.orderSnapshot){if(live)live.textContent='';return;}if(!$('orderDetail').querySelector('details[open],form[aria-busy=true],form:focus-within'))await detail(id);else live.textContent=ownerNext(order)[0];return;}if(customerOrderFingerprint(order)!==banner.dataset.orderSnapshot){const host=$('orderDetail');if(order.direct_checkout&&host.dataset.orderMode==='buyer'&&!host.querySelector('form[aria-busy=true]')&&!host.querySelector('.customer-order-extra[open]')&&![...host.querySelectorAll('input[type=file]')].some(input=>input.files?.length)&&!host.contains(document.activeElement)){await detail(id);return;}live.textContent='Status terbaru: '+customerOrderStep(order).label+'. Tekan Perbarui status untuk melihat tindakan terbaru.';const panel=banner.parentElement.querySelector('.qris-payment');if(panel){panel.hidden=true;panel.dataset.actionBlocked='true';}const report=banner.parentElement.querySelector('.customer-order-primary form:has(input[name=reference])');if(report){report.dataset.actionBlocked='true';report.querySelector('button[type=submit]').disabled=true;if(!report.querySelector('.stale-payment-notice'))report.append(pn('Status tagihan berubah. Perbarui status sebelum melanjutkan.','action-error stale-payment-notice'));}}else if(!banner.parentElement.querySelector('.stale-payment-notice'))live.textContent='';}catch{if(detailId===id&&renderSerial===detailSerial&&banner.isConnected&&!sessionInvalid&&live&&!live.textContent)live.textContent='Status terbaru belum dapat diperiksa. Coba Perbarui status.';}finally{customerPollBusy=false;}}
function ownerNext(o){
if(o.archived)return ['Diarsipkan','Pesanan batal tanpa pembayaran. Riwayat tetap tersimpan.'];
if(o.status==='cancelled')return ['Dibatalkan','Tidak ada pengerjaan aktif.'];
if(o.status==='completed')return ['Selesai','Riwayat dan keuangan tersedia jika diperlukan.'];
if(o.payment_state!=='paid'){
if(o.payment_claimed)return ['Periksa pembayaran','Cek bukti dan dana masuk sebelum verifikasi.'];
if(o.invoice_amount&&o.received_amount>0)return ['Kekurangan pembayaran','Dana terverifikasi belum menutup tagihan. Jangan tugaskan penjoki sebelum lunas.'];
if(o.invoice_amount)return ['Menunggu pembayaran','Tunggu bukti bayar sebelum penugasan.'];
return ['Menunggu tagihan','Periksa kebutuhan penawaran sebelum customer membayar.'];
}
if(o.status==='requested')return ['Menunggu penjoki','Lunas. Penjoki ON dan tersedia ditugaskan otomatis.'];
if((o.direct_checkout||o.ticket_completion_mode==='verified_delete_v1')&&['claimed','confirmed','processing'].includes(o.status))return ['Ditangani di tiket','Gunakan @bot order done di tiket; arsip tetap oleh Owner.'];
if(o.status==='claimed')return ['Konfirmasi pesanan','Penjoki sudah ditugaskan.'];
if(o.status==='confirmed')return ['Siap dikerjakan','Lanjutkan pengerjaan melalui Discord.'];
return ['Sedang dikerjakan','Pantau hasil di tiket Discord.'];
}
function render(){const host=$('orders');finishLoading(host);host.replaceChildren();host.classList.toggle('kanban',kanban);const groups=new Map();if(kanban){const counts=new Map();for(const order of orders)counts.set(order.status,(counts.get(order.status)||0)+1);for(const [key,label] of Object.entries(statuses)){const col=node('section','','kanban-column');col.append(hn(label+' · '+(counts.get(key)||0)));host.append(col);groups.set(key,col);}}if(!orders.length)host.append(pn('Tidak ada pesanan pada filter ini.','empty'));
for(const o of orders){const a=document.createElement('article');a.append(sn(title(o)),pn(user.role==='owner'?ownerNext(o)[0]:statuses[o.status]||o.status,'state'),pn('Tagihan: '+money(o.invoice_amount)+' · '+(o.refunded_amount?'Pengembalian dana '+money(o.refunded_amount):o.payment_state==='paid'?'Dibayar':o.received_amount>0?'Kurang bayar: '+money(o.outstanding_amount):'Belum dibayar')),smn('ID: '+o.id));
if(o.due_at){const late=o.due_at*1000<Date.now()&&!['completed','cancelled'].includes(o.status);a.append(pn(deadlineLabel(o),late?'overdue':'deadline'));}
if(customerMode()){a.classList.add('customer-order-card');const step=customerOrderStep(o);a.append(pn(step.hint,'customer-next-hint'));button(a,step.label==='Bayar tagihan'?'Bayar sekarang':'Lihat pesanan',()=>detail(o.id)).classList.add('primary');}else button(a,'Detail & tindakan',()=>detail(o.id));(groups.get(o.status)||host).append(a);}
$('loadedCount').textContent=orders.length+' dimuat'+(cursor?' · masih ada halaman berikutnya':'');$('moreOrders').hidden=!cursor;renderStats();}
function renderStats(){const stats=$('stats');stats.replaceChildren();const c=summary.counts||{};for(const [label,n] of [['Semua pesanan',summary.total],['Menunggu',c.requested],['Aktif',(c.claimed||0)+(c.confirmed||0)+(c.processing||0)],['Selesai',c.completed],...(summary.activity?Object.entries(summary.activity).map(([key,value])=>[({active_jobs:'Pekerjaan aktif',completed_jobs:'Pekerjaan selesai',overdue:'Lewat tenggat',personal_orders:'Pesanan pribadi',waiting_assignment:'Lunas · antre penjoki',awaiting_payment:'Menunggu pembayaran',payment_review:'Pembayaran diperiksa'})[key]||key,value]):[]),...(summary.personal_activity?Object.entries(summary.personal_activity).map(([key,value])=>[({active_jobs:'Pekerjaan saya aktif',completed_jobs:'Pekerjaan saya selesai',overdue:'Tenggat saya terlambat',personal_orders:'Pesanan pribadi'})[key]||key,value]):[]),...(user.role==='seller'&&summary.seller?[['Invoice pribadi terverifikasi',summary.seller.paid_invoices],['Nilai invoice terverifikasi (sebelum refund)',money(summary.seller.verified_invoice_total)],['Order Join Seller terakhir',summary.seller.enrollment?(statuses[summary.seller.enrollment.status]||summary.seller.enrollment.status)+(summary.seller.enrollment.payment_state==='paid'?' · Lunas':' · Belum lunas'):'Tidak ada order']]:[]),...(user.role==='owner'?[['Periksa pembayaran',summary.attention?.payment_review],['Lunas · antre penjoki',summary.attention?.waiting_assignment],['Lewat tenggat',summary.attention?.overdue],['Dana order terverifikasi',summary.payments?money(summary.payments.received):'—'],['Omzet pesanan selesai',summary.settlement?.gross==null?'—':money(summary.settlement.gross)],['Bagian pemilik sebelum biaya',summary.settlement?.owner_share==null?'—':money(summary.settlement.owner_share)]]:[])]){const d=document.createElement('div');d.append(smn(label),sn(n==null?'—':String(n)));stats.append(d);}}
$('layoutToggle').onclick=()=>{kanban=!kanban;$('layoutToggle').setAttribute('aria-pressed',String(kanban));$('layoutToggle').textContent=kanban?'Tampilan daftar':'Tampilan Kanban';render();};
async function load(append=false){
const ticket=++serial,host=$('orders');if(!append){loading(host);$('moreOrders').hidden=true;}
const params=new URLSearchParams();if($('filter').value)params.set('status',$('filter').value);if($('orderSearch').value.trim())params.set('q',$('orderSearch').value.trim());if(append&&cursor)params.set('cursor',cursor);
try{const stats=append?null:api('dashboard').catch(()=>null);const result=await api('orders?'+params);if(ticket!==serial||sessionInvalid)return;orders=append?[...orders,...result.orders]:result.orders;cursor=result.next;finishLoading(host);render();if(stats){const next=await stats;if(ticket===serial&&!sessionInvalid){if(next)summary=next;renderStats();}}}
catch(e){if(ticket!==serial)return;finishLoading(host);if(!append)showLoadError(host,()=>load().catch(e=>status(e.message,true)));throw e;}
}
const detailCurrent=(id,stamp)=>detailActionCurrent(id,stamp,detailId,detailSerial,$('orderDialog').open,sessionInvalid);
async function change(id,action,data){const stamp=detailSerial;await api('orders/'+id+'/'+action,data);status('Perubahan disimpan.');await Promise.all([load(),...(detailCurrent(id,stamp)?[detail(id)]:[])]);}

async function preparePaymentProof(file){
if(!file||!['image/png','image/jpeg'].includes(file.type))throw Error('Pilih screenshot PNG atau JPEG.');
if(file.size<=524288)return file;
if(file.size>20*1024*1024)throw Error('Screenshot maksimal 20 MiB sebelum kompresi.');
const bitmap=await createImageBitmap(file);
try{
const canvas=document.createElement('canvas'),ctx=canvas.getContext('2d',{alpha:false});
if(!ctx)throw Error('Kompresi tidak tersedia. Pilih screenshot yang lebih kecil.');
for(const edge of [2200,1800,1440,1080]){
const scale=Math.min(1,edge/Math.max(bitmap.width,bitmap.height));
canvas.width=Math.max(1,Math.round(bitmap.width*scale));canvas.height=Math.max(1,Math.round(bitmap.height*scale));
ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height);ctx.drawImage(bitmap,0,0,canvas.width,canvas.height);
for(const quality of [.92,.82,.72]){
const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/jpeg',quality));
if(blob&&blob.size<=524288)return blob;
}
}
throw Error('Screenshot terlalu besar. Potong area kosong, pertahankan informasi bayar.');
}finally{bitmap.close();}
}
let buyerSync;
const syncBuyer=()=>buyerSync??=import('./portal-customer-sync.mjs').then(m=>m.createCustomerSync({$,api,button,detail,state:()=>({sessionInvalid,customerMode:customerMode()||oversees(),staffMode:oversees(),orders,serial,detailId,detailSerial}),fingerprint:customerOrderFingerprint,applyOrders:r=>{orders=r.orders;cursor=r.next;render();},applySummary:r=>{summary=r;renderStats();}})).catch(e=>{buyerSync=null;throw e;});
async function directCustomerDetail(o,ticket,policy,keepExtra=false){
const id=o.id,state=customerOrderStep(o),host=node('div',''),banner=node('section','','customer-step');
const ticketRead=api('orders/'+id+'/ticket').catch(()=>({sync:'unavailable'})),historyRead=api('workspace/orders/'+id+'/timeline').catch(()=>null);
banner.dataset.orderId=id;banner.dataset.orderSnapshot=customerOrderFingerprint(o);
banner.append(hn(state.label),pn(state.hint));if(state.label!=='Bayar tagihan')banner.append(pn('Total tagihan: '+money(o.invoice_amount),'qris-amount'));
if(state.step>0){const progress=node('ol','','customer-progress');for(const [i,label] of ['Pesanan','Pembayaran','Pengerjaan','Selesai'].entries()){const item=node('li',label);if(i+1===state.step)item.setAttribute('aria-current','step');if(i+1<state.step)item.classList.add('done');progress.append(item);}banner.append(progress);}
const live=pn('','customer-live-status');live.setAttribute('role','status');banner.append(live);button(banner,'Perbarui status',()=>detail(id));host.append(banner);
if(state.label==='Bayar tagihan'&&Number.isSafeInteger(o.invoice_amount)&&o.invoice_amount>0&&['requested','claimed','confirmed'].includes(o.status)){
const due=o.outstanding_amount??o.invoice_amount;
const panel=node('section','','qris-payment');panel.append(hn('Bayar tepat '+money(due)),pn('Scan QRIS NEXORAID STORE.'));if(o.received_amount>0)panel.append(pn('Diterima: '+money(o.received_amount)+' · Tagihan: '+money(o.invoice_amount)+'. Lunasi kekurangan sebelum pengerjaan.'));
const image=document.createElement('img');image.src='/assets/nexoraid-qris.svg';image.alt='QRIS NEXORAID STORE';image.width=520;image.height=520;panel.append(image);
const save=node('a','Simpan QRIS');save.href=image.src;save.download='NEXORAID-QRIS.svg';panel.append(save);
const form=node('form',''),label=node('label','Upload bukti pembayaran'),input=document.createElement('input');
input.type='file';input.accept='image/png,image/jpeg';input.required=true;label.append(input);const submit=node('button','Kirim bukti pembayaran');submit.type='submit';submit.className='primary';form.append(label,submit);const feedback=pn('','form-feedback');feedback.setAttribute('role','status');form.append(feedback);
form.onsubmit=async e=>{e.preventDefault();if(submit.disabled||actionBlocked(submit,!sessionInvalid)||!form.reportValidity())return;submit.disabled=true;form.setAttribute('aria-busy','true');feedback.textContent='Menyiapkan bukti pembayaran…';try{const file=await preparePaymentProof(input.files[0]);if(ticket!==detailSerial||actionBlocked(submit,!sessionInvalid))return;const r=await fetch('/api/collaboration/orders/'+id+'/attachment/payment',{method:'POST',headers:{'content-type':file.type},body:file,signal:AbortSignal.timeout(20000)});if(r.status===401){expireSession();throw expiredError();}const data=await r.json().catch(()=>null);if(!r.ok||data?.ok!==true)throw Error(data?.error||'Bukti belum dapat dipastikan. Muat ulang sebelum mencoba lagi.');if(ticket===detailSerial&&!sessionInvalid)await detail(id);}catch(e){feedback.textContent=e.message;feedback.setAttribute('role','alert');status(e.message,true);}finally{submit.disabled=actionBlocked(submit,!sessionInvalid);form.removeAttribute('aria-busy');}};
panel.append(form,smn('Owner memeriksa dana masuk, bukan screenshot saja.'));host.append(panel);
}
const discord=node(state.label==='Bayar tagihan'?'details':'section','','timeline');discord.append(node(state.label==='Bayar tagihan'?'summary':'h3','Lanjut melalui Discord'));
const linked=await ticketRead;if(ticket!==detailSerial||sessionInvalid)return;
discord.classList.add('ticket-handoff');discord.dataset.orderId=id;
(await syncBuyer()).renderCustomerTicket(discord,linked,state.label==='Bayar tagihan',id);
host.append(discord);
const extra=node('details','','customer-order-extra');extra.open=keepExtra;extra.append(node('summary','Rincian, invoice & bantuan'),pn('Harga layanan: '+money(o.base_amount)),pn('Biaya layanan: '+money(o.service_fee)),pn('Nomor pesanan: '+id),pn('Dibuat: '+wib(o.created_at*1000)));if(o.mabar_bonus?.amount>0)extra.append(pn('Tambahan Mabar (sudah termasuk harga paket): '+money(o.mabar_bonus.amount)));if(policy)extra.append(pn(policy.warranty_days===null?'Garansi belum ditetapkan.':'Garansi '+policy.warranty_days+' hari — '+policy.warranty_terms),pn(policy.promo_percent?'Promo '+policy.promo_percent+'% — '+policy.promo_terms:'Tanpa promo'));if(o.invoice_amount){extra.append(pn('Dana diterima: '+money(o.received_amount??0)+' · Sisa tagihan: '+money(o.outstanding_amount??o.invoice_amount)));if(o.overpayment_due>0)extra.append(pn('Kelebihan menunggu pengembalian: '+money(o.overpayment_due)));button(extra,'Cetak tagihan / simpan PDF',()=>printInvoice(o));}
if(o.status==='requested'&&!o.payment_claimed&&o.payment_state!=='paid'&&!o.received_amount)button(extra,'Batalkan permintaan',()=>{if(confirm('Batalkan pesanan yang belum dibayar?'))return change(id,'cancel',{});});
const history=await historyRead;if(ticket!==detailSerial||sessionInvalid)return;if(!history){extra.append(pn('Riwayat belum dapat diperiksa. Muat ulang untuk membuka bantuan.','action-error'));button(extra,'Muat ulang riwayat',()=>detail(id));}
if(history){
const {buyerHistory}=await import('./portal-history.mjs');if(ticket!==detailSerial||sessionInvalid)return;extra.append(buyerHistory(history,{node,pn,hn,money,wib,statuses,api,button,id}));
fields(extra,'Ajukan bantuan',[{key:'kind',label:'Jenis bantuan',options:[['question','Pertanyaan'],['complaint','Komplain'],['refund','Pengembalian dana']],value:'question'},{key:'message',label:'Jelaskan kebutuhan (tanpa kredensial)',type:'textarea',max:500}],b=>workspaceChange(id,'support',b));
if(o.status==='completed'&&!history.review){button(banner,'Beri ulasan',()=>{extra.open=true;extra.querySelector('[name=rating]').focus();});fields(extra,'Beri ulasan',[{key:'rating',label:'Penilaian 1–5',type:'number',min:1,upper:5,value:5},{key:'note',label:'Catatan singkat',max:300,required:false,value:''}],b=>workspaceChange(id,'review',b));}
if(history.review)extra.append(pn('Penilaian: '+history.review.rating+'/5 · '+history.review.note));
}
host.append(extra);
if(oversees()||user.role==='worker')button(host,'Pengelolaan internal',()=>detail(id,'staff'));
if(ticket!==detailSerial||sessionInvalid)return;detailId=id;$('orderDetail').dataset.orderMode='buyer';$('detailTitle').textContent=title(o);$('orderDetail').replaceChildren(...host.childNodes);if(!$('orderDialog').open)$('orderDialog').showModal();
}
async function detail(id,mode){const same=detailId===id&&$('orderDialog').open,previousMode=same?$('orderDetail').dataset.orderMode:null,staffMode=(mode??previousMode)==='staff'&&(oversees()||user.role==='worker'),openGroups=same?new Set([...$('orderDetail').querySelectorAll('details[data-order-group][open]')].map(x=>x.dataset.orderGroup)):new Set();const ticket=++detailSerial,keepExtra=detailId===id&&$('orderDialog').open&&Boolean($('orderDetail').querySelector('.customer-order-extra[open]'));const dialog=$('orderDialog'),detailHost=$('orderDetail');detailId=id;delete detailHost.dataset.orderMode;$('detailTitle').textContent='Detail pesanan';loading(detailHost);if(!dialog.open)dialog.showModal();if(!same)dialog.scrollTop=0;
try{const {order:o,evidence,accounting,policy,handoff_history,handoff_history_truncated}=await api('orders/'+id);if(ticket!==detailSerial||sessionInvalid)return;$('detailTitle').textContent=title(o);const ownOrder=o.customer_id===user.id,buyerView=ownOrder&&!staffMode,manages=oversees()&&!buyerView,ownerActions=user.role==='owner'&&!buyerView,workerActions=user.role==='worker'&&!buyerView;if(randomAssignmentExclusive&&workerActions&&!ownOrder){const l=await api('orders/'+id+'/ticket');if(ticket!==detailSerial||sessionInvalid)return;const h=$('orderDetail');h.replaceChildren(pn('Pengerjaan dan hasil melalui Discord.'));if(l.sync==='delivered'&&/^\d{17,20}$/.test(l.ticket?.guild_id)&&/^\d{17,20}$/.test(l.ticket?.channel_id)){const a=node('a','Buka tiket Discord');a.href='https://discord.com/channels/'+l.ticket.guild_id+'/'+l.ticket.channel_id;a.target='_blank';a.rel='noopener noreferrer';h.append(a);}else h.append(pn('Tiket belum tersedia atau sudah diarsipkan.'));detailId=id;h.dataset.orderMode='internal';$('detailTitle').textContent=title(o);if(!$('orderDialog').open)$('orderDialog').showModal();return;}if(o.direct_checkout&&o.customer_id===user.id&&!staffMode)return await directCustomerDetail(o,ticket,policy,keepExtra);
const allowed=ownOrder||manages||o.assigned_to===user.id&&workerActions;
const read=path=>api(path).then(value=>({value}),error=>({error}));
const unwrap=async pending=>{const {value,error}=await pending;if(error)throw error;return value;};
const timelineRead=allowed?read('workspace/orders/'+id+'/timeline'):null,ticketRead=allowed?read('orders/'+id+'/ticket'):null,collaborationRead=allowed?read('collaboration/orders/'+id+'/overview'):null;
const assignmentRead=manages&&['requested','claimed','confirmed'].includes(o.status)&&!randomAssignmentExclusive?read('orders/'+id+'/assignable'):null;
const host=document.createElement('div');if(ownOrder&&staffMode)button(host,'Kembali ke tampilan pembeli',()=>detail(id,'buyer'));host.append(pn(statuses[o.status]||o.status,'state'),smn('ID: '+o.id),pn('Estimasi katalog: '+money(o.estimate)),pn('Tagihan: '+money(o.invoice_amount)),pn(o.refunded_amount?'Dana dikembalikan: '+money(o.refunded_amount):o.payment_state==='paid'?'Pembayaran diverifikasi pemilik':'Pembayaran belum diverifikasi'),pn('Dibuat: '+wib(o.created_at*1000)));if((o.fee_trial||o.service_fee)&&o.invoice_amount!=null)host.append(pn('Harga layanan: '+money(o.base_amount)+' · Biaya checkout: '+money(o.service_fee)),...(o.fee_trial?[pn('Biaya diterima: '+money(o.fee_received)+' · Biaya dikembalikan: '+money(o.fee_refunded))]:[]));if(o.mabar_bonus?.amount>0)host.append(pn('Tambahan Mabar — 100% Penjoki: '+money(o.mabar_bonus.amount)+' (sudah termasuk harga layanan)'));if(o.partial_refunded_amount)host.append(pn('Dana dikembalikan: '+money(o.partial_refunded_amount)));if(o.invoice_amount)host.append(pn('Dana diterima: '+money(o.received_amount||0)+' · Sisa: '+money(o.outstanding_amount??o.invoice_amount)),pn('Kelebihan perlu dikembalikan: '+money(o.overpayment_due||0)));if(policy)host.append(hn('Ketentuan saat pesanan dibuat'),pn(policy.warranty_days===null?'Garansi belum ditetapkan.':('Garansi '+policy.warranty_days+' hari — '+policy.warranty_terms)),pn(policy.promo_percent?'Promo '+policy.promo_percent+'% — '+policy.promo_terms:'Tanpa promo'));else host.append(pn('Pesanan lama: salinan ketentuan tidak tersedia.'));if(o.assigned_to)host.append(smn('Penjoki ID: '+o.assigned_to));if(manages&&o.customer_id)host.append(smn('ID pelanggan: '+o.customer_id));if(evidence)host.append(hn('Catatan bukti pengerjaan'),pn(evidence.evidence));if(ownerActions&&handoff_history?.length){const history=node('details','','timeline');history.append(node('summary','Riwayat pengalihan penjoki'));for(const h of handoff_history)history.append(pn(h.from_worker+' → '+h.to_worker+' · '+h.worker_percent+'%'),smn(wib(h.created_at*1000)+' · '+h.reason));if(handoff_history_truncated)history.append(pn('Menampilkan 50 pengalihan terakhir.'));host.append(history);}if(accounting&&o.invoice_amount&&ownerActions){
if(o.invoice_kind==='seller'){host.append(pn('Fee Join Seller: '+(accounting.seller_fee?money(accounting.seller_fee.amount):'Belum ditetapkan')));if(!accounting.seller_fee&&['claimed','confirmed','processing'].includes(o.status))fields(host,'Tetapkan fee penjoki Join Seller',[{key:'amount',label:'Fee rupiah (0 jika tidak ada)',type:'number',min:0,upper:o.invoice_amount},{key:'reference',label:'Referensi keputusan pemilik',max:80}],b=>{if(confirm('Fee akan dikunci untuk order ini?'))return change(id,'seller-fee',b);});}
host.append(pn('Harga modal aktual: '+(accounting.cost_basis?money(accounting.cost_basis.amount):'Belum tercatat')));
if(!accounting.cost_basis&&o.status!=='cancelled')fields(host,'Catat harga modal order',[{key:'amount',label:'Harga modal total (0 jika memang tanpa modal)',type:'number',min:0},{key:'reference',label:'Referensi bukti biaya',max:80},{key:'note',label:'Keterangan biaya',max:200}],b=>{if(confirm('Harga modal ini adalah atribusi biaya, bukan mutasi kas baru?'))return change(id,'cost-basis',b);});
}const ownerMeta=ownerActions?[...host.children].filter(e=>!['FORM','BUTTON'].includes(e.tagName)):[];const controls=document.createElement('div');controls.className='controls';const assigned=o.assigned_to===user.id,own=o.customer_id===user.id;const simple=buyerView,primary=node('section','','customer-order-primary'),extra=node('details','','customer-order-extra');extra.append(node('summary','Rincian, kebijakan & bantuan'));extra.open=keepExtra;let reportForm=null,ticketBox=null,communication=null;
if(own&&!o.direct_checkout&&o.payment_state==='quoted'&&['claimed','confirmed','processing'].includes(o.status)&&!o.payment_claimed&&(o.outstanding_amount??o.invoice_amount)>0){
const panel=node('section','','qris-payment');panel.append(hn('Bayar tagihan melalui QRIS statis'),pn('NEXORAID STORE — '+money(o.outstanding_amount??o.invoice_amount),'qris-amount'));
const image=document.createElement('img');image.src='/assets/nexoraid-qris.svg';image.alt='QRIS NEXORAID STORE, penerima NMID ID1026637062856';image.width=520;image.height=520;panel.append(image);
const save=node('a','Simpan QRIS');save.href=image.src;save.download='NEXORAID-QRIS.svg';panel.append(save);
panel.append(pn(simple?'Scan QRIS, pastikan penerima NEXORAID STORE, lalu laporkan pembayaran.':'Bayar tepat sesuai tagihan ke NEXORAID STORE.'),smn('Owner memverifikasi dana masuk.'));
const support=node('a','Buka kontak & tiket Discord');support.href='/kontak.html';if(!simple)panel.append(support);(simple?primary:host).append(panel);
}
if(workerActions&&o.status==='requested'&&!own){if(randomAssignmentExclusive)host.append(pn('Order dibagikan otomatis. Aktifkan status ON untuk ikut pembagian.'));else button(controls,'Ambil pesanan',()=>change(id,'claim',{}));}
if(ownerActions&&o.assigned_to&&o.payment_state==='paid'&&['claimed','confirmed','processing'].includes(o.status)){
fields(host,'Alihkan penjoki (khusus Owner)',[{key:'worker_id',label:'ID Discord penjoki pengganti yang ON dan tidak sibuk',max:20},{key:'reason',label:'Alasan pengalihan (10–300 karakter)',type:'textarea',max:300}],b=>{if(confirm('Alihkan order? Komisi sesuai kebijakan; riwayat lama tetap tersimpan.'))return change(id,'handoff',{...b,expected_worker_id:o.assigned_to});});
}
if(manages&&['requested','claimed','confirmed'].includes(o.status)&&!randomAssignmentExclusive){
const assignment=node('section','','assignment-panel');host.append(assignment);
try{
const result=await unwrap(assignmentRead);if(ticket!==detailSerial||sessionInvalid)return;
const workers=Array.isArray(result.workers)?result.workers.filter(w=>/^\d{17,20}$/.test(w.id)&&typeof w.display_name==='string'):[]; 
if(workers.length){
const options=[['','Pilih penjoki'],...workers.map(w=>[w.id,w.display_name+(w.available===0?' — Tidak tersedia':' — Tersedia')])];
const form=fields(assignment,'Tugaskan penjoki',[{key:'worker_id',label:'Pilih penjoki',options,value:workers.some(w=>w.id===o.assigned_to)?o.assigned_to:''}],b=>change(id,'assign',b));
form.querySelector('button[type=submit]').textContent='Tugaskan';
if(result.next)(await import('./portal-customer-sync.mjs')).extendAssignable({assignment,form,result,id,api,button,pn});
}else assignment.append(hn('Tugaskan penjoki'),pn('Belum ada penjoki eligible. Periksa role dan login.'));
}catch(e){if(sessionInvalid||ticket!==detailSerial)return;assignment.append(hn('Tugaskan penjoki'),pn('Daftar penjoki belum tersedia.' ,'action-error'));button(assignment,'Muat ulang daftar penjoki',()=>detail(id));}
}
if(o.service_id.startsWith('digital-')&&!o.invoice_amount)host.append(pn('Pre-order: tunggu konfirmasi pemasok dan tagihan Owner sebelum bayar.'));
if(manages&&(!o.service_id.startsWith('digital-')||ownerActions)&&!o.direct_checkout&&(['claimed','confirmed','processing'].includes(o.status)||ownerActions&&o.ticket_completion_mode==='verified_delete_v1'&&o.status==='requested')&&o.payment_state!=='paid'&&!o.payment_claimed&&!o.received_amount)fields(host,'Tetapkan tagihan',[{key:'amount',label:o.fee_trial||o.service_fee?'Harga layanan sebelum biaya Rp500':'Nominal rupiah',type:'number',min:1,value:o.base_amount??o.invoice_amount??o.estimate??''}],b=>{if(o.service_id.startsWith('digital-')){if(!confirm('Sudah memverifikasi ketersediaan, hak distribusi, biaya aktual dan syarat pemasok?'))return;return change(id,'quote',{...b,supplier_confirmed:true});}return change(id,'quote',b);});
if(ownerActions&&(!o.direct_checkout||o.payment_state==='quoted'&&o.payment_claimed)&&((o.payment_state==='quoted'&&(['claimed','confirmed','processing'].includes(o.status)||o.direct_checkout&&o.status==='requested'))||(o.payment_state==='paid'&&['claimed','confirmed','processing','completed'].includes(o.status))))fields(host,o.payment_state==='paid'?'Catat kelebihan transfer terverifikasi':'Verifikasi pembayaran manual',[{key:'amount',label:'Nominal benar-benar diterima',type:'number',min:1,value:o.payment_state==='paid'?'':o.outstanding_amount??o.invoice_amount},{key:'reference',label:'Referensi transaksi (bukan data rekening)',max:80}],b=>{if(o.payment_claimed&&!o.payment_claim_revision)throw Error('Muat ulang detail sebelum verifikasi bukti.');if(!confirm('Sudah memeriksa pembayaran di kanal resmi?'))return;return change(id,'payment',{...b,...(o.payment_claim_revision?{claim_revision:o.payment_claim_revision}:{})});});
if(manages&&o.status==='claimed'&&!o.direct_checkout&&o.ticket_completion_mode!=='verified_delete_v1')button(controls,'Konfirmasi pesanan',()=>change(id,'status',{status:'confirmed'}));
if(!o.direct_checkout&&o.ticket_completion_mode!=='verified_delete_v1'&&(manages||workerActions&&assigned)&&o.payment_state==='paid'&&o.status==='confirmed')button(controls,'Mulai pengerjaan',()=>change(id,'status',{status:'processing'}));
if(!o.direct_checkout&&o.ticket_completion_mode!=='verified_delete_v1'&&workerActions&&assigned&&o.status==='processing')fields(host,'Kirim bukti pengerjaan',[{key:'evidence',label:'Catatan hasil / referensi bukti. Jangan kirim password atau OTP.',type:'textarea',max:500}],b=>change(id,'evidence',b));
if(!o.direct_checkout&&o.ticket_completion_mode!=='verified_delete_v1'&&ownerActions&&o.status==='processing'&&o.payment_state==='paid'&&o.evidence_at)button(controls,'Setujui hasil & selesaikan',()=>{if(confirm('Bukti sudah diperiksa? Pembagian pendapatan akan dicatat.'))return change(id,'status',{status:'completed'});});
if(manages&&!['completed','cancelled'].includes(o.status)&&o.payment_state!=='paid'&&!o.received_amount)button(controls,'Batalkan pesanan',()=>{if(confirm('Batalkan pesanan ini?'))return change(id,'status',{status:'cancelled'});});
if(own&&o.status==='requested')button(simple?primary:controls,'Batalkan permintaan',()=>{if(confirm('Batalkan permintaan ini?'))return change(id,'cancel',{});});
if(o.payment_state==='paid'&&!['completed','cancelled'].includes(o.status)&&!(ownerActions&&o.direct_checkout))host.append(smn('Owner konfirmasi refund setelah dana dikembalikan.'));
if(controls.childElementCount)host.append(controls);
if(own||manages||assigned&&workerActions){
let history;try{history=await unwrap(timelineRead);}catch(e){if(sessionInvalid||ticket!==detailSerial)return;const unavailable=node('section','','timeline');unavailable.append(pn('Riwayat belum tersedia. Muat ulang sebelum melaporkan pembayaran.','action-error'));button(unavailable,'Muat ulang riwayat',()=>detail(id));(simple?primary:host).append(unavailable);}if(ticket!==detailSerial)return;
if(history){const {timelineEvents}=await import('./portal-history.mjs');if(ticket!==detailSerial||sessionInvalid)return;const timeline=timelineEvents(history,{node,pn,hn,wib,statuses,api,button,id});
if(history.receipt){timeline.append(pn('Referensi dari pelanggan: '+history.receipt.reference+' · '+money(history.receipt.amount)+' (bukan bukti dana masuk)'));if(ownerActions&&o.payment_state==='quoted')fields(host,'Tolak laporan pembayaran',[{key:'reason',label:'Alasan setelah pengecekan (10–300 karakter)',type:'textarea',max:300}],b=>{if(o.payment_claimed&&!o.payment_claim_revision)throw Error('Muat ulang detail sebelum menolak bukti.');if(confirm('Pastikan belum ada dana masuk; tagihan terkunci jika sudah dibayar.'))return workspaceChange(id,'reject-receipt',{...b,...(o.payment_claim_revision?{claim_revision:o.payment_claim_revision}:{})});});}
for(const x of history.verified_receipts||[])timeline.append(pn('Penerimaan terverifikasi: '+money(x.amount)+' · '+x.reference));
for(const x of history.receipt_refunds||[])timeline.append(pn('Pengembalian tercatat: '+money(x.amount)+' · '+x.reference));
if(history.review)timeline.append(pn('Penilaian: '+history.review.rating+'/5 · '+history.review.note));if(history.refund)timeline.append(pn('Pengembalian dana tercatat: '+money(history.refund.amount)));host.append(timeline);
if(own&&!o.direct_checkout&&o.payment_state==='quoted'&&['claimed','confirmed','processing'].includes(o.status)&&!o.payment_claimed&&!history.receipt&&(o.outstanding_amount??o.invoice_amount)>0)reportForm=fields(simple?primary:host,'Laporkan pembayaran',[{key:'amount',label:'Nominal pembayaran aktual',type:'number',min:1,value:o.outstanding_amount??o.invoice_amount},{key:'reference',label:'Referensi pembayaran (bukan PIN/OTP)',max:80,value:history.receipt?.reference||''}],b=>workspaceChange(id,'receipt',b));
if(own){fields(host,'Ajukan bantuan',[{key:'kind',label:'Jenis bantuan',options:[['question','Pertanyaan'],['complaint','Komplain'],['refund','Pengembalian dana']],value:'question'},{key:'message',label:'Jelaskan kebutuhan (tanpa kredensial)',type:'textarea',max:500}],b=>workspaceChange(id,'support',b));if(o.status==='completed'&&!history.review)fields(host,'Beri ulasan',[{key:'rating',label:'Penilaian 1–5',type:'number',min:1,upper:5,value:5},{key:'note',label:'Catatan singkat',max:300,required:false,value:''}],b=>workspaceChange(id,'review',b));}
if(ownerActions&&o.status==='completed'&&o.payment_state==='paid'&&(o.refunded_amount||0)<o.invoice_amount)fields(host,'Pengembalian dana setelah selesai',[{key:'amount',label:'Nominal yang telah ditransfer kembali',type:'number',min:1,upper:o.invoice_amount-(o.refunded_amount||0)},{key:'reference',label:'Referensi pengembalian dana unik',max:80},{key:'reason',label:'Alasan pengembalian dana (10–300 karakter)',type:'textarea',max:300}],b=>{if(confirm('Refund sudah ditransfer? Komisi order dibatalkan sesuai kebijakan refund yang aktif.'))return workspaceChange(id,'completed-refund',{...b,owner_bears_cost:true});});
if(ownerActions&&o.overpayment_due>0)fields(host,'Kembalikan kelebihan pembayaran',[{key:'amount',label:'Nominal telah dikembalikan',type:'number',min:1,upper:o.overpayment_due,value:o.overpayment_due},{key:'reference',label:'Referensi transfer',max:80}],b=>{if(confirm('Dana kelebihan telah ditransfer kembali?'))return workspaceChange(id,'receipt-refund',{...b,kind:'overpayment',confirmed:true});});
if(ownerActions&&!o.payment_claimed&&o.payment_state==='quoted'&&o.received_amount>0&&(['claimed','confirmed','processing'].includes(o.status)||o.direct_checkout&&o.status==='requested'))fields(host,'Kembalikan dana kurang bayar dan batalkan pesanan',[{key:'amount',label:'Dana aktual telah dikembalikan',type:'number',min:1,value:o.received_amount},{key:'reference',label:'Referensi transfer',max:80}],b=>{if(confirm('Seluruh dana yang diterima telah dikembalikan?'))return workspaceChange(id,'receipt-refund',{...b,kind:'partial_cancel',confirmed:true});});
if(ownerActions&&o.full_refund_ready===1)fields(host,'Catat pengembalian dana penuh secara manual',[{key:'amount',label:'Nominal yang telah dikembalikan',type:'number',min:1,value:o.invoice_amount},{key:'reference',label:'Referensi transfer pengembalian dana',max:80}],b=>{if(confirm('Dana sudah benar-benar dikembalikan? Pesanan akan dibatalkan.'))return workspaceChange(id,'refund',b);});
}
}
if(own||manages||assigned&&workerActions){
let linked;try{linked=await unwrap(ticketRead);}catch(e){if(sessionInvalid||ticket!==detailSerial)return;linked={sync:'needs_review'};}if(ticket!==detailSerial)return;
const box=node('section','','timeline');box.append(hn('Tiket Discord'));
if(['queued','retrying','needs_review'].includes(linked.sync))box.append(pn(({queued:'Pesanan tercatat. Jika belum join, gabung Discord agar tiket dapat dibuat.',retrying:'Pesanan tercatat. Gabung Discord agar tiket tersinkron.',needs_review:'Tiket perlu diperiksa tim. Pesanan tetap tersedia di website.'})[linked.sync]));
if(own&&!linked.ticket&&['queued','retrying','needs_review'].includes(linked.sync)){const join=node('a','Gabung Discord untuk akses tiket');join.href='https://discord.gg/sBUA95rnFN';join.target='_blank';join.rel='noopener noreferrer';box.append(join);}
if(linked.ticket){const a=node('a','Buka tiket #'+linked.ticket.ticket_id);a.href='https://discord.com/channels/'+linked.ticket.guild_id+'/'+linked.ticket.channel_id;a.target='_blank';a.rel='noopener noreferrer';box.append(a,pn(o.direct_checkout?'Pengerjaan di Discord.':'Tautan tercatat dari bot. Status channel dapat berubah; gunakan command ulang jika perlu.'));}
else if(own&&linked.can_link&&(!linked.sync||linked.sync==='legacy')){box.append(pn('Gunakan command ini di Discord resmi:'),pn('/weborder ticket id:'+id));button(box,'Salin command',async()=>{await navigator.clipboard.writeText('/weborder ticket id:'+id);status('Command disalin.');});const a=node('a','Buka Discord NEXORAID');a.href='/kontak.html';box.append(a);}
else box.append(pn(linked.sync==='archived'?'Tiket sudah diarsipkan. Riwayat transaksi tetap tersimpan.':'Belum ada tiket yang dikaitkan.'));
if(ownerActions&&linked.owner_lifecycle){const s=linked.owner_lifecycle;box.append(pn(s.pending?'Bot sedang memproses.':s.review?'Periksa hasil tindakan di Discord.':'Verifikasi hasil sebelum Close.'));if(!s.pending)for(const a of s.state==='closed'?['open','delete']:s.state==='open'?['close']:[])button(box,{close:'Verifikasi hasil & Close',open:'Open Ticket',delete:'Delete Ticket'}[a],async()=>{if(confirm('Konfirmasi '+a+' tiket?')){const stamp=detailSerial;await api('orders/'+id+'/ticket',{action:a});if(detailCurrent(id,stamp))await detail(id,mode);}});button(box,'Muat ulang tiket',()=>detail(id,mode));}
ticketBox=box;if(simple)primary.append(box);else host.append(box);
}
if(own||manages||assigned&&workerActions){let c;try{c=await unwrap(collaborationRead);}catch(e){if(sessionInvalid||ticket!==detailSerial)return;const unavailable=node('section','','timeline');unavailable.append(pn('Pesan dan lampiran belum tersedia.','action-error'));button(unavailable,'Muat ulang komunikasi',()=>detail(id));(simple?extra:host).append(unavailable);}if(ticket!==detailSerial)return;if(c&&simple){communication=node('section','','customer-communication');renderCollaboration(communication,o,c,true);const upload=communication.querySelector('form:has(input[type=file])');if(upload){upload.querySelector('label').firstChild.textContent='Bukti pembayaran (opsional, PNG/JPEG, maks. 20 MiB sebelum kompresi otomatis)';primary.append(upload);}extra.append(communication);}else if(c)renderCollaboration(host,o,c);}
if(o.invoice_amount&&(own||manages))button(controls,'Cetak tagihan / simpan PDF',()=>printInvoice(o));if(controls.childElementCount&&!controls.isConnected&&!host.contains(controls))host.append(controls);
if(simple){const state=customerOrderStep(o),banner=node('section','','customer-step');banner.dataset.orderId=id;banner.dataset.orderSnapshot=customerOrderFingerprint(o);banner.append(pn('STATUS PESANAN','eyebrow'),hn(state.label),pn(state.hint));if(state.step>0){const progress=node('ol','','customer-progress');for(const [i,label] of ['Pesanan','Pembayaran','Pengerjaan','Selesai'].entries()){const item=node('li',label);if(i+1===state.step)item.setAttribute('aria-current','step');if(i+1<state.step)item.classList.add('done');progress.append(item);}banner.append(progress);}const live=pn('','customer-live-status');live.setAttribute('role','status');banner.append(live);button(banner,'Perbarui status',()=>detail(id));if(reportForm)reportForm.querySelector('button[type=submit]').textContent='Kirim laporan pembayaran';const rest=Array.from(host.childNodes);extra.append(...rest);host.replaceChildren(banner,primary,extra);if(oversees()||user.role==='worker')button(host,'Pengelolaan internal',()=>detail(id,'staff'));}
if(!simple&&(manages||workerActions)){
const group=(key,label,children)=>{if(!children.length)return;const d=node('details','','customer-order-extra');d.dataset.orderGroup=key;d.open=ownerActions&&o.direct_checkout?false:openGroups.has(key);d.append(node('summary',label),...children);host.append(d);};
const forms=[...host.children].filter(e=>e.tagName==='FORM');
group('finance','Keuangan & tindakan lanjutan',forms.filter(e=>/^(Catat harga modal order|Tetapkan fee penjoki Join Seller|Pengembalian dana setelah selesai|Kembalikan kelebihan pembayaran|Kembalikan dana kurang bayar|Catat pengembalian dana penuh|Catat kelebihan transfer)/.test(e.querySelector('h3')?.textContent||'')));
if(ownerActions&&o.payment_claimed){const proof=host.querySelector('.order-communication');const links=proof?[...proof.querySelectorAll('a')].filter(a=>a.textContent.startsWith('Unduh bukti pembayaran')):[];if(links.length){const paymentProof=node('section','','timeline');paymentProof.append(hn('Bukti pembayaran pelanggan'),...links);host.append(paymentProof);}}
group('operations','Pengaturan & komunikasi internal',[...host.children].filter(e=>e.classList.contains('order-communication')||e.tagName==='FORM'&&/^(Alihkan penjoki|Ajukan bantuan)/.test(e.querySelector('h3')?.textContent||'')));
group('history','Riwayat pesanan',[...host.children].filter(e=>e.classList.contains('timeline')&&e.querySelector('h3')?.textContent==='Riwayat pesanan'));
if(ownerActions){
const [label,hint]=ownerNext(o),summary=node('section','','customer-step owner-order-summary');summary.append(pn(o.direct_checkout?'QRIS STATIC · VERIFIKASI OWNER':'TINDAKAN PEMILIK','eyebrow'),hn(label),pn(hint),pn('Tagihan: '+money(o.invoice_amount),'qris-amount'));if(o.direct_checkout&&o.payment_state==='paid'&&!['completed','cancelled'].includes(o.status)){summary.dataset.orderId=id;summary.dataset.orderSnapshot=customerOrderFingerprint(o);const live=pn('','customer-live-status');live.setAttribute('role','status');summary.append(live);}
if(o.received_amount>0&&o.payment_state!=='paid')summary.append(pn('Diterima: '+money(o.received_amount)+' · Sisa: '+money(o.outstanding_amount)));
button(summary,'Perbarui status',()=>detail(id));if(o.archive_eligible&&!o.archived)button(summary,'Hapus dari daftar pesanan',async()=>{if(!confirm('Arsipkan pesanan batal ini? Riwayat tetap tersimpan.'))return;const stamp=detailSerial;await api('orders/'+id+'/archive',{});if(detailCurrent(id,stamp))$('closeDetail').click();await load();status('Pesanan diarsipkan.');});host.prepend(summary);
const verify=[...host.children].find(e=>e.tagName==='FORM'&&e.querySelector('h3')?.textContent==='Verifikasi pembayaran manual');
const proof=[...host.children].find(e=>e.classList.contains('timeline')&&e.querySelector('h3')?.textContent==='Bukti pembayaran pelanggan');
if(ticketBox){ticketBox.querySelector('a')?.classList.add('primary');summary.after(ticketBox);}
if(verify){summary.after(verify);const submit=verify.querySelector('button[type=submit]');submit?.classList.add('primary');if(o.direct_checkout&&submit)submit.textContent='Verifikasi pembayaran QRIS';if(proof)verify.before(proof);}
const secondary=[...controls.children].filter(e=>o.direct_checkout||/^(Batalkan|Cetak tagihan)/.test(e.textContent));
group('details','Rincian pesanan & tindakan lainnya',[...ownerMeta,...secondary]);
if(!controls.childElementCount)controls.remove();
group('admin','Administrasi pesanan (opsional)',[...host.children].filter(e=>e.matches('details[data-order-group]')||e.tagName==='FORM'&&e.querySelector('h3')?.textContent==='Tolak laporan pembayaran'));
}
}

if(ticket!==detailSerial||sessionInvalid)return;
detailId=id;$('orderDetail').dataset.orderMode=staffMode?'staff':simple?'buyer':'internal';$('detailTitle').textContent=title(o);$('orderDetail').replaceChildren(...host.childNodes);
if(!$('orderDialog').open)$('orderDialog').showModal();if(!same)$('orderDialog').scrollTop=0;
}catch(e){if(ticket===detailSerial&&!sessionInvalid&&dialog.open)showLoadError(detailHost,()=>detail(id,mode));}
finally{if(ticket===detailSerial)finishLoading(detailHost);}}
async function team(append=false){
const host=$('members');
const r=await viewData(host,()=>api('team'+(append&&teamCursor?'?after='+encodeURIComponent(teamCursor):'')),()=>team(),append);
if(!append)(await import('./portal-seller-review.mjs')).renderSellerReview({host,node,api,button,an,sn,pn,smn,statuses,roles,detail,team,sessionInvalid:()=>sessionInvalid,sellerProgramEnabled:user.seller_program_enabled===true});
if(!append&&!r.members.length)host.append(pn('Belum ada anggota.','empty'));
for(const m of r.members){
const a=node('div','','member'),suspended=Boolean(m.suspended);
a.append(sn(m.display_name),smn(m.id+' · Role web: '+(roles[m.role]||m.role)+' · '+(suspended?'Ditangguhkan':'Aktif')));if(m.base_role==='worker'||m.role==='worker'||m.active_tickets)(await import('./portal-owner.mjs')).renderWorkerStatus({a,m,api,button,pn,money});
if((m.base_role||m.role)==='worker'&&!suspended)fields(a,'Kapasitas',[{key:'capacity',label:'Tiket aktif',type:'number',min:1,upper:5,value:m.capacity}],async b=>{await api('team/capacity',{...b,user_id:m.id});await team()});
if(m.role!=='owner'){
if(user.seller_program_enabled&&['management','worker','seller'].includes(m.role)&&!suspended)button(a,'Kelola akses Seller',async()=>{const d=await api('team/seller-program?user_id='+encodeURIComponent(m.id));if(sessionInvalid||!a.isConnected)return;const reason=prompt((d.active?'Cabut':'Aktifkan')+' hak Seller? Referensi Owner (4–120 karakter; tanpa rahasia).');if(reason===null)return;if(!confirm('Ubah hak Seller saja. Role utama, hak Penjoki dan pesanan tetap. Sesi target dicabut.'))return;await api('team/seller-program',{user_id:m.id,active:!d.active,expected_revision:d.revision,reference:reason,confirmed:true});await team();});
button(a,'Atur',()=>{$('member').value=m.id;$('role').value=m.role==='management'&&m.base_role==='worker'?'management_worker':m.role;$('member').focus();});
button(a,suspended?'Aktifkan kembali':'Tangguhkan akun',async()=>{
if(!confirm(suspended?'Aktifkan kembali akun ini? Pengguna perlu login ulang.':'Tangguhkan akun ini dan cabut seluruh sesi aktif?'))return;
try{await api('team/suspension',{user_id:m.id,suspended:!suspended});await team();status(suspended?'Akun diaktifkan kembali.':'Akun ditangguhkan dan sesi dicabut.');}
catch(e){status(e.message,true);}
});
}
host.append(a);
}
teamCursor=r.next;$('moreTeam').hidden=!teamCursor;
}
async function finance(append=false){const host=$('financeRows');const r=await viewData(host,()=>api('settlements'+(append&&financeCursor?'?before='+encodeURIComponent(financeCursor):'')),()=>finance(),append);(await import('./portal-owner.mjs')).renderFinanceRows({$,r,summary,owner:user.role==='owner',append,host,pn,hn,sn,smn,money,wib});financeCursor=r.next;$('moreFinance').hidden=!financeCursor;}
async function audit(append=false){const host=$('auditRows');const r=await viewData(host,()=>api('audit'+(append&&auditCursor?'?before='+auditCursor:'')),()=>audit(),append);if(!append&&!r.events.length)host.append(pn('Belum ada aktivitas.','empty'));for(const x of r.events){const a=document.createElement('article');a.append(sn(x.action),smn(wib(x.created_at*1000)+' · '+x.actor_id),smn(x.target_id));host.append(a);}auditCursor=r.next;$('moreAudit').hidden=!auditCursor;}
function printInvoice(o){const root=node('section','','print-invoice');root.append(node('h1','NEXORAID — TAGIHAN'),pn('ID: '+o.id),pn(title(o)),pn('Nominal: '+money(o.invoice_amount)),pn('Status: '+customerInvoiceStatus(o)),pn('Dicetak: '+wib(Date.now())));if(o.fee_trial||o.service_fee)root.append(pn('Harga layanan: '+money(o.base_amount)),pn('Biaya checkout: '+money(o.service_fee)));if(o.mabar_bonus?.amount>0)root.append(pn('Tambahan Mabar (termasuk harga paket): '+money(o.mabar_bonus.amount)));document.body.append(root);try{window.print();}finally{root.remove();}}
async function workspaceChange(id,action,data){const stamp=detailSerial;await api('workspace/orders/'+id+'/'+action,data);status('Perubahan tersimpan.');await Promise.all([load(),...(detailCurrent(id,stamp)?[detail(id)]:[])]);}
function printReport(month,rows){const report=node('section','','print-invoice');report.append(node('h1','NEXORAID — Laporan '+month));const table=node('table','');for(const row of rows){const tr=node('tr','');for(const value of row)tr.append(node('td',String(value??'')));table.append(tr);}report.append(table);document.body.append(report);try{window.print();}finally{report.remove();}}
async function workspaceView(cursor=''){const host=$('workspaceBody');const isWorker=user.role!=='owner';$('workspaceTitle').textContent=isWorker?'Pendapatan & ketersediaan':'Pembayaran tim & biaya operasional';const data=await viewData(host,()=>api('workspace/payouts'+(cursor?'?before='+encodeURIComponent(cursor):'')),()=>workspaceView(cursor));const summary=node('div','','mini-kpis');for(const [k,l] of [['earned','Pendapatan penjoki tercatat'],['pending','Menunggu pencairan'],['paid','Telah dicairkan'],['available','Tersedia untuk diajukan']])summary.append(pn(l+': '+money(data.balance[k])));if(Number.isSafeInteger(data.balance.available_for_new_requests))summary.append(pn('Saldo tersedia per penjoki: '+money(data.balance.available_for_new_requests)));if(Number.isSafeInteger(data.balance.refund_recovery_due))summary.append(pn('Komisi yang perlu dipulihkan setelah refund: '+money(data.balance.refund_recovery_due)));host.append(summary);
if(isWorker){if(user.worker_access||user.role==='worker')host.append(smn('Absensi ON/OFF di pusat pesanan.'));fields(host,'Ajukan pencairan',[{key:'amount',label:'Nominal rupiah',type:'number',min:1}],async b=>{await api('workspace/payouts',b);await workspaceView();});}
for(const x of data.items){const a=an();a.append(sn(money(x.amount)+' · '+(x.state==='pending'&&x.approved_at?'Disetujui, belum ditransfer':({pending:'Menunggu persetujuan',paid:'Dicairkan',rejected:'Ditolak'})[x.state])),smn(x.id+' · '+x.worker_id));if(!isWorker&&x.state==='pending')fields(a,'Periksa pencairan',[{key:'state',label:'Keputusan',options:x.approved_at?[['paid','Sudah ditransfer'],['rejected','Ditolak']]:[['approved','Setujui pencairan'],['rejected','Ditolak']],value:x.approved_at?'paid':'approved'},{key:'reference',label:'Referensi persetujuan / transfer / alasan penolakan',max:80}],async b=>{if(b.state==='paid'&&!confirm('Transfer benar-benar sudah dilakukan?'))return;await api('workspace/payouts/'+x.id,b);await workspaceView();});host.append(a);}if(data.next)button(host,'Halaman pencairan berikutnya',()=>workspaceView(data.next));
if(!isWorker){const page=node('div','');host.append(page);const ledger=await api('workspace/cash-ledger'),owner=await import('./portal-owner.mjs');if(!page.isConnected||sessionInvalid)return;const cash=node('section','','mini-kpis');cash.append(hn('Rekonsiliasi arus kas'),pn('Saldo awal: '+money(ledger.opening?.amount)),pn('Dana masuk: '+money(ledger.incoming)),pn('Dana keluar: '+money(ledger.outgoing)),pn('Saldo estimasi: '+money(ledger.estimated_balance)),smn('Rekonsiliasi bank/merchant; jangan gandakan biaya/deposit pemasok. Bukan saldo real-time.'));
if(ledger.requires_reconciliation)cash.append(pn('Perlu rekonsiliasi. Kelompok referensi ganda: '+(ledger.duplicate_reference_count??ledger.duplicate_references.length)+'; tanpa referensi valid: '+(ledger.missing_reference_count??0)+'.'));
if(!ledger.opening)fields(cash,'Tetapkan saldo awal aktual',[{key:'amount',label:'Saldo rupiah',type:'number',min:0},{key:'effective_at',label:'Waktu saldo (WIB)',type:'datetime-local'},{key:'reference',label:'Referensi bukti',max:80}],async b=>{if(!confirm('Saldo ini benar-benar sudah diperiksa? Saldo awal tidak dapat diubah langsung.'))return;await api('workspace/cash-ledger',{amount:b.amount,effective_at:Date.parse(b.effective_at+':00+07:00')/1000,reference:b.reference,confirmed:true});await workspaceView();});
if(ledger.opening){fields(cash,'Tutup periode buku kas',[{key:'end_at',label:'Akhir periode (WIB)',type:'datetime-local'},{key:'reference',label:'Referensi rekonsiliasi',max:80}],async b=>{if(!confirm('Saldo dan mutasi sudah dicocokkan? Periode tidak dapat diubah.'))return;await api('workspace/cash-ledger',{action:'close',end_at:Date.parse(b.end_at+':00+07:00')/1000,reference:b.reference,confirmed:true});await workspaceView();});}
page.append(cash);owner.renderCashHistory({cash,ledger,api,button,node,pn,hn,sn,smn,an,money,wib});
fields(page,'Catat biaya operasional',[{key:'category',label:'Kategori',options:[['hosting','Hosting'],['supplier','Pemasok'],['marketing','Pemasaran'],['tools','Peralatan'],['other','Lainnya']],value:'other'},{key:'amount',label:'Nominal rupiah',type:'number',min:1},{key:'note',label:'Keterangan',max:200},{key:'reference',label:'Referensi unik',max:80}],async b=>{await api('workspace/expenses',b);await workspaceView();});await owner.renderExpenses({host:page,api,button,node,hn,pn,sn,smn,money,expenseCategoryLabel});}
}
let supportFilter='',supportQuery='';
async function supportView(cursor=''){const host=$('supportBody'),params=new URLSearchParams();if(cursor)params.set('before',cursor);if(supportFilter)params.set('state',supportFilter);if(supportQuery)params.set('q',supportQuery);const data=await viewData(host,()=>api('workspace/support?'+params),()=>supportView(cursor));const tools=node('section','','controls'),filter=document.createElement('select');filter.setAttribute('aria-label','Filter status bantuan');for(const [value,label] of [['','Semua kasus'],['open','Terbuka'],['resolved','Selesai'],...(oversees()?[['escalated','Eskalasi Owner']]:[])]){const option=node('option',label);option.value=value;filter.append(option);}filter.value=supportFilter;filter.onchange=safe(()=>{supportFilter=filter.value;return supportView();});const search=document.createElement('input');search.type='search';search.placeholder='Cari kasus atau ID pesanan';search.setAttribute('aria-label','Cari kasus bantuan');search.maxLength=100;search.value=supportQuery;search.onchange=safe(()=>{supportQuery=search.value.trim();return supportView();});tools.append(filter,search);host.append(tools);if(!data.items.length)host.append(pn('Belum ada kasus bantuan.'));for(const x of data.items){const a=an();a.append(sn(supportKindLabel(x.kind)+' · '+(x.state==='open'?'Terbuka':'Selesai')),pn(x.message),smn('Pesanan '+x.order_id));if(x.escalated_at)a.append(pn('Dieskalasikan ke Owner · '+wib(x.escalated_at*1000)));if(x.resolution)a.append(pn('Resolusi: '+x.resolution));if(oversees()&&x.state==='open'){button(a,'Buka detail pesanan',()=>detail(x.order_id,'staff'));if(!x.escalated_at)button(a,'Eskalasi ke Owner',async()=>{await api('workspace/support/'+x.id+'/escalate',{});await supportView();});if(!x.escalated_at||user.role==='owner')fields(a,'Tanggapi kasus',[{key:'resolution',label:'Resolusi 10–500 karakter',type:'textarea',max:500}],async b=>{await api('workspace/support/'+x.id,b);await supportView();});}host.append(a);}if(data.next)button(host,'Halaman berikutnya',()=>supportView(data.next));}
const beginreportView=latestRequest();
async function reportView(){const current=beginreportView(),host=$('reportBody');host.replaceChildren();if(!$('reportMonth').value)$('reportMonth').value=new Date(Date.now()+25200000).toISOString().slice(0,7);const kind=$('reportKind').value,annual=kind==='year',short=kind==='day'||kind==='week',month=$('reportMonth').value,day=$('reportDay');day.value||=new Date(Date.now()+25200000).toISOString().slice(0,10);day.hidden=!short;$('reportMonth').hidden=short;const selected=short?day.value:annual?month.slice(0,4):month;loading(host);let data;try{data=await api('workspace/report?'+kind+'='+encodeURIComponent(selected));}catch(e){if(!current()||sessionInvalid)return;showLoadError(host,()=>reportView().catch(e=>status(e.message,true)));throw e;}if(!current()||$('reportMonth').value!==month||$('reportKind').value!==kind||(short&&day.value!==selected)||sessionInvalid)return;finishLoading(host);host.replaceChildren();const rows=[['Periode',data.month],['Status terkini dari order dibuat pada periode','Jumlah']];host.append(pn('Jumlah berdasarkan waktu order dibuat; status saat ini.'));for(const x of data.counts){host.append(pn((statuses[x.status]||x.status)+': '+x.count));rows.push([statuses[x.status]||x.status,x.count]);}if(data.finance)(await import('./portal-owner.mjs')).renderFinanceReport({host,data,rows,hn,pn,money,node,annual});
if(!data.counts.length)host.prepend(pn('Belum ada pesanan.','empty'));(await import('./portal-owner.mjs')).renderReportWorkers({host,data,rows,api,pn,hn,button,node,query:kind+'='+encodeURIComponent(selected),valid:()=>current()&&!sessionInvalid,exportRows,printReport});}
$('reportMonth').onchange=$('reportDay').onchange=$('reportKind').onchange=()=>reportView().catch(e=>status(e.message,true));
async function businessView(){return (await import('./portal-business.mjs')).renderBusinessView({$,api,viewData,fields,node,button,money,refreshCatalog,businessView,hn,pn,sn,an});}
const rentalLabel=s=>s?.fulfillment_mode==='on_demand'?'Tersedia untuk dipesan':s?.availability==='sold_out'?'Stok habis':s?.availability==='unconfigured'?'Stok belum dikonfirmasi':s?.availability==='available'?'Stok tersedia saat diperiksa':'';
const rentalBlocked=s=>['sold_out','unconfigured'].includes(s?.availability);
let catalogFetchedAt=0;
async function refreshCatalog(){const data=await api('business/catalog');catalogFetchedAt=Date.now();catalog=data.services;catalogById=new Map(catalog.map(s=>[s.id,s]));const select=$('service'),selected=select.value;select.replaceChildren();for(const s of catalog.filter(s=>s.orderable!==false)){const o=node('option',s.name+' — '+s.price+(rentalLabel(s)?' · '+rentalLabel(s):''));o.value=s.id;o.disabled=rentalBlocked(s);select.append(o);}if(catalog.some(s=>s.id===selected&&s.orderable!==false&&!rentalBlocked(s)))select.value=selected;}
let notificationBusy,notificationSummaryBusy,notificationSnapshot='',notificationPage=null,notificationEpoch=0,badgeEpoch=0,badgeApplied=0;
async function notifications(render=false,before=null){
 const epoch=render?++notificationEpoch:0;if(render)notificationPage=before;
 const read=path=>{const stamp=++badgeEpoch;return api(path).then(d=>({d,stamp}));};
 const host=$('notificationBody');
 if(render&&!host.children.length)loading(host);
 try{
 const {d,stamp}=await(render?(before!==null?read('business/notifications?before='+before):(notificationBusy??=read('business/notifications').finally(()=>notificationBusy=null))):(notificationSummaryBusy??=read('business/notifications?summary=1&badge=1').finally(()=>notificationSummaryBusy=null)));
 if(sessionInvalid)return;if(stamp>=badgeApplied){badgeApplied=stamp;$('notificationCount').textContent=d.unread?d.unread>99?'99+':String(d.unread):'';}
 if(!render||epoch!==notificationEpoch||$('notificationsView').hidden)return;
 finishLoading(host);const snap=JSON.stringify(d);if(snap===notificationSnapshot&&host.querySelector('.notification-list'))return;notificationSnapshot=snap;
 const {renderNotificationPage}=await import('./portal-customer-sync.mjs');if(!sessionInvalid&&epoch===notificationEpoch&&!$('notificationsView').hidden)renderNotificationPage({host,d,before,node,pn,sn,smn,wib,button,detail,api,refresh:c=>{notificationSnapshot='';return notifications(true,c);}});
 }catch(e){if(render&&epoch===notificationEpoch&&!sessionInvalid)showLoadError(host,()=>notifications(true,notificationPage).catch(e=>status(e.message,true)));throw e;}
}
async function accountView(before=''){const host=$('accountBody');const data=await viewData(host,()=>api('customer/sessions'+(before?'?before='+encodeURIComponent(before):'')),()=>accountView(before));host.append(pn(user.display_name+' · '+roles[user.role]),smn('Discord ID: '+user.id));if(['customer','seller'].includes(user.role)){const enrollment=an();enrollment.append(hn('Status Join Seller'));button(enrollment,'Periksa pendaftaran',async()=>{const d=await api('seller/enrollment');if(sessionInvalid||!enrollment.isConnected)return;enrollment.replaceChildren(hn('Status Join Seller'),pn(d.role==='seller'?'Role seller aktif.':'Role seller belum aktif; penetapan oleh Owner.'));if(d.enrollment){enrollment.append(pn((statuses[d.enrollment.status]||d.enrollment.status)+' · '+(d.enrollment.payment_state==='paid'?'Lunas':'Belum lunas')));button(enrollment,'Detail order',()=>detail(d.enrollment.order_id));}else enrollment.append(pn('Belum ada order Join Seller.'));});host.append(enrollment);}if(user.seller_program_enabled&&(user.seller_history_access||['seller','worker'].includes(user.role)||user.role==='management'&&user.seller_access))(await import('./portal-seller-review.mjs')).renderSellerAccount({host,user,an,hn,pn,smn,button,api,money,statuses,sessionInvalid:()=>sessionInvalid});button(host,'Keluar dari semua perangkat',async()=>{if(confirm('Akhiri semua sesi NEXORAID?')){await api('auth/logout-all',{});location.reload();}});host.append(hn('Sesi perangkat'));if(!data.sessions.length)host.append(pn('Tidak ada sesi perangkat.','empty'));for(const s of data.sessions){const a=an();a.append(sn(s.device+(s.current?' · Sesi ini':'')),pn('Berlaku sampai '+wib(s.expires_at*1000)));if(!s.current)button(a,'Cabut sesi',async()=>{await api('customer/sessions/revoke',{id:s.public_id});await accountView();});host.append(a);}if(before)button(host,'Sesi terbaru',()=>accountView());if(data.next)button(host,'Sesi berikutnya',()=>accountView(data.next));}
function renderCollaboration(host,o,data,buyerView=false){
const id=o.id,owns=o.customer_id===user.id,assigned=!buyerView&&(user.worker_access??(user.role==='worker'))&&o.assigned_to===user.id,path='collaboration/orders/'+id+'/';
const panel=node('section','','timeline order-communication');if(o.direct_checkout||o.ticket_completion_mode==='verified_delete_v1'){for(const a of data.attachments.filter(a=>a.kind==='payment')){const link=node('a','Unduh bukti pembayaran');link.href='/api/'+path+'attachment/'+a.id;panel.append(link);}if(panel.childElementCount)host.append(panel);return;}panel.append(hn('Komunikasi & lampiran'),pn('Jangan kirim sandi, OTP atau data pribadi. Bukti bayar: pelanggan/owner. Bukti kerja: penjoki/tim.'));
if(data.plan)panel.append(pn('Tenggat: '+deadlineLabel({...data.plan,status:o.status})));
if((!buyerView&&oversees())&&!['completed','cancelled'].includes(o.status))fields(panel,'Atur tenggat',[{key:'priority',label:'Prioritas',options:[['normal','Normal'],['high','Tinggi'],['urgent','Mendesak']],value:data.plan?.priority||'normal'},{key:'date',label:'Tanggal dan jam WIB',type:'datetime-local',value:data.plan?new Date(data.plan.due_at*1000+25200000).toISOString().slice(0,16):''}],async b=>{const stamp=detailSerial;await api(path+'plan',{priority:b.priority,due_at:Date.parse(b.date+':00+07:00')/1000});if(detailCurrent(id,stamp))await detail(id);});
for(const a of data.attachments.filter(a=>!buyerView||a.kind==='payment')){const link=node('a','Unduh bukti '+(a.kind==='payment'?'pembayaran':'pengerjaan')+' · '+Math.ceil(a.size/1024)+' KiB');link.href='/api/'+path+'attachment/'+a.id;panel.append(link);}
const kind=owns&&!o.direct_checkout&&o.payment_state==='quoted'&&['claimed','confirmed','processing'].includes(o.status)?'payment':assigned&&o.status==='processing'?'work':null;
if(kind){const form=node('form','');const label=node('label','Unggah bukti '+(kind==='payment'?'pembayaran':'pengerjaan')+(kind==='payment'?' (PNG/JPEG, maks. 20 MiB sebelum kompresi otomatis)':' (PNG/JPEG, maksimal 512 KiB, 3 file)'));const input=document.createElement('input');input.type='file';input.accept='image/png,image/jpeg';input.required=true;label.append(input);const submit=node('button','Unggah file');form.append(label,submit);form.onsubmit=async e=>{e.preventDefault();if(submit.disabled||actionBlocked(submit,!sessionInvalid)||!form.reportValidity())return;submit.disabled=true;form.setAttribute('aria-busy','true');form.querySelector(':scope > .form-feedback')?.remove();try{const stamp=detailSerial,file=kind==='payment'?await preparePaymentProof(input.files[0]):input.files[0];if(!file||file.size>524288)throw Error('Ukuran maksimal 512 KiB setelah kompresi.');if(!detailCurrent(id,stamp)||actionBlocked(submit,!sessionInvalid))return;await api.send(path+'attachment/'+kind,{method:'POST',headers:{'content-type':file.type},body:file});if(form.isConnected&&detailCurrent(id,stamp))await detail(id);}catch(e){const feedback=pn(e.message,'action-error form-feedback');feedback.setAttribute('role','alert');form.prepend(feedback);}finally{form.removeAttribute('aria-busy');submit.disabled=actionBlocked(submit,!sessionInvalid);}};panel.append(form);}
const messages=node('div','','order-messages');for(const m of data.messages.filter(m=>!buyerView||m.visibility==='shared')){const a=an();a.append(smn((m.visibility==='internal'?'Internal · ':'')+(m.actor_id===user.id?'Saya':m.actor_id)+' · '+wib(m.created_at*1000)),pn(m.message));messages.append(a);}if(!data.messages.some(m=>!buyerView||m.visibility==='shared'))messages.append(pn('Belum ada pesan.'));panel.append(messages);if(data.messages_next)button(panel,'Pesan sebelumnya',async()=>{const {loadOlderMessages}=await import('./portal-history.mjs');await loadOlderMessages({panel,messages,data,path,api,button,an,pn,smn,wib,user,buyerView});});if(!['completed','cancelled'].includes(o.status))fields(panel,'Kirim pesan',[{key:'visibility',label:'Visibilitas',options:(!buyerView&&oversees())?[['shared','Pelanggan dan tim terkait'],['internal','Internal tim']]:[['shared','Pelanggan dan tim terkait']]},{key:'message',label:'Pesan',type:'textarea',max:1000}],async b=>{const stamp=detailSerial;await api(path+'message',b);if(detailCurrent(id,stamp))await detail(id);});host.append(panel);
}
const begincalendarView=latestRequest();
async function calendarView(){return (await import('./portal-customer-sync.mjs')).renderCalendar({$,api,node,pn,hn,sn,an,button,detail,deadlineLabel,statuses,catalogById,loading,finishLoading,showLoadError,current:begincalendarView(),isExpired:()=>sessionInvalid,retry:calendarView});}
$('calendarMonth').onchange=()=>calendarView().catch(e=>status(e.message,true));
let cart=[],cartKey=null,checkoutBusy=false,cartSyncBusy=false,draftRev=0,basketSource=false,checkoutFocus=false,sharedCartEnabled=false,sharedSnapshot=null,cartMode=null,cartPrices=null;
const handoffKey='nexo-storefront-handoff-v1';
const viewHandoffKey='nexo-storefront-view-v1';
const handoffQuery=new URLSearchParams(location.search),orderHandoffKey='nexo-order-handoff-v1';
let handoffStorage;try{handoffStorage=sessionStorage;}catch{}
captureQueryHandoff(handoffStorage,viewHandoffKey,handoffQuery,'view',storefrontView);
captureQueryHandoff(handoffStorage,orderHandoffKey,handoffQuery,'order',orderHandoff);
const takeStorefrontView=()=>takeQueryHandoff(handoffStorage,viewHandoffKey,handoffQuery,'view',storefrontView),takeOrderHandoff=()=>takeQueryHandoff(handoffStorage,orderHandoffKey,handoffQuery,'order',orderHandoff);
let handoffError='';
function captureStorefrontCart(){
if(!location.hash.startsWith('#cart='))return;
try{
const raw=decodeURIComponent(location.hash.slice(6));
const incoming=parseStorefrontCart(raw);
if(!incoming)throw Error('Pilihan checkout tidak valid.');
if(!storeCartHandoff(handoffStorage,handoffKey,incoming,handoffQuery))throw Error('storage');
history.replaceState(null,'',location.pathname+location.search);
}catch{clearCartHandoff(handoffStorage,handoffKey);handoffError='Pilihan belanja tidak dapat disimpan. Kembali ke katalog atau gunakan keranjang portal.';}
}
captureStorefrontCart();
function importStorefrontCart(){
let raw;try{raw=handoffStorage.getItem(handoffKey);}catch{return false;}
if(!raw||!catalog.length)return !!raw;
const incoming=parseStorefrontCart(raw);
if(!incoming){clearCartHandoff(handoffStorage,handoffKey);return false;}
if(cartKey||requestKey||cartSyncBusy){status(cartSyncBusy?'Sinkronisasi keranjang sedang berlangsung.':pendingMessage,true);return true;}
if(incoming.some(x=>{const s=catalogById.get(x.service_id);return !s||s.orderable===false||rentalBlocked(s);})){status('Sebagian pilihan katalog tidak lagi tersedia. Kembali ke katalog untuk memilih ulang.',true);clearCartHandoff(handoffStorage,handoffKey);return true;}
const names=incoming.map(x=>(catalogById.get(x.service_id)?.name||x.service_id)+' × '+x.quantity).join(', ');
if(cart.length&&!sameStorefrontCart(cart,incoming)&&!confirm('Ganti isi keranjang portal dengan pilihan dari katalog? '+names)){clearCartHandoff(handoffStorage,handoffKey);return true;}
const previous=cart,previousSource=basketSource;cart=incoming;basketSource=false;
try{basketSource=handoffStorage.getItem(handoffKey+':source')==='basket';}catch{}
try{saveCheckoutDraft();}catch{cart=previous;basketSource=previousSource;status('Keranjang tidak dapat disimpan. Aktifkan penyimpanan browser dan coba lagi.',true);return true;}
if(!clearCartHandoff(handoffStorage,handoffKey))toast('Keranjang tersimpan, tetapi pilihan redirect lama belum dapat dibersihkan.');
return true;
}
const pendingMessage='Hasil pesanan sebelumnya belum pasti. Ulangi pengiriman yang sama sebelum membuat pesanan baru.';
function updateCustomerRequestPane(){if(!customerMode())return;$('requestPane').hidden=!requestKey;$('orderLayout').classList.toggle('customer-order-layout',!requestKey);}
function assertNoPendingCart(){if(cartSyncBusy)throw Error('Sinkronisasi keranjang sedang berlangsung.');if(cartKey||requestKey||checkoutBusy)throw Error(pendingMessage);}
function saveCheckoutDraft(){try{const cur=JSON.parse(localStorage.getItem(orderDraftKey())||'null');if(cur&&Number.isSafeInteger(cur.rev)&&cur.rev>draftRev){restoreDraft();throw Error('Draft diubah tab lain; muat ulang sebelum lanjut.');}draftRev=Math.max(draftRev+1,Date.now());localStorage.setItem(orderDraftKey(),JSON.stringify({rev:draftRev,cart,cartKey,requestKey,basketSource,sharedSnapshot,cartMode,cartPrices}));}catch(e){if(String(e?.message).includes('tab lain'))throw e;throw Error('Penyimpanan draft tidak tersedia. Pesanan belum dikirim. Aktifkan penyimpanan browser.');}}
function orderDraftKey(){return 'nexo-order-draft-v1:'+user.id;}
function persistDraft(){try{saveCheckoutDraft();}catch{toast('Draft gagal disimpan. Jangan tutup halaman sebelum memeriksa pesanan.');}}
function restoreDraft(){
try{
const d=JSON.parse(localStorage.getItem(orderDraftKey())||'null');if(!d)return;
if(Number.isSafeInteger(d.rev)&&d.rev>draftRev)draftRev=d.rev;
if(Array.isArray(d.cart)&&d.cart.length<=5&&d.cart.every(x=>typeof x?.service_id==='string'&&Number.isInteger(x.quantity)&&x.quantity>=1&&x.quantity<=99)&&new Set(d.cart.map(x=>x.service_id)).size===d.cart.length)cart=d.cart;
basketSource=d.basketSource===true&&cart.length>0;
if(d.sharedSnapshot)try{sharedSnapshot=sharedState(d.sharedSnapshot);}catch{}
if(cart.length&&typeof d.cartKey==='string'&&/^[a-zA-Z0-9_-]{16,80}$/.test(d.cartKey))cartKey=d.cartKey;
if(cartKey){cartMode=d.cartMode;cartPrices=d.cartPrices;}
if(typeof d.requestKey?.signature==='string'&&typeof d.requestKey?.id==='string'&&/^[a-zA-Z0-9_-]{16,80}$/.test(d.requestKey.id))requestKey=d.requestKey;
}catch{}
}
window.addEventListener('storage',e=>{if(user&&e.key===orderDraftKey()&&!checkoutBusy&&!cartSyncBusy){restoreDraft();if(!$('shopView').hidden)shopView().catch(()=>{});}});
function checkoutReceipt(result){
const host=$('checkoutReceipt');host.replaceChildren();host.hidden=false;
if(result.orders.length===1&&result.orders[0].direct_checkout){const order=result.orders[0];host.append(sn('Pesanan berhasil dibuat'));button(host,'Lanjut pembayaran / tiket',()=>detail(order.id)).classList.add('primary');return;}
host.append(node('h2','Pesanan berhasil dibuat'),pn('Bayar sesuai tagihan resmi; request menunggu penawaran di tiket.'));
const invite=node('a','Gabung Discord NEXORAID');invite.href='https://discord.gg/sBUA95rnFN';invite.target='_blank';invite.rel='noopener noreferrer';host.append(pn('Disarankan bergabung ke Discord untuk tiket. Pesanan tetap tercatat.'),invite);
if(result.checkout_pricing?.service_fee===500&&result.checkout_pricing.status!=='estimate_only')host.append(pn('Biaya layanan satu kali: Rp500'),pn(result.checkout_pricing.total===null?'Total akhir menunggu penawaran.':'Total seluruh tagihan: '+money(result.checkout_pricing.total)));for(const order of result.orders){const card=an();card.append(sn(title(order)),smn('ID: '+order.id),pn(order.invoice_amount!=null?'Total bayar: '+money(order.invoice_amount):'Estimasi: '+money(order.estimate)),smn(order.service_fee?'Termasuk biaya layanan Rp500 pada tagihan ini':'Tidak ada biaya layanan tambahan pada tagihan ini'));button(card,order.direct_checkout?'Bayar sekarang':'Lihat detail / pembayaran',()=>detail(order.id));const ticketArea=node('div','');card.append(ticketArea);const refreshTicket=async()=>{ticketArea.replaceChildren(pn('Memeriksa tiket Discord...'));try{const linked=await api('orders/'+order.id+'/ticket');if(sessionInvalid||!ticketArea.isConnected)return;ticketArea.replaceChildren();if(linked.sync==='delivered'&&linked.ticket&&/^\d{17,20}$/.test(linked.ticket.guild_id)&&/^\d{17,20}$/.test(linked.ticket.channel_id)){const a=node('a','Buka tiket pribadi');a.href='https://discord.com/channels/'+linked.ticket.guild_id+'/'+linked.ticket.channel_id;a.target='_blank';a.rel='noopener noreferrer';ticketArea.append(a);}else{ticketArea.append(pn('Tiket belum tersedia. Jika belum join, gunakan undangan Discord di atas.'));button(ticketArea,'Periksa tiket kembali',refreshTicket);}}catch{if(!sessionInvalid&&ticketArea.isConnected){ticketArea.replaceChildren(pn('Status tiket belum tersedia. Pesanan tetap tercatat.'));button(ticketArea,'Periksa tiket kembali',refreshTicket);}}};host.append(card);void refreshTicket();}
button(host,'Tutup ringkasan',()=>{host.hidden=true;host.replaceChildren();});
}
function clearConfirmedPublicBasket(submitted){
try{const next=confirmedBasketRemoval(localStorage.getItem('nexoraid-basket'),submitted,basketSource);if(next!==null)localStorage.setItem('nexoraid-basket',JSON.stringify(next));}catch{}
}
function sharedState(data){
if(!data||!(data.revision===null||typeof data.revision==='string'&&/^[a-f0-9-]{36}$/i.test(data.revision))||!Array.isArray(data.items)||data.items.length>5||data.items.length&&!parseStorefrontCart(JSON.stringify(data.items)))throw Error('Respons keranjang akun tidak valid.');
return data;
}
async function loadSharedCart(){
if(!sharedCartEnabled)return;
assertNoPendingCart();if(requestKey)throw Error(pendingMessage);
const before=JSON.stringify(cart);cartSyncBusy=true;
try{
const next=sharedState(await api('customer/cart'));
if(sessionInvalid||cartKey||requestKey||before!==JSON.stringify(cart))throw Error('Keranjang berubah; coba muat kembali.');
if(cart.length&&!sameStorefrontCart(cart,next.items)&&!confirm('Ganti keranjang perangkat dengan versi akun?'))return;
sharedSnapshot=next;cart=next.items.map(x=>({...x}));basketSource=false;persistDraft();
}finally{cartSyncBusy=false;}
await shopView();
}
async function saveSharedCart(){
if(!sharedCartEnabled)return;
assertNoPendingCart();if(requestKey)throw Error(pendingMessage);
const before=JSON.stringify(cart);cartSyncBusy=true;
try{
const snapshot=sharedSnapshot||sharedState(await api('customer/cart'));
if(sessionInvalid||cartKey||requestKey||before!==JSON.stringify(cart))throw Error('Keranjang berubah; coba simpan kembali.');
if(!sharedSnapshot&&snapshot.items.length&&!sameStorefrontCart(cart,snapshot.items)&&!confirm('Ganti keranjang akun yang tersimpan dengan pilihan perangkat ini?'))return;
const saved=sharedState(await api('customer/cart',{action:'save',revision:snapshot.revision,items:JSON.parse(before)}));
if(sessionInvalid)return;
sharedSnapshot=saved;persistDraft();status('Keranjang akun tersimpan.');
}finally{cartSyncBusy=false;}
await shopView();
}
async function shopView(){const host=$('shopBody');host.replaceChildren();if(!catalog.length)try{await refreshCatalog();importStorefrontCart();}catch{showLoadError(host,shopView);return;}
const add=id=>{assertNoPendingCart();if(!catalog.some(s=>s.id===id&&s.orderable!==false&&!rentalBlocked(s)))throw Error('Layanan tidak dapat dipesan.');if(cart.some(x=>x.service_id===id)||cart.length>=5)throw Error('Maksimal lima layanan unik.');cart.push({service_id:id,quantity:1});basketSource=false;cartKey=null;persistDraft();return shopView();};

const section=node('section','','timeline checkout-review');section.append(hn('Isi keranjang'),pn('Periksa jumlah dan lanjut bayar.','checkout-steps'));if(cartKey||requestKey){const pending=pn(pendingMessage,'action-error');pending.setAttribute('role','alert');section.append(pending);}let total=0,unknown=0;const displayedPrices=[];
for(const item of cart){const s=catalogById.get(item.service_id),a=an();a.append(sn(s?.name||item.service_id),pn(s?.price||'Tidak tersedia'));if(rentalLabel(s))a.append(pn(rentalLabel(s)));const unit=cartKey&&Array.isArray(cartPrices)&&cartPrices.some(x=>x.service_id===item.service_id)?cartPrices.find(x=>x.service_id===item.service_id).unit_amount:checkoutUnit(s,item.quantity);displayedPrices.push({service_id:item.service_id,unit_amount:unit??null});if(unit!=null)total+=unit*item.quantity+mabarCartExtra(s,item.quantity);else unknown++;const label=node('label','Jumlah');const input=document.createElement('input');input.type='number';input.min=1;input.max=99;input.value=item.quantity;input.disabled=Boolean(cartKey||cartSyncBusy);input.onchange=()=>{if(cartKey||checkoutBusy||cartSyncBusy){input.value=item.quantity;return;}const n=Number(input.value);item.quantity=Number.isInteger(n)?Math.max(1,Math.min(99,n)):1;basketSource=false;cartKey=null;persistDraft();shopView().catch(e=>status(e.message,true));};label.append(input);a.append(label);button(a,'Hapus',()=>{assertNoPendingCart();cart=cart.filter(x=>x!==item);basketSource=false;persistDraft();return shopView();}).disabled=Boolean(cartKey||cartSyncBusy);section.append(a);}
if(!cart.length)section.append(pn('Keranjang masih kosong.','empty'));
if(sharedCartEnabled){const panel=node('details','','checkout-favorites');panel.append(node('summary','Keranjang perangkat lain'));button(panel,'Muat keranjang akun',loadSharedCart).disabled=Boolean(cartKey||requestKey);button(panel,'Simpan ke akun',saveSharedCart).disabled=Boolean(cartKey||requestKey);host.append(panel);}
section.append(pn('Estimasi subtotal: '+money(total)+(unknown?' · '+unknown+' perlu penawaran':''),'checkout-total'),...(directCheckoutActive&&cart.length?[pn('Biaya layanan: Rp500 (sekali per checkout)'),pn(unknown?'Total akhir menunggu penawaran':'Estimasi total bayar: '+money(total+500))]:[]),smn(unknown?'Layanan tanpa harga tetap menunggu penawaran.':'Bayar sesuai tagihan resmi setelah checkout.'));
if(cart.length)button(section,cartKey?'Ulangi pengiriman pesanan':'Buat pesanan',async()=>{
if(requestKey||checkoutBusy)throw Error(pendingMessage);
if(cartKey&&!confirm('Ulangi pengiriman keranjang yang sama?'))return;
const retry=Boolean(cartKey);checkoutBusy=true;let sent=false;
try{if(!cartKey&&sharedCartEnabled){const live=sharedState(await api('customer/cart')),action=sharedCheckoutAction(cart,sharedSnapshot,live);if(action==='confirm'&&!confirm('Ganti keranjang akun dengan pilihan ini?')){checkoutBusy=false;return;}sharedSnapshot=action==='reuse'?live:sharedState(await api('customer/cart',{action:'save',revision:live.revision,items:cart}));cartKey=sharedSnapshot.revision;cartMode='shared';cartPrices=displayedPrices;}if(!cartKey){cartKey=crypto.randomUUID();cartMode='local';cartPrices=displayedPrices;}}catch(e){checkoutBusy=false;throw e;}
const submitting=cartKey;
try{saveCheckoutDraft();sent=true;const result=validateCheckoutReceipt(await api('customer/checkout',{request_id:submitting,items:cart,...checkoutDraftMode(submitting,cartMode,cart,sharedSnapshot,cartPrices)}),cart);clearConfirmedPublicBasket(cart);if(sharedCartEnabled){try{const live=sharedState(await api('customer/cart'));if(live.revision===submitting)sharedSnapshot=sharedState(await api('customer/cart',{action:'clear-confirmed',revision:submitting}));}catch{status('Pesanan tercatat. Keranjang akun belum dapat diperbarui.',true);}}cart=[];cartKey=null;cartMode=null;cartPrices=null;basketSource=false;persistDraft();await view('orders').catch(()=>{});checkoutReceipt(result);if(result.orders.length===1)await detail(result.orders[0].id).catch(()=>status('Pesanan sudah tercatat. Buka detail untuk melanjutkan.',true));status(result.orders.length+' pesanan berhasil tercatat. Buka detail untuk melihat status dan tagihan.'+checkoutPricingPreview(result.checkout_pricing));await load().catch(()=>{status('Pesanan berhasil tercatat. Daftar belum dapat dimuat; gunakan ringkasan atau muat ulang.',true);});}
catch(e){if(shouldClearPendingCheckout({sent,retry,error:e})){cartKey=null;cartMode=null;cartPrices=null;persistDraft();if(e.status===409&&String(e.message).includes('Harga atau katalog berubah'))await refreshCatalog().catch(()=>{});}else if(cartKey){status(pendingMessage,true);throw Error(e.message+' '+pendingMessage);}throw e;}
finally{checkoutBusy=false;if(!$('shopView').hidden)await shopView().catch(()=>{});}
});host.prepend(section);
const addArea=cart.length?node('details','','checkout-favorites'):host;if(cart.length){addArea.append(node('summary','Tambah layanan'));host.append(addArea);}
fields(addArea,'Tambah layanan',[{key:'service_id',label:'Layanan',options:catalog.filter(s=>s.orderable!==false&&!rentalBlocked(s)).map(s=>[s.id,s.name+' — '+s.price])}],b=>add(b.service_id));
const favorites=node('details','','checkout-favorites');favorites.append(node('summary','Favorit akun'));host.append(favorites);
await (await import('./portal-customer-sync.mjs')).renderSavedServices({favorites,api,fields,catalog,catalogById,sessionInvalid:()=>sessionInvalid,button,pn,sn,an,rentalLabel,rentalBlocked,add});

}
async function performanceView(){const host=$('performanceBody'),d=await viewData(host,()=>api('performance'),()=>performanceView());(await import('./portal-owner.mjs')).renderPerformance({host,d,api,pn,sn,an,button,retry:performanceView});}
async function downloadsView(){const host=$('downloadsBody');(await import('./portal-downloads.mjs')).renderDownloads({host,user,api,pn,sn,hn,smn,an,button,fields,status,wib,isSuperadmin:isSuperadmin()});}
const navigate=createNavigator({get:$,buttons:()=>document.querySelectorAll('[data-view]'),allowed:()=>!sessionInvalid&&Boolean(user),loaders:{performance:performanceView,downloads:downloadsView,shop:shopView,calendar:calendarView,business:businessView,notifications:()=>notifications(true),account:accountView,workspace:workspaceView,support:supportView,report:reportView,finance,audit,team}});
async function view(name){
if(user?.role==='worker'&&randomAssignmentExclusive&&!['orders','finance','workspace','account','notifications','downloads'].includes(name))return;
if(name!=='shop')checkoutFocus=false;
document.body.classList.toggle('checkout-focus',checkoutFocus&&name==='shop');
return navigate(name);
}
$('exitCheckout').onclick=()=>view('orders').catch(e=>status(e.message,true));
const loginMessages={account_suspended:'Akun ditangguhkan. Hubungi pemilik untuk mengaktifkan kembali.',invalid_client:'Konfigurasi aplikasi Discord tidak cocok. Hubungi pemilik (OAUTH-CLIENT).',invalid_grant:'Kode login tidak valid. Mulai login kembali.',invalid_state:'Sesi login kedaluwarsa. Masuk kembali.',access_denied:'Login dibatalkan.',invalid_request:'Permintaan OAuth tidak valid.',unauthorized_client:'Aplikasi belum mengizinkan login.',rate_limited:'Discord membatasi permintaan. Coba lagi nanti.',identity_error:'Identitas Discord tidak berhasil diverifikasi.',token_transport:'Koneksi pertukaran token Discord gagal.',identity_transport:'Koneksi verifikasi identitas gagal.',membership_unavailable:'Peran Discord belum dapat diverifikasi. Coba masuk kembali; jika berulang, hubungi pemilik.',worker_role_review:'Role berubah dengan order aktif. Hubungi Owner.',provider_error:'Layanan login Discord sementara gagal.'};
async function refreshDiscordMembership(){
const panel=$('discordMembership'),label=$('discordMembershipText'),refresh=$('discordMembershipRefresh');
if(!user||!customerMode()||sessionInvalid||!panel)return;
panel.hidden=false;refresh.disabled=true;
try{const data=await api('me/discord-membership');if(sessionInvalid)return;
if(data.membership==='joined'){label.textContent='Discord terverifikasi.';}
else if(data.membership==='not_joined'){label.textContent='Belum join? Checkout tetap bisa; gabung untuk akses tiket.';}
else label.textContent='Keanggotaan belum terverifikasi. Checkout tetap tersedia.';
}catch{if(!sessionInvalid)label.textContent='Verifikasi Discord sementara tidak tersedia. Kamu tetap bisa order.';}finally{refresh.disabled=false;}
}
$('discordMembershipRefresh').onclick=()=>refreshDiscordMembership();
async function init(){try{
 const guest=document.body.dataset.guestReady==='true',health=guest?Promise.resolve({login_configured:true}):api('health').catch(error=>({error}));
 try{if(guest)throw expiredError();({user}=await api('me'));}catch(e){
  if(e.status!==401)throw e;
  $('login').hidden=false;
  const code=new URLSearchParams(location.search).get('login_error');
  status(code?loginMessages[code]||'Login gagal. Coba lagi.':'Masuk untuk mengakses dashboard.');
  if(code)history.replaceState(null,'',location.pathname+location.hash);
  if(handoffError)status(handoffError,true);
  const h=await health;
  if(h.maintenance){location.replace('/login.html');return;}
  if(h.login_configured===false){
   $('login').hidden=true;
   status(h.maintenance?'Sistem sedang dalam pemeliharaan. Login sementara dinonaktifkan.':'Portal belum dikonfigurasi. Gunakan tiket Discord.');
  }
  return;
 }
 const h=await health;if(h.error)throw h.error;
 randomAssignmentExclusive=h.random_assignment_exclusive===true;directCheckoutActive=h.direct_checkout===true;sharedCartEnabled=h.shared_cart===true;
 if(!h.login_configured)throw Error('Portal belum dikonfigurasi. Gunakan tiket Discord.');
restoreDraft();const cat=refreshCatalog().catch(()=>{});updateCustomerRequestPane();$('heading').textContent='Dasbor '+roleLabel();$('intro').textContent=isSuperadmin()?'Akses penuh untuk testing, UAT, dan maintenance.':descriptions[user.role]||descriptions.customer;$('identity').textContent=user.display_name;$('roleBadge').textContent=user.role==='management'&&(user.worker_access||user.seller_access)?'Management'+(user.worker_access?' + Penjoki':'')+(user.seller_access?' + Seller':''):roleLabel();$('account').hidden=false;document.body.classList.add('dashboard-mode');$('account').prepend($('status'));$('logout').hidden=false;$('themeToggle').hidden=false;document.body.dataset.role=isSuperadmin()?'superadmin':user.role;refreshDiscordMembership();let light=false;try{light=localStorage.getItem('nexo-theme')==='light';}catch{}setTheme(light);$('orderTitle').textContent=oversees()?'Semua pesanan':user.role==='worker'?'Antrean & pekerjaan':'Pesanan saya';$('customerShopLink').hidden=!customerMode();if(user.role==='owner'){$('orderSearch').placeholder='ID, layanan atau pelanggan';const archived=node('option','Arsip pesanan batal');archived.value='archived';$('filter').append(archived);}for(const b of document.querySelectorAll('[data-view]'))b.hidden=['finance','workspace'].includes(b.dataset.view)?!(['owner','worker'].includes(user.role)||user.finance_access):b.dataset.view==='report'?!oversees():b.dataset.view==='performance'?!oversees()&&user.role!=='worker':['audit','team','business'].includes(b.dataset.view)?user.role!=='owner':false;if(user.role==='worker'&&randomAssignmentExclusive)for(const b of document.querySelectorAll('[data-view]'))b.hidden=!['orders','finance','workspace','account','notifications','downloads'].includes(b.dataset.view);await load().then(()=>status('Terhubung.')).catch(()=>{});await cat;if(orders.length)render();syncConnection();refreshWorkerAvailability();const requestedView=takeStorefrontView(),targetOrder=takeOrderHandoff();if(targetOrder){await view('orders');try{const {order}=await api('orders/'+targetOrder);if(order?.customer_id!==user.id)throw Error('not own');await detail(targetOrder);}catch{status('Pesanan tidak ditemukan pada akun ini. Masuk menggunakan akun Discord yang membuat pesanan.',true);}}else if(importStorefrontCart()){checkoutFocus=true;await view('shop');}else if(requestedView)await view(requestedView);if(handoffError)status(handoffError,true);if(h.maintenance&&!isSuperadmin())toast('Sistem dalam pemeliharaan: perubahan transaksi dinonaktifkan.');notifications().catch(()=>{});setInterval(()=>{if(!api.backgroundAllowed())return;if(!document.hidden&&!sessionInvalid&&navigator.onLine!==false){notifications(!$('notificationsView').hidden).catch(()=>{});pollCustomerOrder();syncBuyer().then(s=>{s.pollCustomerTicket();s.pollBuyerOrders();if(user.role==='owner'&&!$('financeView').hidden)import('./portal-owner.mjs').then(m=>m.pollFinance({$,api,pn,hn,sn,smn,money,wib,sessionInvalid:()=>sessionInvalid,setCursor:r=>{financeCursor=r.next;$('moreFinance').hidden=!financeCursor;}})).catch(()=>{});}).catch(()=>{});if(!document.hidden&&!sessionInvalid&&navigator.onLine!==false){refreshRole();refreshWorkerAvailability();}}},60000);}catch(e){status('Portal belum dapat dimuat: '+e.message,true);if($('account').hidden)button($('status').parentNode,'Coba lagi',()=>location.reload());}}
$('request').onsubmit=async e=>{
e.preventDefault();const form=$('request'),b=form.querySelector('button[type=submit],button:not([type])');if(!b||!form.reportValidity())return;if(checkoutBusy||cartKey){status(pendingMessage,true);return;}
if(b.disabled)return;b.disabled=true;form.setAttribute('aria-busy','true');checkoutBusy=true;let sent=false,retry=Boolean(requestKey);
try{
let payload={service_id:$('service').value,quantity:Number($('quantity').value)};
const signature=JSON.stringify(payload);
if(requestKey&&requestKey.signature!==signature){
const previous=JSON.parse(requestKey.signature);
if(!confirm('Pesanan sebelumnya belum pasti: '+(catalogById.get(previous.service_id)?.name||previous.service_id)+' × '+previous.quantity+'. Ulangi pesanan sebelumnya dengan ID yang sama?'))throw Error(pendingMessage);
payload=previous;
}
if(!requestKey){const s=catalogById.get(payload.service_id);if(!s||s.orderable===false||rentalBlocked(s))throw Error('Layanan tidak tersedia.');const unit=checkoutUnit(s,payload.quantity);if(!confirm('Konfirmasi '+s.name+' × '+payload.quantity+' · '+(unit===null?'Sesuai request':money(unit)+' / paket')+'?'))return;requestKey={signature,id:crypto.randomUUID(),prices:[{service_id:s.id,unit_amount:unit}]};}
saveCheckoutDraft();sent=true;const {order,checkout_pricing}=validateCheckoutReceipt(await api('orders',{...payload,request_id:requestKey.id,...checkoutDraftMode(requestKey.id,'local',[payload],null,requestKey.prices)}),[payload],{single:true});
requestKey=null;persistDraft();updateCustomerRequestPane();checkoutReceipt({orders:[order],checkout_pricing});await detail(order.id).catch(()=>{});status('Permintaan tercatat: '+order.id+checkoutPricingPreview(checkout_pricing));await load().catch(()=>status('Pesanan tercatat; daftar belum tersedia.',true));
}catch(e){if(shouldClearPendingCheckout({sent,retry,error:e})){requestKey=null;persistDraft();updateCustomerRequestPane();if(e.status===409&&String(e.message).includes('Harga atau katalog berubah'))await refreshCatalog().catch(()=>{});}status(e.message+(requestKey?' '+pendingMessage:''),true);}
finally{checkoutBusy=false;form.removeAttribute('aria-busy');b.disabled=false;}
};
$('team').onsubmit=async e=>{e.preventDefault();const form=$('team'),b=form.querySelector('button[type=submit],button:not([type])');if(!b||b.disabled||!form.reportValidity())return;b.disabled=true;form.setAttribute('aria-busy','true');try{await api('team/role',{user_id:$('member').value,role:$('role').value});await team();status('Peran diperbarui.');}catch(e){status(e.message,true);}finally{form.removeAttribute('aria-busy');b.disabled=false;}};
function setTheme(light){document.body.classList.toggle('light-theme',light);$('themeToggle').textContent=light?'Tema gelap':'Tema terang';$('themeToggle').setAttribute('aria-pressed',String(light));try{localStorage.setItem('nexo-theme',light?'light':'dark');}catch{}}
$('themeToggle').onclick=()=>setTheme(!document.body.classList.contains('light-theme'));
const safe=fn=>()=>Promise.resolve().then(fn).catch(e=>status(e.message,true));
$('filter').onchange=safe(()=>load());$('orderSearch').onchange=safe(()=>load());$('orderSearch').onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();safe(()=>load())();}};$('refresh').onclick=safe(()=>load());$('moreOrders').onclick=safe(()=>load(true));$('loadTeam').onclick=safe(()=>team());$('moreTeam').onclick=safe(()=>team(true));$('moreFinance').onclick=safe(()=>finance(true));$('refreshFinance').onclick=safe(()=>finance());$('moreAudit').onclick=safe(()=>audit(true));$('closeDetail').onclick=()=>{$('orderDialog').close();detailId=null;detailSerial++;};$('orderDialog').addEventListener('cancel',()=>{detailId=null;detailSerial++;});$('logout').onclick=safe(async()=>{await api('auth/logout',{});location.reload();});for(const b of document.querySelectorAll('[data-view]'))b.onclick=safe(()=>view(b.dataset.view));init();

function globalSearch(){
const input=$('globalSearch'),raw=input.value.trim(),q=searchKey(raw),host=$('globalResults');host.replaceChildren();host.hidden=!q||sessionInvalid||!user;input.setAttribute('aria-expanded',String(!host.hidden));if(host.hidden)return;
const close=()=>{host.hidden=true;input.setAttribute('aria-expanded','false');};let n=0;
for(const menu of document.querySelectorAll('.dashboard-nav button:not([hidden])'))if(searchKey(menu.textContent).includes(q)){button(host,'Menu: '+menu.textContent,async()=>{close();await view(menu.dataset.view);menu.focus();});n++;}
const hits=searchCatalog(catalog.filter(s=>s.orderable!==false&&!rentalBlocked(s)),raw,9);for(const item of hits.slice(0,8)){button(host,'Layanan: '+item.name,async()=>{assertNoPendingCart();if(customerMode()){if(!cart.some(x=>x.service_id===item.id)){if(cart.length>=5)throw Error('Maksimal lima layanan unik.');cart.push({service_id:item.id,quantity:1});basketSource=false;persistDraft();}checkoutFocus=true;await view('shop');}else{await view('orders');$('service').value=item.id;$('service').focus();}close();});n++;}
if(hits.length>8)host.append(pn('Lebih dari 8 layanan cocok; persempit kata kunci.'));if(!n)host.append(pn('Tidak ada menu atau layanan yang cocok. Coba cari pesanan.','empty'));
button(host,'Cari pada pesanan yang dapat diakses',async()=>{close();await view('orders');$('filter').value='';$('orderSearch').value=raw;$('orderSearch').focus();await load();});
}
$('globalSearch').addEventListener('input',globalSearch);
$('globalSearch').addEventListener('focus',()=>{if(user&&!sessionInvalid&&Date.now()-catalogFetchedAt>60000)refreshCatalog().then(globalSearch).catch(()=>{});});
$('globalSearchPanel').addEventListener('keydown',e=>{
const input=$('globalSearch'),results=$('globalResults');
if(e.key==='Escape'&&!results.hidden){e.preventDefault();results.hidden=true;input.setAttribute('aria-expanded','false');input.focus();}
else if(e.target===input&&(e.key==='Enter'||e.key==='ArrowDown')){
e.preventDefault();if(results.hidden)globalSearch();if(!results.hidden)results.querySelector('button')?.focus();
}
});
document.addEventListener('keydown',e=>{if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='k'&&user&&!sessionInvalid&&!$('orderDialog').open){e.preventDefault();$('globalSearch').focus();globalSearch();}});
if(window.isSecureContext&&'serviceWorker' in navigator){
navigator.serviceWorker.register('/portal-sw.js',{scope:'/portal.html'}).catch(()=>{});
let installEvent=null;const install=$('installPortal');
addEventListener('beforeinstallprompt',event=>{event.preventDefault();installEvent=event;install.hidden=false;});
addEventListener('appinstalled',()=>{installEvent=null;install.hidden=true;toast('Portal berhasil dipasang.');});
install.onclick=async()=>{if(!installEvent)return;const event=installEvent;installEvent=null;install.hidden=true;try{await event.prompt();await event.userChoice;}catch{status('Pemasangan belum tersedia. Gunakan menu browser.',true);}};
}
