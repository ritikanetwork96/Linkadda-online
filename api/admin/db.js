import { handleCors, verifyAdminRequest, getClientIp } from '../_utils.js';
import { d1All, d1First, d1Run, d1GetSetting, d1SetSetting, PUBLIC_SETTING_KEYS, syncStoreCacheToR2, d1RestFetch } from '../_d1.js';

function parseMoney(val) {
  if (typeof val === 'number') return Number.isFinite(val) ? val : 0;
  const cleaned = String(val || '').replace(/[^\d.]/g, '');
  const num = parseFloat(cleaned);
  return Number.isFinite(num) ? num : 0;
}

async function upsertProductD1(merged, itemId) {
  const nowIso = new Date().toISOString();
  const cleanData = { ...(merged || {}) };
  delete cleanData.data;

  let mainImage = cleanData.image || '';
  if (!mainImage && Array.isArray(cleanData.images) && cleanData.images.length > 0) mainImage = cleanData.images[0];
  if (!mainImage && Array.isArray(cleanData.galleryImages) && cleanData.galleryImages.length > 0) mainImage = cleanData.galleryImages[0];
  let allImages = Array.isArray(cleanData.images) ? [...cleanData.images] : [];
  if (mainImage && !allImages.includes(mainImage)) allImages.unshift(mainImage);
  let galleryImages = Array.isArray(cleanData.galleryImages) ? [...cleanData.galleryImages] : [];
  let mainVideo = cleanData.video || '';
  let allVideos = Array.isArray(cleanData.videos) ? [...cleanData.videos] : [];
  if (mainVideo && !allVideos.includes(mainVideo)) allVideos.unshift(mainVideo);
  const tiers = Array.isArray(cleanData.tiers) ? cleanData.tiers : [];

  cleanData.image = mainImage;
  cleanData.images = allImages;
  cleanData.galleryImages = galleryImages;
  cleanData.video = mainVideo;
  cleanData.videos = allVideos;
  cleanData.tiers = tiers;

  await d1Run(
    `INSERT INTO products (
      id, slug, title, category, price_inr, price_usd, original_price_inr, original_price_usd,
      rating, reviews_count, badge, image, images, gallery_images, video, videos, tiers,
      status, display_order, data, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      slug = excluded.slug,
      title = excluded.title,
      category = excluded.category,
      price_inr = excluded.price_inr,
      price_usd = excluded.price_usd,
      original_price_inr = excluded.original_price_inr,
      original_price_usd = excluded.original_price_usd,
      rating = excluded.rating,
      reviews_count = excluded.reviews_count,
      badge = excluded.badge,
      image = excluded.image,
      images = excluded.images,
      gallery_images = excluded.gallery_images,
      video = excluded.video,
      videos = excluded.videos,
      tiers = excluded.tiers,
      status = excluded.status,
      display_order = excluded.display_order,
      data = excluded.data,
      updated_at = excluded.updated_at`,
    [
      String(itemId),
      cleanData.slug || String(itemId),
      cleanData.title || cleanData.name || 'Product',
      cleanData.category || '',
      parseMoney(cleanData.priceINR ?? cleanData.price_inr ?? cleanData.inr),
      parseMoney(cleanData.priceUSD ?? cleanData.price_usd ?? cleanData.usd),
      parseMoney(cleanData.originalPriceINR ?? cleanData.original_price_inr),
      parseMoney(cleanData.originalPriceUSD ?? cleanData.original_price_usd),
      parseFloat(cleanData.rating) || 4.9,
      parseInt(cleanData.reviewsCount ?? cleanData.reviews_count, 10) || 100,
      cleanData.badge !== undefined ? String(cleanData.badge) : '',
      mainImage,
      JSON.stringify(allImages),
      JSON.stringify(galleryImages),
      mainVideo,
      JSON.stringify(allVideos),
      JSON.stringify(tiers),
      cleanData.status || 'active',
      Number(cleanData.displayOrder ?? cleanData.display_order) || 0,
      JSON.stringify(cleanData),
      cleanData.createdAt ? new Date(cleanData.createdAt).toISOString() : nowIso,
      nowIso,
    ]
  );
}

async function findRowByIdD1(table, rawId) {
  const val = String(rawId || '').trim();
  if (!val) return null;
  if (table === 'products' || table === 'categories') {
    return await d1First(`SELECT * FROM ${table} WHERE id = ? OR slug = ? LIMIT 1`, [val, val], table);
  }
  if (table === 'orders') {
    return await d1First(`SELECT * FROM orders WHERE id = ? OR order_id = ? LIMIT 1`, [val, val], table);
  }
  if (table === 'visitors') {
    return await d1First(`SELECT * FROM visitors WHERE id = ? OR visitor_id = ? LIMIT 1`, [val, val], table);
  }
  if (table === 'site_settings') {
    return await d1First(`SELECT * FROM site_settings WHERE key = ? LIMIT 1`, [val], table);
  }
  return await d1First(`SELECT * FROM ${table} WHERE id = ? LIMIT 1`, [val], table);
}

export default async function handler(req, res) {
  if (handleCors(req, res, 'POST, OPTIONS')) return;

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method Not Allowed' });
  }

  const isAuthorized = await verifyAdminRequest(req);
  if (!isAuthorized) {
    console.warn(`[SECURITY ALERT] Unauthorized admin DB write attempt from IP ${getClientIp(req)}`);
    return res.status(403).json({ error: 'Forbidden. Valid Admin session required to perform database writes.' });
  }

  try {
    let body = req.body;
    if (typeof body === 'string') {
      try { body = JSON.parse(body); } catch (_) { body = {}; }
    }
    body = body || {};

    const { action, table, id, data, isSingleton } = body;

    if (action === 'users-activity') {
      const [orders, events, visitors, tgSubsRaw, userFlagsRaw] = await Promise.all([
        d1All(`SELECT id, order_id, customer_name, customer_email, customer_phone, product_id, product_title, amount, currency, status, created_at, data FROM orders ORDER BY created_at DESC LIMIT 600`),
        d1All(`SELECT id, event_type, product_id, product_title, visitor_id, created_at, data FROM events ORDER BY created_at DESC LIMIT 800`),
        d1All(`SELECT id, visitor_id, page, referrer, user_agent, created_at, data FROM visitors ORDER BY created_at DESC LIMIT 500`),
        d1GetSetting('tg_subscribers').catch(() => null),
        d1GetSetting('user_flags').catch(() => null),
      ]);

      const flagsMap = (userFlagsRaw && typeof userFlagsRaw === 'object') ? userFlagsRaw : {};
      const usersMap = new Map();
      const ensureUser = (key) => {
        const clean = String(key || '').trim();
        if (!clean) return null;
        if (!usersMap.has(clean)) {
          usersMap.set(clean, {
            userKey: clean,
            tgUserId: /^\d+$/.test(clean) ? clean : '',
            username: '',
            name: '',
            email: '',
            sourceBot: '',
            lastActiveAt: 0,
            ordersCount: 0,
            paidOrdersCount: 0,
            totalSpentINR: 0,
            totalSpentUSD: 0,
            viewsCount: 0,
            clicksCount: 0,
            likesCount: 0,
            demoCount: 0,
            categoryHits: {},
            recentProducts: [],
            recentEvents: [],
            orders: [],
            vip: Boolean(flagsMap[clean]?.vip),
            blocked: Boolean(flagsMap[clean]?.blocked),
          });
        }
        return usersMap.get(clean);
      };

      const touchTs = (u, isoOrMs) => {
        const ts = typeof isoOrMs === 'number' ? isoOrMs : (new Date(isoOrMs || 0).getTime() || 0);
        if (ts > u.lastActiveAt) u.lastActiveAt = ts;
      };

      const tgSubs = Array.isArray(tgSubsRaw?.users) ? tgSubsRaw.users : (Array.isArray(tgSubsRaw) ? tgSubsRaw : Object.values(tgSubsRaw || {}));
      for (const s of tgSubs) {
        if (!s || typeof s !== 'object') continue;
        const uid = String(s.chatId || s.userId || s.id || '').trim();
        if (!uid) continue;
        const u = ensureUser(uid);
        if (!u) continue;
        u.tgUserId = u.tgUserId || uid;
        if (s.username) u.username = String(s.username).replace(/^@/, '');
        if (s.firstName || s.name) u.name = String(s.name || [s.firstName, s.lastName].filter(Boolean).join(' ')).trim();
        if (s.botUsername || s.sourceBot) u.sourceBot = String(s.botUsername || s.sourceBot).replace(/^@/, '');
        touchTs(u, s.lastSeenAt || s.joinedAt || s.updatedAt || 0);
      }

      for (const o of (orders || [])) {
        const d = (o.data && typeof o.data === 'object') ? o.data : {};
        const uid = String(d.tgUserId || d.tg_user_id || d.visitorId || o.customer_email || o.customer_phone || o.id).trim();
        const u = ensureUser(uid);
        if (!u) continue;
        if (d.tgUserId || d.tg_user_id) u.tgUserId = String(d.tgUserId || d.tg_user_id);
        if (d.tgUsername) u.username = u.username || String(d.tgUsername).replace(/^@/, '');
        if (o.customer_name) u.name = u.name || String(o.customer_name);
        if (o.customer_email) u.email = u.email || String(o.customer_email);
        const st = String(o.status || '').toLowerCase();
        if (st !== 'trash' && st !== 'deleted') {
          u.ordersCount += 1;
          const amt = Number(o.amount || 0) || 0;
          if (['approved', 'completed', 'paid'].includes(st)) {
            u.paidOrdersCount += 1;
            if (String(o.currency || 'INR').toUpperCase() === 'USD') u.totalSpentUSD += amt;
            else u.totalSpentINR += amt;
          }
          if (u.orders.length < 10) {
            u.orders.push({
              id: o.order_id || o.id,
              productId: o.product_id || '',
              productTitle: o.product_title || '',
              amount: amt,
              currency: o.currency || 'INR',
              status: o.status || 'pending',
              createdAt: o.created_at,
            });
          }
        }
        touchTs(u, o.created_at);
      }

      for (const ev of (events || [])) {
        const d = (ev.data && typeof ev.data === 'object') ? ev.data : {};
        const uid = String(d.tgUserId || d.userId || ev.visitor_id || d.visitorId || '').trim();
        if (!uid) continue;
        const u = ensureUser(uid);
        if (!u) continue;
        if (d.tgUserId) u.tgUserId = String(d.tgUserId);
        if (d.tgUsername) u.username = u.username || String(d.tgUsername).replace(/^@/, '');
        const et = String(ev.event_type || '').toLowerCase();
        if (et.includes('view')) u.viewsCount += 1;
        else if (et.includes('like')) u.likesCount += 1;
        else if (et.includes('demo')) u.demoCount += 1;
        else u.clicksCount += 1;

        const cat = String(d.category || '').trim();
        if (cat) u.categoryHits[cat] = (u.categoryHits[cat] || 0) + 1;
        const pTitle = String(ev.product_title || d.productTitle || ev.product_id || '').trim();
        if (pTitle && !u.recentProducts.includes(pTitle) && u.recentProducts.length < 8) {
          u.recentProducts.push(pTitle);
        }
        if (u.recentEvents.length < 20) {
          u.recentEvents.push({
            type: ev.event_type,
            productId: ev.product_id || '',
            productTitle: pTitle,
            createdAt: ev.created_at,
          });
        }
        touchTs(u, ev.created_at);
      }

      for (const v of (visitors || [])) {
        const d = (v.data && typeof v.data === 'object') ? v.data : {};
        const uid = String(d.tgUserId || v.visitor_id || '').trim();
        if (!uid) continue;
        const u = ensureUser(uid);
        if (!u) continue;
        if (d.tgUsername) u.username = u.username || String(d.tgUsername).replace(/^@/, '');
        if (d.firstName) u.name = u.name || String(d.firstName);
        touchTs(u, v.created_at);
      }

      const list = Array.from(usersMap.values()).map((u) => {
        const topCatEntry = Object.entries(u.categoryHits).sort((a, b) => b[1] - a[1])[0];
        return {
          ...u,
          topCategory: topCatEntry ? topCatEntry[0] : '',
          categoryHits: undefined,
        };
      }).sort((a, b) => (b.lastActiveAt || 0) - (a.lastActiveAt || 0));

      return res.status(200).json({ ok: true, users: list.slice(0, 300), total: list.length });
    }

    if (action === 'toggle-user-flag') {
      const userKey = String(body.userKey || '').trim();
      if (!userKey) return res.status(400).json({ error: 'userKey required' });
      const flags = (await d1GetSetting('user_flags').catch(() => ({}))) || {};
      const cur = (flags[userKey] && typeof flags[userKey] === 'object') ? { ...flags[userKey] } : {};
      if (typeof body.vip === 'boolean') cur.vip = body.vip;
      if (typeof body.blocked === 'boolean') cur.blocked = body.blocked;
      cur.updatedAt = Date.now();
      flags[userKey] = cur;
      await d1SetSetting('user_flags', flags);
      return res.status(200).json({ ok: true, userKey, flag: cur });
    }

    if (action === 'send-user-dm') {
      const chatId = String(body.chatId || body.tgUserId || '').trim();
      const text = String(body.text || '').trim();
      if (!chatId || !text) return res.status(400).json({ error: 'chatId and text required' });
      const { callTelegram } = await import('../telegram/bot.js');
      const payload = {
        chat_id: chatId,
        text,
        parse_mode: 'HTML',
      };
      if (body.buttonText && body.buttonUrl) {
        payload.reply_markup = {
          inline_keyboard: [[{ text: String(body.buttonText), web_app: { url: String(body.buttonUrl) } }]],
        };
      }
      const tgRes = await callTelegram('sendMessage', payload);
      return res.status(200).json({ ok: Boolean(tgRes?.ok), tgRes });
    }

    if (action === 'sync-r2-cache') {
      const syncResult = await syncStoreCacheToR2();
      return res.status(200).json({ success: syncResult.success, ...syncResult });
    }

    if (action === 'bootstrap') {
      const sinceIso = new Date(Date.now() - 35 * 86400000).toISOString().slice(0, 10);
      const [prodRes, catRes, ordRes, visRes, intEvRes, viewEvRes, setRes, visDailyRows, evDailyRows, ordDailyRows, devRow] = await Promise.all([
        d1RestFetch('/rest/v1/products?select=id,slug,title,price_inr,price_usd,original_price_inr,original_price_usd,rating,badge,image,images,gallery_images,status,category,display_order,created_at,updated_at,data&order=display_order.asc&limit=1000'),
        d1RestFetch('/rest/v1/categories?select=id,slug,name,image,badge,display_order,updated_at,data&order=display_order.asc&limit=500'),
        d1RestFetch('/rest/v1/orders?select=id,order_id,customer_name,customer_email,customer_phone,product_id,product_title,amount,currency,payment_method,payment_proof,utr,status,created_at,updated_at,data&order=created_at.desc&limit=500'),
        d1RestFetch('/rest/v1/visitors?select=id,visitor_id,page,referrer,user_agent,created_at,data&order=created_at.desc&limit=500', { headers: { Prefer: 'count=exact' } }),
        d1RestFetch('/rest/v1/events?select=id,event_type,product_id,product_title,visitor_id,created_at,data&event_type=neq.product_view&order=created_at.desc&limit=500', { headers: { Prefer: 'count=exact' } }),
        d1RestFetch('/rest/v1/events?select=id,event_type,product_id,product_title,visitor_id,created_at,data&event_type=eq.product_view&order=created_at.desc&limit=150'),
        d1RestFetch('/rest/v1/site_settings?select=key,value,updated_at'),
        d1All(`SELECT substr(created_at, 1, 10) AS day, COUNT(*) AS cnt FROM visitors WHERE created_at >= ? GROUP BY day ORDER BY day ASC`, [sinceIso]).catch(() => []),
        d1All(`SELECT substr(created_at, 1, 10) AS day, event_type, COUNT(*) AS cnt FROM events WHERE created_at >= ? GROUP BY day, event_type ORDER BY day ASC`, [sinceIso]).catch(() => []),
        d1All(`SELECT substr(created_at, 1, 10) AS day, COUNT(*) AS cnt FROM orders WHERE created_at >= ? AND LOWER(COALESCE(status, 'pending')) NOT IN ('trash', 'deleted') GROUP BY day ORDER BY day ASC`, [sinceIso]).catch(() => []),
        d1First(`SELECT SUM(CASE WHEN LOWER(COALESCE(user_agent,'')) LIKE '%android%' THEN 1 ELSE 0 END) AS android, SUM(CASE WHEN LOWER(COALESCE(user_agent,'')) LIKE '%iphone%' OR LOWER(COALESCE(user_agent,'')) LIKE '%ipad%' OR LOWER(COALESCE(user_agent,'')) LIKE '%ios%' THEN 1 ELSE 0 END) AS ios, SUM(CASE WHEN LOWER(COALESCE(user_agent,'')) NOT LIKE '%android%' AND LOWER(COALESCE(user_agent,'')) NOT LIKE '%iphone%' AND LOWER(COALESCE(user_agent,'')) NOT LIKE '%ipad%' AND LOWER(COALESCE(user_agent,'')) NOT LIKE '%ios%' AND COALESCE(user_agent,'') != '' THEN 1 ELSE 0 END) AS desktop FROM visitors`, []).catch(() => null),
      ]);

      const dailyStats = {
        visitors: {},
        clicks: {},
        views: {},
        likes: {},
        orders: {},
        devices: {
          android: Number(devRow?.android) || 0,
          ios: Number(devRow?.ios) || 0,
          desktop: Number(devRow?.desktop) || 0,
        },
      };
      (visDailyRows || []).forEach((r) => { if (r?.day) dailyStats.visitors[r.day] = Number(r.cnt) || 0; });
      (ordDailyRows || []).forEach((r) => { if (r?.day) dailyStats.orders[r.day] = Number(r.cnt) || 0; });
      (evDailyRows || []).forEach((r) => {
        if (!r?.day) return;
        const t = String(r.event_type || '').toLowerCase();
        const c = Number(r.cnt) || 0;
        if (t === 'order_click' || t === 'buy_click' || t === 'checkout_click') {
          dailyStats.clicks[r.day] = (dailyStats.clicks[r.day] || 0) + c;
        } else if (t === 'product_view') {
          dailyStats.views[r.day] = (dailyStats.views[r.day] || 0) + c;
        } else if (t === 'product_like') {
          dailyStats.likes[r.day] = (dailyStats.likes[r.day] || 0) + c;
        }
      });

      const [products, categories, orders, visitors, nonViewEvents, viewEvents, siteSettings] = await Promise.all([
        prodRes.json().catch(() => []),
        catRes.json().catch(() => []),
        ordRes.json().catch(() => []),
        visRes.json().catch(() => []),
        intEvRes.json().catch(() => []),
        viewEvRes.json().catch(() => []),
        setRes.json().catch(() => []),
      ]);

      const visCr = visRes.headers.get('content-range') || '';
      const evCr = intEvRes.headers.get('content-range') || '';
      const visitorsTotal = parseInt(visCr.split('/')[1], 10) || (Array.isArray(visitors) ? visitors.length : 0);
      const eventsTotal = parseInt(evCr.split('/')[1], 10) || (Array.isArray(nonViewEvents) ? nonViewEvents.length : 0);

      return res.status(200).json({
        ok: true,
        products: Array.isArray(products) ? products : [],
        categories: Array.isArray(categories) ? categories : [],
        orders: Array.isArray(orders) ? orders : [],
        visitors: Array.isArray(visitors) ? visitors : [],
        visitorsTotal,
        nonViewEvents: Array.isArray(nonViewEvents) ? nonViewEvents : [],
        viewEvents: Array.isArray(viewEvents) ? viewEvents : [],
        eventsTotal,
        dailyStats,
        siteSettings: Array.isArray(siteSettings) ? siteSettings : [],
      });
    }

    if (action === 'rest') {
      const proxyRes = await d1RestFetch(body.url || '', {
        method: body.method || 'GET',
        headers: body.headers || {},
        body: body.body,
      });
      const jsonData = await proxyRes.json().catch(() => null);
      return res.status(200).json({
        ok: proxyRes.ok,
        status: proxyRes.status,
        contentRange: proxyRes.headers.get('content-range') || '',
        data: jsonData,
      });
    }

    const ALLOWED_TABLES = ['products', 'categories', 'orders', 'visitors', 'events', 'site_settings'];
    if (!isSingleton && !ALLOWED_TABLES.includes(table)) {
      return res.status(400).json({ error: `Invalid table: ${table}` });
    }

    if (action === 'get' || action === 'list') {
      if (isSingleton) {
        const val = await d1GetSetting(id || '');
        return res.status(200).json({ success: true, data: val });
      }
      const orderSql = table === 'products'
        ? 'ORDER BY display_order ASC, created_at ASC'
        : (table === 'categories' ? 'ORDER BY display_order ASC, created_at ASC' : 'ORDER BY created_at DESC');
      if (id) {
        const row = await findRowByIdD1(table, id);
        return res.status(200).json({ success: true, rows: row ? [row] : [] });
      }
      const limitSql = (table === 'events' || table === 'visitors') ? 'LIMIT 5000' : '';
      const rows = await d1All(`SELECT * FROM ${table} ${orderSql} ${limitSql}`, [], table);
      return res.status(200).json({ success: true, rows });
    }

    const shouldRefreshR2 = () => {
      if (isSingleton) return PUBLIC_SETTING_KEYS.includes(String(id || ''));
      return table === 'products' || table === 'categories' || table === 'orders';
    };

    if (action === 'set') {
      if (isSingleton) {
        let prevPayment = null;
        if (String(id || '') === 'payment') {
          prevPayment = await d1GetSetting('payment').catch(() => null);
        }
        await d1SetSetting(id, data);
        if (shouldRefreshR2()) syncStoreCacheToR2().catch(() => {});

        if (String(id || '') === 'payment') {
          (async () => {
            try {
              const prevObj = (prevPayment && typeof prevPayment === 'object') ? prevPayment : {};
              const nextObj = (data && typeof data === 'object') ? data : {};
              const allKeys = Array.from(new Set([...Object.keys(prevObj), ...Object.keys(nextObj)]));
              const changedKeys = allKeys.filter(k => k !== 'updatedAt' && k !== 'updated_at' && JSON.stringify(prevObj[k] ?? '') !== JSON.stringify(nextObj[k] ?? ''));
              if (!changedKeys.length && prevPayment) return;

              const clientIp = getClientIp(req);
              const nowIso = new Date().toISOString();
              await d1Run(
                `INSERT INTO events (event_type, product_id, product_title, data, created_at) VALUES (?, ?, ?, ?, ?)`,
                ['payment_changed', 'payment', 'Payment Settings Updated', JSON.stringify({ changedKeys, ip: clientIp, timestamp: Date.now() }), nowIso]
              ).catch(() => {});

              const { callTelegram, getAdminChatIds } = await import('../telegram/bot.js');
              const adminIds = getAdminChatIds();
              if (adminIds.length) {
                const summaryLines = changedKeys.slice(0, 8).map(k => `• <b>${k}</b>: <code>${String(nextObj[k] ?? '').slice(0, 60) || '(cleared)'}</code>`);
                const alertText = [
                  `🚨 <b>SECURITY ALERT: Payment Details Changed</b>`,
                  ``,
                  summaryLines.length ? summaryLines.join('\n') : '• Payment configuration saved',
                  ``,
                  `🌐 IP: <code>${clientIp}</code>`,
                  `🕒 Time: <code>${nowIso}</code>`
                ].join('\n');
                await Promise.allSettled(
                  adminIds.map(chatId => callTelegram('sendMessage', { chat_id: chatId, text: alertText, parse_mode: 'HTML' }))
                );
              }
            } catch (alertErr) {
              console.warn('[Payment Change Alert Error]:', alertErr.message);
            }
          })();
        }
        return res.status(200).json({ success: true });
      }

      const itemId = String(id || data?.id || `item_${Date.now()}`);
      const nowIso = new Date().toISOString();

      if (table === 'products') {
        await upsertProductD1(data, itemId);
      } else if (table === 'categories') {
        await d1Run(
          `INSERT INTO categories (id, name, slug, image, badge, display_order, data, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET
             name = excluded.name, slug = excluded.slug, image = excluded.image, badge = excluded.badge,
             display_order = excluded.display_order, data = excluded.data, updated_at = excluded.updated_at`,
          [
            itemId,
            data?.name || data?.title || '',
            data?.slug || itemId,
            data?.image || '',
            data?.badge || '',
            Number(data?.displayOrder ?? data?.display_order) || 0,
            JSON.stringify(data || {}),
            nowIso,
            nowIso,
          ]
        );
      } else if (table === 'orders') {
        await d1Run(
          `INSERT INTO orders (
            id, order_id, customer_name, customer_email, customer_phone, product_id, product_title,
            amount, currency, payment_method, payment_proof, utr, status, rejection_reason, channel_link,
            data, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            order_id = excluded.order_id, customer_name = excluded.customer_name, customer_email = excluded.customer_email,
            customer_phone = excluded.customer_phone, product_id = excluded.product_id, product_title = excluded.product_title,
            amount = excluded.amount, currency = excluded.currency, payment_method = excluded.payment_method,
            payment_proof = excluded.payment_proof, utr = excluded.utr, status = excluded.status,
            rejection_reason = excluded.rejection_reason, channel_link = excluded.channel_link,
            data = excluded.data, updated_at = excluded.updated_at`,
          [
            itemId,
            String(data?.orderId || data?.order_id || itemId),
            data?.customerName || data?.name || '',
            data?.customerEmail || data?.email || '',
            data?.customerPhone || data?.phone || '',
            data?.productId || '',
            data?.productTitle || data?.productName || data?.title || '',
            parseMoney(data?.amount || data?.totalAmount || 0),
            data?.currency || 'INR',
            data?.paymentMethod || '',
            data?.paymentProof || '',
            data?.utr || '',
            data?.status || data?.orderStatus || 'pending',
            data?.rejectionReason || data?.rejection_reason || '',
            data?.channelLink || data?.downloadLink || '',
            JSON.stringify(data || {}),
            nowIso,
            nowIso,
          ]
        );
      }
      if (shouldRefreshR2()) syncStoreCacheToR2().catch(() => {});
      return res.status(200).json({ success: true });
    }

    if (action === 'update') {
      if (isSingleton) {
        await d1SetSetting(id, data);
        if (shouldRefreshR2()) syncStoreCacheToR2().catch(() => {});
        return res.status(200).json({ success: true });
      }

      if (!id) {
        const entries = Object.entries(data || {});
        const nowIso = new Date().toISOString();
        for (const [key, val] of entries) {
          let rowId = key;
          let patchObj = val;
          if (key.includes('/')) {
            const [rId, field] = key.split('/');
            rowId = rId;
            patchObj = { [field]: val };
          }
          if (rowId) {
            const existingRow = await d1First(`SELECT * FROM ${table} WHERE id = ? LIMIT 1`, [String(rowId)], table);
            if (existingRow) {
              const merged = { ...(existingRow.data || {}), ...(patchObj || {}) };
              if (table === 'products') {
                await upsertProductD1(merged, rowId);
              } else {
                const sets = ['data = ?', 'updated_at = ?'];
                const vals = [JSON.stringify(merged), nowIso];
                if (patchObj.displayOrder !== undefined) { sets.push('display_order = ?'); vals.push(Number(patchObj.displayOrder) || 0); }
                if (patchObj.status !== undefined) { sets.push('status = ?'); vals.push(String(patchObj.status)); }
                vals.push(String(rowId));
                await d1Run(`UPDATE ${table} SET ${sets.join(', ')} WHERE id = ?`, vals);
              }
            }
          }
        }
        if (shouldRefreshR2()) syncStoreCacheToR2().catch(() => {});
        return res.status(200).json({ success: true });
      }

      const existingRow = await findRowByIdD1(table, id);
      const targetDbId = existingRow?.id || String(id);
      const cleanExisting = { ...(existingRow?.data || existingRow || {}) };
      delete cleanExisting.data;
      const cleanData = { ...(data || {}) };
      delete cleanData.data;
      const merged = { ...cleanExisting, ...cleanData };
      const nowIso = new Date().toISOString();

      if (table === 'products') {
        await upsertProductD1(merged, targetDbId);
      } else if (table === 'categories') {
        await d1Run(
          `UPDATE categories SET name = ?, slug = ?, image = ?, badge = ?, display_order = ?, data = ?, updated_at = ? WHERE id = ?`,
          [
            merged.name || merged.title || '',
            merged.slug || targetDbId,
            merged.image ?? existingRow?.image ?? '',
            merged.badge ?? existingRow?.badge ?? '',
            merged.displayOrder !== undefined ? (Number(merged.displayOrder) || 0) : (Number(existingRow?.display_order) || 0),
            JSON.stringify(merged),
            nowIso,
            targetDbId,
          ]
        );
      } else if (table === 'orders') {
        await d1Run(
          `UPDATE orders SET status = ?, rejection_reason = ?, channel_link = ?, utr = ?, data = ?, updated_at = ? WHERE id = ?`,
          [
            merged.status || existingRow?.status || 'pending',
            merged.rejectionReason || merged.rejection_reason || existingRow?.rejection_reason || '',
            merged.channelLink || merged.downloadLink || existingRow?.channel_link || '',
            merged.utr || existingRow?.utr || '',
            JSON.stringify(merged),
            nowIso,
            targetDbId,
          ]
        );
      }

      if (shouldRefreshR2()) syncStoreCacheToR2().catch(() => {});
      return res.status(200).json({ success: true });
    }

    if (action === 'remove') {
      if (isSingleton) {
        await d1Run('DELETE FROM site_settings WHERE key = ?', [String(id || '')]);
        if (shouldRefreshR2()) syncStoreCacheToR2().catch(() => {});
        return res.status(200).json({ success: true });
      }
      if (id) {
        const val = String(id).trim();
        if (table === 'orders') {
          await d1Run(`DELETE FROM orders WHERE id = ? OR order_id = ?`, [val, val]);
        } else if (table === 'products' || table === 'categories') {
          await d1Run(`DELETE FROM ${table} WHERE id = ? OR slug = ?`, [val, val]);
        } else {
          await d1Run(`DELETE FROM ${table} WHERE id = ?`, [val]);
        }
        if (shouldRefreshR2()) syncStoreCacheToR2().catch(() => {});
      }
      return res.status(200).json({ success: true });
    }

    return res.status(400).json({ error: `Unknown action: ${action}` });
  } catch (err) {
    console.error('Admin DB handler error:', err);
    return res.status(500).json({ error: err.message || 'Internal server error in D1 DB proxy.' });
  }
}
