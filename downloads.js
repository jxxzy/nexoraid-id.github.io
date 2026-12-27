// NEXORAID Download Center frontend module (XSS-safe DOM rendering, WebCrypto SHA-256 verifier, signed URL authorization)
const WORKER_ORIGIN = 'https://nexoraid-v4.nexoraid.workers.dev';
const isWorkerOrigin = location.origin === WORKER_ORIGIN || location.hostname === '127.0.0.1' || location.hostname === 'localhost';
const API_BASE = isWorkerOrigin ? '' : WORKER_ORIGIN;

const $ = id => document.getElementById(id);
const el = (tag, cls, text) => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
};

const STATUS_LABELS = {
  published: 'Tersedia',
  coming_soon: 'Coming Soon',
  maintenance: 'Maintenance',
  unavailable: 'Tidak Tersedia',
  quarantined: 'Quarantined',
  draft: 'Draft',
  archived: 'Diarsipkan',
};
const LABEL_TEXT = {
  official: 'Official',
  unofficial: 'Unofficial',
  experimental: 'Unofficial / Experimental',
  stable: 'Stable',
  beta: 'Beta',
};
const VISIBILITY_TEXT = {
  public: 'Publik (Non-member OK)',
  member: 'Member Discord',
  customer: 'Pelanggan Terverifikasi',
  worker: 'Penjoki',
  seller: 'Mitra Seller',
  management: 'Manajemen',
  owner: 'Khusus Owner',
};
const PROVIDER_TEXT = {
  r2: 'Cloudflare R2 (Direct CDN)',
  gdrive: 'Google Drive',
  external_cdn: 'External CDN Mirror',
  direct_https: 'Direct HTTPS Mirror',
  github_release: 'GitHub Releases',
};

function showToast(msg) {
  const t = $('toast');
  if (!t) return;
  t.textContent = msg;
  t.classList.add('visible');
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => t.classList.remove('visible'), 3600);
}

async function apiGet(path) {
  const res = await fetch(API_BASE + path, { credentials: isWorkerOrigin ? 'include' : 'omit', headers: { accept: 'application/json' } });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const e = new Error(data.error || `Permintaan gagal (${res.status})`);
    e.status = res.status;
    throw e;
  }
  return data;
}

async function apiPost(path, body) {
  const res = await fetch(API_BASE + path, {
    method: 'POST',
    credentials: isWorkerOrigin ? 'include' : 'omit',
    headers: { 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const e = new Error(data.error || `Permintaan gagal (${res.status})`);
    e.status = res.status;
    throw e;
  }
  return data;
}

function badge(text, variant = '') {
  return el('span', 'dl-badge' + (variant ? ' dl-badge--' + variant : ''), text);
}

function formatDate(ts) {
  if (!ts) return '—';
  return new Date(ts * 1000).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta', dateStyle: 'medium', timeStyle: 'short' }) + ' WIB';
}

function formatBytes(bytes, fallback) {
  if (fallback) return fallback;
  if (!Number.isFinite(bytes) || bytes <= 0) return 'Belum terverifikasi';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let n = bytes, i = 0;
  while (n >= 1024 && i < units.length - 1) { n /= 1024; i++; }
  return `${n.toFixed(i === 0 ? 0 : 2)} ${units[i]}`;
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    showToast('Disalin ke clipboard.');
  } catch {
    const dlg = $('copyDialog'), fb = $('copyFallback');
    if (dlg && fb) { fb.value = text; dlg.showModal(); }
  }
}

async function initCatalogPage() {
  const state = {
    q: '', category: new URLSearchParams(location.search).get('category') || '',
    type: '', label: '', status: '', sort: 'sort', page: 1,
  };
  const grid = $('dlGrid'), empty = $('dlEmptyState'), errBox = $('dlErrorState'), count = $('dlResultCount');
  const pills = $('dlCategoryPills'), pag = $('dlPagination'), strip = $('dlStatusStrip'), maintBanner = $('dlMaintenanceBanner');

  async function loadStatus() {
    try {
      const s = await apiGet('/api/downloads/status');
      if (s.download_center_maintenance) {
        maintBanner.hidden = false;
        maintBanner.textContent = 'Download Center sedang dalam mode pemeliharaan terjadwal. Beberapa unduhan mungkin ditunda sementara.';
      }
      strip.replaceChildren();
      const pubCount = s.products_by_status?.published || 0;
      const quarCount = s.products_by_status?.quarantined || 0;
      const soonCount = s.products_by_status?.coming_soon || 0;
      const activeMirrors = s.mirrors_by_status?.active || 0;
      for (const [k, v] of [
        ['Rilis Terverifikasi', String(pubCount)],
        ['Karantina / Menunggu Scan', String(quarCount)],
        ['Coming Soon', String(soonCount)],
        ['Mirror Aktif', `${activeMirrors} · R2 ${s.r2_configured ? 'Siap' : 'Standby'}`],
      ]) {
        const box = el('div', 'dl-stat-box');
        box.append(el('small', '', k), el('strong', '', v));
        strip.append(box);
      }
      if (Array.isArray(s.announcements) && s.announcements.length) {
        const sec = $('dlAnnouncementsSection'), list = $('dlAnnouncementsList');
        sec.hidden = false;
        list.replaceChildren();
        for (const a of s.announcements.slice(0, 5)) {
          const item = el('div', 'dl-alert dl-alert--info');
          const t = el('strong', '', a.title);
          const b = el('p', '', a.body || '');
          const m = el('small', '', formatDate(a.created_at));
          item.append(t, b, m);
          list.append(item);
        }
      }
    } catch {
      strip.replaceChildren();
    }
  }

  async function loadHistory() {
    if (!isWorkerOrigin) return;
    try {
      const data = await apiGet('/api/downloads/history');
      const sec = $('dlHistorySection'), body = $('dlHistoryBody');
      if (!Array.isArray(data.history)) return;
      sec.hidden = false;
      if (!data.history.length) {
        body.replaceChildren(el('p', '', 'Belum ada riwayat unduhan pada akun ini.'));
        return;
      }
      const table = el('table', 'dl-history-table');
      const thead = document.createElement('thead');
      const tr = document.createElement('tr');
      for (const h of ['Produk', 'Versi', 'File', 'Mirror', 'Waktu']) tr.append(el('th', '', h));
      thead.append(tr);
      const tbody = document.createElement('tbody');
      for (const row of data.history.slice(0, 20)) {
        const r = document.createElement('tr');
        const link = el('a', '', row.product_name);
        link.href = 'download-detail.html?slug=' + encodeURIComponent(row.product_slug);
        const td0 = document.createElement('td'); td0.append(link);
        r.append(td0, el('td', '', row.version || '—'), el('td', '', row.file_name || '—'), el('td', '', row.mirror_label || row.provider || '—'), el('td', '', formatDate(row.created_at)));
        tbody.append(r);
      }
      table.append(thead, tbody);
      body.replaceChildren(table);
    } catch { /* Not signed in */ }
  }

  async function loadCatalog() {
    grid.setAttribute('aria-busy', 'true');
    errBox.hidden = true;
    empty.hidden = true;
    const qs = new URLSearchParams();
    if (state.q) qs.set('q', state.q);
    if (state.category) qs.set('category', state.category);
    if (state.type) qs.set('type', state.type);
    if (state.label) qs.set('label', state.label);
    if (state.status) qs.set('status', state.status);
    if (state.sort) qs.set('sort', state.sort);
    qs.set('page', String(state.page));
    qs.set('limit', '12');

    try {
      const data = await apiGet('/api/downloads/catalog?' + qs);
      grid.setAttribute('aria-busy', 'false');
      if (data.maintenance) {
        maintBanner.hidden = false;
        maintBanner.textContent = 'Download Center sedang dalam pemeliharaan.';
      }
      // Render category pills once or update active state
      pills.replaceChildren();
      const allBtn = el('button', 'filter' + (!state.category ? ' active' : ''), 'Semua Kategori');
      allBtn.type = 'button'; allBtn.setAttribute('aria-pressed', String(!state.category));
      allBtn.onclick = () => { state.category = ''; state.page = 1; loadCatalog(); };
      pills.append(allBtn);
      for (const cat of data.categories || []) {
        const active = state.category === cat.slug;
        const btn = el('button', 'filter' + (active ? ' active' : ''), cat.name);
        btn.type = 'button'; btn.setAttribute('aria-pressed', String(active));
        btn.onclick = () => { state.category = cat.slug; state.page = 1; loadCatalog(); };
        pills.append(btn);
      }

      const items = data.items || [];
      count.textContent = `Menampilkan ${items.length} dari ${data.pagination?.total || items.length} paket unduhan.`;
      grid.replaceChildren();
      if (!items.length) {
        empty.hidden = false;
      } else {
        for (const item of items) {
          const card = el('article', 'dl-card');
          const top = document.createElement('div');
          const meta = el('div', 'dl-card-meta');
          meta.append(
            badge(STATUS_LABELS[item.status] || item.status, item.status),
            badge(LABEL_TEXT[item.label] || item.label, item.label),
            badge(item.category_name || item.category_slug)
          );
          const h2 = el('h2');
          const a = el('a', '', item.name);
          a.href = 'download-detail.html?slug=' + encodeURIComponent(item.slug);
          h2.append(a);
          const desc = el('p', '', item.short_desc || '');
          top.append(meta, h2, desc);
          if (item.disclaimer) {
            const note = el('div', 'dl-alert', item.disclaimer);
            note.style.margin = '0.7rem 0 0'; note.style.padding = '0.55rem 0.7rem'; note.style.fontSize = '0.8rem';
            top.append(note);
          }
          const foot = el('div', 'dl-card-footer');
          const info = el('small', '', [
            item.latest_version ? `v${item.latest_version}` : 'Belum rilis',
            VISIBILITY_TEXT[item.visibility] || item.visibility,
          ].join(' · '));
          const cta = el('a', 'btn ' + (item.can_download ? 'btn-primary' : 'btn-ghost'), item.can_download ? 'Buka & Unduh →' : 'Lihat Detail →');
          cta.href = 'download-detail.html?slug=' + encodeURIComponent(item.slug);
          foot.append(info, cta);
          card.append(top, foot);
          grid.append(card);
        }
      }

      pag.replaceChildren();
      const pages = data.pagination?.pages || 1;
      if (pages > 1) {
        for (let i = 1; i <= pages; i++) {
          const pb = el('button', 'filter' + (i === state.page ? ' active' : ''), String(i));
          pb.type = 'button'; pb.setAttribute('aria-current', i === state.page ? 'page' : 'false');
          pb.onclick = () => { state.page = i; loadCatalog(); scrollTo({ top: 0, behavior: 'smooth' }); };
          pag.append(pb);
        }
      }
    } catch (e) {
      grid.setAttribute('aria-busy', 'false');
      grid.replaceChildren();
      errBox.hidden = false;
      errBox.replaceChildren(el('p', '', 'Gagal memuat katalog Download Center: ' + e.message));
      const retry = el('button', 'btn btn-primary', 'Coba lagi');
      retry.type = 'button'; retry.onclick = loadCatalog;
      errBox.append(retry);
    }
  }

  let searchTimer;
  $('dlSearch')?.addEventListener('input', e => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => { state.q = e.target.value.trim(); state.page = 1; loadCatalog(); }, 220);
  });
  $('dlFilterForm')?.addEventListener('submit', e => { e.preventDefault(); state.q = $('dlSearch').value.trim(); state.page = 1; loadCatalog(); });
  for (const [id, key] of [['dlType', 'type'], ['dlLabel', 'label'], ['dlStatus', 'status'], ['dlSort', 'sort']]) {
    $(id)?.addEventListener('change', e => { state[key] = e.target.value; state.page = 1; loadCatalog(); });
  }
  $('dlResetFilters')?.addEventListener('click', () => {
    state.q = ''; state.category = ''; state.type = ''; state.label = ''; state.status = ''; state.sort = 'sort'; state.page = 1;
    $('dlSearch').value = ''; $('dlType').value = ''; $('dlLabel').value = ''; $('dlStatus').value = ''; $('dlSort').value = 'sort';
    loadCatalog();
  });

  await Promise.all([loadStatus(), loadCatalog(), loadHistory()]);
}

async function initDetailPage() {
  const slug = new URLSearchParams(location.search).get('slug') || '';
  const skel = $('dlDetailSkeleton'), errBox = $('dlDetailError'), content = $('dlDetailContent');
  if (!slug || !/^[a-z0-9-]{2,80}$/.test(slug)) {
    skel.hidden = true;
    errBox.hidden = false;
    errBox.textContent = 'Slug produk tidak valid. Pilih produk dari halaman Download Center.';
    return;
  }

  let productData = null;
  let activeRelease = null;

  function renderRelease(rel) {
    activeRelease = rel;
    const filesHost = $('dlFilesContainer');
    filesHost.replaceChildren();
    $('dlChangelog').textContent = rel?.changelog || 'Belum ada catatan perubahan (changelog).';
    $('dlReleaseSummary').textContent = rel
      ? `Versi ${rel.version}${rel.build_number ? ' (Build ' + rel.build_number + ')' : ''} · Rilis ${rel.release_date || '—'} · Status ${STATUS_LABELS[rel.status] || rel.status}`
      : 'Belum ada rilis file untuk produk ini.';

    if (!rel || !rel.files?.length) {
      filesHost.append(el('div', 'dl-alert dl-alert--info', 'Belum ada berkas unduhan yang tersedia pada rilis ini.'));
      return;
    }

    for (const f of rel.files) {
      const card = el('article', 'dl-file-card');
      const head = el('div', 'dl-file-head');
      const left = document.createElement('div');
      left.append(el('h3', '', f.file_name), el('small', '', `${f.file_role.toUpperCase()} · Part ${f.part_number}/${f.total_parts} · ${formatBytes(f.file_size_bytes, f.file_size_display)}`));
      const badges = el('div', 'dl-card-meta');
      badges.append(
        badge('Scan: ' + f.malware_scan_status, f.malware_scan_status),
        badge(f.distribution_verified ? 'Izin Distribusi Terverifikasi' : 'Izin Distribusi Belum Disetujui', f.distribution_verified ? 'clean' : 'quarantined')
      );
      head.append(left, badges);
      card.append(head);

      const hashBox = el('div', 'dl-hash-box');
      hashBox.append(el('strong', '', 'SHA-256:'), el('code', '', f.sha256 || 'Belum tersedia (file masih dikarantina / belum dipindai)'));
      if (f.sha256) {
        const copyBtn = el('button', 'btn btn-ghost', 'Salin SHA-256');
        copyBtn.type = 'button'; copyBtn.onclick = () => copyText(f.sha256);
        const useBtn = el('button', 'btn btn-ghost', 'Gunakan di Verifier');
        useBtn.type = 'button'; useBtn.onclick = () => { $('dlVerifyExpected').value = f.sha256; $('dlVerifyFileInput').focus(); showToast('SHA-256 dimuat ke verifier lokal.'); };
        hashBox.append(copyBtn, useBtn);
      }
      card.append(hashBox);

      if (f.malware_scan_note) card.append(el('p', '', 'Catatan keamanan: ' + f.malware_scan_note));

      const mirrorsWrap = el('div', 'dl-mirrors');
      if (!f.mirrors?.length) {
        mirrorsWrap.append(el('p', '', 'Belum ada mirror terdaftar untuk file ini.'));
      } else {
        for (const mir of f.mirrors) {
          const row = el('div', 'dl-mirror-row');
          const mInfo = document.createElement('div');
          const mBadges = el('div', 'dl-card-meta');
          mBadges.append(
            badge(mir.status, mir.status),
            badge(PROVIDER_TEXT[mir.provider] || mir.provider),
            badge(mir.supports_range ? 'HTTP Range / Resume OK' : 'Tanpa Range Resume', mir.supports_range ? 'active' : 'pending')
          );
          mInfo.append(el('strong', '', mir.label), mBadges);
          const action = el('button', 'btn ' + (f.downloadable && mir.status === 'active' ? 'btn-primary' : 'btn-ghost'),
            f.downloadable && mir.status === 'active' ? 'Unduh via Mirror ini' : 'Terkunci / Tidak Aktif');
          action.type = 'button';
          action.disabled = !(f.downloadable && mir.status === 'active');
          action.onclick = async () => {
            action.disabled = true;
            const prevText = action.textContent;
            action.textContent = 'Membuat tautan bertanda tangan...';
            try {
              const auth = await apiPost('/api/downloads/authorize', {
                file_id: f.id,
                mirror_id: mir.id,
                idempotency_key: crypto.randomUUID(),
              });
              showToast(auth.failover_used ? 'Mirror utama sibuk — dialihkan otomatis ke mirror cadangan.' : 'Tautan bertanda tangan siap (berlaku 15 menit).');
              location.href = auth.download_url;
            } catch (e) {
              showToast(e.message);
            } finally {
              action.disabled = false;
              action.textContent = prevText;
            }
          };
          row.append(mInfo, action);
          mirrorsWrap.append(row);
        }
      }
      card.append(mirrorsWrap);
      filesHost.append(card);
    }
  }

  try {
    productData = await apiGet('/api/downloads/products/' + encodeURIComponent(slug));
    const p = productData.product;
    document.title = `${p.name} — NEXORAID Download Center`;
    $('dlCrumbName').textContent = p.name;

    const hero = $('dlHeroBanner');
    hero.replaceChildren();
    const head = el('div', 'dl-banner-head');
    const copy = document.createElement('div');
    copy.append(el('span', 'kicker', p.category_name || 'DOWNLOAD CENTER'), el('h1', '', p.name), el('p', 'lead', p.description || p.short_desc || ''));
    const meta = el('div', 'dl-banner-meta');
    meta.append(
      badge(STATUS_LABELS[p.status] || p.status, p.status),
      badge(LABEL_TEXT[p.label] || p.label, p.label),
      badge(VISIBILITY_TEXT[p.visibility] || p.visibility),
      badge(`${p.download_count || 0} unduhan`)
    );
    copy.append(meta);
    head.append(copy);
    hero.append(head);

    if (p.disclaimer) {
      const box = $('dlDisclaimerBox');
      box.hidden = false;
      box.textContent = p.disclaimer;
    }
    if (!p.can_download) {
      const box = $('dlAccessNotice');
      box.hidden = false;
      box.replaceChildren(el('strong', '', 'Status akses unduhan: '), document.createTextNode(p.access_reason || 'Unduhan saat ini belum dibuka.'));
      if (p.access_reason?.includes('login')) {
        const loginLink = el('a', 'btn btn-primary', 'Masuk dengan Discord →');
        loginLink.href = WORKER_ORIGIN + '/portal.html?view=downloads';
        loginLink.style.marginLeft = '0.75rem';
        box.append(loginLink);
      }
    }
    if (p.download_manager_note) {
      const mn = $('dlManagerNote');
      mn.hidden = false;
      mn.textContent = 'Rekomendasi Download Manager: ' + p.download_manager_note;
    }

    $('dlInstallGuide').textContent = p.installation_guide || 'Panduan instalasi belum tersedia.';
    $('dlMinReq').textContent = p.min_requirements || 'Belum terverifikasi.';
    $('dlRecReq').textContent = p.rec_requirements || 'Belum terverifikasi.';
    $('dlCompat').textContent = p.compatibility_info || 'Belum terverifikasi.';
    $('dlKnownIssues').textContent = p.known_issues || 'Tidak ada catatan isu saat ini.';
    $('dlTrouble').textContent = p.troubleshooting || 'Hubungi tim NEXORAID melalui tiket Discord jika mengalami kendala.';

    const releases = productData.releases || [];
    const sel = $('dlReleaseSelect');
    if (releases.length > 1) {
      sel.hidden = false;
      sel.replaceChildren();
      for (const rel of releases) {
        const opt = el('option', '', `${rel.version} (${STATUS_LABELS[rel.status] || rel.status})`);
        opt.value = rel.id;
        sel.append(opt);
      }
      sel.onchange = () => renderRelease(releases.find(r => r.id === sel.value) || releases[0]);
    }
    renderRelease(releases[0] || null);

    skel.hidden = true;
    content.hidden = false;
  } catch (e) {
    skel.hidden = true;
    errBox.hidden = false;
    errBox.textContent = 'Gagal memuat detail produk: ' + e.message;
  }

  // Client-side WebCrypto SHA-256 verifier
  async function runLocalVerify() {
    const file = $('dlVerifyFileInput')?.files?.[0];
    const out = $('dlVerifyResult');
    if (!file || !out) return;
    out.textContent = `Menghitung SHA-256 lokal untuk ${file.name} (${formatBytes(file.size)})...`;
    try {
      const buf = await file.arrayBuffer();
      const digest = await crypto.subtle.digest('SHA-256', buf);
      const hex = Array.from(new Uint8Array(digest)).map(b => b.toString(16).padStart(2, '0')).join('');
      const expected = ($('dlVerifyExpected')?.value || '').trim().toLowerCase();
      if (expected && /^[a-f0-9]{64}$/.test(expected)) {
        out.textContent = hex === expected
          ? `COCOK (VALID): SHA-256 lokal sama persis dengan checksum resmi (${hex}).`
          : `TIDAK COCOK (WASPADA): SHA-256 lokal ${hex} berbeda dari referensi ${expected}! Jangan jalankan file ini.`;
      } else {
        out.textContent = `SHA-256 lokal: ${hex}`;
      }
    } catch (e) {
      out.textContent = 'Gagal menghitung SHA-256 lokal: ' + e.message;
    }
  }
  $('dlVerifyFileInput')?.addEventListener('change', runLocalVerify);
  $('dlVerifyExpected')?.addEventListener('input', () => { if ($('dlVerifyFileInput')?.files?.length) runLocalVerify(); });

  // Broken link report modal
  const dlg = $('dlReportDialog');
  $('dlReportBtn')?.addEventListener('click', () => {
    $('dlReportStatus').textContent = '';
    dlg?.showModal();
  });
  $('dlReportCancel')?.addEventListener('click', () => dlg?.close());
  $('dlReportForm')?.addEventListener('submit', async e => {
    e.preventDefault();
    const st = $('dlReportStatus'), submit = $('dlReportSubmit');
    submit.disabled = true;
    st.textContent = 'Mengirim laporan...';
    try {
      await apiPost('/api/downloads/reports', {
        product_id: productData?.product?.id,
        product_slug: productData?.product?.slug,
        release_id: activeRelease?.id || null,
        reason: $('dlReportReason').value,
        details: $('dlReportDetails').value.trim(),
      });
      st.textContent = 'Laporan berhasil dikirim ke tim Management & Owner.';
      showToast('Laporan link bermasalah terkirim.');
      setTimeout(() => dlg?.close(), 900);
    } catch (err) {
      st.textContent = err.status === 401
        ? 'Silakan login melalui Portal Discord terlebih dahulu untuk mengirim laporan.'
        : err.message;
    } finally {
      submit.disabled = false;
    }
  });
}

if (document.body.dataset.dlPage === 'catalog') initCatalogPage();
else if (document.body.dataset.dlPage === 'detail') initDetailPage();
