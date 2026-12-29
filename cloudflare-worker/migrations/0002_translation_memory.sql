-- JP-VN Translate · Cloudflare D1 Schema (v2)
-- Bộ nhớ dịch ngữ nghĩa theo người dùng (Translation Memory & Fine-Tuning Dataset)

CREATE TABLE IF NOT EXISTS translation_memory (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL,
  source_lang TEXT NOT NULL,
  target_lang TEXT NOT NULL,
  tone TEXT NOT NULL DEFAULT 'polite',
  source_text TEXT NOT NULL,
  corrected_text TEXT NOT NULL,
  context_note TEXT NOT NULL DEFAULT '',
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_memory_email_updated ON translation_memory(email, updated_at DESC);
