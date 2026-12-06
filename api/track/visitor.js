import { handleCors } from '../_utils.js';
import { d1Run } from '../_d1.js';

export default async function handler(req, res) {
  if (handleCors(req, res, 'POST, GET, OPTIONS')) return;

  let data = (req.method === 'POST' ? req.body : req.query) || {};
  if (typeof data === 'string') {
    try { data = JSON.parse(data); } catch (_) {}
  }

  const visitorId = String(data.visitorId || data.visitor_id || `vis_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`);
  const page = String(data.page || 'index');
  const source = String(data.source || (data.isTg ? 'mini_app' : 'website'));
  const name = String(data.name || data.tgName || '').trim();
  const username = String(data.username || data.tgUsername || '').trim().replace(/^@/, '');
  const tgUserId = data.tgUserId ? String(data.tgUserId) : null;
  const botId = data.botId ? String(data.botId) : null;
  const botUsername = data.botUsername ? String(data.botUsername) : null;
  const referrer = String(data.referrer || req.headers['referer'] || 'direct').slice(0, 255);
  const userAgent = String(data.userAgent || req.headers['user-agent'] || '').slice(0, 255);

  const eventData = {
    visitorId,
    page,
    source,
    name,
    username,
    tgUserId,
    botId,
    botUsername,
    timestamp: Date.now(),
  };

  try {
    await d1Run(
      `INSERT INTO visitors (visitor_id, page, referrer, user_agent, data, created_at) VALUES (?, ?, ?, ?, ?, ?)`,
      [visitorId, page, referrer, userAgent, JSON.stringify(eventData), new Date().toISOString()]
    );
    return res.status(200).json({ ok: true, visitorId, source });
  } catch (err) {
    return res.status(200).json({ ok: false, error: err.message, visitorId });
  }
}
