// Preserve numeric cells; escape formulas.
// Including whitespace, controls and BOM.
export function csvText(rows){
 const clean=v=>{
  const s=String(v??'');
  const unsafe=typeof v!=='number'||!Number.isFinite(v);
  const formula=unsafe&&(/^[\s\u0000-\u001f\u007f\p{Cf}]*[=+\-@]/u.test(s)||/^[\t\r\n]/.test(s));
  return '"'+(formula?"'"+s:s).replaceAll('"','""')+'"';
 };
 return '\uFEFF'+rows.map(r=>r.map(clean).join(',')).join('\r\n');
}
export function exportRows(name,rows){const a=document.createElement('a');const u=URL.createObjectURL(new Blob([csvText(rows)],{type:'text/csv;charset=utf-8'}));a.href=u;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(u),1000);}

export const searchKey=value=>String(value??'').normalize('NFKD').replace(/\p{M}/gu,'').toLocaleLowerCase('id-ID').trim();
export function searchCatalog(catalog,query,limit=8){
 const terms=searchKey(query).split(/\s+/).filter(Boolean);
 if(!terms.length)return [];
 if(!Number.isInteger(limit)||limit<=0)return [];
 const matches=[];for(const s of catalog){const key=searchKey([s.name,s.id,s.category,s.desc].join(' '));if(terms.every(t=>key.includes(t))){matches.push(s);if(matches.length>=limit)break;}}
 return matches;
}
export function deadlineLabel(order,now=Date.now()){
 if(!order.due_at)return '';
 const closed=['completed','cancelled'].includes(order.status);
 const late=!closed&&order.due_at*1000<now;
 const priority=({normal:'Normal',high:'Tinggi',urgent:'Mendesak'})[order.priority]||'Normal';
 return (late?'Terlambat · ':'')+new Date(order.due_at*1000).toLocaleString('id-ID',{timeZone:'Asia/Jakarta'})+' WIB · '+priority;
}
export function createToast(host,{limit=3,duration=6000,schedule=setTimeout}={}){
 return (message,error=false)=>{
  const text=String(message);if(!text.trim())return;
  const kind=error?'error':'info';
  if([...host.children].some(el=>el.textContent===text&&el.dataset.kind===kind))return;
  const t=document.createElement('p');t.textContent=text;t.className=error?'toast toast-error':'toast';t.dataset.kind=kind;
  while(host.children.length>=limit)host.firstElementChild.remove();
  host.append(t);schedule(()=>t.remove(),duration);
 };
}
export function loading(host){
 const el=document.createElement('div');el.className='loading-skeleton';el.setAttribute('role','status');el.setAttribute('aria-label','Memuat data');host.setAttribute('aria-busy','true');host.replaceChildren(el);
}
export function finishLoading(host){host.removeAttribute('aria-busy');}
export function showLoadError(host,retry){
 finishLoading(host);const p=document.createElement('p');p.className='action-error';p.textContent='Data belum dapat dimuat. Periksa koneksi dan coba lagi.';
 const b=document.createElement('button');b.type='button';b.textContent='Coba lagi';b.onclick=()=>retry();host.replaceChildren(p,b);
}

export function createViewData({isExpired,onError}){
 const pending=new WeakMap();
 return async function viewData(host,read,retry,append=false){
// Coalesce requests; fence stale writes.
  if(pending.has(host)){const e=Error('Data sedang dimuat.');e.busy=true;throw e;}
  if(!append)loading(host);
  const work=(async()=>{try{const data=await Promise.resolve().then(read);if(isExpired())throw Error('Sesi sudah berakhir.');
   if(!append){finishLoading(host);host.replaceChildren();}return data;
  }catch(e){if(!append){finishLoading(host);if(!isExpired())showLoadError(host,()=>retry().catch(onError));}throw e;}
  finally{pending.delete(host);}})();
  pending.set(host,work);return work;
 };
}

// Shared session-aware controls.
export function node(tag,text,cls){const e=document.createElement(tag);e.textContent=text;if(cls)e.className=cls;return e;}
export function actionBlocked(control,allowed=true){return !allowed||control.isConnected===false||control.dataset?.actionBlocked==='true'||control.closest?.('[data-action-blocked=true]')!=null;}
export function controlValue(input){
 if(input.type!=='number')return input.value.trim();
 if(input.value==='')return null;
 const value=Number(input.value);
 if(!Number.isSafeInteger(value))throw Error('Masukkan angka bulat dalam rentang yang valid.');
 return value;
}
export function createControls({onError,onActionError=onError,canAct=()=>true}){
 function button(parent,label,fn){
  const b=node('button',label);b.type='button';
  b.onclick=async()=>{if(b.disabled||actionBlocked(b,canAct()))return;b.disabled=true;b.setAttribute('aria-busy','true');try{await fn();}catch(e){onActionError(e);}finally{b.removeAttribute('aria-busy');b.disabled=actionBlocked(b,canAct());}};
  parent.append(b);return b;
 }
 function fields(parent,label,items,fn){const form=document.createElement('form');form.append(node('h3',label));const inputs={};for(const item of items){const l=node('label',item.label);const inp=document.createElement(item.options?'select':item.type==='textarea'?'textarea':'input');if(item.options){for(const [value,label] of item.options){const option=node('option',label);option.value=value;inp.append(option);}}else if(item.type!=='textarea')inp.type=item.type||'text';inp.required=item.required!==false;if(item.max)inp.maxLength=item.max;if(item.min!=null)inp.min=item.min;if(item.value!=null)inp.value=item.value;if(item.type==='number'){inp.step='1';if(item.upper!=null)inp.max=item.upper;}inp.name=item.key;inp.setAttribute('aria-label',item.label);inputs[item.key]=inp;l.append(inp);form.append(l);}const b=node('button','Simpan','primary');b.type='submit';form.append(b);form.onsubmit=async e=>{e.preventDefault();if(b.disabled||actionBlocked(b,canAct())||!form.reportValidity())return;b.disabled=true;form.querySelector(':scope > .form-feedback')?.remove();form.setAttribute('aria-busy','true');try{await fn(Object.fromEntries(Object.entries(inputs).map(([k,v])=>[k,controlValue(v)])));}catch(e){onError(e);const feedback=node('p',e.message,'action-error form-feedback');feedback.setAttribute('role','alert');form.prepend(feedback);}finally{form.removeAttribute('aria-busy');b.disabled=actionBlocked(b,canAct());}};parent.append(form);return form;}
 return {button,fields};
}

// Translate display enums only.
export function supportKindLabel(kind){const labels={question:'Pertanyaan',complaint:'Komplain',refund:'Pengembalian dana'};return Object.hasOwn(labels,kind)?labels[kind]:String(kind??'');}
export function expenseCategoryLabel(category){const labels={hosting:'Hosting',supplier:'Pemasok',marketing:'Pemasaran',tools:'Peralatan',other:'Lainnya'};return Object.hasOwn(labels,category)?labels[category]:String(category??'');}
