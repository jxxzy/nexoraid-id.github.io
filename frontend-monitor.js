// Only fixed, anonymous best-effort signals; never capture exception content.
(()=> {
 if(typeof document!=='undefined')document.documentElement?.classList?.add('js-nav');
 if(location.origin!=='https://nexoraid-v4.nexoraid.workers.dev')return;
 const sent=new Map(),pending=new Set();
 function signal(kind){
  const now=Date.now(),prior=sent.get(kind);if(pending.has(kind)||navigator.onLine===false||prior&&(prior.count>=3||now-prior.at<60000))return;
  pending.add(kind);sent.set(kind,{count:(prior?.count||0)+1,at:now});
  try{fetch('/api/diagnostics/frontend-'+kind,{method:'POST',credentials:'omit',referrerPolicy:'no-referrer',cache:'no-store',keepalive:true}).catch(()=>{}).finally(()=>pending.delete(kind));}catch{pending.delete(kind);}
 }
 window.addEventListener('error',event=>{
  if(event.target===window)signal('js');
  else if(event.target?.tagName==='SCRIPT'){
   try{if(new URL(event.target.src,location.origin).origin===location.origin)signal('script');}catch{}
  }
 },true);
 window.addEventListener('unhandledrejection',()=>signal('promise'));
})();
