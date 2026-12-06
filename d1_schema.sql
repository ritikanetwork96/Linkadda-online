-- ====================================================================
-- LinkAdda Cloudflare D1 SQLite Schema
-- Exact 1:1 parity with Supabase tables + indexes for fast queries
-- ====================================================================

CREATE TABLE IF NOT EXISTS products (
  id TEXT PRIMARY KEY,
  slug TEXT,
  title TEXT NOT NULL,
  category TEXT DEFAULT '',
  price_inr REAL DEFAULT 0,
  price_usd REAL DEFAULT 0,
  original_price_inr REAL DEFAULT 0,
  original_price_usd REAL DEFAULT 0,
  rating REAL DEFAULT 4.9,
  reviews_count INTEGER DEFAULT 0,
  badge TEXT DEFAULT '',
  image TEXT DEFAULT '',
  images TEXT DEFAULT '[]',
  gallery_images TEXT DEFAULT '[]',
  video TEXT DEFAULT '',
  videos TEXT DEFAULT '[]',
  tiers TEXT DEFAULT '[]',
  status TEXT DEFAULT 'active',
  display_order INTEGER DEFAULT 0,
  data TEXT DEFAULT '{}',
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS categories (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  slug TEXT,
  image TEXT DEFAULT '',
  badge TEXT DEFAULT '',
  display_order INTEGER DEFAULT 0,
  data TEXT DEFAULT '{}',
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS orders (
  id TEXT PRIMARY KEY,
  order_id TEXT,
  customer_name TEXT DEFAULT '',
  customer_email TEXT DEFAULT '',
  customer_phone TEXT DEFAULT '',
  product_id TEXT DEFAULT '',
  product_title TEXT DEFAULT '',
  amount REAL DEFAULT 0,
  currency TEXT DEFAULT 'INR',
  payment_method TEXT DEFAULT '',
  payment_proof TEXT DEFAULT '',
  utr TEXT DEFAULT '',
  status TEXT DEFAULT 'pending',
  rejection_reason TEXT DEFAULT '',
  channel_link TEXT DEFAULT '',
  data TEXT DEFAULT '{}',
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS visitors (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  visitor_id TEXT DEFAULT '',
  page TEXT DEFAULT 'index',
  referrer TEXT DEFAULT '',
  user_agent TEXT DEFAULT '',
  ip TEXT DEFAULT '',
  data TEXT DEFAULT '{}',
  created_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  event_type TEXT DEFAULT 'order_click',
  product_id TEXT DEFAULT '',
  product_title TEXT DEFAULT '',
  visitor_id TEXT DEFAULT '',
  data TEXT DEFAULT '{}',
  created_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS site_settings (
  key TEXT PRIMARY KEY,
  value TEXT DEFAULT '{}',
  updated_at TEXT DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_products_status_order ON products(status, display_order);
CREATE INDEX IF NOT EXISTS idx_products_slug ON products(slug);
CREATE INDEX IF NOT EXISTS idx_categories_order ON categories(display_order);
CREATE INDEX IF NOT EXISTS idx_orders_order_id ON orders(order_id);
CREATE INDEX IF NOT EXISTS idx_orders_utr ON orders(utr);
CREATE INDEX IF NOT EXISTS idx_orders_status_created ON orders(status, created_at);
CREATE INDEX IF NOT EXISTS idx_visitors_created ON visitors(created_at);
CREATE INDEX IF NOT EXISTS idx_visitors_vid ON visitors(visitor_id);
CREATE INDEX IF NOT EXISTS idx_events_type_created ON events(event_type, created_at);
CREATE INDEX IF NOT EXISTS idx_events_product ON events(product_id);
