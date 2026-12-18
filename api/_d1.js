import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { uploadBufferToR2, getBufferFromR2, getR2Config } from './_r2.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function loadEnvFallback() {
  try {
    const p1 = path.resolve(__dirname, '../.env');
    const p2 = path.join(process.cwd(), '.env');
    const envPath = fs.existsSync(p1) ? p1 : (fs.existsSync(p2) ? p2 : null);
    if (envPath) {
      const raw = fs.readFileSync(envPath, 'utf8');
      for (const line of raw.split(/\r?\n/)) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith('#')) continue;
        const idx = trimmed.indexOf('=');
        if (idx > 0) {
          const k = trimmed.slice(0, idx).trim();
          const v = trimmed.slice(idx + 1).trim();
          if (!process.env[k]) process.env[k] = v;
        }
      }
    }
  } catch (_) {}
}
loadEnvFallback();

export function getD1Config() {
  loadEnvFallback();
  const accountId = String(process.env.CLOUDFLARE_ACCOUNT_ID || process.env.R2_ACCOUNT_ID || '').trim();
  const databaseId = String(process.env.CLOUDFLARE_D1_DATABASE_ID || '').trim();
  const apiToken = String(process.env.CLOUDFLARE_API_TOKEN || '').trim();
  return { accountId, databaseId, apiToken };
}

export function safeJsonParse(val, fallback) {
  if (val === null || val === undefined) return fallback;
  if (typeof val !== 'string') return val;
  const trimmed = val.trim();
  if (!trimmed) return fallback;
  try {
    return JSON.parse(trimmed);
  } catch (_) {
    return fallback;
  }
}

/**
 * Unwraps legacy recursive `{ data: { data: { ... } } }` nesting into one flat metadata object.
 */
function unwrapNestedData(val) {
  let cur = typeof val === 'string' ? safeJsonParse(val, {}) : val;
  if (!cur || typeof cur !== 'object' || Array.isArray(cur)) return {};
  let depth = 0;
  let merged = { ...cur };
  while (merged.data && typeof merged.data === 'object' && !Array.isArray(merged.data) && depth < 10) {
    const inner = merged.data;
    delete merged.data;
    merged = { ...inner, ...merged };
    depth++;
  }
  if ('data' in merged && (!merged.data || typeof merged.data === 'object')) {
    delete merged.data;
  }
  return merged;
}

/**
 * Removes redundant base64 payment screenshots from orders.data when an HTTP/R2 URL exists.
 */
function sanitizeOrderData(dataObj, paymentProofUrl) {
  const clean = unwrapNestedData(dataObj);
  const url = String(paymentProofUrl || clean.paymentProof || clean.screenshotUrl || clean.screenshot || '').trim();
  const hasHttpUrl = url.startsWith('http://') || url.startsWith('https://');
  if (hasHttpUrl) {
    for (const k of ['screenshotRaw', 'paymentProof', 'payment_proof', 'screenshotUrl', 'screenshot_url', 'screenshot', 'proof', 'proofUrl', 'proof_url']) {
      if (typeof clean[k] === 'string' && clean[k].startsWith('data:')) {
        clean[k] = url;
      }
    }
  }
  return clean;
}

export function hydrateProductRow(row) {
  if (!row) return row;
  const out = { ...row };
  if ('images' in out) out.images = safeJsonParse(out.images, []);
  if ('gallery_images' in out) out.gallery_images = safeJsonParse(out.gallery_images, []);
  if ('videos' in out) out.videos = safeJsonParse(out.videos, []);
  if ('tiers' in out) out.tiers = safeJsonParse(out.tiers, []);
  if ('data' in out) out.data = unwrapNestedData(out.data);
  return out;
}

export function hydrateCategoryRow(row) {
  if (!row) return row;
  const out = { ...row };
  if ('data' in out) out.data = unwrapNestedData(out.data);
  return out;
}

export function hydrateOrderRow(row) {
  if (!row) return row;
  const out = { ...row };
  if ('data' in out) out.data = sanitizeOrderData(out.data, out.payment_proof);
  return out;
}

export function hydrateGenericDataRow(row) {
  if (!row) return row;
  const out = { ...row };
  if ('data' in out) out.data = unwrapNestedData(out.data);
  if ('value' in out) out.value = safeJsonParse(out.value, {});
  return out;
}

export function hydrateRow(table, row) {
  if (!row) return row;
  if (table === 'products') return hydrateProductRow(row);
  if (table === 'categories') return hydrateCategoryRow(row);
  if (table === 'orders') return hydrateOrderRow(row);
  return hydrateGenericDataRow(row);
}

const SNAPSHOT_R2_KEY = '_internal/d1_snapshot.enc';
const TABLE_CACHE_TTL_MS = {
  products: 600000,
  categories: 600000,
  site_settings: 300000,
  orders: 120000,
  visitors: 600000,
  events: 600000,
};

const _readCache = new Map();
const _countCache = new Map();
let _d1QuotaBlockedUntil = 0;
let _snapshotMem = null;
let _snapshotLoadInFlight = null;
let _snapshotSaveTimer = null;
let _indexesEnsured = false;

function isD1QuotaErrorMsg(msg) {
  const s = String(msg || '');
  return /exceeded d1|daily row read|quota|too many requests|rate limit/i.test(s);
}

function getCachedValue(map, key) {
  const entry = map.get(key);
  if (!entry) return undefined;
  if (Date.now() > entry.expiresAt) {
    map.delete(key);
    return undefined;
  }
  return entry.value;
}

function setCachedValue(map, key, value, ttlMs, table = '') {
  if (map.size > 400) {
    const firstKey = map.keys().next().value;
    if (firstKey) map.delete(firstKey);
  }
  map.set(key, { value, expiresAt: Date.now() + ttlMs, table });
}

export function invalidateD1Cache(table = '') {
  const t = String(table || '').toLowerCase();
  if (!t) {
    _readCache.clear();
    _countCache.clear();
    return;
  }
  for (const [k, v] of _readCache.entries()) {
    if (v?.table === t || k.includes(`:${t}:`)) _readCache.delete(k);
  }
  for (const [k, v] of _countCache.entries()) {
    if (v?.table === t || k.startsWith(`${t}:`)) _countCache.delete(k);
  }
}

function detectMutatedTable(sql) {
  const m = String(sql || '').match(/^\s*(?:INSERT\s+(?:OR\s+\w+\s+)?INTO|UPDATE|DELETE\s+FROM)\s+([a-zA-Z0-9_]+)/i);
  return m ? m[1].toLowerCase() : '';
}

function getSnapshotCipherKey() {
  const cfg = getD1Config();
  const r2 = getR2Config();
  const material = `${cfg.apiToken || ''}|${r2.secretAccessKey || ''}|${cfg.databaseId || ''}`;
  if (material.length < 10) return null;
  return crypto.createHash('sha256').update(material).digest();
}

export function encryptSnapshotPayload(obj) {
  const key = getSnapshotCipherKey();
  if (!key) throw new Error('Snapshot cipher key unavailable');
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const plain = Buffer.from(JSON.stringify(obj), 'utf8');
  const enc = Buffer.concat([cipher.update(plain), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([iv, tag, enc]);
}

export function decryptSnapshotPayload(buf) {
  const key = getSnapshotCipherKey();
  if (!key || !buf || buf.length < 29) return null;
  try {
    const iv = buf.subarray(0, 12);
    const tag = buf.subarray(12, 28);
    const enc = buf.subarray(28);
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    const plain = Buffer.concat([decipher.update(enc), decipher.final()]).toString('utf8');
    return JSON.parse(plain);
  } catch (_) {
    return null;
  }
}

async function loadSnapshotMem(force = false) {
  if (_snapshotMem && !force) return _snapshotMem;
  if (_snapshotLoadInFlight) return _snapshotLoadInFlight;
  _snapshotLoadInFlight = (async () => {
    try {
      const buf = await getBufferFromR2(SNAPSHOT_R2_KEY);
      if (buf) {
        const parsed = decryptSnapshotPayload(buf);
        if (parsed && parsed.tables) {
          _snapshotMem = parsed;
          return _snapshotMem;
        }
      }
    } catch (_) {}
    return _snapshotMem;
  })();
  try {
    return await _snapshotLoadInFlight;
  } finally {
    _snapshotLoadInFlight = null;
  }
}

function scheduleSnapshotSave() {
  if (!_snapshotMem || _snapshotSaveTimer) return;
  _snapshotSaveTimer = setTimeout(async () => {
    _snapshotSaveTimer = null;
    try {
      if (_snapshotMem) {
        _snapshotMem.generatedAt = Date.now();
        const enc = encryptSnapshotPayload(_snapshotMem);
        await uploadBufferToR2(SNAPSHOT_R2_KEY, enc, 'application/octet-stream', 'private, max-age=0, no-store');
      }
    } catch (_) {}
  }, 4000);
}

function rawRowForSnapshot(table, row) {
  if (!row || typeof row !== 'object') return row;
  const out = { ...row };
  for (const col of ['data', 'images', 'gallery_images', 'videos', 'tiers', 'value']) {
    if (col in out && typeof out[col] !== 'string' && out[col] !== null && out[col] !== undefined) {
      out[col] = JSON.stringify(out[col]);
    }
  }
  return out;
}

function ensureD1Indexes() {
  if (_indexesEnsured || Date.now() < _d1QuotaBlockedUntil) return;
  _indexesEnsured = true;
  const stmts = [
    'CREATE INDEX IF NOT EXISTS idx_events_type_created ON events(event_type, created_at DESC)',
    'CREATE INDEX IF NOT EXISTS idx_events_created ON events(created_at DESC)',
    'CREATE INDEX IF NOT EXISTS idx_visitors_created ON visitors(created_at DESC)',
    'CREATE INDEX IF NOT EXISTS idx_orders_created ON orders(created_at DESC)',
    'CREATE INDEX IF NOT EXISTS idx_orders_status_prod ON orders(status, product_id)',
    'CREATE INDEX IF NOT EXISTS idx_orders_utr ON orders(utr)',
    'CREATE INDEX IF NOT EXISTS idx_products_order ON products(display_order ASC)',
  ];
  Promise.all(stmts.map((s) => rawD1HttpQuery(s, [], { timeoutMs: 5000 }).catch(() => null))).catch(() => {});
}

async function rawD1HttpQuery(sql, normalizedParams = [], opts = {}) {
  const { accountId, databaseId, apiToken } = getD1Config();
  if (!accountId || !databaseId || !apiToken) {
    throw new Error('Cloudflare D1 credentials are not configured (CLOUDFLARE_ACCOUNT_ID, CLOUDFLARE_D1_DATABASE_ID, CLOUDFLARE_API_TOKEN).');
  }
  const endpoint = `https://api.cloudflare.com/client/v4/accounts/${accountId}/d1/database/${databaseId}/query`;
  const timeoutMs = Number(opts.timeoutMs) || 12000;
  const res = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${apiToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(normalizedParams.length ? { sql, params: normalizedParams } : { sql }),
    signal: AbortSignal.timeout(timeoutMs),
  });

  const json = await res.json().catch(() => null);
  if (!res.ok || !json || json.success === false) {
    const errMsg = json?.errors?.[0]?.message || json?.messages?.[0]?.message || `D1 HTTP ${res.status}`;
    if (res.status === 429 || isD1QuotaErrorMsg(errMsg)) {
      _d1QuotaBlockedUntil = Date.now() + 5 * 60 * 1000;
    }
    throw new Error(`D1 Query Failed: ${errMsg}`);
  }

  const first = Array.isArray(json.result) ? json.result[0] : json.result;
  return {
    success: true,
    results: Array.isArray(first?.results) ? first.results : [],
    meta: first?.meta || {},
  };
}

async function fallbackSnapshotQuery(sql, params = []) {
  const snap = await loadSnapshotMem();
  if (!snap || !snap.tables) {
    throw new Error('D1 quota exceeded and encrypted R2 snapshot is unavailable');
  }
  const s = String(sql || '').trim();
  const selectMatch = s.match(/^SELECT\s+([\s\S]+?)\s+FROM\s+([a-zA-Z0-9_]+)([\s\S]*)$/i);
  if (selectMatch) {
    const selectClause = selectMatch[1].trim();
    const table = selectMatch[2].toLowerCase();
    const rest = selectMatch[3] || '';
    const rows = Array.isArray(snap.tables[table]) ? [...snap.tables[table]] : [];

    let filtered = rows;
    if (/WHERE\s+key\s*=\s*\?/i.test(rest) && params.length) {
      filtered = rows.filter((r) => String(r.key) === String(params[0]));
    } else if (/WHERE\s+id\s*=\s*\?\s+OR\s+(?:slug|order_id)\s*=\s*\?/i.test(rest) && params.length >= 2) {
      const a = String(params[0]);
      const b = String(params[1]);
      filtered = rows.filter((r) => String(r.id) === a || String(r.slug || r.order_id || '') === b);
    } else if (/WHERE\s+id\s*=\s*\?/i.test(rest) && params.length) {
      filtered = rows.filter((r) => String(r.id) === String(params[0]));
    } else if (/WHERE\s+LOWER\(utr\)\s*=\s*LOWER\(\?\)/i.test(rest) && params.length) {
      const u = String(params[0] || '').toLowerCase();
      filtered = rows.filter((r) => String(r.utr || '').toLowerCase() === u);
    } else if (/WHERE\s+event_type\s*!=\s*\?/i.test(rest) && params.length) {
      filtered = rows.filter((r) => String(r.event_type) !== String(params[0]));
    } else if (/WHERE\s+event_type\s*=\s*\?/i.test(rest) && params.length) {
      filtered = rows.filter((r) => String(r.event_type) === String(params[0]));
    }

    if (/COUNT\(\*\)\s+AS\s+cnt/i.test(selectClause)) {
      let cnt = filtered.length;
      if (snap.totals) {
        if (table === 'visitors' && !/WHERE/i.test(rest) && snap.totals.visitors) cnt = snap.totals.visitors;
        else if (table === 'events' && !/WHERE/i.test(rest) && snap.totals.events) cnt = snap.totals.events;
        else if (table === 'events' && /event_type\s*!=\s*\?/i.test(rest) && snap.totals.nonViewEvents) cnt = snap.totals.nonViewEvents;
      }
      return { success: true, results: [{ cnt }], meta: { fromSnapshot: true } };
    }

    const orderMatch = rest.match(/ORDER\s+BY\s+([a-zA-Z0-9_]+)\s*(ASC|DESC)?/i);
    if (orderMatch) {
      const col = orderMatch[1];
      const desc = String(orderMatch[2] || '').toUpperCase() === 'DESC';
      filtered.sort((a, b) => {
        const va = a?.[col] ?? '';
        const vb = b?.[col] ?? '';
        if (typeof va === 'number' && typeof vb === 'number') return desc ? vb - va : va - vb;
        return desc ? String(vb).localeCompare(String(va)) : String(va).localeCompare(String(vb));
      });
    }

    const limMatch = rest.match(/LIMIT\s+(\d+)/i);
    const offMatch = rest.match(/OFFSET\s+(\d+)/i);
    const offset = offMatch ? parseInt(offMatch[1], 10) || 0 : 0;
    const limit = limMatch ? parseInt(limMatch[1], 10) || filtered.length : filtered.length;
    filtered = filtered.slice(offset, offset + limit);

    return { success: true, results: filtered.map((r) => rawRowForSnapshot(table, r)), meta: { fromSnapshot: true } };
  }

  // Fallback writes: mutate snapshot in RAM + async save to R2 while D1 is sleeping
  const insMatch = s.match(/^INSERT\s+(?:OR\s+\w+\s+)?INTO\s+([a-zA-Z0-9_]+)\s*\(([^)]+)\)/i);
  if (insMatch) {
    const table = insMatch[1].toLowerCase();
    const cols = insMatch[2].split(',').map((c) => c.trim());
    const obj = {};
    cols.forEach((c, i) => { obj[c] = params[i]; });
    if (!Array.isArray(snap.tables[table])) snap.tables[table] = [];
    if (table === 'visitors' || table === 'events') {
      snap.tables[table].unshift({ id: `snap_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`, ...obj });
      if (snap.totals) {
        if (table === 'visitors') snap.totals.visitors = (snap.totals.visitors || 0) + 1;
        if (table === 'events') {
          snap.totals.events = (snap.totals.events || 0) + 1;
          if (obj.event_type && obj.event_type !== 'product_view') snap.totals.nonViewEvents = (snap.totals.nonViewEvents || 0) + 1;
        }
      }
    } else {
      const pk = table === 'site_settings' ? 'key' : 'id';
      const idx = snap.tables[table].findIndex((r) => String(r?.[pk]) === String(obj[pk]));
      if (idx >= 0) snap.tables[table][idx] = { ...snap.tables[table][idx], ...obj };
      else snap.tables[table].unshift(obj);
    }
    invalidateD1Cache(table);
    scheduleSnapshotSave();
    return { success: true, results: [], meta: { fromSnapshot: true } };
  }

  const updMatch = s.match(/^UPDATE\s+([a-zA-Z0-9_]+)\s+SET\s+([\s\S]+?)\s+WHERE\s+([\s\S]+)$/i);
  if (updMatch) {
    const table = updMatch[1].toLowerCase();
    const setCols = updMatch[2].split(',').map((part) => part.split('=')[0].trim());
    const setCount = setCols.length;
    const setVals = params.slice(0, setCount);
    const whereSqlPart = updMatch[3];
    const whereVals = params.slice(setCount);
    if (Array.isArray(snap.tables[table])) {
      snap.tables[table].forEach((r) => {
        let match = false;
        if (/\bid\s*=\s*\?\s+OR\s+order_id\s*=\s*\?/i.test(whereSqlPart) && whereVals.length >= 2) {
          match = String(r.id) === String(whereVals[0]) || String(r.order_id || '') === String(whereVals[1]);
        } else if (/\bid\s*=\s*\?/i.test(whereSqlPart) && whereVals.length) {
          match = String(r.id) === String(whereVals[0]);
        } else if (/\bkey\s*=\s*\?/i.test(whereSqlPart) && whereVals.length) {
          match = String(r.key) === String(whereVals[0]);
        }
        if (match) {
          setCols.forEach((c, idx) => { r[c] = setVals[idx]; });
        }
      });
      invalidateD1Cache(table);
      scheduleSnapshotSave();
    }
    return { success: true, results: [], meta: { fromSnapshot: true } };
  }

  const delMatch = s.match(/^DELETE\s+FROM\s+([a-zA-Z0-9_]+)\s+WHERE\s+([a-zA-Z0-9_]+)\s*=\s*\?/i);
  if (delMatch && params.length) {
    const table = delMatch[1].toLowerCase();
    const col = delMatch[2];
    if (Array.isArray(snap.tables[table])) {
      snap.tables[table] = snap.tables[table].filter((r) => String(r?.[col]) !== String(params[0]));
      invalidateD1Cache(table);
      scheduleSnapshotSave();
    }
    return { success: true, results: [], meta: { fromSnapshot: true } };
  }

  return { success: true, results: [], meta: { fromSnapshot: true } };
}

/**
 * Executes one SQL query against Cloudflare D1 via REST API (with quota-limit fallback to encrypted R2 snapshot).
 */
export async function d1Query(sql, params = [], opts = {}) {
  const normalizedParams = (params || []).map((p) => {
    if (p === undefined) return null;
    if (typeof p === 'boolean') return p ? 1 : 0;
    if (p !== null && typeof p === 'object') return JSON.stringify(p);
    return p;
  });

  const mutatedTable = detectMutatedTable(sql);
  // Append-only analytics inserts into events/visitors should NOT wipe read/count caches on every hit
  const isAppendInsert = /^\s*INSERT\b/i.test(String(sql || ''));
  if (mutatedTable && !(isAppendInsert && (mutatedTable === 'events' || mutatedTable === 'visitors'))) {
    invalidateD1Cache(mutatedTable);
  }

  if (Date.now() < _d1QuotaBlockedUntil && !opts.skipSnapshotFallback) {
    return await fallbackSnapshotQuery(sql, normalizedParams);
  }

  try {
    const out = await rawD1HttpQuery(sql, normalizedParams, opts);
    if (!_indexesEnsured && !/CREATE\s+INDEX/i.test(sql)) {
      ensureD1Indexes();
    }
    return out;
  } catch (err) {
    if ((Date.now() < _d1QuotaBlockedUntil || isD1QuotaErrorMsg(err?.message)) && !opts.skipSnapshotFallback) {
      return await fallbackSnapshotQuery(sql, normalizedParams);
    }
    throw err;
  }
}

export async function d1All(sql, params = [], table = null, opts = {}) {
  const res = await d1Query(sql, params, opts);
  if (!table) return res.results;
  return res.results.map((r) => hydrateRow(table, r));
}

export async function d1First(sql, params = [], table = null, opts = {}) {
  const rows = await d1All(sql, params, table, opts);
  return rows[0] || null;
}

export async function d1Run(sql, params = []) {
  return await d1Query(sql, params);
}

/**
 * Convenience singleton helper for site_settings table.
 */
export async function d1GetSetting(key) {
  const k = String(key);
  const cKey = `setting:${k}`;
  const cached = getCachedValue(_readCache, cKey);
  if (cached !== undefined) return cached;
  const row = await d1First('SELECT key, value, updated_at FROM site_settings WHERE key = ? LIMIT 1', [k]);
  if (!row) return null;
  const parsed = safeJsonParse(row.value, null);
  setCachedValue(_readCache, cKey, parsed, TABLE_CACHE_TTL_MS.site_settings, 'site_settings');
  return parsed;
}

export async function d1SetSetting(key, value) {
  const nowIso = new Date().toISOString();
  const strVal = typeof value === 'string' ? value : JSON.stringify(value ?? {});
  invalidateD1Cache('site_settings');
  await d1Run(
    `INSERT INTO site_settings (key, value, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    [String(key), strVal, nowIso]
  );
  return true;
}

/**
 * Publishes strictly public, non-sensitive store JSON caches to Cloudflare R2
 * (zero database egress on storefront/checkout reads).
 */
export const PUBLIC_SETTING_KEYS = ['banner', 'hero', 'settings', 'payment', 'faq', 'testimonials', 'tg_support_contact', 'growth_config'];

let _syncInFlight = null;
let _lastMetricsAt = 0;
let _lastMetricsData = { ordersMap: {}, metricsMap: {} };

export async function syncStoreCacheToR2() {
  if (_syncInFlight) return _syncInFlight;
  _syncInFlight = (async () => {
    try {
      const needMetricsRefresh = (Date.now() - _lastMetricsAt) > 3600000;
      const metricsSinceIso = new Date(Date.now() - 30 * 86400000).toISOString();
      const [products, categories, settingRows, orderCounts, eventCounts] = await Promise.all([
        d1All('SELECT * FROM products ORDER BY display_order ASC, created_at ASC', [], 'products'),
        d1All('SELECT * FROM categories ORDER BY display_order ASC, created_at ASC', [], 'categories'),
        d1All(
          `SELECT key, value, updated_at FROM site_settings WHERE key IN (${PUBLIC_SETTING_KEYS.map(() => '?').join(',')})`,
          PUBLIC_SETTING_KEYS
        ),
        needMetricsRefresh ? d1All(`SELECT product_id, COUNT(*) AS cnt FROM orders WHERE status IN ('approved','completed','paid') GROUP BY product_id`) : Promise.resolve(null),
        needMetricsRefresh ? d1All(`SELECT product_id, event_type, COUNT(*) AS cnt FROM events WHERE created_at >= ? GROUP BY product_id, event_type`, [metricsSinceIso]) : Promise.resolve(null),
      ]);

      const activeProducts = products.filter((p) => !p.status || p.status === 'active');
      const settingsObj = {};
      for (const row of settingRows) {
        settingsObj[row.key] = safeJsonParse(row.value, {});
      }

      if (needMetricsRefresh && orderCounts && eventCounts) {
        const ordersMap = {};
        for (const oc of orderCounts) {
          const pid = String(oc.product_id || '').trim();
          if (pid) ordersMap[pid] = Number(oc.cnt) || 0;
        }
        const metricsMap = {};
        for (const ec of eventCounts) {
          const pid = String(ec.product_id || '').trim();
          const et = String(ec.event_type || '').toLowerCase();
          if (!pid) continue;
          if (!metricsMap[pid]) metricsMap[pid] = { views: 0, likes: 0, clicks: 0, shares: 0 };
          const n = Number(ec.cnt) || 0;
          if (et.includes('view')) metricsMap[pid].views += n;
          else if (et.includes('like')) metricsMap[pid].likes += n;
          else if (et.includes('share')) metricsMap[pid].shares += n;
          else if (et.includes('click') || et.includes('order') || et.includes('buy')) metricsMap[pid].clicks += n;
        }
        _lastMetricsData = { ordersMap, metricsMap };
        _lastMetricsAt = Date.now();
      }
      const { ordersMap, metricsMap } = _lastMetricsData;

      const generatedAt = Date.now();
      const maxProdUpd = activeProducts.reduce((m, p) => (String(p.updated_at || '') > m ? String(p.updated_at || '') : m), '');
      const maxCatUpd = categories.reduce((m, c) => (String(c.updated_at || '') > m ? String(c.updated_at || '') : m), '');
      const catalogVersion = `${activeProducts.length}_${categories.length}_${maxProdUpd}_${maxCatUpd}`;
      const maxSetUpd = settingRows.reduce((m, s) => (String(s.updated_at || '') > m ? String(s.updated_at || '') : m), '');
      const settingsVersion = `${settingRows.length}_${maxSetUpd}`;

      const catalogPayload = JSON.stringify({
        catalogVersion,
        generatedAt,
        productsCount: activeProducts.length,
        categoriesCount: categories.length,
        products: activeProducts,
        categories,
      });
      const settingsPayload = JSON.stringify({
        settingsVersion,
        generatedAt,
        settings: settingsObj,
      });
      const metricsPayload = JSON.stringify({
        generatedAt,
        ordersMap,
        metricsMap,
      });

      const jsonCacheHeader = 'public, max-age=120, stale-while-revalidate=600';
      const settingsCacheHeader = 'public, max-age=15, stale-while-revalidate=60';
      await Promise.all([
        uploadBufferToR2('cache/catalog.json', Buffer.from(catalogPayload, 'utf8'), 'application/json; charset=utf-8', jsonCacheHeader),
        uploadBufferToR2('cache/settings.json', Buffer.from(settingsPayload, 'utf8'), 'application/json; charset=utf-8', settingsCacheHeader),
        uploadBufferToR2('cache/metrics.json', Buffer.from(metricsPayload, 'utf8'), 'application/json; charset=utf-8', 'public, max-age=60, stale-while-revalidate=300'),
      ]);

      const cfg = getR2Config();
      if (Date.now() >= _d1QuotaBlockedUntil && (Date.now() - (_snapshotMem?.generatedAt || 0)) > 7200000) {
        refreshEncryptedSnapshotFromD1(products, categories).catch(() => {});
      }
      return {
        success: true,
        generatedAt,
        baseUrl: `${cfg.publicUrl}/cache`,
        counts: { products: activeProducts.length, categories: categories.length },
      };
    } catch (err) {
      console.warn('[syncStoreCacheToR2 Error]:', err.message);
      return { success: false, error: err.message };
    } finally {
      _syncInFlight = null;
    }
  })();
  return _syncInFlight;
}

async function refreshEncryptedSnapshotFromD1(preloadedProducts = null, preloadedCategories = null) {
  if (Date.now() < _d1QuotaBlockedUntil) return false;
  try {
    const [products, categories, orders, siteSettings, visitors, nonViewEvents, viewEvents] = await Promise.all([
      preloadedProducts ? Promise.resolve(preloadedProducts) : d1All('SELECT * FROM products ORDER BY display_order ASC', [], 'products', { skipSnapshotFallback: true }),
      preloadedCategories ? Promise.resolve(preloadedCategories) : d1All('SELECT * FROM categories ORDER BY display_order ASC', [], 'categories', { skipSnapshotFallback: true }),
      d1All('SELECT * FROM orders ORDER BY created_at DESC LIMIT 300', [], 'orders', { skipSnapshotFallback: true }),
      d1All('SELECT key, value, updated_at FROM site_settings', [], null, { skipSnapshotFallback: true }),
      d1All('SELECT * FROM visitors ORDER BY created_at DESC LIMIT 500', [], 'visitors', { skipSnapshotFallback: true }),
      d1All("SELECT * FROM events WHERE event_type != 'product_view' ORDER BY created_at DESC LIMIT 500", [], 'events', { skipSnapshotFallback: true }),
      d1All("SELECT * FROM events WHERE event_type = 'product_view' ORDER BY created_at DESC LIMIT 200", [], 'events', { skipSnapshotFallback: true }),
    ]);
    const snap = {
      generatedAt: Date.now(),
      totals: {
        visitors: visitors.length,
        events: nonViewEvents.length + viewEvents.length,
        nonViewEvents: nonViewEvents.length,
      },
      tables: {
        products: products.map((r) => rawRowForSnapshot('products', r)),
        categories: categories.map((r) => rawRowForSnapshot('categories', r)),
        orders: orders.map((r) => rawRowForSnapshot('orders', r)),
        site_settings: siteSettings.map((r) => rawRowForSnapshot('site_settings', r)),
        visitors: visitors.map((r) => rawRowForSnapshot('visitors', r)),
        events: [...nonViewEvents, ...viewEvents].map((r) => rawRowForSnapshot('events', r)),
      },
    };
    _snapshotMem = snap;
    const enc = encryptSnapshotPayload(snap);
    await uploadBufferToR2(SNAPSHOT_R2_KEY, enc, 'application/octet-stream', 'private, max-age=0, no-store');
    return true;
  } catch (_) {
    return false;
  }
}

function parsePostgrestFilter(key, val, whereClauses, params) {
  if (key === 'select' || key === 'order' || key === 'limit' || key === 'offset') return;
  const col = key.replace(/[^a-zA-Z0-9_]/g, '');
  if (!col) return;
  const s = String(val || '');
  if (s.startsWith('eq.')) {
    whereClauses.push(`${col} = ?`);
    params.push(s.slice(3));
  } else if (s.startsWith('neq.')) {
    whereClauses.push(`${col} != ?`);
    params.push(s.slice(4));
  } else if (s.startsWith('ilike.')) {
    whereClauses.push(`LOWER(${col}) LIKE LOWER(?)`);
    params.push(s.slice(6).replace(/\*/g, '%'));
  } else if (s.startsWith('like.')) {
    whereClauses.push(`${col} LIKE ?`);
    params.push(s.slice(5).replace(/\*/g, '%'));
  } else if (s.startsWith('in.(') && s.endsWith(')')) {
    const items = s.slice(4, -1).split(',').map((x) => x.trim().replace(/^["']|["']$/g, '')).filter(Boolean);
    if (items.length) {
      whereClauses.push(`${col} IN (${items.map(() => '?').join(',')})`);
      items.forEach((x) => params.push(x));
    }
  }
}

function normalizeRowForD1Insert(table, raw) {
  const nowIso = new Date().toISOString();
  const obj = { ...(raw || {}) };
  if (table === 'site_settings') {
    return {
      key: String(obj.key || ''),
      value: typeof obj.value === 'string' ? obj.value : JSON.stringify(obj.value ?? {}),
      updated_at: obj.updated_at || nowIso,
    };
  }
  if (table === 'products') {
    const d = unwrapNestedData(obj.data);
    return {
      id: String(obj.id || d.id || `prod_${Date.now()}`),
      slug: obj.slug || d.slug || String(obj.id || ''),
      title: obj.title || d.title || d.name || 'Product',
      category: obj.category ?? d.category ?? '',
      price_inr: Number(obj.price_inr ?? d.priceINR ?? 0) || 0,
      price_usd: Number(obj.price_usd ?? d.priceUSD ?? 0) || 0,
      original_price_inr: Number(obj.original_price_inr ?? d.originalPriceINR ?? 0) || 0,
      original_price_usd: Number(obj.original_price_usd ?? d.originalPriceUSD ?? 0) || 0,
      rating: Number(obj.rating ?? d.rating ?? 4.9) || 4.9,
      reviews_count: parseInt(obj.reviews_count ?? d.reviewsCount ?? 0, 10) || 0,
      badge: obj.badge ?? d.badge ?? '',
      image: obj.image ?? d.image ?? '',
      images: typeof obj.images === 'string' ? obj.images : JSON.stringify(obj.images || d.images || []),
      gallery_images: typeof obj.gallery_images === 'string' ? obj.gallery_images : JSON.stringify(obj.gallery_images || d.galleryImages || []),
      video: obj.video ?? d.video ?? '',
      videos: typeof obj.videos === 'string' ? obj.videos : JSON.stringify(obj.videos || d.videos || []),
      tiers: typeof obj.tiers === 'string' ? obj.tiers : JSON.stringify(obj.tiers || d.tiers || []),
      status: obj.status || d.status || 'active',
      display_order: Number(obj.display_order ?? d.displayOrder ?? 0) || 0,
      data: JSON.stringify(d),
      created_at: obj.created_at || nowIso,
      updated_at: obj.updated_at || nowIso,
    };
  }
  if (table === 'orders') {
    const pp = obj.payment_proof ?? (obj.data && typeof obj.data === 'object' ? obj.data.paymentProof : '') ?? '';
    const d = sanitizeOrderData(obj.data, pp);
    return {
      id: String(obj.id || obj.order_id || d.orderId || `ord_${Date.now()}`),
      order_id: String(obj.order_id || obj.id || d.orderId || ''),
      customer_name: obj.customer_name ?? d.customerName ?? '',
      customer_email: obj.customer_email ?? d.customerEmail ?? '',
      customer_phone: obj.customer_phone ?? d.customerPhone ?? '',
      product_id: obj.product_id ?? d.productId ?? '',
      product_title: obj.product_title ?? d.productName ?? '',
      amount: Number(obj.amount ?? 0) || 0,
      currency: obj.currency || 'INR',
      payment_method: obj.payment_method ?? d.paymentMethod ?? '',
      payment_proof: pp,
      utr: obj.utr ?? d.utr ?? '',
      status: obj.status || d.status || 'pending',
      rejection_reason: obj.rejection_reason ?? d.rejectionReason ?? '',
      channel_link: obj.channel_link ?? d.channelLink ?? '',
      data: JSON.stringify(d),
      created_at: obj.created_at || nowIso,
      updated_at: obj.updated_at || nowIso,
    };
  }
  if (table === 'visitors') {
    return {
      visitor_id: obj.visitor_id || '',
      page: obj.page || 'index',
      referrer: obj.referrer || '',
      user_agent: obj.user_agent || '',
      ip: obj.ip || '',
      data: typeof obj.data === 'string' ? obj.data : JSON.stringify(obj.data || {}),
      created_at: obj.created_at || nowIso,
    };
  }
  if (table === 'events') {
    return {
      event_type: obj.event_type || 'order_click',
      product_id: obj.product_id || '',
      product_title: obj.product_title || '',
      visitor_id: obj.visitor_id || '',
      data: typeof obj.data === 'string' ? obj.data : JSON.stringify(obj.data || {}),
      created_at: obj.created_at || nowIso,
    };
  }
  return obj;
}

const TABLE_COLUMNS = {
  products: new Set(['id', 'slug', 'title', 'category', 'price_inr', 'price_usd', 'original_price_inr', 'original_price_usd', 'rating', 'reviews_count', 'badge', 'image', 'images', 'gallery_images', 'video', 'videos', 'tiers', 'status', 'display_order', 'data', 'created_at', 'updated_at']),
  categories: new Set(['id', 'name', 'slug', 'image', 'badge', 'display_order', 'data', 'created_at', 'updated_at']),
  orders: new Set(['id', 'order_id', 'customer_name', 'customer_email', 'customer_phone', 'product_id', 'product_title', 'amount', 'currency', 'payment_method', 'payment_proof', 'utr', 'status', 'rejection_reason', 'channel_link', 'data', 'created_at', 'updated_at']),
  visitors: new Set(['id', 'visitor_id', 'page', 'referrer', 'user_agent', 'ip', 'data', 'created_at']),
  events: new Set(['id', 'event_type', 'product_id', 'product_title', 'visitor_id', 'data', 'created_at']),
  site_settings: new Set(['key', 'value', 'updated_at']),
};

function matchesRestFilterExpr(row, col, expr) {
  const val = row?.[col];
  const s = String(expr || '');
  if (s.startsWith('eq.')) return String(val ?? '') === s.slice(3);
  if (s.startsWith('neq.')) return String(val ?? '') !== s.slice(4);
  if (s.startsWith('ilike.') || s.startsWith('like.')) {
    const pattern = s.replace(/^i?like\./, '').replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/%/g, '.*');
    return new RegExp(`^${pattern}$`, s.startsWith('ilike.') ? 'i' : '').test(String(val ?? ''));
  }
  if (s.startsWith('in.(') && s.endsWith(')')) {
    const items = new Set(s.slice(4, -1).split(',').map((x) => x.trim().replace(/^["']|["']$/g, '')).filter(Boolean));
    return items.has(String(val ?? ''));
  }
  return true;
}

async function queryRestFromSnapshot(table, parsed, allowedCols, pickedCols, limitVal, offsetVal, wantsExactCount) {
  const snap = await loadSnapshotMem();
  if (!snap || !snap.tables) {
    throw new Error('D1 quota exceeded and encrypted R2 snapshot unavailable');
  }
  const srcRows = Array.isArray(snap.tables[table]) ? snap.tables[table] : [];
  let filtered = srcRows.filter((row) => {
    for (const [k, v] of parsed.searchParams.entries()) {
      if (k === 'select' || k === 'order' || k === 'limit' || k === 'offset') continue;
      if (k === 'or' && v.startsWith('(') && v.endsWith(')')) {
        const inner = v.slice(1, -1).split(',');
        const ok = inner.some((expr) => {
          const idx = expr.indexOf('.');
          if (idx <= 0) return false;
          let c = expr.slice(0, idx).replace(/[^a-zA-Z0-9_]/g, '');
          if (table === 'products' && c === 'product_id') c = 'slug';
          return matchesRestFilterExpr(row, c, expr.slice(idx + 1));
        });
        if (!ok) return false;
      } else {
        const c = k.replace(/[^a-zA-Z0-9_]/g, '');
        if (c && !matchesRestFilterExpr(row, c, v)) return false;
      }
    }
    return true;
  });

  let totalCnt = filtered.length;
  if (wantsExactCount && snap.totals) {
    const hasFilter = Array.from(parsed.searchParams.keys()).some((k) => !['select', 'order', 'limit', 'offset'].includes(k));
    if (table === 'visitors' && !hasFilter && snap.totals.visitors) totalCnt = snap.totals.visitors;
    else if (table === 'events' && parsed.searchParams.get('event_type') === 'neq.product_view' && snap.totals.nonViewEvents) totalCnt = snap.totals.nonViewEvents;
    else if (table === 'events' && !hasFilter && snap.totals.events) totalCnt = snap.totals.events;
  }

  const orderRaw = parsed.searchParams.get('order') || '';
  if (orderRaw) {
    const parts = orderRaw.split('.').filter(Boolean);
    let col = parts[0].replace(/[^a-zA-Z0-9_]/g, '');
    if (col === 'last_seen_at' && !allowedCols.has(col) && allowedCols.has('created_at')) col = 'created_at';
    const desc = String(parts[1] || 'asc').toUpperCase() === 'DESC';
    if (col && allowedCols.has(col)) {
      filtered = [...filtered].sort((a, b) => {
        const va = a?.[col] ?? '';
        const vb = b?.[col] ?? '';
        if (typeof va === 'number' && typeof vb === 'number') return desc ? vb - va : va - vb;
        return desc ? String(vb).localeCompare(String(va)) : String(va).localeCompare(String(vb));
      });
    }
  }

  const off = Number.isFinite(offsetVal) && offsetVal > 0 ? offsetVal : 0;
  const lim = Number.isFinite(limitVal) && limitVal > 0 ? Math.min(limitVal, 5000) : filtered.length;
  const sliced = filtered.slice(off, off + lim).map((r) => {
    const raw = rawRowForSnapshot(table, r);
    if (pickedCols && pickedCols.length > 0) {
      const projected = {};
      for (const c of pickedCols) {
        if (c in raw) projected[c] = raw[c];
      }
      return hydrateRow(table, projected);
    }
    return hydrateRow(table, raw);
  });

  return { rows: sliced, totalCnt };
}

/**
 * Drop-in PostgREST-compatible wrapper backed by Cloudflare D1 for complex routes like bot.js.
 */
export async function d1RestFetch(urlOrPath, options = {}) {
  const ALLOWED = new Set(['products', 'categories', 'orders', 'site_settings', 'visitors', 'events']);
  try {
    const parsed = new URL(String(urlOrPath), 'https://d1.local');
    const match = parsed.pathname.match(/\/rest\/v1\/([a-zA-Z0-9_]+)/);
    const table = match ? match[1] : '';
    if (!ALLOWED.has(table)) {
      return new Response(JSON.stringify({ error: `Unsupported table: ${table}` }), { status: 400 });
    }
    const method = String(options.method || 'GET').toUpperCase();
    const whereClauses = [];
    const params = [];

    for (const [k, v] of parsed.searchParams.entries()) {
      if (k === 'or' && v.startsWith('(') && v.endsWith(')')) {
        const inner = v.slice(1, -1).split(',');
        const subClauses = [];
        inner.forEach((expr) => {
          const idx = expr.indexOf('.');
          if (idx > 0) {
            let c = expr.slice(0, idx).replace(/[^a-zA-Z0-9_]/g, '');
            if (table === 'products' && c === 'product_id') c = 'slug';
            const rest = expr.slice(idx + 1);
            if (rest.startsWith('eq.')) {
              subClauses.push(`${c} = ?`);
              params.push(rest.slice(3));
            } else if (rest.startsWith('ilike.')) {
              subClauses.push(`LOWER(${c}) LIKE LOWER(?)`);
              params.push(rest.slice(6).replace(/\*/g, '%'));
            }
          }
        });
        if (subClauses.length) whereClauses.push(`(${subClauses.join(' OR ')})`);
      } else {
        parsePostgrestFilter(k, v, whereClauses, params);
      }
    }

    const whereSql = whereClauses.length ? `WHERE ${whereClauses.join(' AND ')}` : '';

    if (method === 'GET') {
      const allowedCols = TABLE_COLUMNS[table] || new Set();
      const selectRaw = parsed.searchParams.get('select') || '*';
      let selectSql = '*';
      let pickedCols = null;
      if (selectRaw && selectRaw.trim() !== '*') {
        const picked = selectRaw
          .split(',')
          .map((c) => c.trim().split(':')[0].split('(')[0].replace(/[^a-zA-Z0-9_]/g, ''))
          .filter((c) => c && allowedCols.has(c));
        if (picked.length > 0) {
          pickedCols = Array.from(new Set(picked));
          selectSql = pickedCols.join(', ');
        }
      }

      const orderRaw = parsed.searchParams.get('order') || '';
      let orderSql = '';
      if (orderRaw) {
        const parts = orderRaw.split('.').filter(Boolean);
        let col = parts[0].replace(/[^a-zA-Z0-9_]/g, '');
        if (col === 'last_seen_at' && !allowedCols.has(col) && allowedCols.has('created_at')) {
          col = 'created_at';
        }
        const dir = String(parts[1] || 'asc').toUpperCase() === 'DESC' ? 'DESC' : 'ASC';
        if (col && allowedCols.has(col)) {
          orderSql = `ORDER BY ${col} ${dir}`;
        }
      }
      const limitVal = parseInt(parsed.searchParams.get('limit') || '', 10);
      const offsetVal = parseInt(parsed.searchParams.get('offset') || '', 10);
      const limitSql = Number.isFinite(limitVal) && limitVal > 0 ? `LIMIT ${Math.min(limitVal, 5000)}` : '';
      const offsetSql = Number.isFinite(offsetVal) && offsetVal > 0 ? `OFFSET ${offsetVal}` : '';
      const cacheKey = `rest:${table}:${parsed.searchParams.toString()}`;
      const preferHdr = String(options.headers?.Prefer || options.headers?.prefer || '').toLowerCase();
      const wantsExactCount = preferHdr.includes('count=exact');

      let rows = getCachedValue(_readCache, cacheKey);
      let snapTotalCnt = null;
      if (rows === undefined) {
        const useSnapDirectly = Date.now() < _d1QuotaBlockedUntil;
        if (useSnapDirectly) {
          const snapRes = await queryRestFromSnapshot(table, parsed, allowedCols, pickedCols, limitVal, offsetVal, wantsExactCount);
          rows = snapRes.rows;
          snapTotalCnt = snapRes.totalCnt;
        } else {
          try {
            rows = await d1All(`SELECT ${selectSql} FROM ${table} ${whereSql} ${orderSql} ${limitSql} ${offsetSql}`, params, table, { skipSnapshotFallback: true });
          } catch (err) {
            if (isD1QuotaErrorMsg(err?.message) || Date.now() < _d1QuotaBlockedUntil) {
              const snapRes = await queryRestFromSnapshot(table, parsed, allowedCols, pickedCols, limitVal, offsetVal, wantsExactCount);
              rows = snapRes.rows;
              snapTotalCnt = snapRes.totalCnt;
            } else {
              throw err;
            }
          }
        }
        setCachedValue(_readCache, cacheKey, rows, TABLE_CACHE_TTL_MS[table] || 30000, table);
      }

      const respHeaders = { 'Content-Type': 'application/json' };
      if (wantsExactCount) {
        const cntKey = `${table}:cnt:${whereSql}:${JSON.stringify(params)}`;
        let totalCnt = snapTotalCnt !== null ? snapTotalCnt : getCachedValue(_countCache, cntKey);
        if (totalCnt === undefined || totalCnt === null) {
          if (Date.now() < _d1QuotaBlockedUntil) {
            const snapRes = await queryRestFromSnapshot(table, parsed, allowedCols, pickedCols, 1, 0, true);
            totalCnt = snapRes.totalCnt;
          } else {
            const cntRow = await d1First(`SELECT COUNT(*) AS cnt FROM ${table} ${whereSql}`, params);
            totalCnt = Number(cntRow?.cnt) || rows.length;
          }
          setCachedValue(_countCache, cntKey, totalCnt, 900000, table);
        }
        respHeaders['Content-Range'] = `0-${Math.max(0, rows.length - 1)}/${totalCnt}`;
      }
      return new Response(JSON.stringify(rows), { status: 200, headers: respHeaders });
    }

    let bodyObj = options.body;
    if (typeof bodyObj === 'string') {
      try { bodyObj = JSON.parse(bodyObj); } catch (_) { bodyObj = {}; }
    }

    if (method === 'POST') {
      const items = Array.isArray(bodyObj) ? bodyObj : [bodyObj];
      const inserted = [];
      for (const rawItem of items) {
        const row = normalizeRowForD1Insert(table, rawItem);
        const cols = Object.keys(row);
        const vals = Object.values(row);
        if (table === 'visitors' || table === 'events') {
          await d1Run(`INSERT INTO ${table} (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`, vals);
        } else {
          const pk = table === 'site_settings' ? 'key' : 'id';
          const updates = cols.filter((c) => c !== pk).map((c) => `${c} = excluded.${c}`).join(',');
          await d1Run(
            `INSERT INTO ${table} (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')}) ON CONFLICT(${pk}) DO UPDATE SET ${updates}`,
            vals
          );
        }
        inserted.push(row);
      }
      const keyList = inserted.map((r) => String(r.key || '')).filter(Boolean);
      const shouldSync = table === 'products' || table === 'categories' || table === 'orders' ||
        (table === 'site_settings' && keyList.some((k) => PUBLIC_SETTING_KEYS.includes(k)));
      if (shouldSync) syncStoreCacheToR2().catch(() => {});
      return new Response(JSON.stringify(inserted), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }

    if (method === 'PATCH') {
      const allowedCols = TABLE_COLUMNS[table] || new Set();
      const patch = { ...(bodyObj || {}) };
      delete patch.id;
      delete patch.key;
      patch.updated_at = new Date().toISOString();
      const cols = Object.keys(patch)
        .map((c) => c.replace(/[^a-zA-Z0-9_]/g, ''))
        .filter((c) => c && (!allowedCols.size || allowedCols.has(c)));
      if (cols.length && whereSql) {
        const setSql = cols.map((c) => `${c} = ?`).join(',');
        const setParams = cols.map((c) => {
          const v = patch[c];
          if (v !== null && typeof v === 'object') return JSON.stringify(v);
          return v;
        });
        await d1Run(`UPDATE ${table} SET ${setSql} ${whereSql}`, [...setParams, ...params]);
        if (table === 'products' || table === 'categories' || table === 'orders') {
          syncStoreCacheToR2().catch(() => {});
        }
      }
      return new Response(JSON.stringify([patch]), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }

    if (method === 'DELETE') {
      if (whereSql) {
        await d1Run(`DELETE FROM ${table} ${whereSql}`, params);
      }
      return new Response(JSON.stringify({ success: true }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }

    return new Response(JSON.stringify({ error: 'Method not supported' }), { status: 405 });
  } catch (err) {
    return new Response(JSON.stringify({ error: err.message }), { status: 500 });
  }
}
