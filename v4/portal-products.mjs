// Candidate UI: loaded only for a ready explicitly enabled registry.
export async function renderProducts({host,api,fields,node,button,hn,pn,money,refresh}){
 const area=node('section','');host.append(area);area.append(hn('Kelola produk baru'));
 const listing=node('div','');let cursor='',generation=0;
 const fieldsFor=(p={})=>[{key:'name',label:'Nama produk',max:120,value:p.name},{key:'category',label:'Kategori',options:[['gaming','Gaming'],['software','Software'],['mobile','Mobile'],['accounts','Akun game']],value:p.category},{key:'description',label:'Deskripsi',type:'textarea',max:2000,value:p.description},{key:'unit_amount',label:'Harga (kosong = request)',type:'number',min:1,upper:999999499,required:false,value:p.unit_amount}];
 const save=async(action,product)=>{await api('business/products',{action,product});await refresh();};
 fields(area,'Tambah produk (draft)',[{key:'service_id',label:'SKU unik (custom-... / gta-custom-...)',max:100},{key:'kind',label:'Jenis',options:[['other','Non-joki'],['joki','GTA joki']]},...fieldsFor()],b=>save('create',{...b,unit_amount:b.unit_amount||null}));
 area.append(listing);
 const page=async(after='')=>{const stamp=++generation,data=await api('business/products'+(after?'?after='+encodeURIComponent(after):''));if(stamp!==generation||!listing.isConnected)return;cursor=after;listing.replaceChildren();if(after)button(listing,'Kembali ke awal',()=>page());
 for(const p of data.items){const card=node('article','');listing.append(card);card.append(hn(p.name),pn(p.service_id+' · '+p.state+' · '+(p.unit_amount===null?'Sesuai request':money(p.unit_amount))));
 const transition=action=>async()=>{if(confirm(action==='archive'?'Arsipkan produk? Riwayat tetap utuh.':action==='publish'?'Terbitkan produk ke katalog?':'Kembalikan produk ke draft?'))await save(action,{service_id:p.service_id,expected_revision:p.revision});};
 if(p.state==='archived'){
  if(typeof p.image_revision==='string'&&/^[a-f0-9-]{36}$/i.test(p.image_revision)){
   card.append(pn('Gambar arsip masih memakai kuota. Tidak ditampilkan ke pelanggan.'));
   button(card,'Hapus gambar arsip',async()=>{
    if(!confirm('Hapus gambar produk arsip? Riwayat pesanan dan harga tetap utuh.'))return;
    const reqPath='business/catalog-images/'+p.service_id+'/remove';
    const reqOpts={method:'POST',credentials:'same-origin',headers:{'x-catalog-image-approved':'yes','x-catalog-image-revision':p.image_revision}};
    const d=typeof api?.send==='function'?await api.send(reqPath,reqOpts):await (async()=>{const r=await fetch('/api/'+reqPath,{...reqOpts,cache:'no-store',signal:AbortSignal.timeout(30000)});if(r.status===401){try{await api('me');}catch{}throw Error('Sesi berakhir.');}const j=await r.json().catch(()=>null);if(!r.ok)throw Error(j?.error||'Penghapusan belum terverifikasi. Muat ulang sebelum mencoba kembali.');return j;})();
    if(d?.ok!==true)throw Error(d?.error||'Penghapusan belum terverifikasi. Muat ulang sebelum mencoba kembali.');
    if(card.isConnected)await page(cursor);
   });
  }
  button(card,'Pulihkan sebagai draft',transition('restore'));continue;
 }
 const form=fields(card,'Edit produk',fieldsFor(p),b=>save('edit',{...b,service_id:p.service_id,kind:p.kind,unit_amount:b.unit_amount||null,expected_revision:p.revision}));form.elements.category.value=p.category;
 if(p.state==='draft')button(card,'Terbitkan',transition('publish'));button(card,'Arsipkan',transition('archive'));
 }
 if(data.next)button(listing,'Produk berikutnya',()=>page(data.next));};
 try{await page(cursor);}catch{listing.append(pn('Registry belum dapat dimuat.'));button(listing,'Coba lagi',()=>page(cursor));}
}

export async function renderRentalPolicy({host,api,fields,node,refresh}){
 const section=node('section','');host.append(section);section.append(node('h3','Rental selalu tersedia (on-demand)'),node('p','On-demand menerima pesanan untuk dipenuhi oleh pemasok tanpa mengklaim stok fisik. Reservasi lama tetap tercatat. Pilih kapasitas jika pasokan tidak lagi terjamin.'));
 let items;try{items=(await api('business/rental-policy')).items;}catch{section.append(node('p','Kebijakan rental belum tersedia.'));return;}
 const form=fields(section,'Mode pemenuhan rental',[{key:'service_id',label:'Jenis rental',options:[['cherax-rental-standard','Standard'],['cherax-rental-premium','Premium']]},{key:'mode',label:'Mode',options:[['on_demand','Selalu bisa dipesan / on-demand'],['capacity','Batasi kapasitas aktual']]},{key:'reference',label:'Referensi konfirmasi pemasok atau kebijakan Owner',max:120}],async b=>{if(!confirm('Pastikan pasokan benar-benar dapat dipenuhi. Simpan kebijakan?'))return;await api('business/rental-policy',{service_id:b.service_id,enabled:b.mode==='on_demand',reference:b.reference,confirmed:true});await refresh();});const e=form.elements,update=()=>{const item=items.find(x=>x.service_id===e.service_id.value);e.mode.value=item?.enabled?'on_demand':'capacity';e.reference.value=item?.fulfillment_reference||'';};e.service_id.onchange=update;update();
}
