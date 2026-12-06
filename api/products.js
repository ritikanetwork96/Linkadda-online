import { handleCors } from './_utils.js';
import { d1Run } from './_d1.js';

export default async function handler(req, res) {
  if (handleCors(req, res, 'POST, GET, OPTIONS')) return;

  let body = (req.method === 'POST' ? req.body : req.query) || {};
  if (typeof body === 'string') {
    try { body = JSON.parse(body); } catch (_) {}
  }

  const action = String(body.action || '').trim().toLowerCase();
  const productId = String(body.productId || body.product_id || '').trim();
  const nowIso = new Date().toISOString();

  try {
    if (action === 'toggle_like') {
      const isLiked = Boolean(body.isLiked);
      await d1Run(
        `INSERT INTO events (event_type, product_id, data, created_at) VALUES (?, ?, ?, ?)`,
        ['product_like', productId || '', JSON.stringify({ eventType: 'product_like', action: 'toggle_like', productId, isLiked, timestamp: Date.now() }), nowIso]
      ).catch(() => {});
      return res.status(200).json({ success: true, productId, isLiked });
    }

    if (action === 'track_view') {
      await d1Run(
        `INSERT INTO events (event_type, product_id, data, created_at) VALUES (?, ?, ?, ?)`,
        ['product_view', productId || '', JSON.stringify({ eventType: 'product_view', action: 'track_view', productId, timestamp: Date.now() }), nowIso]
      ).catch(() => {});
      return res.status(200).json({ success: true, productId });
    }

    if (action === 'track_share' || action === 'share') {
      const productTitle = String(body.productTitle || body.product_title || '').trim();
      await d1Run(
        `INSERT INTO events (event_type, product_id, product_title, data, created_at) VALUES (?, ?, ?, ?, ?)`,
        ['product_share', productId || '', productTitle || '', JSON.stringify({ eventType: 'product_share', action: 'track_share', productId, productTitle, timestamp: Date.now() }), nowIso]
      ).catch(() => {});
      return res.status(200).json({ success: true, productId });
    }

    return res.status(200).json({ success: true, action: action || 'ok' });
  } catch (err) {
    return res.status(200).json({ success: false, error: err.message });
  }
}
