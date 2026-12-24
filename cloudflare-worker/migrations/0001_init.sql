-- JP-VN Translate · Cloudflare D1 Schema (v1)
-- Tách tài khoản, phiên đăng nhập, lịch sử họp, thư viện Glossary và đơn hàng VietQR khỏi Durable Object đơn lẻ

CREATE TABLE IF NOT EXISTS users (
  email TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  plan TEXT NOT NULL DEFAULT 'free',
  provider TEXT NOT NULL DEFAULT 'local',
  pass_hash TEXT,
  pass_salt TEXT,
  pass_iter INTEGER,
  created_at INTEGER NOT NULL,
  plan_updated_at INTEGER,
  plan_expires_at INTEGER
);

CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  email TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_sessions_email ON sessions(email);
CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expires_at);

CREATE TABLE IF NOT EXISTS meeting_history (
  email TEXT NOT NULL,
  code TEXT NOT NULL,
  title TEXT NOT NULL,
  language TEXT NOT NULL DEFAULT 'Tiếng Việt',
  duration_seconds INTEGER NOT NULL DEFAULT 0,
  transcript_count INTEGER NOT NULL DEFAULT 0,
  summary_vi TEXT NOT NULL DEFAULT '',
  markdown TEXT NOT NULL DEFAULT '',
  saved_at INTEGER NOT NULL,
  PRIMARY KEY (email, code)
);

CREATE INDEX IF NOT EXISTS idx_history_email_saved ON meeting_history(email, saved_at DESC);

CREATE TABLE IF NOT EXISTS glossaries (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL,
  name TEXT NOT NULL,
  content TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_glossaries_email_updated ON glossaries(email, updated_at DESC);

CREATE TABLE IF NOT EXISTS billing_orders (
  order_id TEXT PRIMARY KEY,
  email TEXT NOT NULL,
  plan TEXT NOT NULL,
  amount INTEGER NOT NULL,
  transfer_note TEXT NOT NULL,
  qr_url TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  created_at INTEGER NOT NULL,
  paid_at INTEGER
);

CREATE INDEX IF NOT EXISTS idx_orders_email_created ON billing_orders(email, created_at DESC);
