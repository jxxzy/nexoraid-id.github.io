// Loaded only in the Owner business view when the candidate flag is enabled.
export function renderCatalogImages({host,root=host,services,node,api,refresh}){
 const section=node('section',''),title=node('h3','Gambar produk'),note=node('p','PNG/JPEG maksimal 512 KiB. Unggah hanya gambar yang boleh dipublikasikan; mengganti gambar tidak mengubah harga atau pesanan.');
 const form=node('form',''),label=node('label','Produk'),select=node('select','');select.setAttribute('aria-label','Produk gambar');
 for(const s of services){const option=node('option',s.name);option.value=s.id;select.append(option);}label.append(select);
 const preview=node('img','');preview.width=320;preview.height=180;preview.loading='eager';preview.hidden=true;preview.className='catalog-image-preview';
 const state=node('p',''),fileLabel=node('label','File PNG/JPEG'),file=node('input','');file.type='file';file.accept='image/png,image/jpeg';fileLabel.append(file);
 const approveLabel=node('label','Saya mengizinkan gambar ini dipublikasikan dan memiliki hak penggunaannya.'),approve=node('input','');approve.type='checkbox';approveLabel.prepend(approve);
 const save=node('button','Publikasikan / ganti');save.type='submit';const remove=node('button','Hapus gambar dinamis');remove.type='button';
 const feedback=node('p','');feedback.setAttribute('role','status');
 let reloadRequired=false;
 const selected=()=>services.find(s=>s.id===select.value);
 function update(){const s=selected();preview.hidden=true;preview.removeAttribute('src');state.textContent=s?.image_revision?(s.enabled?'Gambar aktif tersedia.':'Gambar tersimpan; produk nonaktif.'):'Belum ada gambar dinamis; gunakan gambar sumber atau ikon kategori.';if(s?.image_revision&&s.enabled){preview.alt=s.name;preview.src='/api/catalog/images/'+s.id+'?rev='+s.image_revision;preview.hidden=false;}remove.disabled=reloadRequired||!s?.image_revision;file.value='';approve.checked=false;}
 const current=()=>form.isConnected&&!form.closest('[hidden]');
 async function mutate(removing){
  if(reloadRequired||!current()||form.getAttribute('aria-busy')==='true'||(removing?remove.disabled:save.disabled))return;
  const s=selected(),image=file.files?.[0];if(!s)return;
  if(removing){if(!s.image_revision||!confirm('Hapus gambar dinamis produk ini?'))return;}
  else if(!approve.checked||!image||!['image/png','image/jpeg'].includes(image.type)||image.size>524288){feedback.textContent='Pilih PNG/JPEG maksimal 512 KiB dan konfirmasi hak publikasi.';return;}
  reloadRequired=true;let committed=false;
  select.disabled=save.disabled=remove.disabled=true;form.setAttribute('aria-busy','true');
  try{
   const reqPath='business/catalog-images/'+s.id+(removing?'/remove':'');
   const reqOpts={method:'POST',credentials:'same-origin',headers:{'x-catalog-image-revision':s.image_revision||'none','x-catalog-image-approved':'yes',...(removing?{}:{'content-type':image.type})},...(removing?{}:{body:image})};
   let result;
   if(typeof api?.send==='function'){
    try{result=await api.send(reqPath,reqOpts);}
    catch(e){
     if(e?.status===401||/Sesi.*berakhir|kedaluwarsa/i.test(String(e?.message))){feedback.textContent='Sesi berakhir. Muat ulang dashboard.';feedback.setAttribute('role','alert');return;}
     if([400,413,415,422].includes(e?.status)&&e?.validError){reloadRequired=false;feedback.textContent='Gambar ditolak. Periksa file dan coba lagi.';feedback.setAttribute('role','alert');return;}
     throw e;
    }
    if(result?.ok!==true)throw Error('Unverified image result');
   }else{
    const response=await fetch('/api/'+reqPath,{...reqOpts,cache:'no-store',signal:AbortSignal.timeout(30000)});
    if(response.status===401){try{await api('me');}catch{}feedback.textContent='Sesi berakhir. Muat ulang dashboard.';feedback.setAttribute('role','alert');return;}
    result=await response.json().catch(()=>null);
    if(!response.ok||result?.ok!==true){
     if([400,413,415,422].includes(response.status)&&result?.ok===false){
      reloadRequired=false;feedback.textContent='Gambar ditolak. Periksa file dan coba lagi.';feedback.setAttribute('role','alert');return;
     }
     throw Error('Unverified image result');
    }
   }
   committed=true;
   if(!current())return;
   await refresh();
   if(!root.isConnected||root.closest('[hidden]'))return;
   const next=root.querySelector('select[aria-label="Produk gambar"]');
   if(next&&Array.from(next.options).some(o=>o.value===s.id)){next.value=s.id;next.dispatchEvent(new Event('change'));}
     if(current()){feedback.textContent='Perubahan gambar telah tersimpan. Muat ulang dashboard sebelum tindakan berikutnya.';feedback.setAttribute('role','status');}
  }catch{feedback.textContent=committed?'Perubahan gambar telah tersimpan. Muat ulang dashboard sebelum tindakan berikutnya.':'Hasil belum terverifikasi. Muat ulang dashboard sebelum mengulang.';feedback.setAttribute('role','alert');}
  finally{form.removeAttribute('aria-busy');if(form.isConnected){select.disabled=save.disabled=reloadRequired;remove.disabled=reloadRequired||!selected()?.image_revision;}}
 }
 select.onchange=update;form.onsubmit=e=>{e.preventDefault();return mutate(false);};remove.onclick=()=>mutate(true);form.append(label,state,preview,fileLabel,approveLabel,save,remove,feedback);section.append(title,note,form);host.append(section);update();
}
