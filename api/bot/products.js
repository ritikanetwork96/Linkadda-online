import crypto from 'node:crypto';
import { handleCors } from '../_utils.js';
import { d1All } from '../_d1.js';

function safeTimingEqual(a, b) {
  const bufA = Buffer.from(String(a || ''), 'utf8');
  const bufB = Buffer.from(String(b || ''), 'utf8');
  if (!bufA.length || bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function parsePriceNumber(val) {
  if (typeof val === 'number' && Number.isFinite(val)) return Math.round(val);
  const cleaned = String(val ?? '').replace(/[^0-9.]/g, '');
  const num = parseFloat(cleaned);
  return Number.isFinite(num) ? Math.round(num) : 0;
}

function extractHighlights(row, pd) {
  const rawList = Array.isArray(pd.highlights)
    ? pd.highlights
    : (Array.isArray(pd.features) ? pd.features : null);

  if (rawList && rawList.length) {
    return rawList
      .map(item => String(item || '').trim())
      .filter(Boolean)
      .slice(0, 10);
  }

  const out = [];
  const pushParts = (raw) => {
    if (!raw) return;
    String(raw)
      .split(/[\r\n,|]+/)
      .map(s => s.trim())
      .filter(Boolean)
      .forEach(s => {
        if (!out.includes(s)) out.push(s);
      });
  };

  if (typeof pd.highlights === 'string') pushParts(pd.highlights);
  if (!out.length && pd.creators) pushParts(pd.creators);
  if (out.length < 4 && pd.platforms) pushParts(pd.platforms);
  if (!out.length && row.badge) out.push(String(row.badge).trim());

  return out.slice(0, 8);
}

function resolveBaseUrl(req) {
  const headers = req?.headers || {};
  const host = headers['x-forwarded-host'] || headers.host;
  if (host && !String(host).includes('localhost') && !String(host).includes('127.0.0.1')) {
    const proto = headers['x-forwarded-proto'] || 'https';
    return `${proto}://${host}`.replace(/\/+$/, '');
  }
  const envUrl = process.env.RENDER_EXTERNAL_URL || process.env.APP_URL || 'https://linkadda-online.onrender.com';
  return String(envUrl).replace(/\/+$/, '');
}

export default async function handler(req, res) {
  if (handleCors(req, res, 'GET, OPTIONS')) return;

  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET, OPTIONS');
    return res.status(405).json({ error: 'Method not allowed. This endpoint is strictly read-only.' });
  }

  const expectedKey = String(process.env.STORE_BOT_API_KEY || '').trim();
  const authHeader = String(req.headers?.authorization || req.headers?.Authorization || '').trim();
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  const providedKey = match ? match[1].trim() : '';

  if (!expectedKey || !providedKey || !safeTimingEqual(providedKey, expectedKey)) {
    return res.status(401).json({ error: 'Unauthorized: missing or invalid Bearer API key.' });
  }

  try {
    const rows = await d1All('SELECT * FROM products ORDER BY display_order ASC, created_at ASC', [], 'products');
    const baseUrl = resolveBaseUrl(req);

    const products = (Array.isArray(rows) ? rows : []).map((row) => {
      const pd = (row?.data && typeof row.data === 'object') ? row.data : {};
      const rawId = String(row.id || '').trim();
      const publicId = String(row.slug || rawId).trim();
      const linkId = encodeURIComponent(rawId || publicId);
      const statusStr = String(row.status || pd.status || 'active').trim().toLowerCase();
      const badgeStr = String(row.badge || pd.badge || '').trim();

      const price = parsePriceNumber(row.price_inr ?? pd.priceINR ?? pd.price_inr ?? pd.price ?? 0);
      const origRaw = parsePriceNumber(row.original_price_inr ?? pd.originalPriceINR ?? pd.original_price_inr ?? pd.originalPrice ?? 0);
      const originalPrice = origRaw > price ? origRaw : price;

      return {
        id: publicId,
        name: String(row.title || pd.title || pd.name || publicId).trim(),
        category: String(row.category || pd.category || 'General').trim() || 'General',
        description: String(pd.description || pd.summary || '').trim(),
        highlights: extractHighlights(row, pd),
        price,
        originalPrice,
        featured: Boolean(pd.featured || pd.isFeatured || /featured|vip|hot|popular|top/i.test(badgeStr)),
        active: !['hidden', 'deleted', 'inactive', 'draft'].includes(statusStr),
        previewUrl: `${baseUrl}/?productId=${linkId}`,
        buyUrl: `${baseUrl}/payment?productId=${linkId}`,
      };
    });

    const payloadJson = JSON.stringify({ products });
    const etag = `W/"${crypto.createHash('sha1').update(payloadJson).digest('hex').slice(0, 16)}"`;
    res.setHeader('ETag', etag);
    res.setHeader('Cache-Control', 'private, max-age=60');
    if (String(req.headers?.['if-none-match'] || '').trim() === etag) {
      res.statusCode = 304;
      return res.end();
    }
    return res.status(200).json({ products });
  } catch (err) {
    console.error('[GET /api/bot/products] Error:', err.message);
    return res.status(500).json({ error: 'Failed to load products catalog.' });
  }
}

