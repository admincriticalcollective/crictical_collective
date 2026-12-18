CREATE TABLE IF NOT EXISTS institutions (
  id varchar(80) PRIMARY KEY CHECK (id ~ '^[a-z0-9][a-z0-9-]*$'),
  name varchar(200) NOT NULL,
  status varchar(16) NOT NULL DEFAULT 'inactive'
    CHECK (status IN ('inactive', 'active', 'suspended')),
  valid_from timestamptz NOT NULL DEFAULT now(),
  valid_until timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (valid_until IS NULL OR valid_until > valid_from)
);

CREATE TABLE IF NOT EXISTS institution_ip_ranges (
  id bigserial PRIMARY KEY,
  institution_id varchar(80) NOT NULL REFERENCES institutions(id) ON DELETE CASCADE,
  cidr cidr NOT NULL,
  label varchar(160),
  enabled boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (institution_id, cidr)
);

CREATE INDEX IF NOT EXISTS institution_ip_ranges_institution_idx
  ON institution_ip_ranges (institution_id, enabled);

INSERT INTO institutions (id, name, status, valid_from)
VALUES
  ('demo-university-north', 'Demo University North (replace before activation)', 'inactive', '2026-01-01T00:00:00Z'),
  ('demo-university-central', 'Demo University Central (replace before activation)', 'inactive', '2026-01-01T00:00:00Z'),
  ('demo-university-south', 'Demo University South (replace before activation)', 'inactive', '2026-01-01T00:00:00Z')
ON CONFLICT (id) DO NOTHING;

INSERT INTO institution_ip_ranges (institution_id, cidr, label)
VALUES
  ('demo-university-north', '192.0.2.0/24', 'Documentation-only IPv4 placeholder'),
  ('demo-university-north', '2001:db8::/32', 'Documentation-only IPv6 placeholder'),
  ('demo-university-central', '198.51.100.0/24', 'Documentation-only IPv4 placeholder'),
  ('demo-university-south', '203.0.113.0/24', 'Documentation-only IPv4 placeholder')
ON CONFLICT (institution_id, cidr) DO NOTHING;