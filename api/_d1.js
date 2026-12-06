import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { uploadBufferToR2, getR2Config } from './_r2.js';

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

/**
 * Executes one SQL query against Cloudflare D1 via REST API.
 */
export async function d1Query(sql, params = [], opts = {}) {
  const { accountId, databaseId, apiToken } = getD1Config();
  if (!accountId || !databaseId || !apiToken) {
    throw new Error('Cloudflare D1 credentials are not configured (CLOUDFLARE_ACCOUNT_ID, CLOUDFLARE_D1_DATABASE_ID, CLOUDFLARE_API_TOKEN).');
  }

  const normalizedParams = (params || []).map((p) => {
    if (p === undefined) return null;
    if (typeof p === 'boolean') return p ? 1 : 0;
    if (p !== null && typeof p === 'object') return JSON.stringify(p);
    return p;
  });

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
    throw new Error(`D1 Query Failed: ${errMsg}`);
  }

  // REST /query returns result array of statement outputs
  const first = Array.isArray(json.result) ? json.result[0] : json.result;
  return {
    success: true,
    results: Array.isArray(first?.results) ? first.results : [],
    meta: first?.meta || {},
  };
}

export async function d1All(sql, params = [], table = null) {
  const res = await d1Query(sql, params);
  if (!table) return res.results;
  return res.results.map((r) => hydrateRow(table, r));
}

export async function d1First(sql, params = [], table = null) {
  const rows = await d1All(sql, params, table);
  return rows[0] || null;
}

export async function d1Run(sql, params = []) {
  return await d1Query(sql, params);
}

/**
 * Convenience singleton helper for site_settings table.
 */
export async function d1GetSetting(key) {
  const row = await d1First('SELECT key, value, updated_at FROM site_settings WHERE key = ? LIMIT 1', [String(key)]);
  if (!row) return null;
  return safeJsonParse(row.value, null);
}

export async function d1SetSetting(key, value) {
  const nowIso = new Date().toISOString();
  const strVal = typeof value === 'string' ? value : JSON.stringify(value ?? {});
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
export const PUBLIC_SETTING_KEYS = ['banner', 'hero', 'settings', 'payment', 'faq', 'testimonials', 'tg_support_contact'];

let _syncInFlight = null;
export async function syncStoreCacheToR2() {
  if (_syncInFlight) return _syncInFlight;
  _syncInFlight = (async () => {
    try {
      const [products, categories, settingRows, orderCounts, eventCounts] = await Promise.all([
        d1All('SELECT * FROM products ORDER BY display_order ASC, created_at ASC', [], 'products'),
        d1All('SELECT * FROM categories ORDER BY display_order ASC, created_at ASC', [], 'categories'),
        d1All(
          `SELECT key, value, updated_at FROM site_settings WHERE key IN (${PUBLIC_SETTING_KEYS.map(() => '?').join(',')})`,
          PUBLIC_SETTING_KEYS
        ),
        d1All(`SELECT product_id, COUNT(*) AS cnt FROM orders WHERE status IN ('approved','completed','paid') GROUP BY product_id`),
        d1All(`SELECT product_id, event_type, COUNT(*) AS cnt FROM events GROUP BY product_id, event_type`),
      ]);

      const activeProducts = products.filter((p) => !p.status || p.status === 'active');
      const settingsObj = {};
      for (const row of settingRows) {
        settingsObj[row.key] = safeJsonParse(row.value, {});
      }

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
      await Promise.all([
        uploadBufferToR2('cache/catalog.json', Buffer.from(catalogPayload, 'utf8'), 'application/json; charset=utf-8', jsonCacheHeader),
        uploadBufferToR2('cache/settings.json', Buffer.from(settingsPayload, 'utf8'), 'application/json; charset=utf-8', jsonCacheHeader),
        uploadBufferToR2('cache/metrics.json', Buffer.from(metricsPayload, 'utf8'), 'application/json; charset=utf-8', 'public, max-age=60, stale-while-revalidate=300'),
      ]);

      const cfg = getR2Config();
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
      if (selectRaw && selectRaw.trim() !== '*') {
        const picked = selectRaw
          .split(',')
          .map((c) => c.trim().split(':')[0].split('(')[0].replace(/[^a-zA-Z0-9_]/g, ''))
          .filter((c) => c && allowedCols.has(c));
        if (picked.length > 0) {
          selectSql = Array.from(new Set(picked)).join(', ');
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
      const rows = await d1All(`SELECT ${selectSql} FROM ${table} ${whereSql} ${orderSql} ${limitSql} ${offsetSql}`, params, table);

      const respHeaders = { 'Content-Type': 'application/json' };
      const preferHdr = String(options.headers?.Prefer || options.headers?.prefer || '').toLowerCase();
      if (preferHdr.includes('count=exact')) {
        const cntRow = await d1First(`SELECT COUNT(*) AS cnt FROM ${table} ${whereSql}`, params);
        const totalCnt = Number(cntRow?.cnt) || rows.length;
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
      const patch = { ...(bodyObj || {}) };
      delete patch.id;
      delete patch.key;
      patch.updated_at = new Date().toISOString();
      const cols = Object.keys(patch).map((c) => c.replace(/[^a-zA-Z0-9_]/g, '')).filter(Boolean);
      if (cols.length && whereSql) {
        const setSql = cols.map((c) => `${c} = ?`).join(',');
        const setParams = cols.map((c) => patch[c]);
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
