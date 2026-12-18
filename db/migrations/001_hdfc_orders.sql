CREATE TABLE IF NOT EXISTS hdfc_orders (
  order_id varchar(20) PRIMARY KEY CHECK (order_id ~ '^[A-Za-z0-9]{1,20}$'),
  request_id uuid NOT NULL,
  memberstack_member_id varchar(50) NOT NULL CHECK (memberstack_member_id ~ '^mem_[A-Za-z0-9_-]+$'),
  hdfc_customer_id varchar(64) NOT NULL,
  amount numeric(12, 2) NOT NULL CHECK (amount > 0),
  currency varchar(3) NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  status varchar(24) NOT NULL CHECK (status IN ('creating', 'new', 'pending', 'charged', 'failed', 'refunded')),
  provider_status varchar(40),
  payment_url text,
  term_days integer NOT NULL CHECK (term_days > 0),
  paid_at timestamptz,
  access_until timestamptz,
  access_applied_at timestamptz,
  refunded_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (memberstack_member_id, request_id)
);

CREATE UNIQUE INDEX IF NOT EXISTS hdfc_one_open_order_per_member
  ON hdfc_orders (memberstack_member_id)
  WHERE status IN ('creating', 'new', 'pending');

CREATE INDEX IF NOT EXISTS hdfc_orders_member_status_idx
  ON hdfc_orders (memberstack_member_id, status, created_at DESC);

CREATE TABLE IF NOT EXISTS hdfc_entitlements (
  memberstack_member_id varchar(50) PRIMARY KEY CHECK (memberstack_member_id ~ '^mem_[A-Za-z0-9_-]+$'),
  premium_until timestamptz NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS hdfc_webhook_events (
  event_id varchar(128) PRIMARY KEY,
  order_id varchar(20) NOT NULL,
  event_name varchar(80) NOT NULL,
  received_at timestamptz NOT NULL DEFAULT now(),
  processed_at timestamptz
);