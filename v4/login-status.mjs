const origin='https://nexoraid-v4.nexoraid.workers.dev';
const body=document.body;
let uatEnabled=false;
function ensureUatForm(){
 const host=document.querySelector('[data-availability="maintenance"]');
 if(!host||document.getElementById('uatLogin'))return;
 const box=document.createElement('div');box.id='uatLogin';box.className='login-card';box.hidden=true;box.innerHTML='<p class="eyebrow">MAINTENANCE UAT</p><h2>Superadmin UAT</h2><p>Akun internal untuk testing dan UAT. Akses otomatis ditutup saat maintenance OFF.</p><form id="uatForm" autocomplete="off"><label class="login-help" for="uatUsername">Username</label><input id="uatUsername" name="username" required minlength="3" maxlength="64" autocomplete="username"><label class="login-help" for="uatPassword">Password</label><input id="uatPassword" name="password" type="password" required minlength="1" maxlength="256" autocomplete="current-password"><button class="discord-login" type="submit"><span>Masuk Superadmin UAT</span><span aria-hidden="true">↗</span></button><p id="uatStatus" class="login-help" role="status" aria-live="polite"></p></form>';
 host.append(box);
  box.querySelector('form').addEventListener('submit',async event=>{
  event.preventDefault();const status=box.querySelector('#uatStatus'),button=box.querySelector('button');
  if(location.origin!==origin){location.assign(origin+'/login.html?uat=1');return;}
  const username=box.querySelector('#uatUsername').value,password=box.querySelector('#uatPassword').value;button.disabled=true;status.textContent='Memverifikasi akun UAT...';
  try{const response=await fetch(origin+'/api/auth/uat',{method:'POST',headers:{'content-type':'application/json'},credentials:'include',body:JSON.stringify({username,password})});const value=await response.json().catch(()=>null);if(!response.ok)throw Error(value?.error||'Login UAT gagal.');location.assign(origin+'/portal.html');}
  catch(error){status.textContent=error.message||'Login UAT gagal.';button.disabled=false;}
 });
}
function setState(state){ensureUatForm();document.getElementById('loginAvailability').hidden=state==='ready';document.getElementById('welcome').hidden=state!=='ready';const uat=document.getElementById('uatLogin');if(uat)uat.hidden=state!=='maintenance'||!uatEnabled;body.dataset.loginState=state;}
let pending=false;
async function fetchStatus(){
 const controller=new AbortController(),timeout=setTimeout(()=>controller.abort(),8000);
 try{
  const response=await fetch(origin+'/api/login-status',{cache:'no-store',credentials:'omit',signal:controller.signal});
  if(!response.ok)throw Error('status unavailable');
  const value=await response.json();
  if(typeof value.maintenance!=='boolean'||typeof value.login_configured!=='boolean'||value.uat_login_enabled!==undefined&&typeof value.uat_login_enabled!=='boolean')throw Error('invalid status');
  return value;
 }finally{clearTimeout(timeout);}
}
async function refresh(){
 if(pending||document.hidden||navigator.onLine===false)return;
 pending=true;
 const initial=body.dataset.loginState;
 try{
  let value;
  try{value=await fetchStatus();}
  catch{if(initial!=='ready')throw Error('unavailable');await new Promise(r=>setTimeout(r,600));value=await fetchStatus();}
  uatEnabled=value.uat_login_enabled===true;
  setState(value.maintenance?'maintenance':value.login_configured?'ready':'unavailable');
 }catch{setState(initial==='maintenance'?'maintenance':'unavailable');}
 finally{pending=false;}
}
refresh();
window.addEventListener('pageshow',event=>{if(event.persisted)refresh();});

// A visible login page must recover when maintenance or a transient outage ends.
setInterval(refresh,30000);
window.addEventListener('online',refresh);
document.addEventListener('visibilitychange',()=>{if(!document.hidden)refresh();});
