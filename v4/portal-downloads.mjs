// Lazy-loaded Portal Download Center RBAC module (<= 16 KB budget).
// Enforces Owner/Superadmin full governance, Management monitoring/report triage, and Partner/Customer authorized access.

export async function renderDownloads({ host, user, api, pn, sn, hn, smn, an, button, fields, status, wib, isSuperadmin }) {
  host.replaceChildren(pn('Memuat modul Download Center...'));
  const isOwner = user.role === 'owner' || isSuperadmin;
  const isStaff = isOwner || user.role === 'management';
  const roleName = isSuperadmin ? 'Superadmin' : user.role;

  const reload = () => renderDownloads({ host, user, api, pn, sn, hn, smn, an, button, fields, status, wib, isSuperadmin });

  try {
    const [catData, histData, adminData] = await Promise.all([
      api('downloads/catalog?limit=50'),
      api('downloads/history').catch(() => ({ history: [] })),
      isStaff ? api('downloads/admin/overview').catch(() => null) : Promise.resolve(null),
    ]);

    host.replaceChildren();
    const intro = an();
    intro.append(
      sn(`Download Center · Peran aktif: ${roleName}`),
      pn(isOwner
        ? 'Kontrol penuh: kelola katalog, persetujuan izin distribusi, publikasi rilis, SHA-256 & malware scan, mirror, permission, pengumuman, dan audit log.'
        : isStaff
          ? 'Mode Manajemen: pantau statistik unduhan, kesehatan mirror, dan tindak lanjuti laporan link bermasalah (publikasi & izin distribusi tetap eksklusif Owner).'
          : 'Akses unduhan resmi sesuai peran/entitlement akun Anda, riwayat unduhan, dan pelaporan tautan bermasalah.')
    );
    const pubLink = document.createElement('a');
    pubLink.href = '/downloads.html';
    pubLink.className = 'primary';
    pubLink.textContent = 'Buka Halaman Publik Download Center ↗';
    intro.append(pubLink);

    if (user.role === 'seller') {
      button(intro, 'Salin Tautan Download Center untuk Pelanggan', async () => {
        const shareUrl = `${location.origin}/downloads.html`;
        await navigator.clipboard.writeText(shareUrl).catch(() => {});
        status('Tautan Download Center disalin: ' + shareUrl);
      });
    }
    host.append(intro);

    // Owner / Superadmin governance tools
    if (isOwner && adminData) {
      const gov = an();
      gov.append(
        hn('Tata Kelola Owner / Superadmin'),
        pn(`Total produk D1: ${adminData.products?.length || 0} · Mirror: ${adminData.mirrors?.length || 0} · Laporan: ${adminData.reports?.length || 0} · Total otorisasi: ${adminData.stats?.total_authorizations || 0} · R2: ${adminData.r2_configured ? 'Aktif' : 'Belum terpasang (hemat biaya)'}`)
      );
      button(gov, 'Bootstrap Katalog Baseline ke D1 (Idempotent)', async () => {
        const res = await api('downloads/admin/bootstrap', {});
        status(`Bootstrap selesai (${res.inserted} baris baru ditambahkan).`);
        await reload();
      });

      const addProd = document.createElement('details');
      addProd.append(Object.assign(document.createElement('summary'), { textContent: 'Buat / Ubah Produk Download' }));
      fields(addProd, 'Simpan Produk', [
        { key: 'category_slug', label: 'Kategori', options: [['launchers', 'Launchers & Utilities'], ['gta-vi-pc-port', 'GTA VI PC Port'], ['patches-mods', 'Patches, Hotfixes & Mods']] },
        { key: 'slug', label: 'Slug (huruf kecil & tanda hubung)', required: true },
        { key: 'name', label: 'Nama Produk', required: true },
        { key: 'product_type', label: 'Jenis', options: [['launcher', 'Launcher'], ['game_files', 'Game Files'], ['patch', 'Patch'], ['mod', 'Mod'], ['software', 'Software'], ['utility', 'Utility']] },
        { key: 'label', label: 'Label', options: [['official', 'Official'], ['unofficial', 'Unofficial'], ['experimental', 'Experimental'], ['stable', 'Stable'], ['beta', 'Beta']] },
        { key: 'status', label: 'Status', options: [['quarantined', 'Quarantined'], ['draft', 'Draft'], ['coming_soon', 'Coming Soon'], ['published', 'Published (wajib izin disetujui)'], ['maintenance', 'Maintenance'], ['unavailable', 'Unavailable'], ['archived', 'Archived']] },
        { key: 'visibility', label: 'Visibilitas', options: [['public', 'Publik'], ['member', 'Member'], ['customer', 'Customer'], ['worker', 'Penjoki'], ['seller', 'Seller'], ['management', 'Management'], ['owner', 'Owner']] },
        { key: 'distribution_approved', label: 'Izin Distribusi Owner', options: [['0', 'Belum disetujui (Aman / Karantina)'], ['1', 'Disetujui Owner (Verified)']] },
        { key: 'short_desc', label: 'Ringkasan' },
        { key: 'disclaimer', label: 'Disclaimer' },
      ], async b => {
        await api('downloads/admin/products', { ...b, distribution_approved: b.distribution_approved === '1' });
        status('Produk download disimpan.');
        await reload();
      });
      gov.append(addProd);

      const addAnn = document.createElement('details');
      addAnn.append(Object.assign(document.createElement('summary'), { textContent: 'Buat Pengumuman Download Center (Sinkron Discord)' }));
      fields(addAnn, 'Terbitkan Pengumuman', [
        { key: 'kind', label: 'Jenis', options: [['update', 'Update'], ['release', 'Release'], ['maintenance', 'Maintenance'], ['security', 'Security']] },
        { key: 'title', label: 'Judul Pengumuman', required: true },
        { key: 'body', label: 'Isi Pengumuman' },
      ], async b => {
        await api('downloads/admin/announcements', b);
        status('Pengumuman tersimpan dan masuk antrean Discord HYPEBOTX.');
        await reload();
      });
      gov.append(addAnn);
      host.append(gov);
    }

    // Staff (Owner + Management) monitoring: mirrors & broken link reports
    if (isStaff && adminData) {
      const repSec = an();
      repSec.append(hn(`Laporan Link Bermasalah (${(adminData.reports || []).filter(r => r.status === 'open').length} terbuka)`));
      if (!adminData.reports?.length) {
        repSec.append(pn('Belum ada laporan link bermasalah.'));
      } else {
        for (const rep of adminData.reports.slice(0, 15)) {
          const item = an();
          item.append(
            sn(`${rep.product_name} · ${rep.reason} [${rep.status}]`),
            pn(rep.details || 'Tanpa keterangan tambahan.'),
            smn(`Pelapor: ${rep.reporter_role} (${rep.reporter_id}) · ${wib(rep.created_at * 1000)}`)
          );
          if (rep.status !== 'resolved') {
            button(item, 'Tandai Selesai', async () => {
              await api(`downloads/admin/reports/${rep.id}`, { status: 'resolved', resolution_note: 'Diverifikasi dan diselesaikan via Portal.' });
              status('Laporan ditandai selesai.');
              await reload();
            });
          }
          repSec.append(item);
        }
      }
      host.append(repSec);

      const mirSec = an();
      mirSec.append(hn(`Monitoring Mirror (${adminData.mirrors?.length || 0})`));
      if (!adminData.mirrors?.length) {
        mirSec.append(pn('Belum ada mirror tersimpan di D1.'));
      } else {
        for (const m of adminData.mirrors.slice(0, 15)) {
          const row = an();
          row.append(
            sn(`${m.product_name} / ${m.file_name} — ${m.label}`),
            pn(`Provider: ${m.provider} · Status: ${m.status} · Health: ${m.last_health_status || 'unknown'} · Range: ${m.supports_range ? 'Ya' : 'Tidak'}`)
          );
          button(row, 'Cek Kesehatan Mirror', async () => {
            const res = await api(`downloads/admin/mirrors/${m.id}/check`, {});
            status(`Mirror ${m.label}: ${res.status} (${res.latency_ms}ms)`);
            await reload();
          });
          mirSec.append(row);
        }
      }
      host.append(mirSec);

      if (isOwner && adminData.audits?.length) {
        const audSec = an();
        audSec.append(hn('Log Audit Download Center (Terbaru)'));
        for (const a of adminData.audits.slice(0, 10)) {
          audSec.append(smn(`${wib(a.created_at * 1000)} · ${a.actor_role} · ${a.action} · ${a.target_type}:${a.target_id}`));
        }
        host.append(audSec);
      }
    }

    // Catalog list for all roles
    const listSec = an();
    listSec.append(hn(`Katalog Unduhan (${(catData.items || []).length})`));
    for (const item of catData.items || []) {
      const card = an();
      card.append(
        sn(`${item.name} [${item.status}]`),
        pn(`${item.label} · ${item.visibility} · ${item.can_download ? 'Akses Diizinkan' : item.access_reason}`)
      );
      const link = document.createElement('a');
      link.href = '/download-detail.html?slug=' + encodeURIComponent(item.slug);
      link.textContent = 'Buka Detail & Unduhan ↗';
      card.append(link);
      listSec.append(card);
    }
    host.append(listSec);

    // Personal download history
    const histSec = an();
    histSec.append(hn(`Riwayat Unduhan Saya (${(histData.history || []).length})`));
    if (!histData.history?.length) {
      histSec.append(pn('Belum ada riwayat unduhan pada akun ini.'));
    } else {
      for (const h of histData.history.slice(0, 15)) {
        histSec.append(smn(`${wib(h.created_at * 1000)} · ${h.product_name} v${h.version} · ${h.file_name} (${h.event_type})`));
      }
    }
    host.append(histSec);
  } catch (e) {
    host.replaceChildren(pn('Gagal memuat Download Center: ' + e.message, 'action-error'));
    button(host, 'Coba lagi', reload);
  }
}
