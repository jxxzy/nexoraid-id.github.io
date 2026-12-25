-- Schema 38: NEXORAID & HYPEBOTX Download Center
-- Preserves all schema 001..037 tables, triggers, financial invariants, and investor hold.
-- Quarantines unverified/unapproved files by default; never publishes without Owner distribution approval & clean security scan.

CREATE TABLE download_categories (
  id TEXT PRIMARY KEY CHECK(length(id) BETWEEN 3 AND 64),
  slug TEXT NOT NULL UNIQUE CHECK(length(slug) BETWEEN 2 AND 64 AND slug GLOB '[a-z0-9-]*'),
  name TEXT NOT NULL CHECK(length(trim(name)) BETWEEN 2 AND 120),
  description TEXT NOT NULL DEFAULT '',
  badge TEXT NOT NULL DEFAULT '',
  sort_order INTEGER NOT NULL DEFAULT 100,
  is_active INTEGER NOT NULL DEFAULT 1 CHECK(is_active IN (0, 1)),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  deleted_at INTEGER
);

CREATE TABLE download_products (
  id TEXT PRIMARY KEY CHECK(length(id) BETWEEN 3 AND 64),
  category_id TEXT NOT NULL REFERENCES download_categories(id),
  slug TEXT NOT NULL UNIQUE CHECK(length(slug) BETWEEN 2 AND 80 AND slug GLOB '[a-z0-9-]*'),
  name TEXT NOT NULL CHECK(length(trim(name)) BETWEEN 2 AND 140),
  short_desc TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  product_type TEXT NOT NULL CHECK(product_type IN ('launcher', 'game_files', 'patch', 'mod', 'software', 'utility')),
  label TEXT NOT NULL CHECK(label IN ('official', 'unofficial', 'experimental', 'stable', 'beta')),
  status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('published', 'coming_soon', 'maintenance', 'unavailable', 'quarantined', 'draft', 'archived')),
  visibility TEXT NOT NULL DEFAULT 'member' CHECK(visibility IN ('public', 'member', 'customer', 'worker', 'seller', 'management', 'owner')),
  disclaimer TEXT NOT NULL DEFAULT '',
  hero_banner_url TEXT NOT NULL DEFAULT '',
  installation_guide TEXT NOT NULL DEFAULT '',
  min_requirements TEXT NOT NULL DEFAULT '',
  rec_requirements TEXT NOT NULL DEFAULT '',
  compatibility_info TEXT NOT NULL DEFAULT '',
  known_issues TEXT NOT NULL DEFAULT '',
  troubleshooting TEXT NOT NULL DEFAULT '',
  download_manager_note TEXT NOT NULL DEFAULT 'Untuk file berukuran besar (>1 GB), disarankan menggunakan download manager seperti Free Download Manager (FDM), IDM, atau aria2c agar mendukung HTTP Range resume.',
  distribution_approved INTEGER NOT NULL DEFAULT 0 CHECK(distribution_approved IN (0, 1)),
  distribution_approved_by TEXT,
  distribution_approved_at INTEGER,
  distribution_note TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  deleted_at INTEGER,
  CHECK(status != 'published' OR distribution_approved = 1)
);

CREATE TABLE download_releases (
  id TEXT PRIMARY KEY CHECK(length(id) BETWEEN 3 AND 64),
  product_id TEXT NOT NULL REFERENCES download_products(id),
  version TEXT NOT NULL CHECK(length(trim(version)) BETWEEN 1 AND 64),
  build_number TEXT NOT NULL DEFAULT '',
  release_type TEXT NOT NULL DEFAULT 'launcher' CHECK(release_type IN ('launcher', 'game_files', 'patch', 'hotfix', 'update')),
  stability_label TEXT NOT NULL DEFAULT 'experimental' CHECK(stability_label IN ('official', 'unofficial', 'experimental', 'stable', 'beta')),
  status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('published', 'draft', 'quarantined', 'maintenance', 'unavailable', 'archived')),
  release_date TEXT NOT NULL DEFAULT '',
  changelog TEXT NOT NULL DEFAULT '',
  is_latest INTEGER NOT NULL DEFAULT 0 CHECK(is_latest IN (0, 1)),
  published_by TEXT,
  published_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  deleted_at INTEGER,
  UNIQUE(product_id, version)
);

CREATE TABLE download_files (
  id TEXT PRIMARY KEY CHECK(length(id) BETWEEN 3 AND 64),
  release_id TEXT NOT NULL REFERENCES download_releases(id),
  file_name TEXT NOT NULL CHECK(length(trim(file_name)) BETWEEN 1 AND 180),
  file_role TEXT NOT NULL DEFAULT 'archive' CHECK(file_role IN ('launcher', 'game_part', 'patch', 'hotfix', 'archive', 'checksum', 'guide')),
  part_number INTEGER NOT NULL DEFAULT 1 CHECK(part_number >= 1),
  total_parts INTEGER NOT NULL DEFAULT 1 CHECK(total_parts >= part_number),
  file_size_bytes INTEGER NOT NULL DEFAULT 0 CHECK(file_size_bytes >= 0),
  file_size_display TEXT NOT NULL DEFAULT '',
  sha256 TEXT CHECK(sha256 IS NULL OR length(sha256) = 64),
  mime_type TEXT NOT NULL DEFAULT 'application/octet-stream',
  malware_scan_status TEXT NOT NULL DEFAULT 'pending' CHECK(malware_scan_status IN ('pending', 'clean', 'flagged', 'quarantined')),
  malware_scan_at INTEGER,
  malware_scan_note TEXT NOT NULL DEFAULT '',
  distribution_verified INTEGER NOT NULL DEFAULT 0 CHECK(distribution_verified IN (0, 1)),
  source_reference TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  deleted_at INTEGER
);

CREATE TABLE download_mirrors (
  id TEXT PRIMARY KEY CHECK(length(id) BETWEEN 3 AND 64),
  file_id TEXT NOT NULL REFERENCES download_files(id),
  provider TEXT NOT NULL CHECK(provider IN ('r2', 'gdrive', 'external_cdn', 'direct_https', 'github_release')),
  label TEXT NOT NULL CHECK(length(trim(label)) BETWEEN 2 AND 100),
  url TEXT NOT NULL DEFAULT '',
  r2_key TEXT NOT NULL DEFAULT '',
  priority INTEGER NOT NULL DEFAULT 10 CHECK(priority BETWEEN 1 AND 999),
  supports_range INTEGER NOT NULL DEFAULT 0 CHECK(supports_range IN (0, 1)),
  max_file_gb INTEGER NOT NULL DEFAULT 250 CHECK(max_file_gb >= 1),
  status TEXT NOT NULL DEFAULT 'quarantined' CHECK(status IN ('active', 'degraded', 'offline', 'maintenance', 'quarantined')),
  requires_signed_url INTEGER NOT NULL DEFAULT 1 CHECK(requires_signed_url IN (0, 1)),
  last_checked_at INTEGER,
  last_http_status INTEGER,
  last_latency_ms INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  deleted_at INTEGER,
  CHECK(length(trim(url)) > 0 OR length(trim(r2_key)) > 0)
);

CREATE TABLE download_permissions (
  id TEXT PRIMARY KEY CHECK(length(id) BETWEEN 3 AND 64),
  product_id TEXT NOT NULL REFERENCES download_products(id),
  grant_type TEXT NOT NULL CHECK(grant_type IN ('role', 'user', 'order_service')),
  grant_value TEXT NOT NULL CHECK(length(trim(grant_value)) BETWEEN 1 AND 100),
  can_download INTEGER NOT NULL DEFAULT 1 CHECK(can_download IN (0, 1)),
  created_by TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  deleted_at INTEGER,
  UNIQUE(product_id, grant_type, grant_value)
);

CREATE TABLE download_events (
  id TEXT PRIMARY KEY CHECK(length(id) BETWEEN 3 AND 64),
  product_id TEXT NOT NULL REFERENCES download_products(id),
  release_id TEXT NOT NULL REFERENCES download_releases(id),
  file_id TEXT NOT NULL REFERENCES download_files(id),
  mirror_id TEXT REFERENCES download_mirrors(id),
  actor_id TEXT NOT NULL DEFAULT 'public',
  actor_role TEXT NOT NULL DEFAULT 'guest',
  event_type TEXT NOT NULL CHECK(event_type IN ('authorize', 'redirect', 'range_request', 'failover', 'denied')),
  idempotency_key TEXT,
  ip_hash TEXT NOT NULL DEFAULT '',
  range_header TEXT NOT NULL DEFAULT '',
  http_status INTEGER NOT NULL DEFAULT 200,
  created_at INTEGER NOT NULL
);

CREATE TABLE download_reports (
  id TEXT PRIMARY KEY CHECK(length(id) BETWEEN 3 AND 64),
  product_id TEXT NOT NULL REFERENCES download_products(id),
  release_id TEXT REFERENCES download_releases(id),
  file_id TEXT REFERENCES download_files(id),
  mirror_id TEXT REFERENCES download_mirrors(id),
  reporter_id TEXT NOT NULL,
  reporter_role TEXT NOT NULL,
  reason TEXT NOT NULL CHECK(reason IN ('broken_link', 'corrupted_checksum', 'slow_mirror', 'quota_exceeded', 'malware_concern', 'outdated_version', 'other')),
  details TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open', 'investigating', 'resolved', 'dismissed')),
  resolution_note TEXT NOT NULL DEFAULT '',
  resolved_by TEXT,
  resolved_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE download_health_checks (
  id TEXT PRIMARY KEY CHECK(length(id) BETWEEN 3 AND 64),
  mirror_id TEXT NOT NULL REFERENCES download_mirrors(id),
  checked_at INTEGER NOT NULL,
  ok INTEGER NOT NULL CHECK(ok IN (0, 1)),
  http_status INTEGER NOT NULL DEFAULT 0,
  supports_range INTEGER NOT NULL DEFAULT 0 CHECK(supports_range IN (0, 1)),
  content_length INTEGER,
  latency_ms INTEGER NOT NULL DEFAULT 0,
  error_code TEXT NOT NULL DEFAULT '',
  checked_by TEXT NOT NULL DEFAULT 'system'
);

CREATE TABLE download_announcements (
  id TEXT PRIMARY KEY CHECK(length(id) BETWEEN 3 AND 64),
  product_id TEXT REFERENCES download_products(id),
  release_id TEXT REFERENCES download_releases(id),
  kind TEXT NOT NULL CHECK(kind IN ('release', 'maintenance', 'broken_link', 'security', 'update')),
  title TEXT NOT NULL CHECK(length(trim(title)) BETWEEN 2 AND 160),
  body TEXT NOT NULL DEFAULT '',
  discord_channel_id TEXT NOT NULL DEFAULT '',
  discord_message_id TEXT NOT NULL DEFAULT '',
  published_at INTEGER,
  created_by TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE download_audit_logs (
  id TEXT PRIMARY KEY CHECK(length(id) BETWEEN 3 AND 64),
  actor_id TEXT NOT NULL,
  actor_role TEXT NOT NULL,
  action TEXT NOT NULL,
  target_type TEXT NOT NULL,
  target_id TEXT NOT NULL,
  details_json TEXT NOT NULL DEFAULT '{}',
  created_at INTEGER NOT NULL
);

CREATE INDEX idx_dl_products_cat_status ON download_products(category_id, status, deleted_at);
CREATE INDEX idx_dl_releases_prod_latest ON download_releases(product_id, is_latest, status, deleted_at);
CREATE INDEX idx_dl_files_release ON download_files(release_id, deleted_at);
CREATE INDEX idx_dl_mirrors_file_prio ON download_mirrors(file_id, status, priority, deleted_at);
CREATE INDEX idx_dl_perms_prod ON download_permissions(product_id, grant_type, deleted_at);
CREATE INDEX idx_dl_events_actor ON download_events(actor_id, created_at DESC);
CREATE INDEX idx_dl_events_prod ON download_events(product_id, event_type, created_at DESC);
CREATE UNIQUE INDEX idx_dl_events_idemp ON download_events(idempotency_key) WHERE idempotency_key IS NOT NULL;
CREATE INDEX idx_dl_reports_status ON download_reports(status, created_at DESC);
CREATE INDEX idx_dl_health_mirror ON download_health_checks(mirror_id, checked_at DESC);
CREATE INDEX idx_dl_announce_pub ON download_announcements(published_at, created_at DESC);
CREATE INDEX idx_dl_audit_created ON download_audit_logs(created_at DESC);

-- Guard: a release cannot be marked published unless its parent product has approved distribution
-- and at least one non-deleted file is distribution_verified=1, malware_scan_status='clean', and has a 64-hex SHA-256.
CREATE TRIGGER download_release_publish_guard BEFORE UPDATE OF status ON download_releases
WHEN NEW.status = 'published'
BEGIN
  SELECT CASE
    WHEN NOT EXISTS (
      SELECT 1 FROM download_products p
      WHERE p.id = NEW.product_id AND p.deleted_at IS NULL AND p.distribution_approved = 1
    ) THEN RAISE(ABORT, 'download_distribution_not_approved')
    WHEN NOT EXISTS (
      SELECT 1 FROM download_files f
      WHERE f.release_id = NEW.id AND f.deleted_at IS NULL
        AND f.distribution_verified = 1
        AND f.malware_scan_status = 'clean'
        AND f.sha256 IS NOT NULL AND length(f.sha256) = 64
    ) THEN RAISE(ABORT, 'download_file_not_verified')
  END;
END;

CREATE TRIGGER download_release_insert_publish_guard BEFORE INSERT ON download_releases
WHEN NEW.status = 'published'
BEGIN
  SELECT RAISE(ABORT, 'download_release_must_start_draft_or_quarantined');
END;

CREATE VIEW download_center_v38 AS SELECT 38 AS version;
