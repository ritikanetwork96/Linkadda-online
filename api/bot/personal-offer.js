import { handleCors } from '../_utils.js';
import { d1GetSetting } from '../_d1.js';

export function matchPersonalOffers(offersList, { userId = '', username = '' } = {}) {
  const uid = String(userId || '').trim().toLowerCase();
  const uname = String(username || '').replace(/^@/, '').trim().toLowerCase();
  if (!uid && !uname) return [];

  const now = Date.now();
  return (Array.isArray(offersList) ? offersList : []).filter((o) => {
    if (!o || o.active === false) return false;
    const exp = Number(o.expiresAt || 0);
    if (exp > 0 && exp <= now) return false;
    const tId = String(o.targetUserId || '').trim().toLowerCase();
    const tUn = String(o.targetUsername || '').replace(/^@/, '').trim().toLowerCase();
    return Boolean((uid && tId && uid === tId) || (uname && tUn && uname === tUn) || (uid && tUn && uid === tUn));
  });
}

export default async function handler(req, res) {
  if (handleCors(req, res, 'GET, OPTIONS')) return;
  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  try {
    const q = req.query || {};
    const userId = String(q.userId || q.tgUserId || '').trim();
    const username = String(q.username || q.tgUsername || '').replace(/^@/, '').trim();
    if (!userId && !username) {
      return res.status(200).json({ ok: true, offers: [] });
    }

    const growth = (await d1GetSetting('growth_config').catch(() => ({}))) || {};
    const matched = matchPersonalOffers(growth.personalOffers, { userId, username });

    res.setHeader('Cache-Control', 'no-store');
    return res.status(200).json({ ok: true, offers: matched });
  } catch (err) {
    return res.status(200).json({ ok: false, offers: [], error: err.message });
  }
}

