import { CONFIG, services as baselineServices } from './services-data.js';
import { getLiveCatalog,offlineCatalog } from './live-catalog.js';
import { HOME_FEATURED_IDS, categories, subcategories, catalogSubcategory, productImageHTML, escapeHTML as esc, queryCatalog, orderText, fixedPriceValue, sellerEnrollmentDisplay, comparisonTotals, PAGE_SIZE, preservedSelection, savedBasket, basketTotals, basketText, orderPackageOptions, pricingInfo, priceCSV, effectiveCatalogUnit, mabarLineTotal, activePromotions, rentalStockBlocked as stockBlocked, basketHasUnavailable, browseCatalog, compactPages, MARKETPLACE_ORIGIN, marketplaceAccountOrigin, marketplaceAccountState } from './catalog.js';

// Informational pages do not need a live commerce request to initialize navigation/help.
const commerce=Boolean(document.querySelector('#featuredServices,#homeSearchInput,#serviceGrid,#detailContent,#basketItems,#priceListStatic,#priceDownload,#livePromotions'))||Boolean(document.querySelector('[data-seller-enrollment-price]'));
const cataloguePromise=commerce?getLiveCatalog(baselineServices,location):Promise.resolve({services:offlineCatalog(baselineServices),live:false,production:false});
let toastTimer;
const $ = selector => document.querySelector(selector);
const $$ = selector => [...document.querySelectorAll(selector)];
const money = amount => 'Rp'+amount.toLocaleString('id-ID');
// Generated static detail pages exist only in the validated build artifact.
const builtSite = document.querySelector('meta[name="nexoraid-build"]') !== null;
const baselineIds=new Set(baselineServices.map(s=>s.id));
const serviceHref = id => builtSite&&baselineIds.has(id) ? 'layanan-'+encodeURIComponent(id)+'.html' : 'detail.html?id='+encodeURIComponent(id);
function readStore(key, fallback) { try {return JSON.parse(localStorage.getItem(key) || 'null') ?? fallback;} catch {return fallback;} }
function saveStore(key, value) { try {localStorage.setItem(key,JSON.stringify(value));return true;} catch {return false;} }

// Preserve registry IDs across informational pages and temporary catalog outages.
// A preserved ID is not proof of price, availability, or checkout eligibility.
function restoreStorefrontBasket(){const raw=readStore('nexoraid-basket',[]);const custom=Array.isArray(raw)?raw.filter(r=>typeof r?.id==='string'&&r.id.length<=100&&/^(?:custom|gta-custom)-[a-z0-9]+(?:-[a-z0-9]+)*$/.test(r.id)&&!baselineIds.has(r.id)).map(r=>({id:r.id})):[];return savedBasket(raw,[...baselineServices,...custom]);}
let basket = restoreStorefrontBasket();
const basketNav=$('#basketNav');
function updateBasketNav(){if(basketNav)basketNav.textContent='Keranjang ('+basket.reduce((n,r)=>n+r.quantity,0)+')';}
function updateFavorites(){ $$('[data-favorite]').forEach(b=>{const selected=favorites.includes(b.dataset.favorite);b.setAttribute('aria-pressed',String(selected));b.textContent=selected?'♥ Tersimpan':'♡ Favorit';}); }
function addBasket(id,quantity=1){if(!services.some(s=>s.id===id&&s.orderable!==false&&!stockBlocked(s))||!Number.isInteger(quantity)||quantity<1||quantity>99)return;const row=basket.find(s=>s.id===id);if(row){if(row.quantity+quantity>99){showToast('Jumlah maksimal 99.');return;}row.quantity+=quantity;}else{if(basket.length>=50){showToast('Keranjang sudah penuh.');return;}basket.push({id,quantity});}const saved=saveStore('nexoraid-basket',basket);updateBasketNav();renderBasket();showToast(saved?'Ditambahkan ke keranjang.':'Ditambahkan untuk sesi halaman ini; penyimpanan browser tidak tersedia.');}
updateBasketNav();
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
let motionPaused = false;
const icons = {
  gaming: '<path d="M6 8h12l3 10a2 2 0 0 1-3 2l-4-3h-4l-4 3a2 2 0 0 1-3-2L6 8Z"/><path d="M7 12h4m-2-2v4m7-2h.01M18 14h.01M9 8V5h6"/>',
  accounts: '<rect x="4" y="3" width="16" height="18" rx="3"/><circle cx="12" cy="9" r="2.5"/><path d="M7.5 17c0-4 9-4 9 0"/>',
  software: '<rect x="3" y="4" width="18" height="13" rx="2"/><path d="M8 21h8m-4-4v4M8 9l-2 2 2 2m8-4 2 2-2 2"/>',
  mobile: '<rect x="6" y="2" width="12" height="20" rx="3"/><path d="M10 5h4m-3 14h2"/>',
  seller: '<path d="m3 8 3-5h12l3 5v3a3 3 0 0 1-6 0 3 3 0 0 1-6 0 3 3 0 0 1-6 0V8Zm2 6v7h14v-7M10 21v-5h4v5"/>'
};
function icon(category) {
  return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${icons[category] || icons.gaming}</svg>`;
}
function serviceCard(service, index = 0, compareEnabled = false) {
  const priceType=pricingInfo(service.price).type,requestPrice=priceType==='quote';
  const priceLabel=service.orderable===false&&!service.download_url?'Status layanan':({fixed:'Harga layanan',range:'Kisaran harga',starting:'Harga mulai',quote:'Minta penawaran'})[priceType];
  return `<article class="service-card reveal" style="--delay:${index % 3 * 60}ms">
    <div class="service-top"><div class="service-icon">${icon(service.category)}</div><span class="service-badge">${esc(categories[service.category])}</span></div>${productImageHTML(service)}
    <h3><a href="${serviceHref(service.id)}">${esc(service.name)}</a></h3><p>${esc(service.desc)}</p>
    <div class="service-price"><small>${priceLabel}</small><strong>${esc(service.price)}</strong>${stockLabel(service)?`<small>${esc(stockLabel(service))}</small>`:''}</div>
    <div class="service-actions"><a class="text-link" href="${serviceHref(service.id)}" aria-label="Lihat detail ${esc(service.name)}">Lihat detail ↗</a>${service.orderable===false||stockBlocked(service)?'':`<a class="btn btn-primary btn-sm" href="${serviceHref(service.id)}#pesan" aria-label="${requestPrice?'Ajukan penawaran':'Pesan'} ${esc(service.name)}">${requestPrice?'Minta penawaran':'Pesan'} →</a>`}</div>
    <div class="card-tools"><button type="button" class="compare-add" data-favorite="${esc(service.id)}" aria-pressed="${favorites.includes(service.id)}">${favorites.includes(service.id)?'♥ Tersimpan':'♡ Favorit'}</button>${service.orderable===false||stockBlocked(service)||service.id==='gta-heist'||baselineParents.has(service.id)?'':`<button type="button" class="compare-add" data-basket="${esc(service.id)}"${requestPrice?' aria-label="Tambahkan permintaan penawaran '+esc(service.name)+' ke keranjang"':''}>${requestPrice?'+ Request':'+ Keranjang'}</button>`}</div>${compareEnabled ? `<button type="button" class="compare-add" data-compare="${esc(service.id)}" aria-pressed="false">+ Bandingkan</button>` : ''}</article>`;
}

// Progressive enhancement: content remains visible without JavaScript.
const observer = 'IntersectionObserver' in window ? new IntersectionObserver(entries => {
  entries.forEach(entry => { if (entry.isIntersecting) { entry.target.classList.add('is-visible'); observer.unobserve(entry.target); } });
}, { threshold: 0.06 }) : null;
function reveal() {
  $$('.reveal:not(.is-visible)').forEach(element => {
    if (reducedMotion.matches || motionPaused || !observer) element.classList.add('is-visible');
    else { element.classList.add('will-reveal'); observer.observe(element); }
  });
}
$$('[data-discord-link]').forEach(link => { link.href = CONFIG.discordUrl; link.target = '_blank'; link.rel = 'noopener noreferrer'; });
$$('[data-icon]').forEach(element => { element.innerHTML = icon(element.dataset.icon); });
$$('[data-year]').forEach(element => { element.textContent = new Date().getFullYear(); });

// Route generic ticket CTAs through the access instructions; preserve the actual channel on contact page.
if(!location.pathname.endsWith('/kontak.html')) $$('[data-discord-link]').forEach(link=>{link.href='kontak.html';link.removeAttribute('target');link.removeAttribute('rel');});
const menuButton = $('#navToggle'), menu = $('#navMenu');
if(menuButton && menu) document.documentElement.classList.add('nav-ready');
function closeMenu() { menu?.classList.remove('open'); document.documentElement.classList.remove('menu-open'); menuButton?.setAttribute('aria-expanded', 'false'); menuButton?.setAttribute('aria-label', 'Buka menu'); }
menuButton?.addEventListener('click', () => {
  const open = menu.classList.toggle('open');
  document.documentElement.classList.toggle('menu-open',open);
  menuButton.setAttribute('aria-expanded', String(open)); menuButton.setAttribute('aria-label', open ? 'Tutup menu' : 'Buka menu');
});
menu?.querySelectorAll('a').forEach(link => link.addEventListener('click', closeMenu));
document.addEventListener('click', event => { if (!event.target.closest('.site-header')) closeMenu(); });
document.addEventListener('keydown', event => { if (event.key === 'Escape' && menu?.classList.contains('open')) { closeMenu(); menuButton.focus(); } });
matchMedia('(min-width: 901px)').addEventListener('change', closeMenu);
// Shared storefront header: cookies remain HttpOnly and same-origin; no cached identity or cross-origin credential requests.
function setupMarketplaceAccount(){
 if(!menu)return;
 const portalURL=MARKETPLACE_ORIGIN+'/portal.html';
 let link=$('#accountNav');if(!link){link=document.createElement('a');link.id='accountNav';link.className='btn btn-primary';menu.append(link);}
 link.href=portalURL;link.textContent='Masuk / Dasbor';
 const sameOrigin=marketplaceAccountOrigin(location.origin);
 // The legacy Pages site cannot read the Worker's host-only session.
 // Route customers to the real portal rather than force another OAuth login.
 if(!sameOrigin)return;
 document.querySelectorAll('a[href="login.html"]').forEach(a=>{a.href=portalURL;});
 const profile=document.createElement('details');profile.className='marketplace-account';profile.hidden=true;
 const summary=document.createElement('summary');summary.className='btn btn-primary';
 const panel=document.createElement('div');panel.className='marketplace-account-panel';
 const identity=document.createElement('p');identity.className='marketplace-account-identity';
 const actions=[['Dashboard',''],['Profil & sesi','account'],['Pesanan saya','orders'],['Keranjang & favorit','shop'],['Notifikasi','notifications'],['Bantuan','support']];
 panel.append(identity);
 for(const [label,view] of actions){const a=document.createElement('a');a.href=portalURL+(view?'?view='+view:'');a.textContent=label;a.addEventListener('click',closeMenu);panel.append(a);}
 const logout=document.createElement('button');logout.type='button';logout.textContent='Keluar akun';logout.className='marketplace-account-logout';panel.append(logout);
 profile.append(summary,panel);link.after(profile);
 const roleNames={customer:'Pelanggan',owner:'Pemilik',worker:'Penjoki',management:'Manajemen',seller:'Penjual'};
 let serial=0,busy=false,accountRequest=null,retryTimer=null;
 function cancelAccountRetry(){clearTimeout(retryTimer);retryTimer=null;}
 function renderAccount(account){
  profile.open=false;profile.hidden=!account;link.hidden=Boolean(account);
  summary.textContent=account?'Akun: '+account.display_name:'Akun';
  identity.textContent=account?roleNames[account.role]:'';
  link.textContent=account?'Dashboard':'Masuk / Dasbor';
 }
 async function refreshAccount(retry=false){
  if(busy||document.hidden||accountRequest)return;
  cancelAccountRetry();
  const seq=++serial,controller=new AbortController();accountRequest=controller;
  // One controller works on older mobile browsers without AbortSignal.any.
  const timeout=setTimeout(()=>controller.abort(),15000);
  renderAccount(null);link.textContent='Memeriksa akun…';
  try{
   const r=await fetch('/api/me',{credentials:'same-origin',cache:'no-store',signal:controller.signal});
   if(r.status===401){if(seq===serial&&!busy&&!document.hidden)renderAccount(null);return;}
   if(!r.ok)throw Error('Pemeriksaan akun gagal');
   const account=marketplaceAccountState(await r.json());
   if(!account)throw Error('Respons akun tidak valid');
   if(seq===serial&&!busy&&!document.hidden)renderAccount(account);
  }catch{
   if(seq===serial&&!busy&&!document.hidden){
    renderAccount(null);link.textContent='Periksa akun / Masuk';
    // Retry a transient read once, never retry a confirmed 401 or a mutation.
    if(retry!==true)retryTimer=setTimeout(()=>{retryTimer=null;refreshAccount(true);},1200);
   }
  }finally{clearTimeout(timeout);if(accountRequest===controller)accountRequest=null;}
 }
 logout.addEventListener('click',async()=>{
  if(busy)return;busy=true;serial++;cancelAccountRetry();accountRequest?.abort();accountRequest=null;logout.disabled=true;
  const controller=new AbortController(),timeout=setTimeout(()=>controller.abort(),15000);
  try{const r=await fetch('/api/auth/logout',{method:'POST',credentials:'same-origin',cache:'no-store',signal:controller.signal});if(!r.ok&&r.status!==401)throw Error('Logout gagal');renderAccount(null);showToast('Akun telah keluar.');}
  catch{showToast('Keluar akun belum berhasil dikonfirmasi. Coba lagi.');}
  finally{clearTimeout(timeout);busy=false;logout.disabled=false;refreshAccount();}
 });
 document.addEventListener('click',e=>{if(!profile.contains(e.target))profile.open=false;});
 document.addEventListener('keydown',e=>{if(e.key==='Escape'&&profile.open){profile.open=false;summary.focus();}});
 addEventListener('pageshow',e=>{if(e.persisted)refreshAccount();});
 document.addEventListener('visibilitychange',()=>{if(!document.hidden)refreshAccount();else{serial++;cancelAccountRetry();accountRequest?.abort();accountRequest=null;renderAccount(null);}});
 addEventListener('online',refreshAccount);
 refreshAccount();
}
setupMarketplaceAccount();
const ticker = $('.ticker');
function renderHomeSections(list) {
  if (!ticker) return;
  const directoryIds = Object.keys(categories).filter(category => category !== 'all');
  const directoryLabels = {gaming: 'Gaming', accounts: 'Akun Game', software: 'Software', mobile: 'Mobile', seller: 'Mitra'};
  const directoryLinks = directoryIds.map((category, index) => {
    const count = list.filter(service => service.category === category).length;
    return `<a class="directory-card" href="layanan.html?category=${encodeURIComponent(category)}"><span class="directory-index">${String(index + 1).padStart(2, '0')}</span><span class="directory-copy"><strong>${esc(directoryLabels[category])}</strong><small>${count.toLocaleString('id-ID')} LAYANAN</small></span><span class="directory-arrow" aria-hidden="true">↗</span></a>`;
  }).join('');
  const commandMarkup = `<section class="command-center reveal" aria-labelledby="commandCenterTitle"><div class="container">
    <div class="command-center-head"><div><span class="kicker">KATEGORI LAYANAN</span><h2 id="commandCenterTitle">Jelajahi kategori</h2></div><p>Pilih sesuai kebutuhan</p></div>
    <div class="directory-grid">${directoryLinks}</div>
    <div class="system-strip"><span class="system-online">KATALOG DIMUAT</span><span>KATALOG <b>${list.length}</b> LAYANAN</span><span>KATEGORI <b>${directoryIds.length}</b></span><span>BANTUAN MELALUI DISCORD</span></div>
  </div></section>`;
  const showcaseCards = HOME_FEATURED_IDS.map(id => list.find(service => service.id === id)).filter(Boolean).map(service => `<a class="showcase-card" href="${serviceHref(service.id)}">
    <span class="showcase-visual showcase-visual--${esc(service.category)}" aria-hidden="true"><span class="showcase-gridlines"></span><span class="showcase-index">NEXO / ${esc(service.category.toUpperCase())}</span><span class="showcase-icon">${icon(service.category)}</span><span class="showcase-scan"></span></span>
    <span class="showcase-info"><span class="showcase-category">${esc(categories[service.category])}</span><strong>${esc(service.name)}</strong><span class="showcase-price">${esc(service.price)}</span></span><span class="showcase-open" aria-hidden="true">↗</span>
  </a>`).join('');
  const showcaseMarkup = `<section class="showcase-section" id="showcaseSection" aria-labelledby="showcaseTitle"><div class="container">
    <div class="showcase-heading"><div><span class="kicker">PILIHAN LAYANAN</span><h2 id="showcaseTitle">Pilihan layanan unggulan</h2></div><a class="text-link" href="layanan.html">Jelajahi katalog ↗</a></div>
    <div class="showcase-grid">${showcaseCards}</div>
    <p class="showcase-disclaimer">Butuh bantuan memilih paket? <a href="kontak.html">Hubungi tim NEXORAID</a>.</p>
  </div></section>`;
  const existingCommand = document.querySelector('.command-center');
  const existingShowcase = $('#showcaseSection');
  if (existingCommand && existingShowcase) {
    existingCommand.outerHTML = commandMarkup;
    existingShowcase.outerHTML = showcaseMarkup;
  } else {
    ticker.insertAdjacentHTML('afterend', commandMarkup);
    ticker.nextElementSibling.insertAdjacentHTML('afterend', showcaseMarkup);
  }
  reveal();
}
renderHomeSections(baselineServices);
const catalogue=await cataloguePromise;
const services=catalogue.services;
const enrollment=sellerEnrollmentDisplay(services,catalogue.live);
for(const target of $$('[data-seller-enrollment-price]'))target.textContent=enrollment.price;
for(const target of $$('[data-seller-enrollment-example]'))target.textContent=enrollment.example;
const baselineParents=new Set(baselineServices.map(s=>s.parent_id).filter(Boolean));
const stockLabel=s=>s.fulfillment_mode==='on_demand'?'Tersedia untuk dipesan':s.availability==='sold_out'?'Stok habis':s.availability==='unconfigured'?'Stok belum dikonfirmasi':s.availability==='available'?'Stok tersedia saat diperiksa':'';
// Normal pricing is explained in the relevant purchase content. Only show
// a degraded-catalog warning on shopping pages, never on policy/help pages.
if(catalogue.production&&(!catalogue.live||catalogue.quarantined)){
 const home=$('.home-price-note'),section=$('main .page-section'),page=location.pathname.split('/').pop();
 const shopping=Boolean($('#serviceGrid')||$('#detailContent')||$('#basketItems'))||['harga.html','promo.html','seller.html'].includes(page);
 if(home||(shopping&&section)){
  const notice=document.createElement('p');notice.className='catalog-source-notice';notice.setAttribute('role','status');
  notice.textContent=catalogue.live?'Sebagian produk belum tersedia karena data katalog perlu diperiksa. ':'Katalog sementara belum tersinkron. Harga acuan dapat berubah; checkout memerlukan katalog aktif. ';
  const retry=document.createElement('button');retry.type='button';retry.className='text-link';retry.textContent='Coba lagi';retry.addEventListener('click',()=>location.reload());notice.append(retry);
  const heading=section?.querySelector('.page-heading');
  if(home)home.before(notice);else if(heading)heading.after(notice);else section.prepend(notice);
 }
}
const selectionServices=[...baselineServices,...services];
const storedSelection=(key,limit)=>preservedSelection(readStore(key,[]),selectionServices,limit);
let favorites=storedSelection('nexoraid-favorites',50);
addEventListener('storage',event=>{if(event.key==='nexoraid-favorites'||event.key===null){favorites=storedSelection('nexoraid-favorites',50);updateFavorites();document.dispatchEvent(new Event('nexoraid-favorites'));}});

if(menu&&marketplaceAccountOrigin(location.origin)){
 const mobileNav=document.createElement('nav');mobileNav.className='marketplace-mobile-nav';mobileNav.setAttribute('aria-label','Navigasi belanja cepat');
 for(const [label,href] of [['Beranda','/'],['Layanan','/layanan.html'],['Unduh','/download-center.html'],['Keranjang','/keranjang.html'],['Pesanan','/portal.html?view=orders'],['Akun','/portal.html?view=account']]){
  const a=document.createElement('a');a.href=href;a.textContent=label;if(new URL(a.href).pathname===location.pathname&& !a.search)a.setAttribute('aria-current','page');mobileNav.append(a);
 }
 document.body.append(mobileNav);document.body.classList.add('marketplace-mobile-ready');
}
addEventListener('pageshow',e=>{if(e.persisted){basket=restoreStorefrontBasket();updateBasketNav();renderBasket();}});


const motionButton = $('#motionToggle');
try { motionPaused = sessionStorage.getItem('nexoraid-motion') === 'paused'; } catch { /* Optional storage. */ }
function updateMotion() {
  document.documentElement.classList.toggle('motion-paused', motionPaused || reducedMotion.matches);
  motionButton?.setAttribute('aria-pressed', String(motionPaused || reducedMotion.matches));
  if (motionButton) motionButton.textContent = motionPaused || reducedMotion.matches ? 'Animasi: nonaktif' : 'Jeda animasi';
}
motionButton?.addEventListener('click', () => {
  motionPaused = !motionPaused;
  try { sessionStorage.setItem('nexoraid-motion', motionPaused ? 'paused' : 'active'); } catch { /* Optional storage. */ }
  updateMotion();
});
reducedMotion.addEventListener('change', updateMotion); updateMotion();

// Decorative motion stays outside the layout and never captures clicks.
const heroArt = $('.hero-art');
if (heroArt) {
  heroArt.insertAdjacentHTML('beforeend', '<div class="hero-orbit orbit-one"></div><div class="hero-orbit orbit-two"></div><div class="hero-orbit orbit-three"></div><div class="hero-particles">' + Array.from({length: 12}, (_, index) => `<span style="--i:${index};--x:${12 + (index * 23) % 78}%;--y:${10 + (index * 31) % 80}%;--duration:${3 + index % 5}s"></span>`).join('') + '</div>');
}
const homeProof = $('.hero-proof');
if (homeProof) {
  homeProof.querySelector('span').textContent = `${services.length} layanan di katalog`;
  const searchMarkup = `<form class="terminal-search" id="homeSearch" action="layanan.html" method="get" role="search">
    <label for="homeSearchInput"><span class="terminal-prompt">NEXORAID</span> Cari layanan</label>
    <div class="terminal-search-box"><span class="terminal-search-symbol" aria-hidden="true">&gt;</span><input id="homeSearchInput" name="q" type="search" placeholder="Cari GTA, Windows, akun game..." autocomplete="off" aria-controls="homeSearchResults" aria-expanded="false" aria-label="Cari layanan"><kbd aria-hidden="true">CTRL K</kbd><button type="submit">CARI ↵</button></div>
    <div class="terminal-results" id="homeSearchResults" role="listbox" aria-label="Hasil pencarian" hidden></div>
    <p class="terminal-hint"><strong>Tips:</strong><span>ketik untuk melihat hasil cepat · tekan / atau Ctrl K untuk mencari</span></p>
  </form>`;
  const searchSlot = $('#homeSearchSlot');
  if (searchSlot) searchSlot.innerHTML = searchMarkup;
  else homeProof.insertAdjacentHTML('afterend', searchMarkup);
}
if (ticker) renderHomeSections(services);
const homeSearchInput = $('#homeSearchInput');
const homeSearchResults = $('#homeSearchResults');
if(homeSearchInput){homeSearchInput.setAttribute('role','combobox');homeSearchInput.setAttribute('aria-autocomplete','list');homeSearchInput.setAttribute('aria-haspopup','listbox');}
function renderHomeSuggestions() {
  if (!homeSearchInput || !homeSearchResults) return;
  const query = homeSearchInput.value.trim();
  if (!query) {
    homeSearchResults.hidden = true;
    homeSearchInput.setAttribute('aria-expanded', 'false');
    homeSearchResults.replaceChildren();
    return;
  }
  const matches = queryCatalog(services, {query}).rows.slice(0, 5);
  homeSearchResults.innerHTML = matches.length
    ? matches.map(service => `<a role="option" aria-selected="false" data-suggestion href="${serviceHref(service.id)}"><span class="terminal-result-name">${esc(service.name)}<span class="sr-only"> — ${esc(categories[service.category])}</span></span><span class="terminal-result-meta">${esc(service.price)}</span></a>`).join('')
    : '<div class="terminal-empty" role="status">Tidak ada hasil. Coba kata kunci lain.</div>';
  homeSearchResults.hidden = false;
  homeSearchInput.setAttribute('aria-expanded', 'true');
}
homeSearchInput?.addEventListener('input', renderHomeSuggestions);
homeSearchInput?.addEventListener('keydown', event => {
  if (event.key === 'ArrowDown' && !homeSearchResults.hidden) {
    const firstSuggestion = homeSearchResults.querySelector('[data-suggestion]');
    if (firstSuggestion) { event.preventDefault(); firstSuggestion.focus(); }
  }
  if (event.key === 'Escape') {
    homeSearchResults.hidden = true;
    homeSearchInput.setAttribute('aria-expanded', 'false');
  }
});
homeSearchResults?.addEventListener('keydown', event => {
  const suggestions = [...homeSearchResults.querySelectorAll('[data-suggestion]')];
  if (event.key === 'Escape') {
    homeSearchResults.hidden = true;
    homeSearchInput?.setAttribute('aria-expanded', 'false');
    homeSearchInput?.focus();
    return;
  }
  if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
  const current = suggestions.indexOf(document.activeElement);
  const next = event.key === 'ArrowDown'
    ? Math.min(current + 1, suggestions.length - 1)
    : current <= 0 ? -1 : current - 1;
  event.preventDefault();
  if (next < 0) homeSearchInput?.focus();
  else suggestions[next].focus();
});
document.addEventListener('keydown', event => {
  if (document.querySelector('.page-loader')) return;
  const target = event.target;
  const isEditing = target instanceof HTMLElement && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName));
  if ((event.key === '/' && !isEditing) || ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k')) {
    if (!homeSearchInput) return;
    event.preventDefault();
    homeSearchInput.focus();
    homeSearchInput.select();
  }
});
document.addEventListener('click', event => {
  if (homeSearchInput && !event.target.closest('#homeSearch')) {
    homeSearchResults.hidden = true;
    homeSearchInput.setAttribute('aria-expanded', 'false');
  }
});
const finePointer = matchMedia('(hover: hover) and (pointer: fine)');
let tiltFrame = 0;
let hoveredCard = null;
document.addEventListener('pointermove', event => {
  if (!finePointer.matches || reducedMotion.matches || motionPaused) return;
  const card = event.target.closest('.service-card');
  if (hoveredCard && hoveredCard !== card) { hoveredCard.style.removeProperty('--tilt-x'); hoveredCard.style.removeProperty('--tilt-y'); }
  hoveredCard = card;
  if (!card || tiltFrame) return;
  const {clientX, clientY} = event;
  tiltFrame = requestAnimationFrame(() => {
    const bounds = card.getBoundingClientRect();
    const x = (clientX - bounds.left) / bounds.width;
    const y = (clientY - bounds.top) / bounds.height;
    card.style.setProperty('--tilt-x', `${(0.5 - y) * 7}deg`);
    card.style.setProperty('--tilt-y', `${(x - 0.5) * 7}deg`);
    card.style.setProperty('--shine-x', `${x * 100}%`);
    card.style.setProperty('--shine-y', `${y * 100}%`);
    tiltFrame = 0;
  });
}, {passive: true});

let scrollScheduled = false, scrollExtent = 0, extentDirty = true;
const progressBar=$('#scrollProgress'),scrollHeader=$('.site-header'),backTop=$('#backToTop');
function updateScroll() {
  // Group layout reads before style writes and cache geometry until resize/content change.
  const y=scrollY;
  if(extentDirty){scrollExtent=Math.max(0,document.documentElement.scrollHeight-innerHeight);extentDirty=false;}
  progressBar?.style.setProperty('transform', `scaleX(${scrollExtent > 0 ? Math.min(1,Math.max(0,y/scrollExtent)) : 0})`);
  scrollHeader?.classList.toggle('scrolled',y>12);
  backTop?.classList.toggle('visible',y>600);
  scrollScheduled=false;
}
function scheduleScroll(){if(!scrollScheduled){scrollScheduled=true;requestAnimationFrame(updateScroll);}}
function invalidateScroll(){extentDirty=true;scheduleScroll();}
window.addEventListener('scroll',scheduleScroll,{passive:true});
window.addEventListener('resize',invalidateScroll,{passive:true});
if('ResizeObserver' in window){const extentObserver=new ResizeObserver(invalidateScroll);extentObserver.observe(document.body);}
else window.addEventListener('scroll',()=>{extentDirty=true;},{passive:true});
scheduleScroll();
$('#backToTop')?.addEventListener('click', () => { window.scrollTo({ top: 0, behavior: reducedMotion.matches || motionPaused ? 'instant' : 'smooth' }); $('.brand')?.focus({ preventScroll: true }); });
if ($('#featuredServices')) $('#featuredServices').innerHTML = HOME_FEATURED_IDS.map(id => services.find(s => s.id === id)).filter(Boolean).map((service,index)=>serviceCard(service,index,false)).join('');

const grid = $('#serviceGrid');
if (grid) {
  const search = $('#serviceSearch'), sort = $('#serviceSort');
  const compareSelection=new Map();
  function restoreComparison(){compareSelection.clear();for(const id of storedSelection('nexoraid-compare',3))compareSelection.set(id,services.find(s=>s.id===id)||null);}
  restoreComparison();
  const maxPrice=$('#maxPrice'), priceType=$('#priceType'), savedOnly=$('#savedOnly');
  $('#advancedFilters').hidden=false;
  const compareMode=$('#compareMode');compareMode.checked=false;
  const comparePanel = $('#comparePanel');
  const compareTable = $('#compareTable');
  const compareSummary = $('#compareSummary');
  function renderComparison() {
    const selected = [...compareSelection.values()].filter(Boolean);
    const missing=[...compareSelection].filter(([,item])=>!item).map(([id])=>id);
    comparePanel.hidden = !compareMode.checked || compareSelection.size === 0;
    $('#copyCompare').disabled=!selected.length;
    grid.querySelectorAll('[data-compare]').forEach(button => {
      const active = compareSelection.has(button.dataset.compare);
      button.setAttribute('aria-pressed', String(active));
      button.textContent = active ? '✓ Ditambahkan' : '+ Bandingkan';
    });
    const unavailable=missing.length?'<tbody><tr><th scope="row">Pilihan belum tersedia</th><td>'+missing.map(id=>'<button type="button" class="text-link" data-remove-compare="'+esc(id)+'">Hapus '+esc(id)+'</button>').join(' · ')+'</td></tr></tbody>':'';
    if (!selected.length){compareTable.innerHTML=unavailable;compareSummary.textContent=missing.length?'Pilihan disimpan, tetapi belum tersedia di katalog ini.':'';return;}
    compareTable.innerHTML = `<caption class="sr-only">Perbandingan layanan yang dipilih</caption>
      <thead><tr><th scope="col">RINGKASAN</th>${selected.map(service => `<th scope="col"><a href="${serviceHref(service.id)}">${esc(service.name)} ↗</a><button type="button" class="compare-remove" data-remove-compare="${esc(service.id)}" aria-label="Hapus ${esc(service.name)} dari perbandingan">×</button></th>`).join('')}</tr></thead>
      <tbody><tr><th scope="row">Kategori</th>${selected.map(service => `<td>${esc(categories[service.category])}</td>`).join('')}</tr>
      <tr><th scope="row">Harga katalog</th>${selected.map(service => `<td class="compare-price">${esc(service.price)}</td>`).join('')}</tr>
      <tr><th scope="row">Ringkasan</th>${selected.map(service => `<td>${esc(service.desc)}</td>`).join('')}</tr><tr><th scope="row">Rincian paket</th>${selected.map(service=>`<td><ul class="compare-details">${service.details.slice(0,4).map(([k,v])=>`<li><strong>${esc(k)}</strong><br>${esc(v)}</li>`).join('')}</ul></td>`).join('')}</tr></tbody>`+unavailable;
    const {knownTotal, needsQuote} = comparisonTotals(selected);
    const formattedTotal = new Intl.NumberFormat('id-ID', {style: 'currency', currency: 'IDR', maximumFractionDigits: 0}).format(knownTotal);
    const totalLabel = knownTotal ? `Subtotal indikatif harga pasti: ${formattedTotal}` : 'Belum ada harga pasti untuk dijumlahkan';
    compareSummary.innerHTML = `<strong>${totalLabel}</strong><span>${needsQuote ? `${needsQuote} pilihan perlu harga dari admin. ` : ''}Jumlah ini hanya menjumlahkan harga katalog yang pasti; stok, kecocokan layanan, dan harga final tetap dikonfirmasi melalui tiket.</span>`;
  }
  function persistComparison(){if(!saveStore('nexoraid-compare',[...compareSelection.keys()]))showToast('Perbandingan hanya tersimpan pada halaman ini.');renderComparison();}
  addEventListener('storage',event=>{if(event.key==='nexoraid-compare'||event.key===null){restoreComparison();renderComparison();}});
  grid.addEventListener('click', event => {
    const button = event.target.closest('[data-compare]');
    if (!button) return;
    const service = services.find(item => item.id === button.dataset.compare);
    if (!service) return;
    if (compareSelection.has(service.id)) compareSelection.delete(service.id);
    else if (compareSelection.size >= 3) {
      showToast('Maksimal 3 layanan bisa dibandingkan. Hapus salah satu pilihan dahulu.');
      return;
    } else compareSelection.set(service.id, service);
    persistComparison();
  });
  compareTable.addEventListener('click', event => {
    const button = event.target.closest('[data-remove-compare]');
    if (!button) return;
    compareSelection.delete(button.dataset.removeCompare);
    persistComparison();
  });
  $('#clearCompare')?.addEventListener('click', () => {
    compareSelection.clear();
    persistComparison();
  });
  $('#copyCompare')?.addEventListener('click', () => {
    const selected = [...compareSelection.values()].filter(Boolean);
    if (!selected.length) return;
    const items = selected.map(service => `- ${service.name}: ${service.price}`).join('\n');
    const {knownTotal: subtotal, needsQuote: variableCount} = comparisonTotals(selected);
    const totalLine = subtotal ? `Subtotal indikatif harga pasti: Rp${new Intl.NumberFormat('id-ID').format(subtotal)}${variableCount ? ` (belum termasuk ${variableCount} layanan yang perlu penawaran)` : ''}` : 'Subtotal: menunggu konfirmasi harga dari admin.';
    copyText(`Halo admin NEXORAID!\n\nSaya ingin konsultasi pilihan layanan:\n${items}\n\n${totalLine}\nMohon cek stok, kecocokan layanan, dan harga final sebelum pembayaran. Terima kasih!`, 'Ringkasan pilihan disalin. Tempelkan di tiket Discord.');
  });
  let category = 'all', page = 1, searchTimer;
  const subFilter=$('#serviceSubcategory');
  function syncSubcategories(value='all'){const options=subcategories[category]||{};subFilter.replaceChildren(new Option('Semua subkategori','all'),...Object.entries(options).map(([id,label])=>new Option(label,id)));subFilter.value=Object.hasOwn(options,value)?value:'all';subFilter.disabled=!Object.keys(options).length;}
  function readURL() {
    const params = new URLSearchParams(location.search);
    category = Object.hasOwn(categories, params.get('category')) ? params.get('category') : 'all';
    syncSubcategories(params.get('sub'));
    search.value = (params.get('q') || '').slice(0, 160);
    sort.value = ['recommended', 'name', 'price-asc', 'price-desc'].includes(params.get('sort')) ? params.get('sort') : 'recommended';
    page = Number.parseInt(params.get('page'), 10) || 1;
    maxPrice.value=/^\d{1,12}$/.test(params.get('max')||'')?params.get('max'):''; priceType.value=['fixed','variable'].includes(params.get('type'))?params.get('type'):'all'; savedOnly.checked=params.get('saved')==='1';
  }
  function render(mode = 'replace', moveFocus = false) {
    const priceLimit=maxPrice.value===''?null:Math.max(0,Number(maxPrice.value));const result = queryCatalog(browseCatalog(services,{query:search.value,savedOnly:savedOnly.checked,priceType:priceType.value,maxPrice:priceLimit}), { category, subcategory:subFilter.value, query: search.value, sort: sort.value, page, maxPrice:priceLimit, priceType:priceType.value, savedIds:savedOnly.checked?favorites:null }); page = result.currentPage;
    const params = new URLSearchParams();
    if (category !== 'all') params.set('category', category);
    if(subFilter.value!=='all')params.set('sub',subFilter.value);
    if (search.value.trim()) params.set('q', search.value.trim());
    if (sort.value !== 'recommended') params.set('sort', sort.value);
    if (page > 1) params.set('page', page);
    if(maxPrice.value!=='') params.set('max',maxPrice.value); if(priceType.value!=='all')params.set('type',priceType.value); if(savedOnly.checked)params.set('saved','1');
    if (mode !== 'none') history[mode === 'push' ? 'pushState' : 'replaceState'](null, '', location.pathname + (params.size ? '?' + params : '') + location.hash);
    $$('[data-filter]').forEach(button => { const active = button.dataset.filter === category; button.classList.toggle('active', active); button.setAttribute('aria-pressed', String(active)); });
    $('#resultCount').textContent = result.total ? `${result.total} layanan · Menampilkan ${(page - 1) * PAGE_SIZE + 1}–${Math.min(page * PAGE_SIZE, result.total)}` : '0 layanan ditemukan';
    grid.innerHTML = result.rows.map((service, index) => serviceCard(service, index, compareMode.checked)).join(''); $('#emptyState').hidden = result.total !== 0; renderComparison();
    const pager=$('#pagination');pager.innerHTML=result.totalPages>1?`<button type="button" class="page-button page-prev" data-page="${page-1}" ${page===1?'disabled':''} aria-label="Halaman sebelumnya">‹</button><span class="page-summary">Halaman ${page} / ${result.totalPages}</span><div class="page-numbers">${compactPages(page,result.totalPages).map(n=>n===null?'<span aria-hidden="true">…</span>':`<button type="button" class="page-button ${page===n?'active':''}" data-page="${n}" ${page===n?'aria-current="page"':''} aria-label="Halaman ${n}">${n}</button>`).join('')}</div><button type="button" class="page-button page-next" data-page="${page+1}" ${page===result.totalPages?'disabled':''} aria-label="Halaman berikutnya">›</button>`:'';
    
    $('#clearSearch').hidden = !search.value; document.querySelector('.static-catalog')?.setAttribute('hidden',''); updateFavorites(); reveal();
    if (moveFocus) { $('#resultCount').focus({ preventScroll: true }); $('#catalogControls').scrollIntoView({ behavior: reducedMotion.matches || motionPaused ? 'instant' : 'smooth', block: 'start' }); }
  }
  search.addEventListener('input', () => { clearTimeout(searchTimer); searchTimer = setTimeout(() => { page = 1; render(); }, 150); });
  $('#catalogSearchForm').addEventListener('submit', event => { event.preventDefault(); clearTimeout(searchTimer); page = 1; render('push'); });
  compareMode.addEventListener('change',()=>render('none'));
  sort.addEventListener('change', () => { clearTimeout(searchTimer); page = 1; render('push'); });
  $$('[data-filter]').forEach(button => button.addEventListener('click', () => { clearTimeout(searchTimer); category = button.dataset.filter; syncSubcategories(); page = 1; render('push'); }));
  $('#clearSearch').addEventListener('click', () => { clearTimeout(searchTimer); search.value = ''; page = 1; render(); search.focus(); });
  $('#resetFilters').addEventListener('click', () => { clearTimeout(searchTimer); maxPrice.value='';priceType.value='all';savedOnly.checked=false;search.value = ''; sort.value = 'recommended'; category = 'all'; syncSubcategories(); page = 1; render('push'); search.focus(); });
  $('#pagination').addEventListener('click', event => { const button = event.target.closest('[data-page]'); if (button&&!button.disabled) { page = Number(button.dataset.page); render('push', true); } });
  window.addEventListener('popstate', () => { clearTimeout(searchTimer); readURL(); render('none'); });
  for(const control of [maxPrice,priceType,savedOnly,subFilter])control.addEventListener('change',()=>{clearTimeout(searchTimer);page=1;render('push');});
  $('#clearAdvanced').addEventListener('click',()=>{clearTimeout(searchTimer);maxPrice.value='';priceType.value='all';savedOnly.checked=false;page=1;render('push');});
  document.addEventListener('nexoraid-favorites',()=>{if(savedOnly.checked){page=1;render();}});
  readURL(); render();
}

function showToast(label) {
  const toast = $('#toast');
  if (!toast) return;
  toast.textContent = label;
  toast.classList.add('visible');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove('visible'), 4000);
}
async function copyText(text, label) {
  try {
    await navigator.clipboard.writeText(text);
    showToast(label);
  } catch {
    $('#copyFallback').value = text; $('#copyDialog').showModal(); $('#copyFallback').focus(); $('#copyFallback').select();
  }
}
$('#closeCopyDialog')?.addEventListener('click', () => $('#copyDialog').close());
const detail = $('#detailContent');
if (detail) {
  const service = services.find(item => item.id === (detail.dataset.serviceId || new URLSearchParams(location.search).get('id')));
  if (!service) {
    detail.innerHTML = '<div class="empty-state"><span class="empty-symbol">↗</span><h1>Layanan tidak ditemukan.</h1><p>Tautan mungkin tidak lengkap. Temukan layananmu di katalog.</p><a class="btn btn-primary" href="layanan.html">Buka katalog ↗</a></div>';
    document.title = 'Layanan tidak ditemukan — NEXORAID';
  } else {
    document.title = `${service.name} — NEXORAID`;
    $('meta[name="description"]').content = `${service.desc} ${service.orderable===false&&!service.download_url?'Status':'Harga'}: ${service.price}. ${service.orderable===false?'Informasi melalui NEXORAID.':'Pesan melalui website NEXORAID; bantuan melalui Discord.'}`;
    if(service.orderable===false||stockBlocked(service)){
      detail.innerHTML=`<h1>${esc(service.name)}</h1>${productImageHTML(service)}<p class="lead">${esc(service.desc)}</p><strong>${esc(service.price)}</strong>${stockLabel(service)?`<p>${esc(stockLabel(service))}. Pesanan rental belum tersedia.</p>`:''}<section class="detail-spec"><h2>Informasi</h2><dl class="spec-list">${service.details.map(([k,v])=>`<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl></section>${service.download_url?`<a class="btn btn-primary" href="${esc(service.download_url)}" target="_blank" rel="noopener noreferrer">Lihat rilis resmi ↗</a>`:''}<p><a href="layanan.html">Kembali ke katalog</a></p>`;
    } else {
    const serviceURL = new URL(serviceHref(service.id), location.href).href;
    const policy=service.policy,promo=policy?.promo;
    const options=orderPackageOptions(service,services);
    const requiresPackage=service.id==='gta-heist'||options.some(o=>o.serviceId)||baselineParents.has(service.id);
    const pricing=pricingInfo(service.price);
    const variantSelect=options.length?'<label for="orderVariant">Pilih paket katalog</label><select id="orderVariant"><option value="">'+(requiresPackage?'Pilih paket':'Konfirmasi paket melalui tiket')+'</option>'+options.map(o=>'<option value="'+esc(o.id)+'">'+esc(o.label)+' — '+money(o.amount)+'</option>').join('')+'</select>':'';
    const estimateUI=pricing.type==='fixed'||options.length?'<label for="orderQuantity">Jumlah</label><input type="number" id="orderQuantity" min="1" max="99" value="1"><p id="orderEstimate" role="status"></p>':'';
    const related = services.filter(item => item.category === service.category && item.id !== service.id).slice(0, 3);
    const suggestions = related.length ? related : services.filter(item => item.id !== service.id).slice(0, 3);
    detail.innerHTML = `<nav class="breadcrumbs" aria-label="Breadcrumb"><a href="index.html">Beranda</a><span>/</span><a href="layanan.html?category=${service.category}">${esc(categories[service.category])}</a><span>/</span><span aria-current="page">${esc(service.name)}</span></nav>
      <div class="detail-layout"><div class="detail-main"><span class="category-label">${esc(categories[service.category])}</span><h1>${esc(service.name)}</h1>${productImageHTML(service)}<p class="lead">${esc(service.desc)}</p>
      <section class="detail-spec detail-info" aria-labelledby="serviceDetailHeading"><h2 id="serviceDetailHeading">Detail layanan</h2><dl class="spec-list">${service.details.map(([key, value]) => `<div><dt>${esc(key)}</dt><dd>${esc(value)}</dd></div>`).join('')}</dl></section>${policy?`<section class="detail-spec"><h2>Garansi dan promo</h2><p>${esc(policy.warranty_days===null?'Garansi belum ditetapkan.':('Garansi '+policy.warranty_days+' hari — '+policy.warranty_terms))}</p>${promo?`<p>${esc(promo.legacy?'Diskon lama: periode belum dikonfirmasi.':('Promo '+promo.percent+'% · minimum '+promo.min_quantity+' paket · '+new Date(promo.start*1000).toLocaleString('id-ID',{timeZone:'Asia/Jakarta'})+' – '+new Date(promo.end*1000).toLocaleString('id-ID',{timeZone:'Asia/Jakarta'})+' WIB · '+promo.terms))}</p>`:''}</section>`:''}</div>
      <aside class="order-panel" id="pesan"><span class="kicker">RINGKASAN PEMESANAN</span><h2>Pesan layanan</h2><span class="muted">Harga katalog</span><strong class="order-price">${esc(service.price)}</strong>${stockLabel(service)?`<p class="muted" data-service-availability>${esc(stockLabel(service))}</p>`:''}<p>Pilih paket dan jumlah. Bayar tagihan resmi, kirim bukti, lalu lanjut melalui tiket Discord.</p>
      <div class="order-draft">${variantSelect}${estimateUI}<button type="button" class="btn btn-primary btn-block" id="buyNow">Beli sekarang</button><button type="button" class="btn btn-ghost btn-block" data-basket="${esc(service.id)}">Tambahkan ke keranjang</button><details class="purchase-help"><summary>Opsi lain &amp; bantuan</summary><button type="button" class="btn btn-ghost btn-block" data-favorite="${esc(service.id)}" aria-pressed="false">Favorit</button><a class="btn btn-ghost btn-block" href="kontak.html">Kontak &amp; tiket ↗</a><p class="muted">Jika perlu bantuan sebelum membeli, isi catatan opsional ini untuk disalin ke tiket.</p><label for="orderPlatform">Platform / perangkat (opsional)</label><input id="orderPlatform" maxlength="100" placeholder="Contoh: PC"><label for="orderRequest">Catatan bantuan (opsional)</label><textarea id="orderRequest" rows="3" maxlength="500" placeholder="Jangan masukkan kata sandi atau OTP"></textarea><button type="button" class="btn btn-ghost btn-block" id="copyOrder">Salin ringkasan (bantuan)</button><button type="button" class="text-link share-link" id="copyServiceLink">Salin tautan layanan ↗</button></details></div>
      <div class="order-note">Harga, ketersediaan, kompatibilitas, risiko dan estimasi dikonfirmasi tim melalui tiket. Gunakan layanan hanya untuk akun atau perangkat milikmu atau yang kamu berwenang kelola. <a href="kebijakan.html">Ketentuan dan privasi</a>.</div><a class="text-link" href="cara-order.html">Lihat cara pemesanan →</a></aside></div>
      <section class="related-section"><div class="section-head"><h2>${related.length ? 'Layanan terkait.' : 'Layanan lainnya.'}</h2><a class="text-link" href="layanan.html?category=${service.category}">Lihat kategori ↗</a></div><div class="service-grid">${suggestions.map((service,index)=>serviceCard(service,index,false)).join('')}</div></section>`;
    function currentOrder(){
      const selected=options.find(o=>o.id===$('#orderVariant')?.value);
      const input=$('#orderQuantity');
      const raw=Number(input?.value||1);
      const quantity=Number.isInteger(raw)?Math.max(1,Math.min(99,raw)):1;
      const actual=selected?.serviceId?services.find(s=>s.id===selected.serviceId):service;
      const amount=requiresPackage&&!selected?null:selected&&!selected.serviceId?selected.amount:effectiveCatalogUnit(actual,quantity);
      return {selected,quantity,total:mabarLineTotal(actual,quantity,amount)};
    }
    function updateEstimate(){const order=currentOrder();const add=detail.querySelector('[data-basket]');const blocked=requiresPackage&&!order.selected?.serviceId||Boolean(order.selected&&!order.selected.serviceId);if(add){add.dataset.basket=order.selected?.serviceId||service.id;add.dataset.quantity=String(order.quantity);add.disabled=blocked;}$('#buyNow').disabled=blocked;const target=$('#orderEstimate');if(!target)return;target.textContent=order.total===null?'Pilih paket yang tersedia.':'Subtotal: '+money(order.total)+' · biaya checkout Rp500';}
    $('#orderVariant')?.addEventListener('change',updateEstimate);
    $('#orderQuantity')?.addEventListener('input',updateEstimate);
    $('#orderQuantity')?.addEventListener('change',()=>{$('#orderQuantity').value=String(currentOrder().quantity);updateEstimate();});
    updateEstimate();
    $('#buyNow').addEventListener('click',()=>{const order=currentOrder();if(requiresPackage&&!order.selected?.serviceId){showToast('Pilih varian layanan terlebih dahulu.');return;}if(order.selected&&!order.selected.serviceId){showToast('Paket ini memerlukan konfirmasi tim; pilih layanan yang tersedia di katalog aktif.');return;}openMarketplaceCheckout([{id:order.selected?.serviceId||service.id,quantity:order.quantity}]);});
    $('#copyOrder').addEventListener('click', () => {const order=currentOrder();const info=(order.selected?order.selected.label+'; ':'')+$('#orderRequest').value.trim();const suffix='\nJumlah: '+order.quantity+(order.total===null?'':'\nSubtotal indikatif: '+money(order.total));copyText(orderText(service, serviceURL).replace('Game / platform / perangkat: ',()=> 'Game / platform / perangkat: '+$('#orderPlatform').value.trim()).replace('Paket / spesifikasi / request: ',()=> 'Paket / spesifikasi / request: '+info)+suffix, 'Ringkasan disalin. Tempelkan di tiket Discord.');});
    $('#copyServiceLink').addEventListener('click', () => copyText(serviceURL, 'Tautan layanan disalin.'));
    }
  }
}
$('#faqSearch')?.addEventListener('input', () => {
  const query = $('#faqSearch').value.trim().toLocaleLowerCase('id'); let count = 0;
  $$('.faq-item').forEach(row => { row.hidden = !row.textContent.toLocaleLowerCase('id').includes(query); if (!row.hidden) count++; });
  $('#faqEmpty').hidden = count !== 0; $('#faqCount').textContent = `${count} pertanyaan`;
});
reveal();

function openMarketplaceCheckout(rows,{fromBasket=false}={}){
 if(!catalogue.live){showToast('Katalog aktif belum tersedia. Muat ulang sebelum checkout.');return;}
 if(!rows.length||rows.length>5||basketHasUnavailable(rows,services)||rows.some(r=>!Number.isInteger(r.quantity)||r.quantity<1||r.quantity>99||!services.some(s=>s.id===r.id&&s.orderable!==false&&!stockBlocked(s)))){showToast('Pilih 1–5 layanan berbeda yang tersedia sebelum checkout.');return;}
 const url=new URL('https://nexoraid-v4.nexoraid.workers.dev/portal.html');
 // Only public catalog IDs and quantities cross origins; never send notes, prices or credentials.
 url.searchParams.set('view','shop');
 if(fromBasket&&marketplaceAccountOrigin(location.origin))url.searchParams.set('from','basket');
 url.hash='cart='+encodeURIComponent(JSON.stringify(rows.map(r=>({service_id:r.id,quantity:r.quantity}))));
 location.assign(url.href);
}
// Unchecked items stay in the basket. Only the chosen rows reach checkout.
const basketExcluded=new Set();
addEventListener('storage',event=>{
 if(event.key!=='nexoraid-basket'&&event.key!==null)return;
 basket=restoreStorefrontBasket();
 const ids=new Set(basket.map(row=>row.id));
 for(const id of basketExcluded)if(!ids.has(id))basketExcluded.delete(id);
 updateBasketNav();renderBasket();
});
function selectedBasket(){return basket.filter(row=>!basketExcluded.has(row.id)&&!basketHasUnavailable([row],services));}
function updateBasketSummary(){
 const summary=$('#basketSummary');if(!summary)return;
 const selected=selectedBasket(),eligible=basket.filter(row=>!basketHasUnavailable([row],services)),sums=basketTotals(selected,services),fee=selected.length?500:0;
 const hasItems=basket.length>0;summary.hidden=!hasItems;$('#basketShop').hidden=!hasItems;$('#basketHelp').hidden=!hasItems;
 document.body.classList.toggle('basket-has-items',hasItems);
 $('#basketItemCount').textContent=basket.length+' layanan';
 $('#basketSubtotal').textContent=money(sums.total);$('#basketFee').textContent=money(fee);
 $('#basketGrand').textContent=sums.needsQuote?'Menunggu penawaran':money(sums.total+fee);
 const all=$('#basketSelectAll');all.checked=eligible.length>0&&selected.length===eligible.length;all.indeterminate=selected.length>0&&selected.length<eligible.length;all.disabled=!eligible.length;
 $('#basketCopy').disabled=!selected.length;$('#basketClear').disabled=!selected.length;const checkout=$('#basketCheckout');
 checkout.disabled=!catalogue.live||!selected.length||selected.length>5;checkout.textContent='Checkout ('+selected.length+')';
 const reason=$('#basketCheckoutReason');reason.textContent=!catalogue.live?'Katalog belum terhubung. Muat ulang.':selected.length>5?'Pilih maksimal 5 layanan.':!selected.length?'Pilih layanan untuk checkout.':sums.needsQuote?'Termasuk layanan yang memerlukan penawaran.':'Siap checkout.';
}
function renderBasket(){
 const host=$('#basketItems');if(!host)return;
 host.innerHTML=basket.length?basket.map(row=>{
  const live=services.find(x=>x.id===row.id),s=live||baselineServices.find(x=>x.id===row.id)||{id:row.id,name:'Produk — belum terverifikasi',category:'',price:'Tidak tersedia'},blocked=basketHasUnavailable([row],services),id=esc(s.id),price=blocked?null:effectiveCatalogUnit(s,row.quantity);
  const image=productImageHTML(s)||'<span class="basket-image-fallback" aria-hidden="true">'+icon(s.category)+'</span>';
  return '<article class="basket-row"><label class="basket-check"><input type="checkbox" data-basket-select="'+id+'" aria-label="Pilih '+esc(s.name)+'" '+(!blocked&&!basketExcluded.has(row.id)?'checked ':'')+(blocked?'disabled':'')+'></label><a class="basket-image" href="'+esc(serviceHref(s.id))+'" aria-label="Detail '+esc(s.name)+'">'+image+'</a><div class="basket-info"><h3><a href="'+esc(serviceHref(s.id))+'">'+esc(s.name)+'</a></h3><p class="basket-category">'+esc(categories[s.category]||'Layanan digital')+'</p><strong class="basket-price">'+esc(blocked?'Tidak tersedia':price===null?s.price:money(price))+'</strong>'+(price!==null&&row.quantity>1?'<p class="basket-line-total">Subtotal '+money(mabarLineTotal(s,row.quantity,price))+'</p>':'')+(live&&stockLabel(live)?'<p class="basket-category">'+esc(stockLabel(live))+'</p>':'')+'<div class="basket-item-actions"><div class="basket-stepper" aria-label="Jumlah layanan"><button type="button" data-basket-step="-1" data-step-id="'+id+'" aria-label="Kurangi jumlah '+esc(s.name)+'" '+(row.quantity<=1?'disabled':'')+'>−</button><input type="number" min="1" max="99" value="'+row.quantity+'" data-quantity="'+id+'" aria-label="Jumlah '+esc(s.name)+'"><button type="button" data-basket-step="1" data-step-id="'+id+'" aria-label="Tambah jumlah '+esc(s.name)+'" '+(row.quantity>=99?'disabled':'')+'>+</button></div><button type="button" class="text-link basket-remove" data-remove-basket="'+id+'">Hapus</button></div></div></article>';
 }).join(''):'<div class="empty-state basket-empty"><div class="basket-empty-icon" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M2 3h3l3 12h11l3-9H6"/><circle cx="9" cy="20" r="1"/><circle cx="18" cy="20" r="1"/></svg></div><h2>Keranjang masih kosong</h2><p>Temukan layanan favoritmu dan mulai belanja.</p><a class="btn btn-primary" href="layanan.html">Mulai belanja</a></div>';
 updateBasketSummary();
}
function persistBasket(){const saved=saveStore('nexoraid-basket',basket);updateBasketNav();renderBasket();if(!saved)showToast('Perubahan keranjang hanya tersimpan pada halaman ini.');}
function setBasketQuantity(id,value,step){
 const row=basket.find(r=>r.id===id);if(!row)return;
 row.quantity=Number.isInteger(value)?Math.max(1,Math.min(99,value)):1;persistBasket();
 // Restore focus after replacing controls for keyboard and assistive technology.
 if(step){const control=$('[data-step-id="'+CSS.escape(id)+'"][data-basket-step="'+step+'"]');if(control&&!control.disabled)control.focus({preventScroll:true});else $('[data-quantity="'+CSS.escape(id)+'"]')?.focus({preventScroll:true});}
}
document.addEventListener('click',event=>{
 const fav=event.target.closest('[data-favorite]'),add=event.target.closest('[data-basket]'),rem=event.target.closest('[data-remove-basket]'),step=event.target.closest('[data-basket-step]');
 if(fav){const id=fav.dataset.favorite;if(!services.some(s=>s.id===id))return;if(!favorites.includes(id)&&favorites.length>=50){showToast('Batas 50 favorit tercapai. Hapus salah satu favorit terlebih dahulu.');return;}favorites=favorites.includes(id)?favorites.filter(x=>x!==id):preservedSelection([...favorites,id],selectionServices);const stored=saveStore('nexoraid-favorites',favorites);updateFavorites();if(!stored)showToast('Favorit hanya tersimpan pada halaman ini.');document.dispatchEvent(new Event('nexoraid-favorites'));}
 if(add)addBasket(add.dataset.basket,Number(add.dataset.quantity||1));
 if(rem){const id=rem.dataset.removeBasket;basket=basket.filter(r=>r.id!==id);basketExcluded.delete(id);persistBasket();}
 if(step){const id=step.dataset.stepId,row=basket.find(r=>r.id===id);if(row)setBasketQuantity(id,row.quantity+Number(step.dataset.basketStep),step.dataset.basketStep);}
});
$('#basketItems')?.addEventListener('change',event=>{
 const input=event.target,id=input.dataset.basketSelect;
 if(id){if(input.checked)basketExcluded.delete(id);else basketExcluded.add(id);updateBasketSummary();return;}
 if(input.dataset.quantity)setBasketQuantity(input.dataset.quantity,Number(input.value));
});
$('#basketSelectAll')?.addEventListener('change',event=>{for(const row of basket){if(basketHasUnavailable([row],services))continue;if(event.target.checked)basketExcluded.delete(row.id);else basketExcluded.add(row.id);}renderBasket();$('#basketSelectAll').focus({preventScroll:true});});
$('#basketCheckout')?.addEventListener('click',()=>openMarketplaceCheckout(selectedBasket(),{fromBasket:true}));
$('#basketClear')?.addEventListener('click',()=>{const ids=new Set(selectedBasket().map(r=>r.id));if(!ids.size||!confirm('Hapus '+ids.size+' layanan dari keranjang?'))return;basket=basket.filter(r=>!ids.has(r.id));ids.forEach(id=>basketExcluded.delete(id));persistBasket();});
$('#favoritesClear')?.addEventListener('click',()=>{favorites=[];const saved=saveStore('nexoraid-favorites',favorites);updateFavorites();document.dispatchEvent(new Event('nexoraid-favorites'));showToast(saved?'Favorit dihapus.':'Favorit dihapus dari halaman ini saja.');});
$('#basketForm')?.addEventListener('submit',event=>{event.preventDefault();const rows=selectedBasket();if(rows.length)copyText(basketText(rows,services,$('#basketNote').value),'Ringkasan pilihan disalin.');});
renderBasket();updateFavorites();
if($('#basketSummary')&&'ResizeObserver' in window)new ResizeObserver(()=>document.body.style.setProperty('--basket-bar-height',$('#basketSummary').getBoundingClientRect().height+'px')).observe($('#basketSummary'));
// Branch publishing fallback: prices and downloads work even without generated artifacts.
const priceHost = $('#priceListStatic');
if (priceHost && (!builtSite||catalogue.live)) {
  priceHost.innerHTML = '<div class="price-table-wrap"><table class="price-table"><caption>Harga katalog</caption><thead><tr><th scope="col">Layanan</th><th scope="col">Harga</th></tr></thead><tbody>'+services.map(s=>'<tr><th scope="row"><a href="'+esc(serviceHref(s.id))+'">'+esc(s.name)+'</a></th><td>'+esc(s.price)+'</td></tr>').join('')+'</tbody></table></div>';
}
const priceDownload = $('#priceDownload');
if (priceDownload && (!builtSite||catalogue.live)) {
  priceDownload.href = URL.createObjectURL(new Blob([priceCSV(services)],{type:'text/csv;charset=utf-8'}));
  priceDownload.download = 'pricelist.csv';
}


const promotionHost=$('#livePromotions');
if(promotionHost){
 const dateFmt=new Intl.DateTimeFormat('id-ID',{dateStyle:'medium',timeStyle:'short',timeZone:'Asia/Jakarta'});
 const renderPromotions=()=>{const rows=activePromotions(services,catalogue.live);promotionHost.innerHTML=rows.length?'<ul>'+rows.map(s=>{const p=s.policy.promo;return '<li><a href="'+esc(serviceHref(s.id))+'">'+esc(s.name)+'</a> — diskon '+p.percent+'%, minimum '+p.min_quantity+' paket. '+esc(dateFmt.format(new Date(p.start*1000)))+' – '+esc(dateFmt.format(new Date(p.end*1000)))+' WIB. '+esc(p.terms)+'</li>';}).join('')+'</ul>':'<p>'+(catalogue.live?'Tidak ada promo aktif yang terverifikasi saat ini.':'Katalog aktif tidak tersedia; promo tidak dapat dikonfirmasi.')+'</p>';};
 renderPromotions();window.addEventListener('focus',renderPromotions);setInterval(()=>{if(!document.hidden)renderPromotions();},30000);
}
