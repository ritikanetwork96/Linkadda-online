import { handleCors } from '../_utils.js';
import { d1Run } from '../_d1.js';

const _recentProductViewCache = new Map();

export default async function handler(req, res) {
  if (handleCors(req, res, 'POST, GET, OPTIONS')) return;

  let data = (req.method === 'POST' ? req.body : req.query) || {};
  if (typeof data === 'string') {
    try { data = JSON.parse(data); } catch (_) {}
  }

  const eventType = String(data.event_type || data.eventType || data.type || 'order_click').trim();
  const productId = data.product_id || data.productId || '';
  const productTitle = data.product_title || data.productTitle || data.name || data.title || '';
  const visitorId = data.visitor_id || data.visitorId || '';

  // Deduplicate high-volume product_view writes per visitor+product for 5 minutes to protect D1 quota
  if (eventType === 'product_view' && visitorId && productId) {
    const dedupKey = `${visitorId}:${productId}`;
    const lastTs = _recentProductViewCache.get(dedupKey) || 0;
    const now = Date.now();
    if (now - lastTs < 300000) {
      return res.status(200).json({ ok: true, success: true, deduplicated: true, eventType, productId });
    }
    if (_recentProductViewCache.size > 2000) _recentProductViewCache.clear();
    _recentProductViewCache.set(dedupKey, now);
  }
  const rawSrc = String(data.source || '').trim();
  const source = (rawSrc && rawSrc !== 'website') ? rawSrc : 'mini_app';
  const name = String(data.name || data.tgName || '').trim();
  const username = String(data.username || data.tgUsername || '').trim().replace(/^@/, '');
  const tgUserId = data.tgUserId || data.tg_user_id || data.telegramUserId || null;
  const botId = data.botId || data.sourceBotId || null;
  const botUsername = data.botUsername || data.sourceBotUsername || null;
  const priceINR = data.price_inr ?? data.priceINR ?? null;
  const priceUSD = data.price_usd ?? data.priceUSD ?? null;
  const page = String(data.page || 'index');
  const button = String(data.button || 'order_button');

  const eventData = {
    eventType,
    productId,
    productTitle,
    priceINR,
    priceUSD,
    source,
    name,
    username,
    tgUserId: tgUserId ? String(tgUserId) : null,
    botId,
    botUsername,
    page,
    button,
    isLiked: data.isLiked !== undefined ? Boolean(data.isLiked) : undefined,
    action: data.action || undefined,
    timestamp: Date.now(),
  };

  try {
    await d1Run(
      `INSERT INTO events (event_type, product_id, product_title, visitor_id, data, created_at) VALUES (?, ?, ?, ?, ?, ?)`,
      [eventType, String(productId || ''), String(productTitle || ''), String(visitorId || ''), JSON.stringify(eventData), new Date().toISOString()]
    );
    return res.status(200).json({ ok: true, success: true, eventType, productId, source });
  } catch (err) {
    return res.status(200).json({ ok: false, success: false, error: err.message });
  }
}
