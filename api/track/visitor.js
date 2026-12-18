import { handleCors } from '../_utils.js';
import { d1Run, d1GetSetting, d1SetSetting } from '../_d1.js';

const _recentVisitorLogCache = new Map();

export default async function handler(req, res) {
  if (handleCors(req, res, 'POST, GET, OPTIONS')) return;

  let data = (req.method === 'POST' ? req.body : req.query) || {};
  if (typeof data === 'string') {
    try { data = JSON.parse(data); } catch (_) {}
  }

  const visitorId = String(data.visitorId || data.visitor_id || `vis_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`);
  const page = String(data.page || 'index');
  const rawSrc = String(data.source || '').trim();
  const source = (rawSrc && rawSrc !== 'website') ? rawSrc : 'mini_app';

  // Deduplicate rapid repeat visitor logs for the same visitorId+page within 10 minutes
  const visKey = `${visitorId}:${page}`;
  const now = Date.now();
  const prevVisTs = _recentVisitorLogCache.get(visKey) || 0;
  if (now - prevVisTs < 600000) {
    return res.status(200).json({ ok: true, deduplicated: true, visitorId, source });
  }
  if (_recentVisitorLogCache.size > 2000) _recentVisitorLogCache.clear();
  _recentVisitorLogCache.set(visKey, now);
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

    // Keep D1 tg_bot_users in sync for Mini App visitors only when new or stale (>12h) to avoid unnecessary writes
    if (tgUserId && /^\d{4,}$/.test(tgUserId)) {
      try {
        const usersMap = (await d1GetSetting('tg_bot_users')) || {};
        const prev = usersMap[tgUserId] && typeof usersMap[tgUserId] === 'object' ? usersMap[tgUserId] : null;
        const cleanBotId = botId ? (botId.startsWith('bot_') ? botId : `bot_${botId}`) : (prev?.sourceBotId || '');
        const isFreshSameBot = prev && (Date.now() - (prev.updatedAt || 0) < 43200000) && (!cleanBotId || prev.bots?.[cleanBotId]);
        if (!isFreshSameBot) {
          const cleanUname = botUsername ? botUsername.replace(/^@/, '') : (prev?.sourceBotUsername || '');
          const nameParts = name ? name.split(/\s+/) : [];
          const firstName = prev?.firstName || nameParts[0] || '';
          const lastName = prev?.lastName || nameParts.slice(1).join(' ') || '';
          const botsMap = { ...(prev?.bots || {}) };
          if (cleanBotId) {
            botsMap[cleanBotId] = {
              ...(botsMap[cleanBotId] || {}),
              botId: cleanBotId,
              botUsername: cleanUname || botsMap[cleanBotId]?.botUsername || '',
              joinedAt: botsMap[cleanBotId]?.joinedAt || Date.now(),
              lastActiveAt: Date.now(),
              source: botsMap[cleanBotId]?.source || 'mini_app',
            };
          }
          usersMap[tgUserId] = {
            ...(prev || {}),
            id: tgUserId,
            firstName: firstName || prev?.firstName || (username ? `@${username}` : `User ${tgUserId}`),
            lastName: lastName || prev?.lastName || '',
            username: username || prev?.username || '',
            isAdmin: Boolean(prev?.isAdmin),
            source: prev?.source || 'mini_app',
            sourceBotId: cleanBotId || prev?.sourceBotId || '',
            sourceBotUsername: cleanUname || prev?.sourceBotUsername || '',
            lastBotId: cleanBotId || prev?.lastBotId || '',
            bots: botsMap,
            sourceBotIds: Object.keys(botsMap),
            createdAt: prev?.createdAt || Date.now(),
            updatedAt: Date.now(),
          };
          await d1SetSetting('tg_bot_users', usersMap);
        }
      } catch (_) {}
    }

    return res.status(200).json({ ok: true, visitorId, source });
  } catch (err) {
    return res.status(200).json({ ok: false, error: err.message, visitorId });
  }
}
