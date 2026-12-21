import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { handleCors, verifyAdminRequest } from '../_utils.js';
import { uploadBase64ToR2, uploadBufferToR2 } from '../_r2.js';
import { d1RestFetch, d1First, d1Run, d1GetSetting, d1SetSetting, syncStoreCacheToR2 } from '../_d1.js';

const fetch = (input, init) => (typeof input === 'string' && input.includes('/rest/v1/')) ? d1RestFetch(input, init) : globalThis.fetch(input, init);

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const DEFAULT_ADMIN_IDS = [];

export function getAdminChatIds() {
  const adminSet = new Set();
  try {
    const store = readBotStore();
    if (Array.isArray(store.admins)) {
      store.admins.forEach(s => {
        const id = String(s).trim();
        if (id) adminSet.add(id);
      });
    }
    if (store.adminProfiles && typeof store.adminProfiles === 'object') {
      Object.keys(store.adminProfiles).forEach(id => {
        const cleanId = String(id).trim();
        if (cleanId) adminSet.add(cleanId);
      });
    }
  } catch (_) {}
  const envAdmins = (process.env.ADMIN_CHAT_IDS || '').split(',').map(s => s.trim()).filter(Boolean);
  envAdmins.forEach(id => adminSet.add(id));
  return Array.from(adminSet);
}

export function getAppUrl(req = null) {
  if (req && req.headers) {
    const host = req.headers['x-forwarded-host'] || req.headers.host;
    if (host && !host.includes('localhost') && !host.includes('127.0.0.1')) {
      const proto = req.headers['x-forwarded-proto'] || 'https';
      return `${proto}://${host}`.replace(/\/+$/, '');
    }
  }
  const base = process.env.RENDER_EXTERNAL_URL || process.env.APP_URL || 'https://linkadda-online.onrender.com';
  return base.replace(/\/+$/, '');
}


export function getSupportContact(targetBot = null) {
  try {
    const store = readBotStore();
    const rawSupport = store.supportTelegram || process.env.TELEGRAM_SUPPORT_HANDLE || 'TRUSTED_BROTHER1234';
    const cleanUsername = String(rawSupport)
      .trim()
      .replace(/^https?:\/\/t\.me\//i, '')
      .replace(/^@/, '')
      .replace(/\/+$/, '') || 'TRUSTED_BROTHER1234';
    const url = `https://t.me/${cleanUsername}`;
    const label = `Support Desk (@${cleanUsername})`;
    const text = `@${cleanUsername}`;
    return {
      username: cleanUsername,
      url,
      label,
      text
    };
  } catch (_) {
    return {
      username: 'TRUSTED_BROTHER1234',
      url: 'https://t.me/TRUSTED_BROTHER1234',
      label: 'Support Desk (@TRUSTED_BROTHER1234)',
      text: '@TRUSTED_BROTHER1234'
    };
  }
}

function getSupabaseConfig() {
  return { url: 'https://d1.internal', key: 'd1' };
}

// ── Ultra-Fast Persistent Multi-Bot Storage Engine ──────────────────────
let _activeBotStorePath = null;
function getBotStorePath() {
  if (_activeBotStorePath) return _activeBotStorePath;
  const p1 = path.resolve(__dirname, '../../data/bot_store.json');
  if (fs.existsSync(p1)) {
    try {
      fs.accessSync(p1, fs.constants.W_OK);
      _activeBotStorePath = p1;
      return p1;
    } catch (_) {}
  }
  const p2 = path.join(process.cwd(), 'data', 'bot_store.json');
  try {
    const dir = path.dirname(p2);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.accessSync(dir, fs.constants.W_OK);
    _activeBotStorePath = p2;
    return p2;
  } catch (_) {}

  // Serverless fallback: /tmp is the only writable directory on Vercel/AWS Lambda
  const tmpPath = path.join('/tmp', 'bot_store.json');
  _activeBotStorePath = tmpPath;
  return tmpPath;
}

function readBotStore() {
  if (globalThis.__linkadda_bot_store && globalThis.__linkadda_bot_store.bots) {
    return globalThis.__linkadda_bot_store;
  }
  try {
    const filePath = getBotStorePath();
    if (fs.existsSync(filePath)) {
      const raw = fs.readFileSync(filePath, 'utf8');
      const parsed = JSON.parse(raw);
      globalThis.__linkadda_bot_store = parsed;
      return parsed;
    }
  } catch (err) {
    console.warn('Local bot_store.json read note:', err.message);
  }
  // Try reading static seed file from repo if tmp file doesn't exist yet
  try {
    const seedPath = path.resolve(__dirname, '../../data/bot_store.json');
    if (fs.existsSync(seedPath)) {
      const parsed = JSON.parse(fs.readFileSync(seedPath, 'utf8'));
      globalThis.__linkadda_bot_store = parsed;
      return parsed;
    }
  } catch (_) {}

  const defaultStore = {
    activeToken: (process.env.TELEGRAM_BOT_TOKEN || '').trim(),
    bot: null,
    bots: {},
    admins: [],
    adminProfiles: {},
    users: {},
    pendingDeletions: {},
    orderLinks: {},
    orderAdminMessages: {}
  };
  globalThis.__linkadda_bot_store = defaultStore;
  return defaultStore;
}

function writeBotStore(data) {
  try {
    globalThis.__linkadda_bot_store = data;
    const filePath = getBotStorePath();
    const dir = path.dirname(filePath);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(filePath, JSON.stringify(data, null, 2), 'utf8');
    return true;
  } catch (err) {
    console.error('Local bot_store.json write error:', err.message);
    try {
      const tmpPath = path.join('/tmp', 'bot_store.json');
      fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf8');
      _activeBotStorePath = tmpPath;
      return true;
    } catch (_) {}
    return false;
  }
}

async function getPendingAdminAction(userId) {
  const uid = String(userId || '').trim();
  if (!uid) return null;
  const store = readBotStore();
  const local = store.pendingAdminActions?.[uid];
  if (local && (!local.expiresAt || local.expiresAt > Date.now())) return local;
  try {
    const { url, key } = getSupabaseConfig();
    const res = await fetch(`${url}/rest/v1/site_settings?key=eq.tg_pending_admin_actions&select=value&limit=1`, {
      headers: { 'apikey': key, 'Authorization': `Bearer ${key}` },
      signal: AbortSignal.timeout(3500)
    });
    if (res.ok) {
      const rows = await res.json().catch(() => []);
      const map = (rows?.[0]?.value && typeof rows[0].value === 'object') ? rows[0].value : {};
      const remote = map[uid];
      if (remote && (!remote.expiresAt || remote.expiresAt > Date.now())) {
        if (!store.pendingAdminActions) store.pendingAdminActions = {};
        store.pendingAdminActions[uid] = remote;
        writeBotStore(store);
        return remote;
      }
    }
  } catch (_) {}
  return null;
}

async function setPendingAdminAction(userId, actionObj) {
  const uid = String(userId || '').trim();
  if (!uid) return;
  const store = readBotStore();
  if (!store.pendingAdminActions) store.pendingAdminActions = {};
  store.pendingAdminActions[uid] = actionObj;
  writeBotStore(store);
  try {
    const { url, key } = getSupabaseConfig();
    const getRes = await fetch(`${url}/rest/v1/site_settings?key=eq.tg_pending_admin_actions&select=value&limit=1`, {
      headers: { 'apikey': key, 'Authorization': `Bearer ${key}` },
      signal: AbortSignal.timeout(3000)
    }).catch(() => null);
    const rows = (getRes && getRes.ok) ? await getRes.json().catch(() => []) : [];
    const map = (rows?.[0]?.value && typeof rows[0].value === 'object') ? { ...rows[0].value } : {};
    map[uid] = actionObj;
    await fetch(`${url}/rest/v1/site_settings`, {
      method: 'POST',
      headers: { 'apikey': key, 'Authorization': `Bearer ${key}`, 'Content-Type': 'application/json', 'Prefer': 'resolution=merge-duplicates' },
      body: JSON.stringify([{ key: 'tg_pending_admin_actions', value: map, updated_at: new Date().toISOString() }]),
      signal: AbortSignal.timeout(3500)
    }).catch(() => {});
  } catch (_) {}
}

async function clearPendingAdminAction(userId) {
  const uid = String(userId || '').trim();
  if (!uid) return;
  const store = readBotStore();
  if (store.pendingAdminActions) {
    delete store.pendingAdminActions[uid];
    writeBotStore(store);
  }
  try {
    const { url, key } = getSupabaseConfig();
    const getRes = await fetch(`${url}/rest/v1/site_settings?key=eq.tg_pending_admin_actions&select=value&limit=1`, {
      headers: { 'apikey': key, 'Authorization': `Bearer ${key}` },
      signal: AbortSignal.timeout(3000)
    }).catch(() => null);
    const rows = (getRes && getRes.ok) ? await getRes.json().catch(() => []) : [];
    const map = (rows?.[0]?.value && typeof rows[0].value === 'object') ? { ...rows[0].value } : {};
    if (uid in map) {
      delete map[uid];
      await fetch(`${url}/rest/v1/site_settings`, {
        method: 'POST',
        headers: { 'apikey': key, 'Authorization': `Bearer ${key}`, 'Content-Type': 'application/json', 'Prefer': 'resolution=merge-duplicates' },
        body: JSON.stringify([{ key: 'tg_pending_admin_actions', value: map, updated_at: new Date().toISOString() }]),
        signal: AbortSignal.timeout(3500)
      }).catch(() => {});
    }
  } catch (_) {}
}

async function sendDemoProductPicker(chatId, page = 0, botToken, editMessageId = null, cleanBotId = '', searchQuery = '') {
  const pageSize = 8;
  let products = [];
  try {
    const { url, key } = getSupabaseConfig();
    const res = await fetch(`${url}/rest/v1/products?select=id,slug,title,status,data&order=created_at.desc&limit=1000`, {
      headers: { 'apikey': key, 'Authorization': `Bearer ${key}` },
      signal: AbortSignal.timeout(5000)
    });
    if (res.ok) {
      const rows = await res.json().catch(() => []);
      products = (Array.isArray(rows) ? rows : []).filter((p) => {
        if (!p) return false;
        const st = String(p.status || p.data?.status || 'active').toLowerCase();
        return st !== 'deleted';
      });
    }
  } catch (_) {}

  const q = String(searchQuery || '').trim().toLowerCase();
  if (q) {
    products = products.filter((p) => {
      const hay = `${p.title || ''} ${p.data?.title || ''} ${p.slug || ''} ${p.id || ''}`.toLowerCase();
      return hay.includes(q);
    });
  }

  const total = products.length;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const safePage = Math.max(0, Math.min(Number(page) || 0, totalPages - 1));
  const slice = products.slice(safePage * pageSize, (safePage + 1) * pageSize);

  const keyboard = slice.map((p) => {
    const cnt = Array.isArray(p?.data?.demoVideos) ? p.data.demoVideos.length : 0;
    const rawTitle = String(p.title || p.data?.title || p.slug || p.id).trim();
    const shortTitle = rawTitle.length > 34 ? `${rawTitle.slice(0, 32)}…` : rawTitle;
    const cbTarget = Buffer.byteLength(`adp_${p.id}`, 'utf8') <= 64 ? p.id : (p.slug || String(p.id).slice(0, 58));
    return [{ text: `🎬 ${shortTitle}${cnt ? ` (${cnt})` : ''}`, callback_data: `adp_${cbTarget}` }];
  });

  const navRow = [];
  if (safePage > 0) navRow.push({ text: '⬅️ Prev', callback_data: `demo_menu_${safePage - 1}` });
  if (safePage < totalPages - 1) navRow.push({ text: 'Next ➡️', callback_data: `demo_menu_${safePage + 1}` });
  if (navRow.length) keyboard.push(navRow);
  keyboard.push([{ text: '⚙️ Back to Admin Menu', callback_data: `admin_menu_${cleanBotId}` }]);

  const text = total
    ? `🎬 <b>Demo Video Uploader</b>\n\n📦 <b>${total}</b> products · Page <b>${safePage + 1}/${totalPages}</b>\nTap any product to upload, preview, or clear demo videos.\n<i>Tip: Quick search ke liye <code>/demo naam</code> bhejein.</i>`
    : (q
      ? `🎬 <b>Demo Video Uploader</b>\n\nNo products matched "<code>${escapeTelegramHtml(searchQuery)}</code>".`
      : `🎬 <b>Demo Video Uploader</b>\n\nNo active products found in catalog yet.`);

  if (editMessageId) {
    await callTelegram('editMessageText', {
      chat_id: chatId,
      message_id: editMessageId,
      text,
      parse_mode: 'HTML',
      reply_markup: { inline_keyboard: keyboard }
    }, botToken);
  } else {
    await callTelegram('sendMessage', {
      chat_id: chatId,
      text,
      parse_mode: 'HTML',
      reply_markup: { inline_keyboard: keyboard }
    }, botToken);
  }
}

const _demoWriteLocks = new Map();
function withProductDemoLock(productId, fn) {
  const key = String(productId || 'default');
  const prev = _demoWriteLocks.get(key) || Promise.resolve();
  const next = prev.then(fn, fn).finally(() => {
    if (_demoWriteLocks.get(key) === next) _demoWriteLocks.delete(key);
  });
  _demoWriteLocks.set(key, next);
  return next;
}

const _demoAlbumNotified = new Set();

async function startDemoUploadSession(chatId, userIdStr, targetProdId, botId, botToken) {
  let prodTitle = targetProdId;
  let existingCount = 0;
  let resolvedId = targetProdId;
  try {
    const row = await d1First(
      'SELECT id, title, data FROM products WHERE id = ? OR slug = ? LIMIT 1',
      [String(targetProdId), String(targetProdId)],
      'products'
    );
    if (row) {
      resolvedId = row.id || targetProdId;
      prodTitle = row.title || row.data?.title || targetProdId;
      existingCount = Array.isArray(row.data?.demoVideos) ? row.data.demoVideos.length : 0;
    }
  } catch (_) {}

  await setPendingAdminAction(userIdStr, {
    action: 'awaiting_demo_videos',
    productId: resolvedId,
    productTitle: prodTitle,
    botId: botId || '',
    expiresAt: Date.now() + 1800000
  });

  const cbId = Buffer.byteLength(`dtest_${resolvedId}`, 'utf8') <= 64 ? resolvedId : targetProdId;
  const rowsKb = [];
  if (existingCount > 0) {
    rowsKb.push([
      { text: `👁️ Preview (${existingCount})`, callback_data: `dtest_${cbId}` },
      { text: '🗑️ Clear Demos', callback_data: `dclr_${cbId}` }
    ]);
  }
  rowsKb.push([
    { text: '✅ Done Uploading', callback_data: 'demo_done_upload' },
    { text: '🔄 Switch Product', callback_data: 'demo_menu_0' }
  ]);
  rowsKb.push([{ text: '❌ Cancel', callback_data: 'cancel_admin_action' }]);

  await callTelegram('sendMessage', {
    chat_id: chatId,
    text: `🎬 <b>Demo Video Uploader Ready</b>\n\n📦 <b>Product:</b> ${escapeTelegramHtml(prodTitle)}\n🎞️ <b>Saved Demos:</b> ${existingCount} video(s)\n\nAb is chat me 1 ya multiple videos (ya video URLs) send/forward karein. Save hone ke baad <b>Done Uploading</b> dabayein.`,
    parse_mode: 'HTML',
    reply_markup: { inline_keyboard: rowsKb }
  }, botToken);
}

export async function syncBotsToSupabase(botsMap) {
  try {
    const { url, key } = getSupabaseConfig();
    const res = await fetch(`${url}/rest/v1/site_settings`, {
      method: 'POST',
      headers: {
        'apikey': key,
        'Authorization': `Bearer ${key}`,
        'Content-Type': 'application/json',
        'Prefer': 'resolution=merge-duplicates'
      },
      body: JSON.stringify([{ key: 'tg_connected_bots', value: botsMap, updated_at: new Date().toISOString() }]),
      signal: AbortSignal.timeout(5000)
    });
    return res.ok;
  } catch (err) {
    console.warn('syncBotsToSupabase warning:', err.message);
    return false;
  }
}

export async function syncUsersToSupabase(usersMap) {
  try {
    const { url, key } = getSupabaseConfig();
    const res = await fetch(`${url}/rest/v1/site_settings`, {
      method: 'POST',
      headers: {
        'apikey': key,
        'Authorization': `Bearer ${key}`,
        'Content-Type': 'application/json',
        'Prefer': 'resolution=merge-duplicates'
      },
      body: JSON.stringify([{ key: 'tg_bot_users', value: usersMap || {}, updated_at: new Date().toISOString() }]),
      signal: AbortSignal.timeout(5000)
    });
    return res.ok;
  } catch (err) {
    console.warn('syncUsersToSupabase warning:', err.message);
    return false;
  }
}

let lastBotStoreSyncTime = 0;
export async function syncBotsFromSupabase(force = false) {
  const now = Date.now();
  if (!force && now - lastBotStoreSyncTime < 5000) {
    return readBotStore()?.bots || {};
  }
  lastBotStoreSyncTime = now;
  try {
    const { url, key } = getSupabaseConfig();
    const headers = { 'apikey': key, 'Authorization': `Bearer ${key}` };
    const res = await fetch(`${url}/rest/v1/site_settings?key=in.(settings,tg_support_contact,tg_connected_bots,tg_admin_chat_ids,tg_admin_profiles,tg_global_welcome_message,tg_bot_welcome_messages)&select=*`, {
      headers,
      signal: AbortSignal.timeout(4500)
    }).catch(() => null);

    if (res && res.ok) {
      const rows = await res.json();
      if (Array.isArray(rows) && rows.length > 0) {
        const store = readBotStore();
        let changed = false;
        for (const row of rows) {
          if (row.key === 'tg_support_contact' && row.value && row.value.username) {
            store.supportTelegram = row.value.username;
            changed = true;
          }
          if (row.key === 'settings' && row.value && row.value.telegram && !store.supportTelegram) {
            const raw = String(row.value.telegram).replace(/^https?:\/\/t\.me\//i, '').replace(/^@/, '').replace(/\/+$/, '');
            if (raw) {
              store.supportTelegram = raw;
              changed = true;
            }
          }
          if (row.key === 'tg_connected_bots' && row.value && typeof row.value === 'object') {
            const remoteBots = Array.isArray(row.value)
              ? row.value.reduce((acc, b) => { if (b && (b.id || b.botId)) acc[`bot_${String(b.id || b.botId).replace(/^bot_/, '')}`] = b; return acc; }, {})
              : row.value;
            if (Object.keys(remoteBots).length > 0) {
              store.bots = { ...(store.bots || {}), ...remoteBots };
              changed = true;
            }
          }
          if (row.key === 'tg_admin_chat_ids' && Array.isArray(row.value)) {
            store.admins = row.value.map(s => String(s).trim()).filter(Boolean);
            changed = true;
          }
          if (row.key === 'tg_admin_profiles' && row.value && typeof row.value === 'object') {
            store.adminProfiles = { ...row.value };
            changed = true;
          }
          if (row.key === 'tg_global_welcome_message') {
            store.globalWelcomeMessage = typeof row.value === 'string' ? row.value : (row.value?.text || '');
            changed = true;
          }
          if (row.key === 'tg_bot_welcome_messages' && row.value && typeof row.value === 'object') {
            store.botWelcomeMessages = { ...row.value };
            changed = true;
          }
        }
        if (changed) {
          writeBotStore(store);
        }
        return store.bots || {};
      }
    }
  } catch (err) {
    console.warn('syncBotsFromSupabase warning:', err.message);
  }
  return readBotStore()?.bots || {};
}

function formatBotRecord(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const id = String(raw.id || raw.botId || '').replace(/^bot_/, '');
  const botId = `bot_${id}`;
  return {
    id,
    botId,
    token: String(raw.token || '').trim(),
    username: String(raw.username || '').replace('@', '').trim(),
    name: String(raw.name || raw.first_name || 'LinkAdda Bot').trim(),
    status: raw.status === 'inactive' ? 'inactive' : 'active',
    isPrimary: Boolean(raw.isPrimary),
    createdAt: raw.createdAt || Date.now(),
    lastActivatedAt: raw.lastActivatedAt || new Date().toISOString(),
    subscribersCount: Number(raw.subscribersCount) || 0
  };
}

export function getConnectedBots() {
  const store = readBotStore();
  let botsMap = store.bots;
  if (!botsMap || typeof botsMap !== 'object') {
    botsMap = {};
    store.bots = botsMap;
  }
  return Object.values(botsMap).map(formatBotRecord).filter(Boolean);
}

export function getBotByIdOrToken(identifier = null) {
  const all = getConnectedBots();
  if (!identifier) {
    return all.find(b => b.status === 'active' && b.isPrimary) ||
           all.find(b => b.status === 'active') ||
           all.find(b => b.isPrimary) ||
           all[0] ||
           null;
  }
  const clean = String(identifier).trim().toLowerCase();
  return all.find(b => 
    b.botId.toLowerCase() === clean || 
    b.id === clean || 
    b.token === clean || 
    (b.username && b.username.toLowerCase() === clean.replace('@', ''))
  ) || null;
}


// ══════════════════════════════════════════════════════════════════════════════
// ✉️ DYNAMIC WELCOME MESSAGE ENGINE & TEMPLATE FORMATTER
// ══════════════════════════════════════════════════════════════════════════════
export const DEFAULT_WELCOME_MESSAGE = `👋 <b>Welcome {name}!</b>\n\n` +
  `🆔 <b>Your Telegram Chat ID:</b> <code>{chat_id}</code>\n\n` +
  `🔥 Welcome to <b>{store_name}</b>!\n\n` +
  `Explore all Exclusive VIP Packs & Collections:\n` +
  `⚡ Instant High-Speed Cloud Access\n` +
  `🔒 100% Discrete & Anonymous Checkout\n` +
  `🛡️ Lifetime Free Link Replacement Guarantee\n\n` +
  `Tap the <b>Open Store</b> button below to begin shopping:`;

export function getWelcomeMessageForBot(botId) {
  const store = readBotStore();
  const rawId = String(botId || '').replace(/^bot_/, '');
  const key = `bot_${rawId}`;
  const custom = (store.botWelcomeMessages && (store.botWelcomeMessages[key] || store.botWelcomeMessages[rawId]));
  if (custom && typeof custom === 'string' && custom.trim()) {
    return { text: custom.trim(), isCustom: true, isGlobal: false, isDefault: false };
  }
  const globalMsg = store.globalWelcomeMessage;
  if (globalMsg && typeof globalMsg === 'string' && globalMsg.trim()) {
    return { text: globalMsg.trim(), isCustom: false, isGlobal: true, isDefault: false };
  }
  return { text: DEFAULT_WELCOME_MESSAGE, isCustom: false, isGlobal: false, isDefault: true };
}

export function formatWelcomeTemplate(template, params = {}) {
  const text = String(template || DEFAULT_WELCOME_MESSAGE);
  const name = params.name || 'VIP Member';
  const chatId = params.chatId || '';
  const botName = params.botName || 'LinkAdda Bot';
  const storeName = params.storeName || 'LinkAdda Online Store';
  const support = params.support || '@support';

  return text
    .replace(/\{name\}/gi, escapeTelegramHtml(name))
    .replace(/\{first_name\}/gi, escapeTelegramHtml(name))
    .replace(/\{chat_id\}/gi, escapeTelegramHtml(String(chatId)))
    .replace(/\{bot_name\}/gi, escapeTelegramHtml(botName))
    .replace(/\{bot_username\}/gi, escapeTelegramHtml(botName))
    .replace(/\{store_name\}/gi, escapeTelegramHtml(storeName))
    .replace(/\{support\}/gi, escapeTelegramHtml(support));
}

export async function saveConnectedBot(botData) {
  // Sync remote first to avoid wiping other fleet bots
  await syncBotsFromSupabase(true).catch(() => {});

  const store = readBotStore();
  if (!store.bots) store.bots = {};
  const formatted = formatBotRecord(botData);
  if (!formatted || !formatted.token) throw new Error('Invalid bot data or token missing');
  
  const existingBots = Object.values(store.bots || {}).filter(b => b && (b.botId || b.id));
  const isFirstBot = existingBots.length === 0 || !existingBots.some(b => b.isPrimary);
  if (isFirstBot) {
    formatted.isPrimary = true;
  }

  store.bots[formatted.botId] = formatted;
  if (formatted.isPrimary || isFirstBot) {
    store.activeToken = formatted.token;
    store.bot = {
      username: formatted.username,
      name: formatted.name,
      id: formatted.id,
      botId: formatted.botId,
      status: formatted.status,
      isPrimary: true,
      source: 'database',
      lastActivatedAt: formatted.lastActivatedAt
    };
    Object.values(store.bots).forEach(b => {
      if (b.botId !== formatted.botId) b.isPrimary = false;
    });
  }
  writeBotStore(store);
  cachedBotConfig = null;

  // Guaranteed AWAIT for Supabase persistence
  await syncBotsToSupabase(store.bots);

  return formatted;
}

export async function removeConnectedBot(botId) {
  await syncBotsFromSupabase(true).catch(() => {});
  const store = readBotStore();
  if (!store.bots) return false;
  const target = getBotByIdOrToken(botId);
  if (!target) throw new Error('Bot not found');
  
  try {
    await callTelegram('deleteWebhook', { drop_pending_updates: true }, target.token);
  } catch (_) {}

  // 1. Delete bot from store.bots
  delete store.bots[target.botId];
  delete store.bots[target.id];
  if (target.username) {
    delete store.bots[target.username.toLowerCase()];
  }

  // 2. If target was primary or active token, promote next available bot
  const remainingBots = Object.values(store.bots).map(formatBotRecord).filter(Boolean);
  const wasActive = target.isPrimary || (store.activeToken && store.activeToken === target.token) || (store.bot && (store.bot.id === target.id || store.bot.botId === target.botId));
  if (wasActive) {
    const nextPrimary = remainingBots.find(b => b.status === 'active') || remainingBots[0] || null;
    if (nextPrimary) {
      if (store.bots[nextPrimary.botId]) store.bots[nextPrimary.botId].isPrimary = true;
      store.activeToken = nextPrimary.token;
      store.bot = {
        username: nextPrimary.username,
        name: nextPrimary.name,
        id: nextPrimary.id,
        botId: nextPrimary.botId,
        status: nextPrimary.status,
        isPrimary: true,
        source: 'database',
        lastActivatedAt: nextPrimary.lastActivatedAt
      };
    } else {
      store.activeToken = '';
      store.bot = null;
    }
  }

  // 3. Purge all subscriber & user data associated with this deleted bot
  if (store.users && typeof store.users === 'object') {
    const tCanon = target.botId.toLowerCase();
    const tId = target.id.toLowerCase();
    const tUname = target.username ? target.username.toLowerCase() : '';
    const adminIds = getAdminChatIds();

    for (const [uid, u] of Object.entries(store.users)) {
      if (!u) continue;

      if (u.bots && typeof u.bots === 'object') {
        for (const bKey of Object.keys(u.bots)) {
          const kClean = bKey.toLowerCase();
          if (kClean === tCanon || kClean === tId || kClean === `bot_${tId}` || (tUname && kClean === tUname)) {
            delete u.bots[bKey];
          }
        }
      }

      if (Array.isArray(u.sourceBotIds)) {
        u.sourceBotIds = u.sourceBotIds.filter(bid => {
          const bClean = String(bid).toLowerCase();
          return bClean !== tCanon && bClean !== tId && bClean !== `bot_${tId}` && (!tUname || bClean !== tUname);
        });
      }

      const remainingUserBots = u.bots && typeof u.bots === 'object' ? Object.keys(u.bots) : [];
      const userSourceBot = String(u.sourceBotId || '').toLowerCase();
      const userLastBot = String(u.lastBotId || '').toLowerCase();
      const isDeletedSource = (userSourceBot === tCanon || userSourceBot === tId || userSourceBot === `bot_${tId}` || (tUname && userSourceBot === tUname));
      const isDeletedLast = (userLastBot === tCanon || userLastBot === tId || userLastBot === `bot_${tId}` || (tUname && userLastBot === tUname));

      if (remainingUserBots.length > 0) {
        if (isDeletedSource || isDeletedLast) {
          const firstKey = remainingUserBots[0];
          const firstVal = u.bots[firstKey];
          u.sourceBotId = firstVal?.botId || firstKey;
          u.sourceBotUsername = firstVal?.botUsername || firstVal?.username || '';
          u.lastBotId = u.sourceBotId;
        }
      } else {
        // User solely belonged to the deleted bot. If not an admin, delete cleanly!
        if (!adminIds.includes(String(uid))) {
          delete store.users[uid];
        }
      }
    }
  }

  // 4. Reset admin profiles assigned to this deleted bot
  if (store.adminProfiles && typeof store.adminProfiles === 'object') {
    for (const p of Object.values(store.adminProfiles)) {
      if (p && (p.assignedBotId === target.botId || p.assignedBotId === target.id)) {
        p.assignedBotId = 'all';
        p.assignedBotUsername = 'All Fleet Bots';
        p.role = 'Order Proof Alerts & Instant Approve/Reject Buttons Across All Bots';
      }
    }
  }

  // 5. Recalculate subscribersCount for remaining bots
  if (store.users && typeof store.users === 'object') {
    const remainingUsers = Object.values(store.users);
    for (const b of Object.values(store.bots)) {
      b.subscribersCount = remainingUsers.filter(u => doesUserBelongToFleetBot(u, b, remainingBots)).length;
    }
  }

  writeBotStore(store);
  cachedBotConfig = null;

  // 6. Guarantee Supabase sync for both bots and users
  await Promise.all([
    syncBotsToSupabase(store.bots),
    syncUsersToSupabase(store.users)
  ]);

  return true;
}

export async function toggleBotStatus(botId, newStatus, notifyUsers = false, noticeMessage = '') {
  await syncBotsFromSupabase(true).catch(() => {});
  const store = readBotStore();
  const target = getBotByIdOrToken(botId);
  if (!target) throw new Error('Bot not found');

  target.status = newStatus === 'inactive' ? 'inactive' : 'active';
  target.lastActivatedAt = new Date().toISOString();
  store.bots[target.botId] = target;
  writeBotStore(store);
  cachedBotConfig = null;

  if (target.status === 'active') {
    const appUrl = getAppUrl();
    const webhookUrl = `${appUrl}/api/telegram/bot?botId=${target.botId}`;
    try {
      await callTelegram('setWebhook', {
        url: webhookUrl,
        drop_pending_updates: false,
        allowed_updates: ['message', 'callback_query']
      }, target.token);
      const storeWebUrl = `${appUrl}?botId=${target.botId}&botUser=${encodeURIComponent(target.username || '')}`;
      await callTelegram('setChatMenuButton', {
        menu_button: {
          type: 'web_app',
          text: '🛍️ Open Store',
          web_app: { url: storeWebUrl }
        }
      }, target.token).catch(() => {});
    } catch (_) {}
  }

  let sentNoticeCount = 0;
  if (notifyUsers && noticeMessage && noticeMessage.trim()) {
    try {
      const allUsers = await getAllBotUsers();
      const targetUsers = allUsers.filter(u => u && doesUserBelongToFleetBot(u, target));
      for (const user of targetUsers) {
        if (!user.id) continue;
        try {
          await callTelegram('sendMessage', {
            chat_id: user.id,
            text: noticeMessage.trim(),
            parse_mode: 'HTML'
          }, target.token);
          sentNoticeCount++;
        } catch (_) {}
        await new Promise(r => setTimeout(r, 45));
      }
    } catch (_) {}
  }

  await syncBotsToSupabase(store.bots);
  return { ok: true, bot: target, sentNoticeCount };
}

export async function addAdminChatId(chatId, label = '', assignedBotId = 'all', assignedBotUsername = 'All Fleet Bots') {
  const cleanId = String(chatId || '').replace(/[^0-9-]/g, '').trim();
  if (!cleanId || cleanId.length < 5) {
    throw new Error('Invalid Telegram Chat ID. Chat IDs are 8-10 digit numbers.');
  }

  // Ensure all latest fleet bots and admins are synced from Supabase
  await syncBotsFromSupabase(true).catch(() => {});

  const store = readBotStore();
  if (!Array.isArray(store.admins)) store.admins = [];
  if (!store.admins.includes(cleanId)) {
    store.admins.push(cleanId);
  }
  if (!store.adminProfiles) store.adminProfiles = {};

  const allFleetBots = getConnectedBots();

  // Auto-fetch real Telegram First Name & Username via getChat API across all fleet bots
  let tgFirstName = '';
  let tgLastName = '';
  let tgUsername = '';
  for (const b of allFleetBots) {
    if (!b.token) continue;
    try {
      const chatInfo = await callTelegram('getChat', { chat_id: cleanId }, b.token);
      if (chatInfo && chatInfo.ok && chatInfo.result) {
        tgFirstName = chatInfo.result.first_name || '';
        tgLastName = chatInfo.result.last_name || '';
        tgUsername = (chatInfo.result.username || '').replace('@', '');
        if (tgFirstName || tgUsername) break;
      }
    } catch (_) {}
  }

  // Fallback to store.users or Supabase tg_bot_users if user interacted with bot
  if (!tgFirstName && !tgUsername) {
    let u = store.users?.[cleanId];
    if (!u) {
      try {
        const { url, key } = getSupabaseConfig();
        const sbRes = await fetch(`${url}/rest/v1/site_settings?key=eq.tg_bot_users`, {
          headers: { 'apikey': key, 'Authorization': `Bearer ${key}` }
        });
        if (sbRes.ok) {
          const rows = await sbRes.json();
          u = rows?.[0]?.value?.[cleanId];
        }
      } catch (_) {}
    }
    if (u) {
      tgFirstName = u.firstName || '';
      tgLastName = u.lastName || '';
      tgUsername = (u.username || '').replace('@', '');
    }
  }

  const resolvedName = [tgFirstName, tgLastName].filter(Boolean).join(' ').trim() || label || `Admin #${cleanId}`;
  store.adminProfiles[cleanId] = {
    id: cleanId,
    name: resolvedName,
    username: tgUsername || '',
    badge: '🛡️ ADMIN',
    assignedBotId: assignedBotId || 'all',
    assignedBotUsername: assignedBotUsername || 'All Fleet Bots',
    role: assignedBotId && assignedBotId !== 'all' ? `Admin for @${assignedBotUsername || assignedBotId}` : 'Order Proof Alerts & Instant Approve/Reject Buttons Across All Bots',
    updatedAt: Date.now()
  };

  writeBotStore(store);

  // Send interactive Welcome Ping Alert to newly connected Administrator across candidate bots
  let welcomeSent = false;
  let welcomeBotUsername = '';
  let welcomeError = null;

  const candidateBots = [];
  if (assignedBotId && assignedBotId !== 'all') {
    const assigned = allFleetBots.find(b => b.botId === assignedBotId || b.id === assignedBotId || b.botId === `bot_${assignedBotId}`);
    if (assigned) candidateBots.push(assigned);
  }
  const userBotId = store.users?.[cleanId]?.botId;
  if (userBotId) {
    const userBot = allFleetBots.find(b => b.botId === userBotId || b.id === userBotId || b.botId === `bot_${userBotId}`);
    if (userBot && !candidateBots.some(b => b.botId === userBot.botId)) candidateBots.push(userBot);
  }
  const primaryBot = allFleetBots.find(b => b.status === 'active' && b.isPrimary) || allFleetBots[0];
  if (primaryBot && !candidateBots.some(b => b.botId === primaryBot.botId)) candidateBots.push(primaryBot);
  for (const b of allFleetBots) {
    if (!candidateBots.some(c => c.botId === b.botId)) candidateBots.push(b);
  }

  for (const b of candidateBots) {
    if (!b.token) continue;
    try {
      const cleanTgtId = String(b.id || b.botId || '').replace(/^bot_/, '');
      const res = await callTelegram('sendMessage', {
        chat_id: cleanId,
        text: `👑 <b>Administrator Connected!</b>\n\n` +
              `Hello <b>${escapeTelegramHtml(resolvedName)}</b>,\n` +
              `You have been connected as an Administrator for <b>LinkAdda Online</b> on @${escapeTelegramHtml(b.username || 'this bot')}.\n\n` +
              `⚡ <b>Your Admin Capabilities:</b>\n` +
              `• Real-time Order Alerts & Payment Proof notifications\n` +
              `• One-Tap Approve & Reject buttons in Telegram\n` +
              `• In-Bot Welcome Message editor (with Telegram Premium Emojis)\n` +
              `• Broadcast any message (text, photos, links) to all bot customers\n\n` +
              `Tap <b>/menu</b> or <b>/start</b> anytime to access your Admin Control Center!`,
        parse_mode: 'HTML',
        reply_markup: {
          inline_keyboard: [
            [
              { text: '✏️ Edit Welcome Message', callback_data: `edit_welcome_${cleanTgtId}` },
              { text: '📢 Send / Broadcast', callback_data: `start_broadcast_${cleanTgtId}` }
            ],
            [
              { text: '⚙️ Admin Control Center', callback_data: `admin_menu_${cleanTgtId}` }
            ]
          ]
        }
      }, b.token);

      if (res && res.ok) {
        welcomeSent = true;
        welcomeBotUsername = b.username;
        break;
      } else if (res && res.description) {
        welcomeError = res.description;
      }
    } catch (err) {
      welcomeError = err.message;
    }
  }

  try {
    const { url, key } = getSupabaseConfig();
    await fetch(`${url}/rest/v1/site_settings`, {
      method: 'POST',
      headers: { 'apikey': key, 'Authorization': `Bearer ${key}`, 'Content-Type': 'application/json', 'Prefer': 'resolution=merge-duplicates' },
      body: JSON.stringify([
        { key: 'tg_admin_chat_ids', value: store.admins, updated_at: new Date().toISOString() },
        { key: 'tg_admin_profiles', value: store.adminProfiles || {}, updated_at: new Date().toISOString() }
      ])
    });
  } catch (_) {}

  return {
    ok: true,
    admins: getAdminChatIds(),
    adminProfiles: store.adminProfiles,
    admin: store.adminProfiles[cleanId],
    welcomeSent,
    welcomeBotUsername,
    welcomeError
  };
}

export async function removeAdminChatId(chatId) {
  const cleanId = String(chatId || '').trim();
  const store = readBotStore();
  if (Array.isArray(store.admins)) {
    store.admins = store.admins.filter(id => String(id).trim() !== cleanId);
    if (store.adminProfiles && store.adminProfiles[cleanId]) {
      delete store.adminProfiles[cleanId];
    }
    writeBotStore(store);
  }

  try {
    const { url, key } = getSupabaseConfig();
    await fetch(`${url}/rest/v1/site_settings`, {
      method: 'POST',
      headers: { 'apikey': key, 'Authorization': `Bearer ${key}`, 'Content-Type': 'application/json', 'Prefer': 'resolution=merge-duplicates' },
      body: JSON.stringify([
        { key: 'tg_admin_chat_ids', value: store.admins, updated_at: new Date().toISOString() },
        { key: 'tg_admin_profiles', value: store.adminProfiles || {}, updated_at: new Date().toISOString() }
      ])
    });
  } catch (_) {}

  return { ok: true, admins: getAdminChatIds(), adminProfiles: store.adminProfiles || {} };
}

// In-memory cache for ultra-speed active bot config
let cachedBotConfig = null;
let lastBotCacheFetch = 0;
const BOT_CACHE_TTL_MS = 5000;
let _cachedWebhookData = null;
let _cachedWebhookDataTime = 0;

/**
 * Fetch currently active bot token instantly (<0.1ms) from local store
 */
export async function getActiveBotConfig(forceRefresh = false) {
  const now = Date.now();
  if (!forceRefresh && cachedBotConfig && (now - lastBotCacheFetch < BOT_CACHE_TTL_MS) && cachedBotConfig.token) {
    return cachedBotConfig;
  }

  let allBots = getConnectedBots();
  if (!allBots.length) {
    await syncBotsFromSupabase(true).catch(() => {});
    allBots = getConnectedBots();
  }
  const primaryBot = allBots.find(b => b.status === 'active' && b.isPrimary) ||
                     allBots.find(b => b.status === 'active') ||
                     allBots.find(b => b.isPrimary) ||
                     allBots[0] ||
                     null;

  const token = (primaryBot?.token || process.env.TELEGRAM_BOT_TOKEN || '').trim();

  cachedBotConfig = {
    token,
    username: primaryBot?.username || '',
    name: primaryBot?.name || (primaryBot ? 'LinkAdda Bot' : 'No Bot Configured'),
    botId: primaryBot?.botId || (primaryBot?.id ? `bot_${primaryBot.id}` : ''),
    source: primaryBot ? 'multi_bot_store' : 'none',
    lastActivatedAt: primaryBot?.lastActivatedAt || null,
    updatedAt: now
  };
  lastBotCacheFetch = now;
  return cachedBotConfig;
}

/**
 * Call official Telegram Bot API with FormData multipart & JSON support
 */
export async function callTelegram(method, body = {}, overrideToken = null) {
  try {
    let token = overrideToken;
    if (!token) {
      const cfg = await getActiveBotConfig();
      token = cfg.token;
    }
    const isFormData = (typeof FormData !== 'undefined') && (body instanceof FormData);
    const timeoutMs = isFormData ? 25000 : 10000;
    const fetchOptions = {
      method: 'POST',
      signal: AbortSignal.timeout(timeoutMs)
    };
    if (isFormData) {
      // Native fetch automatically provides multipart boundary header
      fetchOptions.body = body;
    } else {
      fetchOptions.headers = { 'Content-Type': 'application/json' };
      fetchOptions.body = JSON.stringify(body);
    }
    const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, fetchOptions);
    return await res.json();
  } catch (err) {
    console.error(`Telegram API error [${method}]:`, err.message);
    return { ok: false, error: err.message };
  }
}

/**
 * Switch & Activate a new Telegram Bot instantly (Zero Lag Hot-Swap)
 */
export async function switchTelegramBot(newToken, adminUser = 'Admin Panel', req = null) {
  if (!newToken || typeof newToken !== 'string' || newToken.trim().length < 15) {
    return { ok: false, error: 'Please enter a valid Telegram Bot Token from @BotFather.' };
  }
  const cleanToken = newToken.trim();

  // 1. Verify token with Telegram getMe (timeout 5s)
  const meRes = await callTelegram('getMe', {}, cleanToken);
  if (!meRes || !meRes.ok || !meRes.result) {
    return { 
      ok: false, 
      error: 'Invalid Bot Token! Telegram returned: ' + (meRes?.description || 'Unauthorized token') 
    };
  }

  const botUser = meRes.result;
  const rawId = String(botUser.id || '');
  const botId = `bot_${rawId}`;
  const appUrl = getAppUrl(req);
  const webhookUrl = `${appUrl}/api/telegram/bot?botId=${botId}`;

  // 2. Set Webhook on Telegram for this bot with dedicated botId routing
  let hookRes = null;
  let webhookWarning = null;
  try {
    hookRes = await callTelegram('setWebhook', {
      url: webhookUrl,
      drop_pending_updates: false,
      allowed_updates: ['message', 'callback_query']
    }, cleanToken);

    if (!hookRes || !hookRes.ok) {
      webhookWarning = hookRes?.description || 'Telegram setWebhook returned warning';
      console.warn('Telegram setWebhook warning on switch:', webhookWarning);
    }
  } catch (err) {
    webhookWarning = err.message;
  }

  // 3. Set WebApp Menu Button ("Open Store") with exact bot binding
  const storeWebUrl = `${appUrl}?botId=${botId}&botUser=${encodeURIComponent(botUser.username || '')}`;
  await callTelegram('setChatMenuButton', {
    menu_button: {
      type: 'web_app',
      text: '🛍️ Open Store',
      web_app: { url: storeWebUrl }
    }
  }, cleanToken).catch(() => {});

  // 4. Set Default Bot Commands
  await callTelegram('setMyCommands', {
    commands: [
      { command: 'start', description: 'Start Store & Open VIP Collections' },
      { command: 'help', description: '24/7 VIP Customer Support' }
    ]
  }, cleanToken).catch(() => {});

  // 5. Instantly persist to local bot_store.json (0ms lag) & fleet registry
  const store = readBotStore();
  if (!store.bots) store.bots = {};
  store.activeToken = cleanToken;
  store.bot = {
    username: botUser.username || '',
    name: botUser.first_name || '',
    id: rawId,
    source: 'hot_swap',
    lastActivatedAt: new Date().toISOString(),
    activatedBy: adminUser
  };
  store.bots[botId] = {
    id: rawId,
    botId,
    token: cleanToken,
    username: botUser.username || '',
    name: botUser.first_name || 'LinkAdda Bot',
    status: 'active',
    isPrimary: true,
    createdAt: store.bots[botId]?.createdAt || Date.now(),
    lastActivatedAt: new Date().toISOString()
  };
  // Ensure only this bot is marked isPrimary across fleet
  Object.values(store.bots).forEach(b => {
    if (b.botId !== botId) b.isPrimary = false;
  });
  writeBotStore(store);

  // 6. Update in-memory cache
  cachedBotConfig = {
    token: cleanToken,
    username: botUser.username || '',
    name: botUser.first_name || '',
    botId: botId,
    source: 'hot_swap',
    lastActivatedAt: Date.now(),
    updatedAt: Date.now()
  };
  lastBotCacheFetch = Date.now();

  // Non-blocking sync to Supabase site_settings for fleet and telegram_bot
  syncBotsToSupabase(store.bots).catch(() => {});

  // 7. Non-blocking async backup to Supabase (1.5s timeout)
  (async () => {
    try {
      const { url, key } = getSupabaseConfig();
      const headers = { 
        'apikey': key, 
        'Authorization': `Bearer ${key}`, 
        'Content-Type': 'application/json',
        'Prefer': 'resolution=merge-duplicates'
      };
      await fetch(`${url}/rest/v1/site_settings`, {
        method: 'POST',
        headers,
        body: JSON.stringify([{
          key: 'telegram_bot',
          value: {
            botToken: cleanToken,
            botUsername: botUser.username || '',
            botName: botUser.first_name || '',
            botId: String(botUser.id || ''),
            webhookUrl,
            status: 'active',
            lastActivatedAt: Date.now(),
            activatedBy: adminUser
          },
          updated_at: new Date().toISOString()
        }]),
        signal: AbortSignal.timeout(1500)
      });
    } catch (_) {}
  })();

  // 8. Send notification alert to Admin chat IDs via the new bot
  const adminIds = getAdminChatIds();
  for (const adminId of adminIds) {
    callTelegram('sendMessage', {
      chat_id: adminId,
      text: 
        `🤖 <b>Telegram Bot Switched Successfully!</b>\n\n` +
        `✅ <b>Active Bot:</b> @${botUser.username}\n` +
        `🏷️ <b>Bot Name:</b> ${botUser.first_name}\n` +
        `🆔 <b>Bot ID:</b> <code>${botUser.id}</code>\n` +
        `🔗 <b>Webhook:</b> <code>${webhookUrl}</code>\n` +
        `👤 <b>Switched By:</b> ${adminUser}\n\n` +
        `This bot is now actively receiving orders, alerts, and processing approvals!`,
      parse_mode: 'HTML'
    }, cleanToken).catch(() => {});
  }

  const maskedToken = `${cleanToken.slice(0, 6)}...${cleanToken.slice(-4)}`;

  return {
    ok: true,
    bot: {
      username: botUser.username || '',
      name: botUser.first_name || '',
      id: String(botUser.id || ''),
      source: 'hot_swap',
      maskedToken,
      lastActivatedAt: Date.now()
    },
    webhook: hookRes?.result || hookRes || { url: webhookUrl, pending_update_count: 0 },
    webhookWarning,
    message: webhookWarning 
      ? `Bot @${botUser.username} activated! (Note: Webhook notice: ${webhookWarning})` 
      : `Bot @${botUser.username} successfully activated and linked!`
  };
}

/**
 * Helper to check if a Telegram user belongs to a specific bot in the fleet.
 * Completely preserves multi-bot enrollment!
 */
export function doesUserBelongToFleetBot(u, b, fleet = []) {
  if (!u || !b) return false;
  const bId = String(b.botId || `bot_${b.id}` || b.id || '').trim();
  const bRawId = String(b.id || '').trim();
  const bUname = String(b.username || '').replace(/^@/, '').toLowerCase().trim();

  // 1. Check user.bots dictionary
  if (u.bots && typeof u.bots === 'object') {
    if (u.bots[bId] || (bRawId && u.bots[`bot_${bRawId}`]) || (bRawId && u.bots[bRawId])) return true;
    if (bUname && (u.bots[bUname] || u.bots[`@${bUname}`])) return true;
    for (const [k, v] of Object.entries(u.bots)) {
      if (k === bId || k === bRawId || k === `bot_${bRawId}` || (bUname && k.toLowerCase() === bUname)) return true;
      if (v && ((v.botId && (v.botId === bId || v.botId === bRawId || v.botId === `bot_${bRawId}`)) ||
                (v.username && v.username.toLowerCase() === bUname) ||
                (v.botUsername && v.botUsername.toLowerCase() === bUname))) {
        return true;
      }
    }
  }

  // 2. Check sourceBotIds array
  if (Array.isArray(u.sourceBotIds)) {
    if (u.sourceBotIds.includes(bId) || (bRawId && u.sourceBotIds.includes(bRawId)) || (bRawId && u.sourceBotIds.includes(`bot_${bRawId}`))) return true;
    if (bUname && u.sourceBotIds.some(x => String(x).toLowerCase() === bUname)) return true;
  }

  // 3. Check scalar sourceBotId or lastBotId
  const uBotId = String(u.sourceBotId || u.lastBotId || '');
  if (uBotId && (uBotId === bId || uBotId === bRawId || (bRawId && uBotId === `bot_${bRawId}`))) return true;

  // 4. Check scalar sourceBotUsername
  const uBotUname = String(u.sourceBotUsername || '').replace(/^@/, '').toLowerCase();
  if (uBotUname && bUname && uBotUname === bUname) return true;

  // 5. Fallback ONLY if user has completely zero bot records anywhere and only 1 bot exists in fleet
  const hasAnyBots = (u.bots && Object.keys(u.bots).length > 0) || (u.sourceBotIds && u.sourceBotIds.length > 0) || u.sourceBotId;
  if (!hasAnyBots && fleet && fleet.length === 1) return true;

  return false;
}

/**
 * Record and sync a telegram user interaction in local JSON and Supabase site_settings
 * Supports users belonging to MULTIPLE bots simultaneously!
 */
export async function recordBotUser(fromUser, source = 'bot_interaction', sourceBotId = null) {
  if (!fromUser?.id) return;
  const uidStr = String(fromUser.id);
  const adminIds = new Set(getAdminChatIds());
  const isAdmin = adminIds.has(uidStr);

  const store = readBotStore();
  if (!store.users) store.users = {};

  const existingLocal = store.users[uidStr] || {};
  const cleanUsername = String(fromUser.username || existingLocal.username || '').replace('@', '').trim();
  const rawFirstName = fromUser.first_name || fromUser.firstName || existingLocal.firstName || '';
  const cleanFirstName = String(rawFirstName).replace(/^undefined$/i, '').trim() || (cleanUsername ? cleanUsername : `User #${uidStr}`);
  const cleanLastName = String(fromUser.last_name || fromUser.lastName || existingLocal.lastName || '').replace(/^undefined$/i, '').trim();

  // Multi-bot mapping: strictly resolve the exact bot this user interacted with (NO blind fallback to Bot 1!)
  await syncBotsFromSupabase().catch(() => {});
  let allBots = getConnectedBots();
  const explicitBotId = sourceBotId || fromUser?.botId || fromUser?.source_bot_id || fromUser?.sourceBotId || null;
  let currentBot = null;
  if (explicitBotId) {
    const cleanId = String(explicitBotId).toLowerCase().replace('@', '');
    currentBot = allBots.find(b => b.botId.toLowerCase() === cleanId || b.id === cleanId || (b.username && b.username.toLowerCase() === cleanId));
    if (!currentBot) {
      await syncBotsFromSupabase(true).catch(() => {});
      allBots = getConnectedBots();
      currentBot = allBots.find(b => b.botId.toLowerCase() === cleanId || b.id === cleanId || (b.username && b.username.toLowerCase() === cleanId));
    }
    if (!currentBot) {
      const bId = String(explicitBotId).startsWith('bot_') ? String(explicitBotId) : `bot_${explicitBotId}`;
      currentBot = { botId: bId, username: '' };
    }
  }

  const targetBot = currentBot || (existingLocal.sourceBotId ? allBots.find(b => b.botId === existingLocal.sourceBotId) : null);
  const currentBotId = targetBot ? targetBot.botId : null;
  const currentBotUsername = targetBot ? (targetBot.username || '') : '';

  // 1. Fetch remote users from Supabase FIRST so we NEVER overwrite historical bot memberships!
  const { url, key } = getSupabaseConfig();
  const headers = { 
    'apikey': key, 
    'Authorization': `Bearer ${key}`, 
    'Content-Type': 'application/json' 
  };

  let remoteUsers = {};
  try {
    const getRes = await fetch(`${url}/rest/v1/site_settings?key=eq.tg_bot_users&select=value`, {
      headers,
      signal: AbortSignal.timeout(3500)
    });
    if (getRes.ok) {
      const rows = await getRes.json();
      if (rows && rows[0] && rows[0].value && typeof rows[0].value === 'object') {
        remoteUsers = rows[0].value;
      }
    }
  } catch (err) {
    console.warn('recordBotUser remote fetch note:', err.message);
  }

  const existingRemote = remoteUsers[uidStr] || {};

  // 2. Deep-merge all bot associations across Remote, Local, and Current Bot
  const combinedBots = {
    ...(existingRemote.bots || {}),
    ...(existingLocal.bots || {})
  };

  // Preserve any previously known single-bot association from remote
  if (existingRemote.sourceBotId && !combinedBots[existingRemote.sourceBotId]) {
    const bMatch = allBots.find(b => b.botId === existingRemote.sourceBotId || b.id === existingRemote.sourceBotId);
    combinedBots[existingRemote.sourceBotId] = {
      botId: existingRemote.sourceBotId,
      botUsername: bMatch?.username || existingRemote.sourceBotUsername || existingRemote.sourceBotId.replace(/^bot_/, ''),
      joinedAt: existingRemote.createdAt || Date.now(),
      lastActiveAt: existingRemote.updatedAt || Date.now(),
      source: existingRemote.source || 'bot_start'
    };
  }

  // Preserve any previously known single-bot association from local
  if (existingLocal.sourceBotId && !combinedBots[existingLocal.sourceBotId]) {
    const bMatch = allBots.find(b => b.botId === existingLocal.sourceBotId || b.id === existingLocal.sourceBotId);
    combinedBots[existingLocal.sourceBotId] = {
      botId: existingLocal.sourceBotId,
      botUsername: bMatch?.username || existingLocal.sourceBotUsername || existingLocal.sourceBotId.replace(/^bot_/, ''),
      joinedAt: existingLocal.createdAt || Date.now(),
      lastActiveAt: existingLocal.updatedAt || Date.now(),
      source: existingLocal.source || 'bot_start'
    };
  }

  // Add or update current bot interaction
  if (currentBotId) {
    const prevEntry = combinedBots[currentBotId] || {};
    combinedBots[currentBotId] = {
      botId: currentBotId,
      botUsername: currentBotUsername || prevEntry.botUsername || currentBotId.replace(/^bot_/, ''),
      joinedAt: prevEntry.joinedAt || Date.now(),
      lastActiveAt: Date.now(),
      source: source || prevEntry.source || 'bot_start'
    };
  }

  const allBotIds = Object.keys(combinedBots);
  const recordedBotId = currentBotId || existingRemote.sourceBotId || existingLocal.sourceBotId || (allBotIds.length ? allBotIds[0] : null);
  const recordedBotUname = currentBotUsername || existingRemote.sourceBotUsername || existingLocal.sourceBotUsername || '';

  const userObj = {
    id: uidStr,
    username: cleanUsername || existingRemote.username || '',
    firstName: cleanFirstName || existingRemote.firstName || 'Telegram User',
    lastName: cleanLastName || existingRemote.lastName || '',
    source: isAdmin ? 'admin_tester' : (source || existingLocal.source || existingRemote.source || 'bot_start'),
    sourceBotId: recordedBotId,
    sourceBotUsername: recordedBotUname,
    lastBotId: currentBotId || existingLocal.lastBotId || existingRemote.lastBotId || recordedBotId,
    bots: combinedBots,
    sourceBotIds: allBotIds,
    isAdmin,
    createdAt: existingRemote.createdAt || existingLocal.createdAt || Date.now(),
    updatedAt: Date.now()
  };

  // 3. Merge full directories together so NO user and NO bot is EVER dropped
  let mergedUsers = { ...remoteUsers, ...store.users };
  for (const [k, v] of Object.entries(remoteUsers)) {
    if (v && v.id) {
      if (mergedUsers[k]) {
        mergedUsers[k].bots = { ...(v.bots || {}), ...(mergedUsers[k].bots || {}) };
        mergedUsers[k].sourceBotIds = Object.keys(mergedUsers[k].bots);
      } else {
        mergedUsers[k] = v;
      }
    }
  }

  // Set the freshly updated user record (with all bots preserved!)
  mergedUsers[uidStr] = userObj;
  store.users = mergedUsers;

  // Re-calculate subscriber count across all connected bots (Admins strictly excluded)
  if (store.bots && typeof store.bots === 'object') {
    const allUsersList = Object.values(store.users).filter(u => {
      if (!u || !u.id) return false;
      const uid = String(u.id);
      if (adminIds.has(uid) || adminIds.has(String(u.id).replace('@', ''))) return false;
      if (u.isAdmin || u.source === 'admin_account' || u.source === 'admin_tester') return false;
      return true;
    });
    for (const bKey of Object.keys(store.bots)) {
      const bObj = store.bots[bKey];
      if (!bObj) continue;
      bObj.subscribersCount = allUsersList.filter(u => doesUserBelongToFleetBot(u, bObj, allBots)).length;
    }
  }

  writeBotStore(store);

  // 4. Persist to Supabase site_settings
  try {
    await fetch(`${url}/rest/v1/site_settings`, {
      method: 'POST',
      headers: { ...headers, 'Prefer': 'resolution=merge-duplicates' },
      body: JSON.stringify([{ key: 'tg_bot_users', value: mergedUsers, updated_at: new Date().toISOString() }]),
      signal: AbortSignal.timeout(4000)
    });
  } catch (err) {
    console.warn('recordBotUser Supabase write note:', err.message);
  }

  // 5. Seamlessly record in Supabase visitors table in real-time (Admins strictly excluded)
  if (!isAdmin) {
    try {
      const visId = `tg_${uidStr}`;
      const visDate = new Date().toISOString().slice(0, 10);
      const fullName = [cleanFirstName, cleanLastName].filter(Boolean).join(' ').trim() || (cleanUsername ? `@${cleanUsername}` : `Telegram User #${uidStr}`);
      const visitorPayload = {
        visitor_id: visId,
        page: source === 'bot_start' ? 'bot_start' : 'bot_chat',
        referrer: 'telegram_bot',
        user_agent: 'TelegramBot/1.0',
        data: {
          visitorId: visId,
          source: 'mini_app',
          tgUserId: uidStr,
          name: fullName,
          username: cleanUsername,
          botId: currentBotId || recordedBotId,
          botUsername: currentBotUsername || recordedBotUname,
          page: source === 'bot_start' ? 'bot_start' : 'bot_chat',
          referrer: 'telegram_bot',
          date: visDate,
          timestamp: Date.now()
        }
      };

      await fetch(`${url}/rest/v1/visitors`, {
        method: 'POST',
        headers,
        body: JSON.stringify([visitorPayload]),
        signal: AbortSignal.timeout(3500)
      }).catch(e => console.warn('visitors insert note:', e.message));
    } catch (visErr) {
      console.warn('recordBotUser visitor logging note:', visErr.message);
    }
  }
}

/**
 * Fetch all real registered bot subscribers (Admins strictly filtered out)
 * Unifies local cache, Supabase site_settings, and all Telegram customers from Orders!
 */
let _botUsersMemCache = { ts: 0, list: null };

export async function getAllBotUsers(force = false) {
  try {
    if (!force && _botUsersMemCache.list && (Date.now() - _botUsersMemCache.ts) < 120000) {
      return _botUsersMemCache.list;
    }
    // 1. Sync bot fleet from Supabase (cached internally)
    await syncBotsFromSupabase(false).catch(() => {});

    const store = readBotStore();
    const adminIds = new Set(getAdminChatIds());
    let usersMap = { ...(store.users || {}) };
    const allBots = getConnectedBots();
    const primaryBot = allBots.find(b => b.isPrimary) || allBots[0] || null;

    // Fetch live users from Supabase (site_settings + orders) to ensure 100% persistence across Render restarts
    try {
      const { url, key } = getSupabaseConfig();
      const headers = { 'apikey': key, 'Authorization': `Bearer ${key}` };

      // 1. Fetch site_settings -> tg_bot_users
      // 2. Discover all customers from orders table who provided Telegram User ID / Username (only query existing columns: id, order_id, created_at, status, data)
      const [settingsRes, ordersRes] = await Promise.all([
        fetch(`${url}/rest/v1/site_settings?key=eq.tg_bot_users&select=*`, { headers, signal: AbortSignal.timeout(4500) }).catch(() => null),
        fetch(`${url}/rest/v1/orders?select=id,order_id,created_at,status,data&status=in.(approved,paid,completed)&order=created_at.desc&limit=200`, { headers, signal: AbortSignal.timeout(4500) }).catch(() => null)
      ]);

      let loadedRemoteCount = 0;
      let loadedSettingsOk = false;
      if (settingsRes && settingsRes.ok) {
        loadedSettingsOk = true;
        const rows = await settingsRes.json();
        if (rows && rows[0] && rows[0].value && typeof rows[0].value === 'object') {
          loadedRemoteCount = Object.keys(rows[0].value).length;
          // Remote DB is authoritative! Merge bots maps so multiple bot associations are preserved
          for (const [k, v] of Object.entries(rows[0].value)) {
            if (v && v.id) {
              if (usersMap[k]) {
                usersMap[k] = {
                  ...v,
                  ...usersMap[k],
                  bots: { ...(v.bots || {}), ...(usersMap[k].bots || {}) }
                };
                usersMap[k].sourceBotIds = Object.keys(usersMap[k].bots);
              } else {
                usersMap[k] = v;
              }
            }
          }
        }
      }

      if (ordersRes && ordersRes.ok) {
        const orders = await ordersRes.json();
        if (Array.isArray(orders)) {
          for (const ord of orders) {
            const data = ord.data || {};
            const rawId = data.telegramUserId || data.telegram_user_id || data.telegramId || ord.telegram_user_id || '';
            const ordStatus = String(ord.status || data.status || data.orderStatus || '').toLowerCase();
            if (!['approved', 'paid', 'completed'].includes(ordStatus)) continue;
            const tgId = String(rawId).trim();
            const tgUser = (data.telegramUsername || data.telegram || '').replace('@', '').trim();
            const rawEmail = ord.customer_email || data.customerEmail || data.email || '';
            const rawCustName = ord.customer_name || data.customerName || data.name || data.firstName || '';
            const email = String(rawEmail).trim().toLowerCase();
            const custName = String(rawCustName).replace(/^undefined$/i, '').trim() || (tgUser ? `@${tgUser}` : (email ? email.split('@')[0] : 'Telegram Customer'));
            const hasValidTgId = tgId && tgId !== 'undefined' && tgId !== 'null';
            const ordBotId = ord.source_bot_id || data.sourceBotId || data.source_bot_id || data.botId || null;
            const ordBotUname = ord.source_bot_username || data.sourceBotUsername || data.source_bot_username || data.botUser || null;
            const matchedFleetBot = ordBotId ? (allBots.find(b => b.botId === ordBotId || b.id === ordBotId || (b.username && b.username.toLowerCase() === ordBotId.toLowerCase()))) : null;
            const resolvedBotId = matchedFleetBot ? matchedFleetBot.botId : (ordBotId ? (String(ordBotId).startsWith('bot_') ? ordBotId : `bot_${ordBotId}`) : null);
            const resolvedBotUname = matchedFleetBot ? matchedFleetBot.username : (ordBotUname || (resolvedBotId ? resolvedBotId.replace(/^bot_/, '') : ''));

            // Only capture REAL telegram users (with a numeric tgId or valid @username)
            if (hasValidTgId || tgUser) {
              const userKey = hasValidTgId ? tgId : `tg_${tgUser}`;
              const bMap = resolvedBotId ? { [resolvedBotId]: { botId: resolvedBotId, botUsername: resolvedBotUname, joinedAt: new Date(ord.created_at || Date.now()).getTime(), source: 'order_checkout' } } : {};
              if (!usersMap[userKey]) {
                usersMap[userKey] = {
                  id: hasValidTgId ? tgId : `@${tgUser}`,
                  username: tgUser,
                  firstName: custName,
                  lastName: '',
                  source: 'order_checkout',
                  sourceBotId: resolvedBotId,
                  sourceBotUsername: resolvedBotUname,
                  bots: bMap,
                  sourceBotIds: Object.keys(bMap),
                  createdAt: new Date(ord.created_at || Date.now()).getTime(),
                  updatedAt: new Date(ord.created_at || Date.now()).getTime()
                };
              } else if (resolvedBotId && usersMap[userKey]) {
                if (!usersMap[userKey].bots) usersMap[userKey].bots = {};
                usersMap[userKey].bots[resolvedBotId] = { botId: resolvedBotId, botUsername: resolvedBotUname, joinedAt: new Date(ord.created_at || Date.now()).getTime(), source: 'order_checkout' };
                usersMap[userKey].sourceBotIds = Object.keys(usersMap[userKey].bots);
                usersMap[userKey].lastBotId = resolvedBotId;
                if (!usersMap[userKey].sourceBotId) usersMap[userKey].sourceBotId = resolvedBotId;
              }
            }
          }
        }
      }

      // Sync unified list back to local cache & D1 ONLY if remote settings loaded cleanly and didn't shrink
      store.users = usersMap;
      writeBotStore(store);

      const totalNow = Object.keys(usersMap).length;
      if (loadedSettingsOk && totalNow > loadedRemoteCount) {
        fetch(`${url}/rest/v1/site_settings`, {
          method: 'POST',
          headers: { ...headers, 'Content-Type': 'application/json', 'Prefer': 'resolution=merge-duplicates' },
          body: JSON.stringify([{ key: 'tg_bot_users', value: usersMap, updated_at: new Date().toISOString() }]),
          signal: AbortSignal.timeout(4000)
        }).catch(() => {});
      }
    } catch (sbErr) {
      console.warn('getAllBotUsers Supabase live fetch note:', sbErr.message);
    }

    const users = Object.values(usersMap).filter(u => {
      if (!u || !u.id) return false;
      const uid = String(u.id);
      if (adminIds.has(uid) || adminIds.has(String(u.id).replace('@', ''))) return false;
      if (u.isAdmin || u.source === 'admin_account' || u.source === 'admin_tester') return false;
      return true;
    }).map(u => {
      // Deeply enrich all bots this user belongs to
      const enrichedBots = {};
      if (u.bots && typeof u.bots === 'object') {
        for (const [bKey, bVal] of Object.entries(u.bots)) {
          const matchedBot = allBots.find(b => b.botId === bKey || b.id === bKey || (b.username && b.username.toLowerCase() === bKey.toLowerCase()));
          const canonId = matchedBot ? matchedBot.botId : bKey;
          const canonUname = matchedBot ? matchedBot.username : (bVal?.botUsername || bVal?.username || bKey.replace(/^bot_/, ''));
          enrichedBots[canonId] = {
            botId: canonId,
            botUsername: canonUname,
            joinedAt: bVal?.joinedAt || u.createdAt || Date.now(),
            source: bVal?.source || u.source || 'bot_start'
          };
        }
      }

      // Check sourceBotIds list
      if (Array.isArray(u.sourceBotIds)) {
        u.sourceBotIds.forEach(id => {
          const matchedBot = allBots.find(b => b.botId === id || b.id === id);
          if (matchedBot && !enrichedBots[matchedBot.botId]) {
            enrichedBots[matchedBot.botId] = {
              botId: matchedBot.botId,
              botUsername: matchedBot.username,
              joinedAt: u.createdAt || Date.now(),
              source: u.source || 'bot_start'
            };
          }
        });
      }

      // If user has scalar sourceBotId or sourceBotUsername
      if (u.sourceBotId) {
        const cleanS = String(u.sourceBotId).toLowerCase().replace('@', '');
        const matched = allBots.find(b => b.botId.toLowerCase() === cleanS || b.id === cleanS || (b.username && b.username.toLowerCase() === cleanS));
        const canonId = matched ? matched.botId : (String(u.sourceBotId).startsWith('bot_') ? String(u.sourceBotId) : `bot_${u.sourceBotId}`);
        const canonUname = matched ? matched.username : (u.sourceBotUsername || canonId.replace(/^bot_/, ''));
        if (!enrichedBots[canonId]) {
          enrichedBots[canonId] = {
            botId: canonId,
            botUsername: canonUname,
            joinedAt: u.createdAt || Date.now(),
            source: u.source || 'bot_start'
          };
        }
      }

      const sId = u.lastBotId || u.sourceBotId || Object.keys(enrichedBots)[0] || null;
      const bMatch = sId ? (allBots.find(b => b.botId === sId || b.id === sId) || null) : null;

      return {
        ...u,
        sourceBotId: sId,
        sourceBotUsername: u.sourceBotUsername || bMatch?.username || (sId ? sId.replace(/^bot_/, '') : null),
        bots: enrichedBots,
        sourceBotIds: Object.keys(enrichedBots)
      };
    });
    const sortedUsers = users.sort((a, b) => (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0));
    _botUsersMemCache = { ts: Date.now(), list: sortedUsers };
    return sortedUsers;
  } catch (err) {
    console.error('getAllBotUsers error:', err);
    return [];
  }
}

/**
 * ── SMART 2-MINUTE READ / 3-HOUR SAFETY AUTO-DELETE ENGINE ──────────────────────
 */

/**
 * Register a message in the persistent pendingDeletions queue
 * Default TTL: 3 Hours (10800 seconds) if unread.
 */
export function queueMessageForDeletion(chatId, messageId, meta = {}) {
  if (!chatId || !messageId) return;
  try {
    const store = readBotStore();
    if (!store.pendingDeletions) store.pendingDeletions = {};

    const key = `${chatId}_${messageId}`;
    const now = Date.now();
    const maxTtlMs = 3 * 60 * 60 * 1000; // 3 hours

    store.pendingDeletions[key] = {
      chatId: String(chatId),
      messageId: Number(messageId),
      orderId: meta.orderId ? String(meta.orderId) : null,
      productTitle: meta.productTitle || '',
      sentAt: now,
      deleteAt: now + maxTtlMs, // 3 hours from now if unread
      status: 'unread',
      readAt: null
    };

    writeBotStore(store);

    // Schedule check in memory
    setTimeout(() => {
      checkAndExecuteSingleDeletion(key).catch(() => {});
    }, maxTtlMs);
  } catch (err) {
    console.warn('queueMessageForDeletion error:', err.message);
  }
}

/**
 * Triggered when user reads/views the message or becomes active in the chat
 * Switches delete timer to exactly 2 Minutes (120 seconds)!
 */
export function markUserMessagesAsRead(chatId, specificOrderId = null) {
  if (!chatId) return [];
  try {
    const store = readBotStore();
    if (!store.pendingDeletions) return [];

    const now = Date.now();
    const twoMinutesMs = 2 * 60 * 1000; // 2 minutes (120s)
    const modifiedKeys = [];

    for (const [key, item] of Object.entries(store.pendingDeletions)) {
      if (String(item.chatId) === String(chatId)) {
        if (specificOrderId && item.orderId && String(item.orderId) !== String(specificOrderId)) {
          continue;
        }
        if (item.status === 'unread') {
          item.status = 'read';
          item.readAt = now;
          // Set to expire exactly 2 minutes from the moment of read
          item.deleteAt = now + twoMinutesMs;
          modifiedKeys.push(key);

          // Direct timer for 120 seconds
          setTimeout(() => {
            checkAndExecuteSingleDeletion(key).catch(() => {});
          }, twoMinutesMs);
        }
      }
    }

    if (modifiedKeys.length > 0) {
      writeBotStore(store);
      console.log(`[Auto-Delete] Marked ${modifiedKeys.length} messages as READ for user ${chatId}. Auto-delete in 2 minutes.`);
    }

    return modifiedKeys;
  } catch (err) {
    console.warn('markUserMessagesAsRead error:', err.message);
    return [];
  }
}

/**
 * Execute deletion for a single queued message
 */
async function checkAndExecuteSingleDeletion(key) {
  try {
    const store = readBotStore();
    if (!store.pendingDeletions || !store.pendingDeletions[key]) return;

    const item = store.pendingDeletions[key];
    if (Date.now() >= item.deleteAt - 1000) {
      try {
        await callTelegram('deleteMessage', {
          chat_id: item.chatId,
          message_id: item.messageId
        });
        console.log(`[Auto-Delete] Deleted message #${item.messageId} in chat ${item.chatId} (status: ${item.status})`);
      } catch (err) {
        console.warn(`[Auto-Delete] Message #${item.messageId} deletion notice:`, err.message);
      }
      delete store.pendingDeletions[key];
      writeBotStore(store);
    }
  } catch (e) {
    console.warn('checkAndExecuteSingleDeletion error:', e.message);
  }
}

/**
 * Periodic cleanup worker (runs every 15s) to guarantee no deletion is missed even across restarts
 */
export async function readFlashHistoryFromD1() {
  try {
    const { url, key } = getSupabaseConfig();
    if (url && key) {
      const r = await fetch(`${url}/rest/v1/site_settings?key=eq.flash_deal_history&select=value`, {
        headers: { apikey: key, Authorization: `Bearer ${key}` }
      });
      if (r.ok) {
        const rows = await r.json();
        const val = rows?.[0]?.value;
        if (Array.isArray(val)) return val;
        if (val && Array.isArray(val.items)) return val.items;
      }
    }
  } catch (_) {}
  const store = readBotStore();
  return Array.isArray(store.flashDealHistory) ? store.flashDealHistory : [];
}

export async function saveFlashHistoryToD1(list) {
  const clean = (Array.isArray(list) ? list : []).slice(0, 50);
  try {
    const store = readBotStore();
    store.flashDealHistory = clean;
    writeBotStore(store);
  } catch (_) {}
  try {
    const { url, key } = getSupabaseConfig();
    if (url && key) {
      await fetch(`${url}/rest/v1/site_settings`, {
        method: 'POST',
        headers: { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', Prefer: 'resolution=merge-duplicates' },
        body: JSON.stringify([{ key: 'flash_deal_history', value: { items: clean }, updated_at: new Date().toISOString() }])
      });
    }
  } catch (_) {}
  return clean;
}

let _lastDeletionSweepAt = 0;
let _processingDeletionsPromise = null;

async function readPendingDeletionsFromD1() {
  try {
    const val = await d1GetSetting('pending_deletions');
    if (val && typeof val.items === 'object' && val.items) return { ...val.items };
  } catch (_) {}
  return {};
}

async function savePendingDeletionsToD1(itemsMap) {
  try {
    await d1SetSetting('pending_deletions', { items: itemsMap || {}, updatedAt: Date.now() });
  } catch (_) {}
}

export async function processPendingDeletions() {
  if (_processingDeletionsPromise) return _processingDeletionsPromise;
  _processingDeletionsPromise = (async () => {
    try {
      const store = readBotStore();
      if (!store.pendingDeletions) store.pendingDeletions = {};
      const d1Map = await readPendingDeletionsFromD1();
      const merged = { ...d1Map, ...store.pendingDeletions };
      const keys = Object.keys(merged);
      if (!keys.length) return;

      const now = Date.now();
      let changed = false;
      const touchedCampaignIds = new Set();

      for (const [key, item] of Object.entries(merged)) {
        if (!item || !item.chatId || !item.messageId) {
          delete merged[key];
          delete store.pendingDeletions[key];
          changed = true;
          continue;
        }
        if (now >= Number(item.deleteAt || 0)) {
          let shouldRemove = true;
          try {
            const delRes = await callTelegram('deleteMessage', {
              chat_id: item.chatId,
              message_id: item.messageId
            }, item.botToken || null);
            if (delRes && delRes.ok) {
              console.log(`[Auto-Delete Worker] Deleted message #${item.messageId} for chat ${item.chatId} (expired)`);
            } else {
              const errCode = Number(delRes?.error_code || 0);
              const errDesc = String(delRes?.description || delRes?.error || 'Unknown error');
              if (errCode === 429 || errCode >= 500 || errCode === 0) {
                shouldRemove = false;
              }
              console.warn(`[Auto-Delete Worker] deleteMessage #${item.messageId} returned ok=false (${errCode}): ${errDesc}`);
            }
          } catch (err) {
            shouldRemove = false;
            console.warn(`[Auto-Delete Worker] Failed deleting #${item.messageId}:`, err.message);
          }
          if (shouldRemove) {
            if (item.campaignId) touchedCampaignIds.add(item.campaignId);
            delete merged[key];
            delete store.pendingDeletions[key];
            changed = true;
          }
        }
      }

      if (changed) {
        store.pendingDeletions = merged;
        writeBotStore(store);
        await savePendingDeletionsToD1(merged);
        if (touchedCampaignIds.size > 0) {
          const remainingCampaignIds = new Set(Object.values(merged).map(x => x?.campaignId).filter(Boolean));
          const hist = await readFlashHistoryFromD1();
          let histChanged = false;
          hist.forEach(c => {
            if (c && touchedCampaignIds.has(c.id) && !remainingCampaignIds.has(c.id) && c.status === 'active') {
              c.status = 'expired_deleted';
              c.deletedAt = now;
              histChanged = true;
            }
          });
          if (histChanged) {
            await saveFlashHistoryToD1(hist);
          }
        }
      }
    } catch (err) {
      console.warn('processPendingDeletions error:', err.message);
    } finally {
      _processingDeletionsPromise = null;
    }
  })();
  return _processingDeletionsPromise;
}

// Background cleanup interval (runs immediately on boot + every 15s)
if (typeof setInterval !== 'undefined') {
  setTimeout(() => {
    processPendingDeletions().catch(() => {});
  }, 2000);

  setInterval(() => {
    processPendingDeletions().catch(() => {});
  }, 15000);
}

/**
 * Backward compatibility helper for direct delayed deletion
 */
export function scheduleMessageDeletion(chatId, messageId, delaySeconds = 120) {
  if (!chatId || !messageId) return;
  setTimeout(async () => {
    try {
      await callTelegram('deleteMessage', {
        chat_id: chatId,
        message_id: messageId
      });
      console.log(`[Auto-Delete] Deleted message #${messageId} in chat ${chatId} after ${delaySeconds}s`);
    } catch (err) {
      console.warn(`[Auto-Delete] Message #${messageId} deletion note:`, err.message);
    }
  }, Math.max(1, delaySeconds) * 1000);
}

/**
 * Schedule broadcast message deletion from Telegram chat (Pack remains permanent on website)
 */
async function persistPendingDeletionBatchToD1(entries = []) {
  if (!Array.isArray(entries) || !entries.length) return;
  try {
    const d1Map = await readPendingDeletionsFromD1();
    for (const item of entries) {
      if (item && item.key && item.entry) {
        d1Map[item.key] = item.entry;
      }
    }
    await savePendingDeletionsToD1(d1Map);
  } catch (_) {}
}

export function scheduleBroadcastMessageDeletion(chatId, messageId, delaySeconds = 86400, token = null, campaignId = null, options = {}) {
  if (!chatId || !messageId || !delaySeconds || delaySeconds <= 0) return null;
  try {
    const store = readBotStore();
    if (!store.pendingDeletions) store.pendingDeletions = {};
    const key = `bc_${chatId}_${messageId}_${Date.now()}`;
    const entry = {
      chatId: String(chatId),
      messageId: Number(messageId),
      deleteAt: Date.now() + (Number(delaySeconds) * 1000),
      botToken: token || null,
      campaignId: campaignId || null,
      type: 'broadcast_auto_delete'
    };
    store.pendingDeletions[key] = entry;
    writeBotStore(store);

    if (!options?.skipD1) {
      persistPendingDeletionBatchToD1([{ key, entry }]).catch(() => {});
    }

    if (delaySeconds <= 7200) {
      setTimeout(async () => {
        try {
          const delRes = await callTelegram('deleteMessage', {
            chat_id: chatId,
            message_id: messageId
          }, token);
          const errCode = Number(delRes?.error_code || 0);
          if (delRes?.ok || (errCode >= 400 && errCode < 500 && errCode !== 429)) {
            if (delRes?.ok) {
              console.log(`[Auto-Delete] Deleted broadcast message #${messageId} for chat ${chatId}`);
            } else {
              console.warn(`[Auto-Delete] Message #${messageId} cleanup (${errCode}): ${delRes?.description || ''}`);
            }
            const s = readBotStore();
            if (s && s.pendingDeletions && s.pendingDeletions[key]) {
              delete s.pendingDeletions[key];
              writeBotStore(s);
            }
            const d1Map = await readPendingDeletionsFromD1();
            if (d1Map[key]) {
              delete d1Map[key];
              await savePendingDeletionsToD1(d1Map);
            }
          }
        } catch (err) {
          console.warn(`[Auto-Delete] Broadcast message #${messageId} delete note:`, err.message);
        }
      }, delaySeconds * 1000);
    }
    return { key, entry };
  } catch (err) {
    console.warn('scheduleBroadcastMessageDeletion error:', err.message);
    return null;
  }
}

/**
 * Upload base64 screenshot directly to Cloudflare R2 inside the 'payment screenshot' folder
 */
async function ensureScreenshotUploaded(orderId, rawScreenshot) {
  if (!rawScreenshot || typeof rawScreenshot !== 'string') return '';
  const trimmed = rawScreenshot.trim();
  if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
    return trimmed;
  }
  if (trimmed.startsWith('data:') || trimmed.length > 100) {
    try {
      const fileName = `screenshot_${String(orderId || 'ord').replace(/[^a-zA-Z0-9_-]/g, '_')}_${Date.now()}.jpg`;
      const r2Url = await uploadBase64ToR2('payment screenshot', fileName, trimmed);
      if (r2Url) return r2Url;
    } catch (err) {
      console.warn('Screenshot upload notice in bot handler:', err.message);
    }
  }
  return '';
}

// In-memory deduplication map for order notifications to prevent spam loops
const recentOrderNotifications = new Map();
const ORDER_NOTIFY_DEBOUNCE_MS = 45000;

/**
 * Send New Order Notification to BOTH Admins with Screenshot + [Approve] [Reject] buttons
 */
export async function notifyAdminsNewOrder(order) {
  await syncBotsFromSupabase().catch(() => {});
  const adminIds = getAdminChatIds();
  const orderId = String(order.order_id || order.id || order.orderId || '').trim();
  if (!orderId) {
    return { ok: false, error: 'Missing order ID' };
  }

  // Deduplication guard: ignore duplicate calls for the same order within 45s
  const now = Date.now();
  if (recentOrderNotifications.has(orderId)) {
    const lastSent = recentOrderNotifications.get(orderId);
    if (now - lastSent < ORDER_NOTIFY_DEBOUNCE_MS) {
      return { ok: true, deduplicated: true, message: 'Notification already dispatched' };
    }
  }
  recentOrderNotifications.set(orderId, now);
  if (recentOrderNotifications.size > 200) {
    for (const [k, v] of recentOrderNotifications.entries()) {
      if (now - v > 120000) recentOrderNotifications.delete(k);
    }
  }

  const productTitle = order.product_title || order.productTitle || order.productName || order.title || order.name || 'VIP Content Pack';
  
  // Format amount cleanly without double symbols
  const rawAmt = String(order.amount || order.amountDisplay || '399').trim();
  const amount = rawAmt.startsWith('₹') || rawAmt.startsWith('$') ? rawAmt : (order.currency === 'USD' ? `$${rawAmt}` : `₹${rawAmt}`);
  
  const method = order.payment_method || order.method || 'UPI / QR';
  const utr = order.utr || order.transactionId || 'Not provided';
  const tgUser = order.telegramUsername ? `@${order.telegramUsername}` : (order.telegramUserId ? `ID: ${order.telegramUserId}` : 'Website Checkout');
  
  const rawScreenshot = String(order.payment_proof || order.screenshotUrl || order.paymentProof || '').trim();
  let uploadedScreenshotUrl = '';

  // 1. Fast image buffer extraction: 0ms synchronous memory parse
  let photoBuffer = null;
  if (rawScreenshot.startsWith('data:') || rawScreenshot.includes('base64,')) {
    try {
      const parts = rawScreenshot.split('base64,');
      const b64 = parts[1] || parts[0];
      photoBuffer = Buffer.from(b64, 'base64');
    } catch (_) {}
    // Background async upload to Supabase storage without blocking Telegram dispatch!
    ensureScreenshotUploaded(orderId, rawScreenshot).then(uUrl => {
      if (uUrl) {
        const { url: sUrl, key: sKey } = getSupabaseConfig();
        fetch(`${sUrl}/rest/v1/orders?id=eq.${encodeURIComponent(orderId)}`, {
          method: 'PATCH',
          headers: { 'apikey': sKey, 'Authorization': `Bearer ${sKey}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ payment_proof: uUrl, updated_at: new Date().toISOString() })
        }).catch(() => {});
      }
    }).catch(() => {});
  } else if (rawScreenshot.startsWith('http://') || rawScreenshot.startsWith('https://')) {
    uploadedScreenshotUrl = rawScreenshot;
  }

  // 2. Instant Bot Resolution from locally cached bot store + remote Supabase sync
  const store = readBotStore();
  let allBots = getConnectedBots();

  const customerTgId = order.telegramUserId || order.data?.telegramUserId || order.telegram_user_id;
  const userRecord = customerTgId ? store.users?.[String(customerTgId)] : null;
  const rawBotId = order.source_bot_id || order.sourceBotId || order.data?.source_bot_id || order.data?.sourceBotId ||
                   order.sourceBotUsername || order.source_bot_username || order.data?.sourceBotUsername || order.data?.source_bot_username ||
                   userRecord?.lastBotId || userRecord?.sourceBotId || userRecord?.sourceBotUsername || null;

  let originatingBot = null;
  if (rawBotId) {
    const cleanId = String(rawBotId).toLowerCase().replace('@', '');
    originatingBot = allBots.find(b => b.botId.toLowerCase() === cleanId || b.id === cleanId || (b.username && b.username.toLowerCase() === cleanId));
    // If not found in local memory, immediately force sync from Supabase to pick up freshly connected fleet bots!
    if (!originatingBot) {
      await syncBotsFromSupabase(true).catch(() => {});
      allBots = getConnectedBots();
      originatingBot = allBots.find(b => b.botId.toLowerCase() === cleanId || b.id === cleanId || (b.username && b.username.toLowerCase() === cleanId));
    }
  }

  // If still not resolved, check if userRecord has known fleet bots (sorted by most recent interaction descending)
  if (!originatingBot && userRecord && userRecord.bots) {
    const sortedBotEntries = Object.entries(userRecord.bots).sort((a, b) => {
      const timeA = a[1]?.lastActiveAt || a[1]?.joinedAt || 0;
      const timeB = b[1]?.lastActiveAt || b[1]?.joinedAt || 0;
      return timeB - timeA;
    });
    for (const [ubId, ubVal] of sortedBotEntries) {
      const ubUname = String(ubVal?.botUsername || ubVal?.username || ubId.replace(/^bot_/, '')).replace('@', '').toLowerCase();
      const ubCanon = (ubId.startsWith('bot_') ? ubId : `bot_${ubId}`).toLowerCase();
      const match = allBots.find(b => b.botId.toLowerCase() === ubCanon || b.id === ubCanon.replace(/^bot_/, '') || (b.username && b.username.toLowerCase() === ubUname));
      if (match && match.token) {
        originatingBot = match;
        break;
      }
    }
  }

  const primaryBot = allBots.find(b => b.isPrimary) || allBots[0] || null;
  const isRealBotOrder = Boolean(rawBotId || customerTgId);
  if (!originatingBot) originatingBot = primaryBot;
  const originatingToken = originatingBot?.token || primaryBot?.token || store.activeToken || process.env.TELEGRAM_BOT_TOKEN || '';

  // Persist resolved bot onto order data ONLY if it originated from a real bot
  if (isRealBotOrder && originatingBot) {
    order.sourceBotId = originatingBot.botId;
    order.sourceBotUsername = originatingBot.username;

    if (customerTgId) {
      const custUsername = order.telegramUsername || order.data?.telegramUsername || order.telegram || '';
      const custName = order.customerName || order.customer_name || order.name || '';
      recordBotUser({
        id: customerTgId,
        username: custUsername,
        first_name: custName || (custUsername ? `@${custUsername}` : `User #${customerTgId}`),
        last_name: '',
        botId: originatingBot.botId
      }, 'order_checkout', originatingBot.botId).catch(() => {});
    }
  }

  // ── 🔒 SECURITY AUDIT: SERVER-SIDE PRICE TAMPERING & DUPLICATE UTR GUARDS ──
  let isPriceTampered = Boolean(order.isPriceTampered || order.data?.isPriceTampered);
  let priceTamperNote = order.priceTamperNote || order.data?.priceTamperNote || '';
  let isDuplicateUtr = Boolean(order.isDuplicateUtr || order.data?.isDuplicateUtr);
  let duplicateUtrNote = order.duplicateUtrNote || order.data?.duplicateUtrNote || '';

  const cleanUtr = String(utr || '').trim();
  const rawNumericAmt = Number(String(order.numericAmount || rawAmt).replace(/[^0-9.]/g, '')) || 0;
  const prodId = String(order.product_id || order.productId || order.data?.productId || '').trim();

  // If not flagged yet, perform on-the-fly catalog price check
  if (!isPriceTampered && prodId) {
    try {
      const { url: sUrl, key: sKey } = getSupabaseConfig();
      const pRes = await fetch(`${sUrl}/rest/v1/products?or=(id.eq.${encodeURIComponent(prodId)},product_id.eq.${encodeURIComponent(prodId)})&select=*`, {
        headers: { 'apikey': sKey, 'Authorization': `Bearer ${sKey}` },
        signal: AbortSignal.timeout(3000)
      });
      if (pRes.ok) {
        const pRows = await pRes.json();
        const p = pRows?.[0];
        if (p) {
          const reqTier = String(order.tier || order.data?.tier || '').trim().toLowerCase();
          const rawTiers = p.tiers || p.data?.tiers;
          let expectedPrice = null;
          if (reqTier && Array.isArray(rawTiers)) {
            const matchedTier = rawTiers.find(t => t && String(t.label || t.name || '').trim().toLowerCase() === reqTier);
            if (matchedTier) {
              expectedPrice = Number(String(matchedTier.inr || matchedTier.priceINR || matchedTier.usd || matchedTier.priceUSD || '').replace(/[^0-9.]/g, '')) || null;
            }
          }
          if (!expectedPrice) {
            expectedPrice = Number(String(p.amount || p.inr || p.price_inr || p.priceINR || p.usd || p.price_usd || p.data?.amountINRValue || p.data?.inr || '').replace(/[^0-9.]/g, '')) || null;
          }
          if (expectedPrice && expectedPrice > 0 && rawNumericAmt > 0 && rawNumericAmt < expectedPrice * 0.95) {
            isPriceTampered = true;
            priceTamperNote = `Catalog: ${expectedPrice}, Submitted: ${rawNumericAmt}`;
          }
        }
      }
    } catch (_) {}
  }

  // If not flagged yet, check duplicate UTR in orders table
  if (!isDuplicateUtr && cleanUtr && cleanUtr.length >= 6 && !/^(not|none|na|nil|null|test|0000)/i.test(cleanUtr)) {
    try {
      const { url: sUrl, key: sKey } = getSupabaseConfig();
      const utrRes = await fetch(`${sUrl}/rest/v1/orders?utr=eq.${encodeURIComponent(cleanUtr)}&id=neq.${encodeURIComponent(orderId)}&select=id,status,product_title&limit=1`, {
        headers: { 'apikey': sKey, 'Authorization': `Bearer ${sKey}` },
        signal: AbortSignal.timeout(3000)
      });
      if (utrRes.ok) {
        const uRows = await utrRes.json();
        if (uRows && uRows.length > 0) {
          isDuplicateUtr = true;
          duplicateUtrNote = `Reused from Order #${uRows[0].id} (${uRows[0].status || 'pending'})`;
        }
      }
    } catch (_) {}
  }

  // Background update Supabase order row (non-blocking)
  if (uploadedScreenshotUrl || (isRealBotOrder && originatingBot?.botId) || customerTgId || isPriceTampered || isDuplicateUtr) {
    try {
      const { url: sUrl, key: sKey } = getSupabaseConfig();
      const existingData = order.data || {};
      fetch(`${sUrl}/rest/v1/orders?id=eq.${encodeURIComponent(orderId)}`, {
        method: 'PATCH',
        headers: { 'apikey': sKey, 'Authorization': `Bearer ${sKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ 
          payment_proof: uploadedScreenshotUrl || undefined, 
          updated_at: new Date().toISOString(),
          data: {
            ...existingData,
            isPriceTampered: Boolean(isPriceTampered),
            priceTamperNote: priceTamperNote || undefined,
            isDuplicateUtr: Boolean(isDuplicateUtr),
            duplicateUtrNote: duplicateUtrNote || undefined,
            sourceBotId: (isRealBotOrder && originatingBot) ? originatingBot.botId : (existingData.sourceBotId || null),
            sourceBotUsername: (isRealBotOrder && originatingBot) ? originatingBot.username : (existingData.sourceBotUsername || null),
            telegramUserId: customerTgId || existingData.telegramUserId || '',
            telegramUsername: order.telegramUsername || existingData.telegramUsername || ''
          }
        })
      }).catch(() => {});
    } catch (_) {}
  }

  // If order is placed directly on website without a bot session, notify admins using primary active fleet bot
  if (!isRealBotOrder && !originatingBot) {
    originatingBot = primaryBot;
  }

  let securityAlertText = '';
  if (isPriceTampered) {
    securityAlertText += `\n🚨 <b>PRICE TAMPER WARNING:</b> <code>${escapeTelegramHtml(priceTamperNote || 'Price submitted differs from catalog price!')}</code>`;
  }
  if (isDuplicateUtr) {
    securityAlertText += `\n⛔ <b>DUPLICATE UTR ALERT:</b> <code>${escapeTelegramHtml(duplicateUtrNote || 'This UTR was already used in a previous order!')}</code>`;
  }
  if (securityAlertText) {
    securityAlertText = `\n━━━━━━━━━━━━━━━━━━━━━━\n⚠️ <b>SECURITY ALERTS (VERIFY BEFORE APPROVING):</b>${securityAlertText}`;
  }

  const caption = 
    `🚨 <b>NEW ORDER RECEIVED!</b>\n` +
    `━━━━━━━━━━━━━━━━━━━━━━\n` +
    `🆔 <b>Order ID:</b> <code>${orderId}</code>\n` +
    `🤖 <b>Bot Channel:</b> <b>${(isRealBotOrder && originatingBot) ? `@${escapeTelegramHtml(originatingBot.username || 'Bot')}` : '🌐 Direct Web (No Bot)'}</b>\n` +
    `📦 <b>Product:</b> <b>${escapeTelegramHtml(productTitle)}</b>\n` +
    `💰 <b>Amount:</b> <b>${amount}</b>\n` +
    `💳 <b>Payment Method:</b> ${method}\n` +
    `🔢 <b>UTR / Transaction Ref:</b> <code>${utr}</code>\n` +
    `👤 <b>Customer:</b> ${tgUser}\n` +
    (securityAlertText ? `${securityAlertText}\n` : '') +
    `━━━━━━━━━━━━━━━━━━━━━━\n` +
    (securityAlertText ? `⚠️ <i>CAUTION: Potential fraud/tampering detected. Verify bank account before approving!</i>` : `<i>Review payment screenshot and tap below to Approve or Reject:</i>`);

  const viewScreenshotUrl = uploadedScreenshotUrl || (rawScreenshot.startsWith('http') ? rawScreenshot : '');
  const inlineKeyboard = {
    inline_keyboard: [
      ...(securityAlertText
        ? [[{ text: '⚠️ Suspicious Order: Check Statement First!', callback_data: 'noop' }]]
        : []),
      ...(viewScreenshotUrl
        ? [[{ text: '🔍 View Full Screenshot', url: viewScreenshotUrl }]]
        : []),
      [
        { text: '✅ Approve Order', callback_data: `appr_${orderId}` },
        { text: '❌ Reject Order', callback_data: `rejc_${orderId}` }
      ]
    ]
  };

  // ── 1. ULTRA-FAST CONCURRENT PARALLEL DISPATCH (CUSTOMER + ADMINS AT T=0ms) ──
  const dispatchPromises = [];

  // A. Customer Instant Receipt
  if (customerTgId) {
    const custText =
      `🛍️ <b>Order Placed Successfully!</b>\n\n` +
      `🆔 <b>Order ID:</b> <code>${orderId}</code>\n` +
      `📦 <b>Product:</b> <b>${escapeTelegramHtml(productTitle)}</b>\n` +
      `💰 <b>Amount:</b> <b>${amount}</b>\n` +
      `💳 <b>Payment Method:</b> ${method}\n` +
      (utr && utr !== 'Not provided' ? `🔢 <b>UTR / Transaction Ref:</b> <code>${escapeTelegramHtml(utr)}</code>\n` : '') +
      `\n⏳ <b>Status: Payment Under Verification</b>\n` +
      `Our admin team has received your payment proof and is verifying the transaction.\n` +
      `<b>Your exclusive VIP content access link will be delivered right here in this chat as soon as verified!</b>\n\n` +
      `💬 <i>24/7 Priority Support Desk: ${getSupportContact(originatingBot).text}</i>`;

    dispatchPromises.push(
      callTelegram('sendMessage', {
        chat_id: String(customerTgId),
        text: custText,
        parse_mode: 'HTML'
      }, originatingToken).catch(err => {
        console.warn('Customer confirmation dispatch error:', err.message);
        return null;
      })
    );
  }

  // B. Admin Proof Alerts (Concurrent Parallel Dispatch across Admins)
  const sentAdminMessages = [];
  const buildPhotoFormData = (adminId) => {
    const fd = new FormData();
    fd.append('chat_id', String(adminId));
    fd.append('caption', caption);
    fd.append('parse_mode', 'HTML');
    fd.append('reply_markup', JSON.stringify(inlineKeyboard));
    const blob = new Blob([photoBuffer], { type: 'image/jpeg' });
    fd.append('photo', blob, `payment_${orderId}.jpg`);
    return fd;
  };

  let targetAdmins = adminIds.filter(adminId => {
    const adminProf = store.adminProfiles?.[String(adminId)] || {};
    const assigned = String(adminProf.assignedBotId || 'all').toLowerCase().replace('@', '');
    if (assigned === 'all' || !assigned) return true;
    if (!originatingBot) return false;
    const ordTarget = String(originatingBot?.botId || originatingBot?.id || '').toLowerCase().replace('@', '');
    const ordUsername = String(originatingBot?.username || '').toLowerCase().replace('@', '');
    return assigned === ordTarget || assigned === ordUsername;
  });
  if (targetAdmins.length === 0) {
    targetAdmins = adminIds.filter(adminId => {
      const adminProf = store.adminProfiles?.[String(adminId)] || {};
      const assigned = String(adminProf.assignedBotId || 'all').toLowerCase();
      return assigned === 'all' || !assigned;
    });
  }

  for (const adminId of targetAdmins) {
    const adminSendPromise = (async () => {
      let sentRes = null;
      let isPhoto = false;
      let effectiveToken = null;
      let effectiveBot = null;

      const adminProf = store.adminProfiles?.[String(adminId)] || {};
      const assigned = String(adminProf.assignedBotId || 'all').toLowerCase().replace('@', '');

      // Strict targeted bot routing:
      // If admin is assigned to a specific bot, use ONLY that bot.
      // If admin is assigned to 'all': try originatingBot first; if delivery fails, try primaryBot.
      const candidateBots = [];
      if (originatingBot && originatingBot.token) {
        candidateBots.push(originatingBot);
      }
      if (assigned === 'all' && primaryBot && primaryBot.token && (!originatingBot || primaryBot.token !== originatingBot.token)) {
        candidateBots.push(primaryBot);
      }

      for (const botCandidate of candidateBots) {
        const curToken = botCandidate.token;
        if (!curToken) continue;

        // Priority 1: Direct CDN URL sendPhoto (instant ~150ms without buffering)
        if (viewScreenshotUrl && viewScreenshotUrl.startsWith('http')) {
          try {
            sentRes = await callTelegram('sendPhoto', {
              chat_id: String(adminId),
              photo: viewScreenshotUrl,
              caption: caption,
              parse_mode: 'HTML',
              reply_markup: inlineKeyboard
            }, curToken);
            if (sentRes && sentRes.ok) {
              isPhoto = true;
              effectiveToken = curToken;
              effectiveBot = botCandidate;
              break;
            }
          } catch (_) {}
        }

        // Priority 2: Direct Binary Multipart (if uploaded as raw base64)
        if (!sentRes?.ok && photoBuffer && photoBuffer.length > 200) {
          try {
            sentRes = await callTelegram('sendPhoto', buildPhotoFormData(adminId), curToken);
            if (sentRes && sentRes.ok) {
              isPhoto = true;
              effectiveToken = curToken;
              effectiveBot = botCandidate;
              break;
            }
          } catch (_) {}
        }

        // Priority 3: HTML text message fallback
        if (!sentRes?.ok) {
          try {
            sentRes = await callTelegram('sendMessage', {
              chat_id: String(adminId),
              text: caption + (viewScreenshotUrl ? `\n\n📸 <b>Payment Proof:</b> <a href="${viewScreenshotUrl}">Tap to View Screenshot</a>` : ''),
              parse_mode: 'HTML',
              reply_markup: inlineKeyboard
            }, curToken);
            if (sentRes && sentRes.ok) {
              isPhoto = false;
              effectiveToken = curToken;
              effectiveBot = botCandidate;
              break;
            }
          } catch (_) {}
        }
      }

      if (sentRes?.ok && sentRes?.result?.message_id) {
        sentAdminMessages.push({
          chatId: String(adminId),
          messageId: sentRes.result.message_id,
          botId: effectiveBot?.botId || originatingBot?.botId || '',
          botToken: effectiveToken || originatingToken,
          isPhoto,
          caption,
          sentAt: Date.now()
        });
      } else {
        console.warn(`[NOTIFY ADMIN] Order #${orderId}: could not reach admin ${adminId}. Telegram result:`, sentRes);
      }
      return sentRes;
    })();

    dispatchPromises.push(adminSendPromise);
  }

  // Await all parallel dispatches simultaneously
  await Promise.allSettled(dispatchPromises);

  // Persist sent admin messages in bot_store.json so approval edits them instantly
  if (sentAdminMessages.length > 0) {
    try {
      const freshStore = readBotStore();
      if (!freshStore.orderAdminMessages) freshStore.orderAdminMessages = {};
      freshStore.orderAdminMessages[orderId] = sentAdminMessages;
      const orderKeys = Object.keys(freshStore.orderAdminMessages);
      if (orderKeys.length > 200) {
        delete freshStore.orderAdminMessages[orderKeys[0]];
      }
      writeBotStore(freshStore);
    } catch (saveErr) {
      console.warn('Could not save orderAdminMessages:', saveErr.message);
    }
  }

  return { ok: true, sentTo: adminIds.length };
}

/**
 * Safely and reliably update an Admin Order Alert message in Telegram.
 * Handles photo captions vs text messages, truncates to Telegram safe length (<1000),
 * retries alternative methods (editMessageCaption <-> editMessageText),
 * and falls back to plain text if HTML parsing encounters malformed entities.
 */
async function updateAdminOrderMessage(msg, newCaption, keyboard, fallbackToken) {
  const token = msg.botToken || fallbackToken;
  if (!token || !msg.chatId || !msg.messageId) return false;

  let safeCaption = String(newCaption || '').trim();
  if (safeCaption.length > 980) {
    safeCaption = safeCaption.slice(0, 970) + '...';
  }

  // 1. Primary attempt: using msg.isPhoto hint
  let editSuccess = false;
  if (msg.isPhoto) {
    try {
      const res = await callTelegram('editMessageCaption', {
        chat_id: msg.chatId,
        message_id: msg.messageId,
        caption: safeCaption,
        parse_mode: 'HTML',
        reply_markup: keyboard
      }, token);
      if (res && res.ok) editSuccess = true;
    } catch (_) {}

    // Fallback: Try editMessageText if it was actually a text message
    if (!editSuccess) {
      try {
        const res = await callTelegram('editMessageText', {
          chat_id: msg.chatId,
          message_id: msg.messageId,
          text: safeCaption,
          parse_mode: 'HTML',
          reply_markup: keyboard
        }, token);
        if (res && res.ok) editSuccess = true;
      } catch (_) {}
    }
  } else {
    try {
      const res = await callTelegram('editMessageText', {
        chat_id: msg.chatId,
        message_id: msg.messageId,
        text: safeCaption,
        parse_mode: 'HTML',
        reply_markup: keyboard
      }, token);
      if (res && res.ok) editSuccess = true;
    } catch (_) {}

    // Fallback: Try editMessageCaption if it was actually a photo
    if (!editSuccess) {
      try {
        const res = await callTelegram('editMessageCaption', {
          chat_id: msg.chatId,
          message_id: msg.messageId,
          caption: safeCaption,
          parse_mode: 'HTML',
          reply_markup: keyboard
        }, token);
        if (res && res.ok) editSuccess = true;
      } catch (_) {}
    }
  }

  // 2. Secondary attempt: Strip HTML entities if Telegram had a parse error
  if (!editSuccess) {
    const plainCaption = safeCaption.replace(/<[^>]+>/g, '');
    try {
      const method = msg.isPhoto ? 'editMessageCaption' : 'editMessageText';
      const body = {
        chat_id: msg.chatId,
        message_id: msg.messageId,
        [msg.isPhoto ? 'caption' : 'text']: plainCaption,
        reply_markup: keyboard
      };
      const res = await callTelegram(method, body, token);
      if (res && res.ok) editSuccess = true;
    } catch (_) {}

    if (!editSuccess) {
      const altMethod = msg.isPhoto ? 'editMessageText' : 'editMessageCaption';
      const altBody = {
        chat_id: msg.chatId,
        message_id: msg.messageId,
        [msg.isPhoto ? 'text' : 'caption']: plainCaption,
        reply_markup: keyboard
      };
      try {
        await callTelegram(altMethod, altBody, token);
      } catch (_) {}
    }
  }

  return editSuccess;
}

/**
 * Handle Order Approval: Update DB, Update Telegram Admin Messages, and Notify Customer
 */
async function processOrderApproval(orderId, adminUser, triggerMessage = null) {
  const store = readBotStore();
  const { url, key } = getSupabaseConfig();
  const headers = { 'apikey': key, 'Authorization': `Bearer ${key}`, 'Content-Type': 'application/json' };

  // Fetch order matching either id or order_id
  let order = null;
  try {
    const orderRes = await fetch(`${url}/rest/v1/orders?or=(id.eq.${encodeURIComponent(orderId)},order_id.eq.${encodeURIComponent(orderId)})&select=*`, {
      headers,
      signal: AbortSignal.timeout(6000)
    });
    if (orderRes.ok) {
      const rows = await orderRes.json();
      if (rows && rows.length) order = rows[0];
    }
  } catch (err) {
    console.warn('Order fetch error in approval:', err.message);
  }

  // Fetch matched product to check for specific channelLink
  let channelLink = order?.channel_link || order?.data?.channelLink || order?.data?.deliveryLink || order?.data?.downloadLink || order?.data?.fileUrl || order?.data?.orderLink || '';
  const productId = order?.product_id || order?.data?.productId || order?.productId;
  if (!channelLink && productId) {
    try {
      const pRes = await fetch(`${url}/rest/v1/products?or=(id.eq.${encodeURIComponent(productId)},product_id.eq.${encodeURIComponent(productId)})&select=*`, {
        headers,
        signal: AbortSignal.timeout(4000)
      });
      if (pRes.ok) {
        const pRows = await pRes.json();
        const p = pRows?.[0];
        channelLink = p?.channel_link || p?.delivery_link || p?.download_link || p?.file_url || p?.data?.channelLink || p?.data?.deliveryLink || p?.data?.downloadLink || p?.data?.fileUrl || p?.data?.orderLink || '';
      }
    } catch (_) {}
  }
  if (channelLink.includes('VIP_KINK') || channelLink.includes('TRUSTED_BROTHER1234')) channelLink = '';

  const adminName = adminUser?.first_name || (adminUser?.username ? `@${adminUser.username}` : String(adminUser?.id || 'Admin'));

  const approvedData = {
    ...(order?.data || {}),
    status: 'approved',
    orderStatus: 'approved',
    paymentStatus: 'approved',
    isPaid: true,
    verified: true,
    approved: true,
    channelLink: channelLink || '',
    downloadLink: channelLink || '',
    fileUrl: channelLink || '',
    orderLink: channelLink || '',
    hasDirectLink: Boolean(channelLink),
    reviewedAt: Date.now(),
    approvedAt: Date.now(),
    reviewedBy: adminName,
    approvedBy: adminName
  };

  // Update order in Supabase with guaranteed AWAIT
  const targetId = order?.id || orderId;
  try {
    const patchRes = await fetch(`${url}/rest/v1/orders?id=eq.${encodeURIComponent(targetId)}`, {
      method: 'PATCH',
      headers: { ...headers, 'Prefer': 'return=minimal' },
      body: JSON.stringify({
        status: 'approved',
        updated_at: new Date().toISOString(),
        data: approvedData
      }),
      signal: AbortSignal.timeout(8000)
    });
    if (!patchRes.ok) {
      await fetch(`${url}/rest/v1/orders?order_id=eq.${encodeURIComponent(orderId)}`, {
        method: 'PATCH',
        headers: { ...headers, 'Prefer': 'return=minimal' },
        body: JSON.stringify({
          status: 'approved',
          updated_at: new Date().toISOString(),
          data: approvedData
        }),
        signal: AbortSignal.timeout(5000)
      }).catch(() => {});
    }
  } catch (patchErr) {
    console.error('Supabase PATCH error in processOrderApproval:', patchErr.message);
  }

  // Save order link in bot_store.json so view_link callback is 0ms instant
  try {
    if (!store.orderLinks) store.orderLinks = {};
    store.orderLinks[orderId] = {
      channelLink: channelLink || '',
      productTitle: order?.product_title || order?.title || order?.data?.product_title || 'VIP Pack',
      customerTgId: order?.telegram_user_id || order?.data?.telegramUserId || order?.telegramUserId || null,
      approvedAt: Date.now()
    };
    writeBotStore(store);
  } catch (_) {}

  // ━━ LIVE SYNC: Update all Telegram Admin Messages for this Order ━━
  await syncBotsFromSupabase().catch(() => {});
  let allBots = getConnectedBots();
  const primaryBot = allBots.find(b => b.isPrimary) || allBots[0] || null;
  const customerTgId = order?.telegram_user_id || order?.data?.telegramUserId || order?.telegramUserId;
  const userRecord = customerTgId ? store.users?.[String(customerTgId)] : null;
  const rawBotId = order?.source_bot_id || order?.sourceBotId || order?.data?.source_bot_id || order?.data?.sourceBotId || userRecord?.lastBotId || userRecord?.sourceBotId || null;
  let deliveryBot = null;
  if (rawBotId) {
    const cleanId = String(rawBotId).toLowerCase().replace('@', '');
    deliveryBot = allBots.find(b => b.botId.toLowerCase() === cleanId || b.id === cleanId || (b.username && b.username.toLowerCase() === cleanId));
    if (!deliveryBot) {
      await syncBotsFromSupabase(true).catch(() => {});
      allBots = getConnectedBots();
      deliveryBot = allBots.find(b => b.botId.toLowerCase() === cleanId || b.id === cleanId || (b.username && b.username.toLowerCase() === cleanId));
    }
  }
  if (!deliveryBot && userRecord && userRecord.bots) {
    const sortedBotEntries = Object.entries(userRecord.bots).sort((a, b) => {
      const timeA = a[1]?.lastActiveAt || a[1]?.joinedAt || 0;
      const timeB = b[1]?.lastActiveAt || b[1]?.joinedAt || 0;
      return timeB - timeA;
    });
    for (const [ubId, ubVal] of sortedBotEntries) {
      const ubUname = String(ubVal?.botUsername || ubVal?.username || ubId.replace(/^bot_/, '')).replace('@', '').toLowerCase();
      const ubCanon = (ubId.startsWith('bot_') ? ubId : `bot_${ubId}`).toLowerCase();
      const match = allBots.find(b => b.botId.toLowerCase() === ubCanon || b.id === ubCanon.replace(/^bot_/, '') || (b.username && b.username.toLowerCase() === ubUname));
      if (match && match.token) {
        deliveryBot = match;
        break;
      }
    }
  }
  if (!deliveryBot) deliveryBot = primaryBot;
  const deliveryToken = deliveryBot?.token || primaryBot?.token || store.activeToken || process.env.TELEGRAM_BOT_TOKEN || '';

  try {
    const adminMsgs = [...(store.orderAdminMessages?.[orderId] || [])];
    if (triggerMessage && triggerMessage.chatId && triggerMessage.messageId) {
      const exists = adminMsgs.some(m => String(m.chatId) === String(triggerMessage.chatId) && String(m.messageId) === String(triggerMessage.messageId));
      if (!exists) adminMsgs.push(triggerMessage);
    }

    const rawScreenshot = order?.payment_proof || order?.data?.paymentProof || order?.screenshotUrl || order?.data?.screenshotUrl || '';
    const viewScreenshotUrl = String(rawScreenshot).startsWith('http') ? rawScreenshot : '';
    const approvedTag = `\n\n━━━━━━━━━━━━━━━━━━━━━━\n✅ <b>APPROVED by ${escapeTelegramHtml(adminName)}</b>\n⚡ Status: Verified & VIP Access Dispatched`;
    const approvedKeyboard = {
      inline_keyboard: [
        ...(viewScreenshotUrl ? [[{ text: '🔍 View Full Screenshot', url: viewScreenshotUrl }]] : []),
        [{ text: `✅ Approved by ${adminName}`, callback_data: 'noop' }]
      ]
    };

    for (const msg of adminMsgs) {
      let baseCaption = msg.caption || `🚨 <b>Order #${orderId}</b>`;
      baseCaption = baseCaption.replace(/\n\s*<i>Review payment screenshot and tap below to Approve or Reject:<\/i>/gi, '');
      if (!baseCaption.includes('APPROVED by')) {
        baseCaption += approvedTag;
      }
      await updateAdminOrderMessage(msg, baseCaption, approvedKeyboard, deliveryToken);
    }
  } catch (adminEditErr) {
    console.warn('Could not update admin message in Telegram:', adminEditErr.message);
  }

  // Notify customer on Telegram via originating bot
  if (customerTgId) {
    const appUrl = getAppUrl();
    const productTitle = order?.product_title || order?.title || order?.data?.product_title || 'VIP Pack';
    const storeWebUrl = deliveryBot ? `${appUrl}?botId=${deliveryBot.botId}&botUser=${encodeURIComponent(deliveryBot.username || '')}` : appUrl;

    if (channelLink) {
      const accessUrl = `${appUrl}/api/telegram/bot?action=access&orderId=${encodeURIComponent(orderId)}`;
      const approvalText = 
        `🎉 <b>Congratulations! Your Order #${orderId} is Approved!</b>\n\n` +
        `📦 <b>Product:</b> <b>${escapeTelegramHtml(productTitle)}</b>\n` +
        `⚡ <b>Access Status:</b> <b>Unlocked & Active</b>\n\n` +
        `🔗 <b>Direct VIP Access:</b>\n` +
        `👉 <a href="${accessUrl}"><b>Tap to Open VIP Access</b></a>\n\n` +
        `⏳ <b>Security Auto-Delete:</b>\n` +
        `• Message automatically deletes <b>2 minutes</b> after you open/read it.\n` +
        `• If unread, it automatically self-destructs after <b>3 hours</b>.\n\n` +
        `💬 <b>24/7 Lifetime Support:</b> ${getSupportContact(deliveryBot).text}`;

      const sup = getSupportContact(deliveryBot);
      let sendRes = await callTelegram('sendMessage', {
        chat_id: String(customerTgId),
        text: approvalText,
        parse_mode: 'HTML',
        reply_markup: {
          inline_keyboard: [
            [{ text: '🚀 Open VIP Access Link', url: accessUrl }],
            [{ text: '🛍️ Open Store', web_app: { url: storeWebUrl } }],
            [{ text: `💬 ${sup.label}`, url: sup.url }]
          ]
        }
      }, deliveryToken);

      if (sendRes?.ok && sendRes?.result?.message_id) {
        queueMessageForDeletion(customerTgId, sendRes.result.message_id, {
          orderId,
          productTitle
        });
      }
    } else {
      const sup = getSupportContact(deliveryBot);
      const claimText = sup.username !== 'Support Desk' 
        ? `To claim your VIP content access, please message <b>Admin @${sup.username}</b> on Telegram below:`
        : `To claim your VIP content access, please message our support team below:`;
      const claimUrl = sup.url.startsWith('https://t.me/')
        ? `${sup.url}?text=${encodeURIComponent(`Hi Admin, my order #${orderId} is approved. Please provide my Telegram access link.`)}`
        : sup.url;

      await callTelegram('sendMessage', {
        chat_id: String(customerTgId),
        text: 
          `🎉 <b>Congratulations! Your Order #${orderId} has been Approved!</b>\n\n` +
          `📦 <b>Product:</b> <b>${escapeTelegramHtml(productTitle)}</b>\n\n` +
          claimText,
        parse_mode: 'HTML',
        reply_markup: {
          inline_keyboard: [
            [{ text: `💬 Get Link from Admin (${sup.text})`, url: claimUrl }],
            [{ text: '🛍️ Open Store', web_app: { url: storeWebUrl } }]
          ]
        }
      }, deliveryToken);
    }
  }

  return { ok: true, channelLink, orderId };
}

/**
 * Handle Order Rejection: Update DB, Update Telegram Admin Messages, and Notify Customer
 */
async function processOrderRejection(orderId, adminUser, triggerMessage = null, customReason = null) {
  const store = readBotStore();
  const { url, key } = getSupabaseConfig();
  const headers = { 'apikey': key, 'Authorization': `Bearer ${key}`, 'Content-Type': 'application/json' };

  // Fetch order matching either id or order_id
  let order = null;
  try {
    const orderRes = await fetch(`${url}/rest/v1/orders?or=(id.eq.${encodeURIComponent(orderId)},order_id.eq.${encodeURIComponent(orderId)})&select=*`, {
      headers,
      signal: AbortSignal.timeout(6000)
    });
    if (orderRes.ok) {
      const rows = await orderRes.json();
      if (rows && rows.length) order = rows[0];
    }
  } catch (err) {
    console.warn('Order fetch error in rejection:', err.message);
  }

  const adminName = adminUser?.first_name || (adminUser?.username ? `@${adminUser.username}` : String(adminUser?.id || 'Admin'));
  const rejectionReason = (customReason || order?.rejection_reason || order?.data?.rejectionReason || 'Payment verification failed. Screenshot or UTR mismatch.').trim();

  const rejectedData = {
    ...(order?.data || {}),
    status: 'rejected',
    orderStatus: 'rejected',
    paymentStatus: 'rejected',
    rejectionReason: rejectionReason,
    rejection_reason: rejectionReason,
    verified: false,
    approved: false,
    rejectedAt: Date.now(),
    rejectedBy: adminName
  };

  // Update order in Supabase with guaranteed AWAIT
  const targetId = order?.id || orderId;
  try {
    const patchRes = await fetch(`${url}/rest/v1/orders?id=eq.${encodeURIComponent(targetId)}`, {
      method: 'PATCH',
      headers: { ...headers, 'Prefer': 'return=minimal' },
      body: JSON.stringify({
        status: 'rejected',
        rejection_reason: rejectionReason,
        updated_at: new Date().toISOString(),
        data: rejectedData
      }),
      signal: AbortSignal.timeout(8000)
    });
    if (!patchRes.ok) {
      await fetch(`${url}/rest/v1/orders?order_id=eq.${encodeURIComponent(orderId)}`, {
        method: 'PATCH',
        headers: { ...headers, 'Prefer': 'return=minimal' },
        body: JSON.stringify({
          status: 'rejected',
          rejection_reason: rejectionReason,
          updated_at: new Date().toISOString(),
          data: rejectedData
        }),
        signal: AbortSignal.timeout(5000)
      }).catch(() => {});
    }
  } catch (patchErr) {
    console.error('Supabase PATCH error in processOrderRejection:', patchErr.message);
  }

  // ━━ LIVE SYNC: Update all Telegram Admin Messages for this Order ━━
  await syncBotsFromSupabase().catch(() => {});
  let allBots = getConnectedBots();
  const primaryBot = allBots.find(b => b.isPrimary) || allBots[0] || null;
  const rawBotId = order?.source_bot_id || order?.sourceBotId || order?.data?.source_bot_id || order?.data?.sourceBotId || null;
  let deliveryBot = null;
  if (rawBotId) {
    const cleanId = String(rawBotId).toLowerCase().replace('@', '');
    deliveryBot = allBots.find(b => b.botId.toLowerCase() === cleanId || b.id === cleanId || (b.username && b.username.toLowerCase() === cleanId));
  }
  if (!deliveryBot) deliveryBot = primaryBot;
  const deliveryToken = deliveryBot?.token || primaryBot?.token || store.activeToken || process.env.TELEGRAM_BOT_TOKEN || '';

  try {
    const adminMsgs = [...(store.orderAdminMessages?.[orderId] || [])];
    if (triggerMessage && triggerMessage.chatId && triggerMessage.messageId) {
      const exists = adminMsgs.some(m => String(m.chatId) === String(triggerMessage.chatId) && String(m.messageId) === String(triggerMessage.messageId));
      if (!exists) adminMsgs.push(triggerMessage);
    }

    const rawScreenshot = order?.payment_proof || order?.data?.paymentProof || order?.screenshotUrl || order?.data?.screenshotUrl || '';
    const viewScreenshotUrl = String(rawScreenshot).startsWith('http') ? rawScreenshot : '';
    const rejectedTag = `\n\n━━━━━━━━━━━━━━━━━━━━━━\n❌ <b>REJECTED by ${escapeTelegramHtml(adminName)}</b>\n⚡ <b>Reason:</b> ${escapeTelegramHtml(rejectionReason)}`;
    const rejectedKeyboard = {
      inline_keyboard: [
        ...(viewScreenshotUrl ? [[{ text: '🔍 View Full Screenshot', url: viewScreenshotUrl }]] : []),
        [{ text: `❌ Rejected by ${adminName}`, callback_data: 'noop' }]
      ]
    };

    for (const msg of adminMsgs) {
      let baseCaption = msg.caption || `🚨 <b>Order #${orderId}</b>`;
      baseCaption = baseCaption.replace(/\n\s*<i>Review payment screenshot and tap below to Approve or Reject:<\/i>/gi, '');
      if (!baseCaption.includes('REJECTED by')) {
        baseCaption += rejectedTag;
      }
      await updateAdminOrderMessage(msg, baseCaption, rejectedKeyboard, deliveryToken);
    }
  } catch (adminEditErr) {
    console.warn('Could not update admin message in Telegram:', adminEditErr.message);
  }

  // Notify customer on Telegram via originating bot
  const customerTgId = order?.telegram_user_id || order?.data?.telegramUserId || order?.telegramUserId;
  if (customerTgId) {
    const sup = getSupportContact(deliveryBot);
    const rejSupportUrl = sup.url.startsWith('https://t.me/')
      ? `${sup.url}?text=${encodeURIComponent(`Hi Admin, my order #${orderId} was rejected (${rejectionReason}). Here is my payment receipt.`)}`
      : sup.url;
    await callTelegram('sendMessage', {
      chat_id: String(customerTgId),
      text: 
        `❌ <b>Order #${orderId} Verification Unsuccessful</b>\n\n` +
        `<b>Reason:</b> ${escapeTelegramHtml(rejectionReason)}\n\n` +
        `If you have completed the payment, please contact Support with your payment proof:`,
      parse_mode: 'HTML',
      reply_markup: {
        inline_keyboard: [
          [{ text: `💬 Contact Support (${sup.text})`, url: rejSupportUrl }]
        ]
      }
    }, deliveryToken).catch(() => {});
  }

  return { ok: true, orderId };
}

function escapeTelegramHtml(str) {
  if (!str) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

/**
 * Converts Telegram Message Entities (bold, italic, custom_emoji, links) into valid Telegram HTML
 * Natively preserves Telegram Premium Custom Emojis using <tg-emoji emoji-id="..."> tags!
 */
export function telegramEntitiesToHtml(text, entities) {
  if (!text) return '';
  if (!entities || !entities.length) return escapeTelegramHtml(text);

  // Collect boundary points (UTF-16 code unit offsets)
  const points = new Set([0, text.length]);
  for (const ent of entities) {
    if (typeof ent.offset === 'number' && typeof ent.length === 'number') {
      points.add(Math.max(0, Math.min(text.length, ent.offset)));
      points.add(Math.max(0, Math.min(text.length, ent.offset + ent.length)));
    }
  }
  const sortedPoints = Array.from(points).sort((a, b) => a - b);

  let out = '';
  for (let i = 0; i < sortedPoints.length - 1; i++) {
    const start = sortedPoints[i];
    const end = sortedPoints[i + 1];
    const chunk = escapeTelegramHtml(text.slice(start, end));

    // Entities covering this chunk
    const active = entities.filter(e => e.offset <= start && (e.offset + e.length) >= end);

    let openTags = '';
    let closeTags = '';

    for (const ent of active) {
      if (ent.type === 'bold') { openTags += '<b>'; closeTags = '</b>' + closeTags; }
      else if (ent.type === 'italic') { openTags += '<i>'; closeTags = '</i>' + closeTags; }
      else if (ent.type === 'underline') { openTags += '<u>'; closeTags = '</u>' + closeTags; }
      else if (ent.type === 'strikethrough') { openTags += '<s>'; closeTags = '</s>' + closeTags; }
      else if (ent.type === 'spoiler') { openTags += '<tg-spoiler>'; closeTags = '</tg-spoiler>' + closeTags; }
      else if (ent.type === 'code') { openTags += '<code>'; closeTags = '</code>' + closeTags; }
      else if (ent.type === 'pre') { openTags += '<pre>'; closeTags = '</pre>' + closeTags; }
      else if (ent.type === 'text_link' && ent.url) { openTags += `<a href="${escapeTelegramHtml(ent.url)}">`; closeTags = '</a>' + closeTags; }
      else if (ent.type === 'custom_emoji' && ent.custom_emoji_id) { openTags += `<tg-emoji emoji-id="${escapeTelegramHtml(ent.custom_emoji_id)}">`; closeTags = '</tg-emoji>' + closeTags; }
    }

    out += openTags + chunk + closeTags;
  }

  return out.replace(/<\/b><b>/g, '')
            .replace(/<\/i><i>/g, '')
            .replace(/<\/u><u>/g, '')
            .replace(/<\/s><s>/g, '')
            .replace(/<\/tg-spoiler><tg-spoiler>/g, '');
}

/**
 * Broadcast New Product to all Telegram Bot Users
 * Supports dual Telegram Mini App options:
 * 1. View Product (Full gallery slideshow, video demo, specs, reviews, tiers)
 * 2. Instant Buy Now & Checkout (Direct payment.html sheet)
 */
export async function broadcastNewProduct(rawProduct, targetBotIds = ['all'], options = {}) {
  let product = rawProduct?.product || rawProduct || {};
  if (typeof product === 'string') {
    product = { id: product };
  }

  const autoDeleteSeconds = Number(
    options?.autoDeleteSeconds ?? 
    product?.autoDeleteSeconds ?? 
    rawProduct?.autoDeleteSeconds ?? 
    product?.msgExpirySeconds ?? 
    0
  );

  // If payload only has an ID or is missing title/price, fetch live from Supabase (Zero hardcoding)
  const lookupId = product.id || product.productId || product.key || product.slug || '';
  if (lookupId && ((!product.title && !product.name && !product.badge) || (!product.priceINR && !product.price_inr && !product.price))) {
    try {
      const { url, key } = getSupabaseConfig();
      const fetchRes = await fetch(`${url}/rest/v1/products?id=eq.${encodeURIComponent(lookupId)}&select=*`, {
        headers: { apikey: key, Authorization: `Bearer ${key}` }
      });
      if (fetchRes.ok) {
        const rows = await fetchRes.json();
        if (rows && rows[0]) {
          const r = rows[0];
          const p = (r.data && typeof r.data === 'object') ? r.data : {};
          product = Object.assign({}, p, r, product);
        }
      }
    } catch (err) {
      console.warn('Could not fetch fresh product details from db for broadcast:', err.message);
    }
  }

  // 1. Title Extraction (support title, name, badge, id)
  const title = String(product.title || product.name || product.badge || product.id || 'Exclusive VIP Pack').trim();
  const safeTitle = escapeTelegramHtml(title);

  // 2. Price Extraction (strip any currency symbols and clean)
  let rawInr = product.priceINR || product.price_inr || product.inr || product.price || '';
  if (!rawInr && Array.isArray(product.tiers) && product.tiers.length > 0) {
    rawInr = product.tiers[0].inr || product.tiers[0].price || '';
  }
  const cleanInr = String(rawInr || '299').replace(/[^0-9.]/g, '').trim() || '299';

  let rawUsd = product.priceUSD || product.price_usd || product.usd || '';
  if (!rawUsd && Array.isArray(product.tiers) && product.tiers.length > 0) {
    rawUsd = product.tiers[0].usd || '';
  }
  const cleanUsd = String(rawUsd || '15').replace(/[^0-9.]/g, '').trim() || '15';

  // 3. Description Extraction
  const rawDesc = String(product.shortDescription || product.description || product.desc || '').trim();
  const cleanTextDesc = rawDesc.replace(/<[^>]*>?/gm, '').trim();
  const cleanDesc = cleanTextDesc ? escapeTelegramHtml(cleanTextDesc.slice(0, 140)) + (cleanTextDesc.length > 140 ? '...' : '') : '';

  // 4. Image Extraction & Robust Normalization
  const r2Public = (process.env.R2_PUBLIC_URL || 'https://pub-81f10c1135f54a719e5d96e8d7896960.r2.dev').replace(/\/+$/, '');
  let rawImg = product.image || 
    product.thumbnail || 
    product.imageUrl || 
    product.photo || 
    (Array.isArray(product.images) && product.images.find(Boolean)) || 
    (Array.isArray(product.galleryImages) && product.galleryImages.find(Boolean)) || 
    '';
  let image = String(rawImg || '').trim();
  if (image && !image.startsWith('http://') && !image.startsWith('https://') && !image.startsWith('data:')) {
    const cleanImg = image.replace(/^\/+/, '');
    if (cleanImg.startsWith('media/')) {
      image = `${r2Public}/${cleanImg.replace(/^media\//, '')}`;
    } else if (cleanImg.startsWith('linkadda-media/')) {
      image = `${r2Public}/${cleanImg.replace(/^linkadda-media\//, '')}`;
    } else if (cleanImg.startsWith('images/') || cleanImg.startsWith('products/') || cleanImg.startsWith('categories/')) {
      image = `${r2Public}/${cleanImg}`;
    } else if (image.startsWith('/')) {
      image = `${getAppUrl()}${image}`;
    } else {
      image = `${r2Public}/${cleanImg}`;
    }
  }

  // Pre-fetch image buffer in Node.js for guaranteed 100% multipart binary delivery
  let imageBuffer = null;
  let imageMime = 'image/jpeg';
  let imageFileName = 'pack_preview.jpg';

  if (image) {
    if (image.startsWith('data:')) {
      try {
        const mimeMatch = image.match(/^data:([^;]+);base64,/);
        if (mimeMatch) imageMime = mimeMatch[1];
        imageBuffer = Buffer.from(image.split(',')[1], 'base64');
        imageFileName = `pack_${Date.now()}.${imageMime.includes('png') ? 'png' : (imageMime.includes('webp') ? 'webp' : 'jpg')}`;
      } catch (err) {
        console.warn('Failed parsing data URL for broadcast:', err.message);
      }
    } else if (image.startsWith('http://') || image.startsWith('https://')) {
      try {
        const imgRes = await fetch(image, { 
          signal: AbortSignal.timeout(6000),
          headers: { 'User-Agent': 'LinkAdda-Bot-Broadcast/1.0' }
        });
        if (imgRes.ok) {
          imageBuffer = Buffer.from(await imgRes.arrayBuffer());
          const cType = imgRes.headers.get('content-type');
          if (cType && cType.includes('/')) imageMime = cType.split(';')[0].trim();
          try {
            const cleanPath = new URL(image).pathname;
            imageFileName = path.basename(cleanPath) || `pack_${Date.now()}.jpg`;
          } catch (_) {
            imageFileName = `pack_${Date.now()}.jpg`;
          }
        } else {
          console.warn(`Pre-fetch image failed HTTP ${imgRes.status} for ${image}`);
        }
      } catch (fetchErr) {
        console.warn('Pre-fetch image error:', fetchErr.message);
      }
    } else {
      // Local file on disk fallback
      const localCandidates = [
        path.resolve(process.cwd(), image.replace(/^\/+/, '')),
        path.resolve(process.cwd(), 'images', path.basename(image)),
        path.resolve(process.cwd(), 'public', image.replace(/^\/+/, ''))
      ];
      for (const loc of localCandidates) {
        if (fs.existsSync(loc)) {
          try {
            imageBuffer = fs.readFileSync(loc);
            const ext = path.extname(loc).toLowerCase();
            imageMime = ext === '.png' ? 'image/png' : (ext === '.webp' ? 'image/webp' : 'image/jpeg');
            imageFileName = path.basename(loc);
            break;
          } catch (_) {}
        }
      }
    }
  }

  // 5. Safe HTTPS URLs for Telegram WebApp
  const appUrl = getAppUrl();
  const tgAppUrl = appUrl.startsWith('https://') ? appUrl : 'https://linkadda-online.onrender.com';

  const prodParam = encodeURIComponent(lookupId || title);
  const nameParam = encodeURIComponent(title);
  const inrParam = encodeURIComponent(cleanInr);
  const usdParam = encodeURIComponent(cleanUsd);

  const productViewUrl = `${tgAppUrl}/index.html?productId=${prodParam}&name=${nameParam}&inr=${inrParam}&usd=${usdParam}`;
  const checkoutUrl = `${tgAppUrl}/payment.html?productId=${prodParam}&name=${nameParam}&inr=${inrParam}&usd=${usdParam}`;

  const messageText = 
    `🔥 <b>NEW VIP PACK RELEASED!</b>\n` +
    `━━━━━━━━━━━━━━━━━━━━━━\n` +
    `📦 <b>${safeTitle}</b>\n` +
    `💰 <b>Price:</b> ₹${cleanInr} / $${cleanUsd}\n` +
    `✨ <i>Instant delivery & 100% discrete access!</i>\n` +
    (cleanDesc ? `\n📝 <i>${cleanDesc}</i>\n` : '') +
    `\nTap <b>View Product</b> to see photos & video demo inside Telegram,\nor tap <b>Buy Now</b> to proceed to instant checkout:`;

  const keyboard = {
    inline_keyboard: [
      [
        { text: '👀 View Product (Photos & Demo)', web_app: { url: productViewUrl } }
      ],
      [
        { text: '⚡ Buy Now & Unlock Access', web_app: { url: checkoutUrl } }
      ],
      [
        { text: '🛍️ Open VIP Store', web_app: { url: tgAppUrl } },
        { text: '💬 Support Desk (@support)', url: 'https://t.me' }
      ]
    ]
  };

  // 6. Multi-Bot Target Fleet Resolution
  if (
    targetBotIds === 'none' ||
    (Array.isArray(targetBotIds) && (targetBotIds.length === 0 || targetBotIds.includes('none')))
  ) {
    return { ok: true, skipped: true, sentCount: 0, failCount: 0, message: 'Broadcast skipped (no target bot selected)' };
  }
  const allActiveBots = getConnectedBots().filter(b => b.status === 'active');
  const isAll = !targetBotIds || (Array.isArray(targetBotIds) && targetBotIds.includes('all'));
  const targetList = Array.isArray(targetBotIds) ? targetBotIds : [targetBotIds];
  const selectedBots = isAll 
    ? allActiveBots 
    : allActiveBots.filter(b => targetList.includes(b.botId) || targetList.includes(b.id) || targetList.includes(b.username));
  if (!isAll && selectedBots.length === 0) {
    return { ok: true, skipped: true, sentCount: 0, failCount: 0, message: 'No matching active bot found for selected targetBotIds' };
  }
  const fleet = selectedBots.length > 0 ? selectedBots : [getBotByIdOrToken()].filter(Boolean);

  const botUsers = await getAllBotUsers();
  const adminIds = getAdminChatIds();

  let sentCount = 0;
  let failCount = 0;
  let totalRecipients = 0;
  const sampleErrors = [];
  const botBreakdown = {};
  const deliveredChatIds = new Set();
  const photoCaption = messageText.length > 1020 ? (messageText.slice(0, 1017) + '...') : messageText;

  for (let bIndex = 0; bIndex < fleet.length; bIndex++) {
    const currentBot = fleet[bIndex];
    if (!currentBot || !currentBot.token) continue;
    const botKey = currentBot.username || currentBot.id || `bot_${bIndex}`;
    botBreakdown[botKey] = { sent: 0, failed: 0 };

    const botParam = `botId=${encodeURIComponent(currentBot.botId)}&botUser=${encodeURIComponent(currentBot.username || '')}`;
    const curProductViewUrl = `${tgAppUrl}/index.html?productId=${prodParam}&name=${nameParam}&inr=${inrParam}&usd=${usdParam}&${botParam}`;
    const curCheckoutUrl = `${tgAppUrl}/payment.html?productId=${prodParam}&name=${nameParam}&inr=${inrParam}&usd=${usdParam}&${botParam}`;
    const curStoreWebUrl = `${tgAppUrl}?${botParam}`;
    const botKeyboard = {
      inline_keyboard: [
        [{ text: '👀 View Product (Photos & Demo)', web_app: { url: curProductViewUrl } }],
        [{ text: '⚡ Buy Now & Unlock Access', web_app: { url: curCheckoutUrl } }],
        [
          { text: '🛍️ Open VIP Store', web_app: { url: curStoreWebUrl } },
          { text: '💬 Support Desk (@support)', url: 'https://t.me' }
        ]
      ]
    };

    const recipientMap = new Map();

    // Admins receive notification on first bot in fleet so admins verify without duplicate spam
    if (bIndex === 0) {
      for (const adminId of adminIds) {
        if (adminId && String(adminId).trim()) {
          recipientMap.set(String(adminId).trim(), { id: String(adminId).trim(), role: 'admin' });
        }
      }
    }

    // Subscribers belonging to this bot
    for (const user of (botUsers || [])) {
      const uid = String(user?.id || user?.telegramUserId || '').trim();
      if (!uid) continue;
      const belongs = doesUserBelongToFleetBot(user, currentBot, fleet);
      if (belongs) {
        recipientMap.set(uid, { ...(user || {}), id: uid });
      }
    }

    const recipients = Array.from(recipientMap.values());
    totalRecipients += recipients.length;

    const BATCH_SIZE = 6;
    for (let i = 0; i < recipients.length; i += BATCH_SIZE) {
      const batch = recipients.slice(i, i + BATCH_SIZE);
      await Promise.allSettled(batch.map(async (target) => {
        const chatId = target.id;
        if (!chatId) return;
        // Skip non-admins if already successfully delivered by an earlier bot in this multi-bot run
        if (isAll && target.role !== 'admin' && deliveredChatIds.has(chatId)) {
          return;
        }
        let delivered = false;
        let deliveredMessageId = null;

        // 1. Try sendPhoto via multipart FormData if binary buffer is ready (100% reliable)
        if (imageBuffer && imageBuffer.length > 0) {
          try {
            const fd = new FormData();
            fd.append('chat_id', chatId);
            const blob = new Blob([imageBuffer], { type: imageMime });
            fd.append('photo', blob, imageFileName);
            fd.append('caption', photoCaption);
            fd.append('parse_mode', 'HTML');
            fd.append('reply_markup', JSON.stringify(botKeyboard));

            const photoRes = await callTelegram('sendPhoto', fd, currentBot.token);
            if (photoRes && photoRes.ok && photoRes.result) {
              delivered = true;
              deliveredMessageId = photoRes.result.message_id;
            }
          } catch (e) {
            console.warn(`FormData sendPhoto failed for ${chatId}:`, e.message);
          }
        }

        // 2. Fallback: try sendPhoto via public URL
        if (!delivered && image && (image.startsWith('http://') || image.startsWith('https://'))) {
          try {
            const photoRes = await callTelegram('sendPhoto', {
              chat_id: chatId,
              photo: image,
              caption: photoCaption,
              parse_mode: 'HTML',
              reply_markup: botKeyboard
            }, currentBot.token);
            if (photoRes && photoRes.ok && photoRes.result) {
              delivered = true;
              deliveredMessageId = photoRes.result.message_id;
            }
          } catch (_) {}
        }

        // 3. Fallback: sendMessage (text-only)
        if (!delivered) {
          try {
            const msgRes = await callTelegram('sendMessage', {
              chat_id: chatId,
              text: messageText,
              parse_mode: 'HTML',
              reply_markup: botKeyboard
            }, currentBot.token);
            if (msgRes && msgRes.ok && msgRes.result) {
              delivered = true;
              deliveredMessageId = msgRes.result.message_id;
            } else if (sampleErrors.length < 5) {
              sampleErrors.push(`${chatId} (@${currentBot.username}): ${msgRes?.description || 'failed'}`);
            }
          } catch (msgErr) {
            if (sampleErrors.length < 5) {
              sampleErrors.push(`${chatId}: ${msgErr.message}`);
            }
          }
        }

        if (delivered) {
          sentCount++;
          deliveredChatIds.add(chatId);
          botBreakdown[botKey].sent++;

          // Auto-Delete Scheduling from Telegram Chat (Pack remains permanent on website)
          if (deliveredMessageId && autoDeleteSeconds > 0) {
            scheduleBroadcastMessageDeletion(chatId, deliveredMessageId, autoDeleteSeconds, currentBot.token);
          }
        } else {
          failCount++;
          botBreakdown[botKey].failed++;
        }
      }));

      if (i + BATCH_SIZE < recipients.length) {
        await new Promise(r => setTimeout(r, 80));
      }
    }
  }

  return { 
    ok: sentCount > 0, 
    sentCount, 
    failCount,
    totalRecipients,
    botsCount: fleet.length,
    botBreakdown,
    autoDeleteSeconds: autoDeleteSeconds > 0 ? autoDeleteSeconds : null,
    error: sentCount === 0 ? (sampleErrors[0] || 'Failed to dispatch to Telegram') : null
  };
}

/**
 * Generic Custom Announcement / Promotion Broadcast to all bot users
 */
export async function broadcastCustomMessage({ message, usdOnlyMessage = '', inrOnlyMessage = '', currencyMode = 'auto', photo, buttonText, buttonUrl, targetBotIds = ['all'], autoDeleteSeconds = 0, flashCampaign = null }) {
  if (!message || typeof message !== 'string' || !message.trim()) {
    return { ok: false, error: 'Broadcast message content cannot be empty.' };
  }
  const cleanMsg = message.trim();
  const cleanUsdMsg = String(usdOnlyMessage || '').trim();
  const cleanInrMsg = String(inrOnlyMessage || '').trim();
  const isIndianLang = (lang) => /^(hi|bn|ta|te|mr|gu|kn|ml|pa|or|as|en-in)\b/i.test(String(lang || '').trim());
  const pickMessageForTarget = (target = {}) => {
    if (currencyMode === 'usd' && cleanUsdMsg) return cleanUsdMsg;
    if (currencyMode === 'inr' && cleanInrMsg) return cleanInrMsg;
    const prefCurr = String(target.currency || '').toUpperCase();
    const lang = String(target.language_code || target.languageCode || '').trim();
    if (cleanUsdMsg && (prefCurr === 'USD' || (lang && !isIndianLang(lang) && target.role !== 'admin'))) {
      return cleanUsdMsg;
    }
    if (cleanInrMsg && (prefCurr === 'INR' || isIndianLang(lang))) {
      return cleanInrMsg;
    }
    return cleanMsg;
  };
  const botUsers = await getAllBotUsers();
  const adminIds = getAdminChatIds();
  const campaignId = flashCampaign ? (flashCampaign.id || `flash_${Date.now()}`) : null;
  const cleanAutoDelete = Math.max(0, Number(autoDeleteSeconds || 0) || 0);
  const sentMessages = [];

  // Multi-Bot Target Fleet Resolution
  const allActiveBots = getConnectedBots().filter(b => b.status === 'active');
  const isAll = !targetBotIds || (Array.isArray(targetBotIds) && (targetBotIds.length === 0 || targetBotIds.includes('all')));
  const targetList = Array.isArray(targetBotIds) ? targetBotIds : [targetBotIds];
  const selectedBots = isAll 
    ? allActiveBots 
    : allActiveBots.filter(b => targetList.includes(b.botId) || targetList.includes(b.id) || targetList.includes(b.username));
  const fleet = selectedBots.length > 0 ? selectedBots : [getBotByIdOrToken()].filter(Boolean);

  const appUrl = getAppUrl();
  const tgAppUrl = appUrl.startsWith('https://') ? appUrl : 'https://linkadda-online.onrender.com';
  const cleanPhoto = photo && typeof photo === 'string' && photo.trim().startsWith('http') ? photo.trim() : null;
  const cleanBtnText = buttonText && typeof buttonText === 'string' && buttonText.trim() ? buttonText.trim() : null;
  const rawBtnUrl = buttonUrl && typeof buttonUrl === 'string' && buttonUrl.trim() ? buttonUrl.trim() : tgAppUrl;
  const cleanBtnUrl = rawBtnUrl.startsWith('http') ? rawBtnUrl : `https://${rawBtnUrl.replace(/^\/+/, '')}`;

  let replyMarkup = undefined;
  if (cleanBtnText) {
    const isTgMiniApp = cleanBtnUrl.startsWith(tgAppUrl) || cleanBtnUrl.includes('linkadda');
    replyMarkup = {
      inline_keyboard: [
        [{
          text: cleanBtnText,
          ...(isTgMiniApp && cleanBtnUrl.startsWith('https://')
            ? { web_app: { url: cleanBtnUrl } }
            : { url: cleanBtnUrl })
        }]
      ]
    };
  }

  let sentCount = 0;
  let failCount = 0;
  let totalRecipients = 0;
  const sampleErrors = [];
  const botBreakdown = {};
  const deliveredChatIds = new Set();

  for (let bIndex = 0; bIndex < fleet.length; bIndex++) {
    const currentBot = fleet[bIndex];
    if (!currentBot || !currentBot.token) continue;
    const botKey = currentBot.username || currentBot.id || `bot_${bIndex}`;
    botBreakdown[botKey] = { sent: 0, failed: 0 };

    const recipientMap = new Map();

    // Admins receive notification on first bot in fleet
    if (bIndex === 0) {
      for (const adminId of adminIds) {
        if (adminId && String(adminId).trim()) {
          recipientMap.set(String(adminId).trim(), { id: String(adminId).trim(), role: 'admin' });
        }
      }
    }

    // Subscribers belonging to this bot (supports users enrolled in multiple bots!)
    for (const user of (botUsers || [])) {
      const uid = String(user?.id || user?.telegramUserId || '').trim();
      if (!uid) continue;
      const belongs = doesUserBelongToFleetBot(user, currentBot, fleet);
      if (belongs) {
        recipientMap.set(uid, { ...(user || {}), id: uid });
      }
    }

    const recipients = Array.from(recipientMap.values());
    totalRecipients += recipients.length;

    const BATCH_SIZE = 6;
    for (let i = 0; i < recipients.length; i += BATCH_SIZE) {
      const batch = recipients.slice(i, i + BATCH_SIZE);
      await Promise.allSettled(batch.map(async (target) => {
        const chatId = target.id;
        if (!chatId) return;
        // Skip non-admins if already successfully delivered by an earlier bot in this multi-bot run
        if (isAll && target.role !== 'admin' && deliveredChatIds.has(chatId)) {
          return;
        }
        let delivered = false;
        let deliveredMessageId = null;
        const recipientMsg = pickMessageForTarget(target);

        if (cleanPhoto) {
          try {
            const photoRes = await callTelegram('sendPhoto', {
              chat_id: chatId,
              photo: cleanPhoto,
              caption: recipientMsg,
              parse_mode: 'HTML',
              ...(replyMarkup ? { reply_markup: replyMarkup } : {})
            }, currentBot.token);
            if (photoRes && photoRes.ok) {
              delivered = true;
              deliveredMessageId = photoRes.result?.message_id || null;
            }
          } catch (_) {}
        }

        if (!delivered) {
          try {
            const msgRes = await callTelegram('sendMessage', {
              chat_id: chatId,
              text: recipientMsg,
              parse_mode: 'HTML',
              ...(replyMarkup ? { reply_markup: replyMarkup } : {})
            }, currentBot.token);
            if (msgRes && msgRes.ok) {
              delivered = true;
              deliveredMessageId = msgRes.result?.message_id || null;
            } else if (replyMarkup && cleanBtnText && cleanBtnUrl) {
              // Fallback to standard URL button if web_app button is rejected by Telegram (e.g. group/channel chat)
              const urlFallbackMarkup = { inline_keyboard: [[{ text: cleanBtnText, url: cleanBtnUrl }]] };
              const retryRes = await callTelegram('sendMessage', {
                chat_id: chatId,
                text: recipientMsg,
                parse_mode: 'HTML',
                reply_markup: urlFallbackMarkup
              }, currentBot.token).catch(() => null);
              if (retryRes && retryRes.ok) {
                delivered = true;
                deliveredMessageId = retryRes.result?.message_id || null;
              } else if (sampleErrors.length < 5) {
                sampleErrors.push(`${chatId} (@${currentBot.username}): ${msgRes?.description || 'failed'}`);
              }
            } else if (sampleErrors.length < 5) {
              sampleErrors.push(`${chatId} (@${currentBot.username}): ${msgRes?.description || 'failed'}`);
            }
          } catch (msgErr) {
            if (sampleErrors.length < 5) {
              sampleErrors.push(`${chatId}: ${msgErr.message}`);
            }
          }
        }

        if (delivered) {
          sentCount++;
          deliveredChatIds.add(chatId);
          botBreakdown[botKey].sent++;
          if (deliveredMessageId) {
            sentMessages.push({
              chatId: String(chatId),
              messageId: Number(deliveredMessageId),
              botId: currentBot.botId || currentBot.id || '',
              botUsername: currentBot.username || ''
            });
            if (cleanAutoDelete > 0) {
              scheduleBroadcastMessageDeletion(chatId, deliveredMessageId, cleanAutoDelete, currentBot.token, campaignId);
            }
          }
        } else {
          failCount++;
          botBreakdown[botKey].failed++;
        }
      }));

      if (i + BATCH_SIZE < recipients.length) {
        await new Promise(r => setTimeout(r, 80));
      }
    }
  }

  let savedCampaign = null;
  if (flashCampaign && sentCount > 0) {
    savedCampaign = {
      id: campaignId,
      products: Array.isArray(flashCampaign.products) ? flashCampaign.products : [],
      discountPct: Number(flashCampaign.discountPct || 0),
      durationHours: Number(flashCampaign.durationHours || 24),
      expiresAt: cleanAutoDelete > 0 ? (Date.now() + cleanAutoDelete * 1000) : Number(flashCampaign.expiresAt || 0),
      autoDeleteSeconds: cleanAutoDelete,
      buttonText: cleanBtnText || '',
      buttonUrl: cleanBtnUrl || '',
      targetBotIds: isAll ? ['all'] : targetList,
      botNames: fleet.map(b => b.username ? `@${b.username}` : (b.name || b.botId)),
      sentCount,
      failCount,
      totalRecipients,
      messages: sentMessages,
      status: 'active',
      createdAt: Date.now(),
      deletedAt: null
    };
    const prevHist = await readFlashHistoryFromD1();
    await saveFlashHistoryToD1([savedCampaign, ...prevHist]);
  }

  return {
    ok: sentCount > 0,
    sentCount,
    failCount,
    totalRecipients,
    botsCount: fleet.length,
    botBreakdown,
    autoDeleteSeconds: cleanAutoDelete > 0 ? cleanAutoDelete : null,
    campaign: savedCampaign,
    error: sentCount === 0 ? (sampleErrors[0] || 'Broadcast failed to deliver') : null
  };
}

let lastHookCheck = 0;
export async function ensureWebhookActive(req = null) {
  const now = Date.now();
  if (now - lastHookCheck < 45000) return;
  lastHookCheck = now;
  try {
    const activeBots = getConnectedBots().filter(b => b.status === 'active');
    const appUrl = getAppUrl(req);
    for (const bot of activeBots) {
      if (!bot.token) continue;
      const expectedWebhook = `${appUrl}/api/telegram/bot?botId=${bot.botId}`;
      const info = await callTelegram('getWebhookInfo', {}, bot.token).catch(() => null);
      const currentUrl = info?.result?.url || '';
      if (!currentUrl || currentUrl !== expectedWebhook) {
        console.log(`[TELEGRAM WEBHOOK REPAIR] Webhook missing or mismatch for ${bot.username}, setting:`, expectedWebhook);
        await callTelegram('setWebhook', {
          url: expectedWebhook,
          drop_pending_updates: false,
          allowed_updates: ['message', 'callback_query']
        }, bot.token).catch(() => {});
        const storeWebUrl = `${appUrl}?botId=${bot.botId}&botUser=${encodeURIComponent(bot.username || '')}`;
        await callTelegram('setChatMenuButton', {
          menu_button: {
            type: 'web_app',
            text: '🛍️ Open Store',
            web_app: { url: storeWebUrl }
          }
        }, bot.token).catch(() => {});
      }
    }
  } catch (err) {
    console.warn('[TELEGRAM WEBHOOK REPAIR] Error:', err.message);
  }
}

/**
 * Main Webhook Handler
 */
async function sendUserSelfServiceOrders(chatId, tgUserId, tgUsername, botToken, appUrl, botObj) {
  try {
    const { url, key } = getSupabaseConfig();
    const res = await fetch(`${url}/rest/v1/orders?select=id,order_id,product_id,product_title,amount,currency,status,channel_link,created_at,data&order=created_at.desc&limit=200`, {
      headers: { apikey: key, Authorization: `Bearer ${key}` }
    });
    const rows = res.ok ? await res.json() : [];
    const uidStr = String(tgUserId || '').trim();
    const unameClean = String(tgUsername || '').replace(/^@/, '').toLowerCase();
    const matched = (Array.isArray(rows) ? rows : []).filter(r => {
      const d = (r.data && typeof r.data === 'object') ? r.data : {};
      const oUid = String(d.telegramUserId || d.telegram_user_id || d.tgUserId || '').trim();
      const oUn = String(d.telegramUsername || d.telegram_username || '').replace(/^@/, '').toLowerCase();
      return (uidStr && oUid === uidStr) || (unameClean && oUn === unameClean);
    }).slice(0, 8);

    if (!matched.length) {
      await callTelegram('sendMessage', {
        chat_id: chatId,
        text: `📦 <b>No Orders Found Yet</b>\n\nTap <b>Open Store</b> to browse VIP packs, or contact ${getSupportContact(botObj).label} if you paid from a different account.`,
        parse_mode: 'HTML',
        reply_markup: {
          inline_keyboard: [[{ text: '🛍️ Open VIP Store', web_app: { url: appUrl } }]]
        }
      }, botToken);
      return;
    }

    const store = readBotStore();
    const buttons = [];
    const lines = matched.map((o, idx) => {
      const d = (o.data && typeof o.data === 'object') ? o.data : {};
      const oid = o.order_id || o.id;
      const st = String(o.status || d.status || 'pending').toLowerCase();
      const stBadge = st === 'approved' ? '✅ Approved' : (st === 'rejected' ? '❌ Rejected' : '⏳ Pending');
      const title = o.product_title || d.productName || 'VIP Pack';
      const link = o.channel_link || d.channelLink || store.orderLinks?.[oid]?.channelLink || '';
      if (st === 'approved' && link && buttons.length < 5) {
        buttons.push([{ text: `🔓 Open ${title.slice(0, 22)}`, url: link }]);
      }
      return `${idx + 1}. <b>${escapeTelegramHtml(title)}</b>\n   🆔 <code>${escapeTelegramHtml(oid)}</code> · ${stBadge}`;
    });

    await callTelegram('sendMessage', {
      chat_id: chatId,
      text: `📦 <b>Your Recent Purchases</b>\n\n${lines.join('\n\n')}\n\n${buttons.length ? '👇 Tap below to open your approved VIP links:' : '⏳ Pending orders unlock automatically once verified!'}`,
      parse_mode: 'HTML',
      reply_markup: buttons.length ? { inline_keyboard: buttons } : undefined
    }, botToken);
  } catch (err) {
    await callTelegram('sendMessage', {
      chat_id: chatId,
      text: '⚠️ Could not load your orders right now. Please try again in a moment.',
      parse_mode: 'HTML'
    }, botToken).catch(() => {});
  }
}

export default async function handler(req, res) {
  if (handleCors(req, res, 'GET, POST, OPTIONS')) return;

  // Sync latest bot fleet from Supabase database to guarantee 100% persistence
  await syncBotsFromSupabase().catch(() => {});

  // Background self-healing check to guarantee webhook stays connected to LinkAdda
  ensureWebhookActive(req).catch(() => {});

  // Sweep expired auto-delete messages (persisted in D1 so restarts/serverless never lose them)
  if (Date.now() - _lastDeletionSweepAt > 10000) {
    _lastDeletionSweepAt = Date.now();
    processPendingDeletions().catch(() => {});
  }

  const url = new URL(req.url, 'http://localhost');
  const action = url.searchParams.get('action') || '';

  // Setup / Re-register Webhook endpoint across all fleet bots
  if ((action === 'setup-webhook' || action === 're-register-webhook') || (req.body && req.body.action === 're-register-webhook')) {
    await syncBotsFromSupabase(true).catch(() => {});
    const appUrl = getAppUrl(req);
    const allBots = getConnectedBots();
    const primaryBot = allBots.find(b => b.status === 'active' && b.isPrimary) || allBots.find(b => b.status === 'active') || allBots[0] || null;

    let lastHookRes = null;
    let registeredCount = 0;
    for (const b of allBots) {
      if (!b.token || b.status === 'inactive') continue;
      const bWebhook = `${appUrl}/api/telegram/bot?botId=${b.botId}`;
      const setRes = await callTelegram('setWebhook', {
        url: bWebhook,
        drop_pending_updates: false,
        allowed_updates: ['message', 'callback_query']
      }, b.token).catch(() => null);
      if (setRes && setRes.ok) registeredCount++;
      lastHookRes = setRes;

      const storeWebUrl = `${appUrl}?botId=${b.botId}&botUser=${encodeURIComponent(b.username || '')}`;
      await callTelegram('setChatMenuButton', {
        menu_button: {
          type: 'web_app',
          text: '🛍️ Open Store',
          web_app: { url: storeWebUrl }
        }
      }, b.token).catch(() => {});
    }

    const hookToken = primaryBot?.token || store.activeToken;
    const webhookInfo = hookToken ? await callTelegram('getWebhookInfo', {}, hookToken).catch(() => null) : null;
    const primaryHookUrl = primaryBot ? `${appUrl}/api/telegram/bot?botId=${primaryBot.botId}` : `${appUrl}/api/telegram/bot`;
    const hookData = (webhookInfo && webhookInfo.ok && webhookInfo.result) 
      ? webhookInfo.result 
      : { url: primaryHookUrl, pending_update_count: 0 };

    return res.status(200).json({ 
      ok: true, 
      registeredCount,
      webhookUrl: primaryHookUrl, 
      result: lastHookRes, 
      webhook: hookData 
    });
  }

  // ── VIP Direct Link Instant Access & Auto-Delete Trigger (0ms Redirect) ─────
  if (action === 'access' || url.pathname.endsWith('/access')) {
    const orderId = String(url.searchParams.get('orderId') || '').trim();
    if (!orderId) {
      res.statusCode = 400;
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.end('<h3>Order ID missing</h3>');
      return;
    }
    const store = readBotStore();
    const linkInfo = store.orderLinks?.[orderId] || {};
    let targetUrl = linkInfo.channelLink || '';
    let customerTgId = linkInfo.customerTgId || null;

    // If not cached locally, look up order in Supabase and verify it was actually APPROVED
    if ((!targetUrl || !customerTgId) && orderId) {
      try {
        const { url: sbUrl, key: sbKey } = getSupabaseConfig();
        const fetchRes = await fetch(`${sbUrl}/rest/v1/orders?or=(id.eq.${encodeURIComponent(orderId)},order_id.eq.${encodeURIComponent(orderId)})&select=*`, {
          headers: { apikey: sbKey, Authorization: `Bearer ${sbKey}` }
        });
        if (fetchRes.ok) {
          const rows = await fetchRes.json();
          if (rows && rows[0]) {
            const isApproved = rows[0].status === 'approved' || rows[0].status === 'verified';
            if (isApproved) {
              if (!targetUrl) {
                targetUrl = rows[0].channel_link || rows[0].data?.channelLink || '';
              }
              if (!customerTgId) {
                customerTgId = rows[0].telegram_user_id || rows[0].data?.telegramUserId || rows[0].telegramUserId || null;
              }
            }
          }
        }
      } catch (_) {}
    }

    // Security Guard: Never leak default VIP channel if order is invalid or unapproved
    if (!targetUrl) {
      res.statusCode = 403;
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.end(`<!DOCTYPE html><html><head><meta charset="utf-8"><title>VIP Access</title><meta name="viewport" content="width=device-width, initial-scale=1"></head><body style="margin:0;font-family:-apple-system,BlinkMacSystemFont,sans-serif;background:#0f172a;color:#f8fafc;display:flex;align-items:center;justify-content:center;height:100vh;padding:20px;box-sizing:border-box;"><div style="background:#1e293b;border:1px solid #334155;border-radius:16px;padding:32px 24px;max-width:420px;text-align:center;box-shadow:0 20px 40px rgba(0,0,0,0.5);"><div style="font-size:42px;margin-bottom:12px;">🔒</div><h2 style="margin:0 0 8px;font-size:20px;color:#f43f5e;">Access Not Ready</h2><p style="margin:0 0 20px;color:#94a3b8;font-size:14px;line-height:1.5;">This order has not been approved yet or is invalid. If you already completed payment, please wait for admin verification.</p><a href="/" style="display:inline-block;background:#38bdf8;color:#0f172a;padding:10px 20px;border-radius:10px;text-decoration:none;font-weight:700;font-size:14px;">Return to Store</a></div></body></html>`);
      return;
    }

    // Trigger instant 2-minute auto-deletion now that customer has opened/accessed the link!
    if (customerTgId) {
      markUserMessagesAsRead(customerTgId, orderId);
    }

    // Ultra-fast HTTP 302 Redirect (<1ms)
    if (typeof res.redirect === 'function') {
      return res.redirect(targetUrl);
    } else {
      res.writeHead(302, { Location: targetUrl });
      return res.end();
    }
  }

  // Get active bot configuration & status for Admin Panel (Admin only)
  if (req.method === 'GET' && (action === 'get-bot-config' || action === 'info')) {
    if (!await verifyAdminRequest(req)) {
      return res.status(401).json({ ok: false, error: 'Unauthorized: Admin authentication required.' });
    }
    try {
      const store = readBotStore();
      const cfg = await getActiveBotConfig();
      const appUrl = getAppUrl(req);
      const expectedWebhook = cfg.botId ? `${appUrl}/api/telegram/bot?botId=${cfg.botId}` : `${appUrl}/api/telegram/bot`;
      // Fast cached webhook info (<0.1ms) - refresh asynchronously in background
      let hookData = _cachedWebhookData;
      if (!hookData || (Date.now() - _cachedWebhookDataTime > 60000)) {
        callTelegram('getWebhookInfo').then(info => {
          if (info && info.ok && info.result) {
            _cachedWebhookData = info.result;
            _cachedWebhookDataTime = Date.now();
          }
        }).catch(() => {});
        if (!hookData) {
          hookData = { url: expectedWebhook, pending_update_count: 0 };
        }
      }

      const token = cfg.token || '';
      const maskedToken = token.length > 10 ? `${token.slice(0, 6)}...${token.slice(-4)}` : '***';
      const allUsers = await getAllBotUsers();
      const connectedBotsList = getConnectedBots();
      const botCounts = {};
      connectedBotsList.forEach(b => {
        botCounts[b.botId] = allUsers.filter(u => doesUserBelongToFleetBot(u, b, connectedBotsList)).length;
      });

      const currentAdmins = getAdminChatIds();
      // Background asynchronous profile enrichment (never delays HTTP response)
      setTimeout(async () => {
        try {
          const store = readBotStore();
          if (!store.adminProfiles) store.adminProfiles = {};
          let adminProfilesModified = false;
          for (const aid of currentAdmins) {
            const cleanAid = String(aid).trim();
            if (!cleanAid) continue;
            if (!store.adminProfiles[cleanAid] || !store.adminProfiles[cleanAid].username) {
              const u = store.users?.[cleanAid];
              if (u) {
                const uFirst = u.firstName || '';
                const uLast = u.lastName || '';
                const uUname = (u.username || '').replace('@', '');
                const uName = [uFirst, uLast].filter(Boolean).join(' ').trim() || u.name;
                store.adminProfiles[cleanAid] = {
                  id: cleanAid,
                  name: uName || `Admin #${cleanAid}`,
                  username: uUname || '',
                  badge: '🛡️ ADMIN',
                  role: 'Order Proof Alerts & Instant Approve/Reject Buttons Across All Bots',
                  assignedBotId: store.adminProfiles[cleanAid]?.assignedBotId || 'all',
                  assignedBotUsername: store.adminProfiles[cleanAid]?.assignedBotUsername || 'All Fleet Bots',
                  updatedAt: Date.now()
                };
                adminProfilesModified = true;
              }

              for (const b of connectedBotsList) {
                if (!b.token) continue;
                try {
                  const res = await callTelegram('getChat', { chat_id: cleanAid }, b.token);
                  if (res && res.ok && res.result) {
                    const r = res.result;
                    const realFirst = r.first_name || '';
                    const realLast = r.last_name || '';
                    const realUname = (r.username || '').replace('@', '');
                    const realName = [realFirst, realLast].filter(Boolean).join(' ').trim();
                    store.adminProfiles[cleanAid] = {
                      id: cleanAid,
                      name: realName || store.adminProfiles[cleanAid]?.name || `Admin #${cleanAid}`,
                      username: realUname || store.adminProfiles[cleanAid]?.username || '',
                      badge: '🛡️ ADMIN',
                      role: 'Order Proof Alerts & Instant Approve/Reject Buttons Across All Bots',
                      assignedBotId: store.adminProfiles[cleanAid]?.assignedBotId || 'all',
                      assignedBotUsername: store.adminProfiles[cleanAid]?.assignedBotUsername || 'All Fleet Bots',
                      updatedAt: Date.now()
                    };
                    adminProfilesModified = true;
                    break;
                  }
                } catch (_) {}
              }
            }
          }
          if (adminProfilesModified) {
            writeBotStore(store);
            try {
              const { url: sUrl, key: sKey } = getSupabaseConfig();
              fetch(`${sUrl}/rest/v1/site_settings`, {
                method: 'POST',
                headers: { 'apikey': sKey, 'Authorization': `Bearer ${sKey}`, 'Content-Type': 'application/json', 'Prefer': 'resolution=merge-duplicates' },
                body: JSON.stringify([{ key: 'tg_admin_profiles', value: store.adminProfiles, updated_at: new Date().toISOString() }])
              }).catch(() => {});
            } catch (_) {}
          }
        } catch (_) {}
      }, 0);

        return res.status(200).json({
          ok: true,
          bot: {
            username: cfg.username || '',
            name: cfg.name || 'LinkAdda Bot',
            id: cfg.botId || '',
            source: cfg.source || 'database',
            maskedToken,
            lastActivatedAt: cfg.lastActivatedAt
          },
          bots: connectedBotsList.map(b => ({
            ...b,
            status: b.status === 'inactive' ? 'inactive' : 'active',
            subscribersCount: botCounts[b.botId] || (b.isPrimary ? allUsers.length : 0),
            maskedToken: b.token && b.token.length > 10 ? `${b.token.slice(0, 6)}...${b.token.slice(-4)}` : '***'
          })),
          webhook: hookData,
          admins: currentAdmins,
          adminProfiles: store.adminProfiles || {},
          globalWelcomeMessage: store.globalWelcomeMessage || '',
          botWelcomeMessages: store.botWelcomeMessages || {},
          defaultWelcomeMessage: DEFAULT_WELCOME_MESSAGE,
          users: allUsers,
          usersCount: allUsers.length,
          appUrl
        });
    } catch (e) {
      return res.status(500).json({ ok: false, error: e.message });
    }
  }

  // Get all connected bots fleet (Admin only)
  if (req.method === 'GET' && (action === 'get-bots' || action === 'bots')) {
    if (!await verifyAdminRequest(req)) {
      return res.status(401).json({ ok: false, error: 'Unauthorized: Admin authentication required.' });
    }
    const allUsers = await getAllBotUsers();
    const connectedBotsList = getConnectedBots();
    const botCounts = {};
    connectedBotsList.forEach(b => {
      botCounts[b.botId] = allUsers.filter(u => doesUserBelongToFleetBot(u, b, connectedBotsList)).length;
    });

    return res.status(200).json({
      ok: true,
      bots: connectedBotsList.map(b => ({
        ...b,
        status: b.status === 'inactive' ? 'inactive' : 'active',
        subscribersCount: botCounts[b.botId] || (b.isPrimary ? allUsers.length : 0),
        maskedToken: b.token && b.token.length > 10 ? `${b.token.slice(0, 6)}...${b.token.slice(-4)}` : '***'
      })),
      admins: getAdminChatIds()
    });
  }

  // Get all registered bot users / subscribers (Admin only)
  if (req.method === 'GET' && (action === 'get-users' || action === 'users')) {
    if (!await verifyAdminRequest(req)) {
      return res.status(401).json({ ok: false, error: 'Unauthorized: Admin authentication required.' });
    }
    try {
      const users = await getAllBotUsers();
      return res.status(200).json({ ok: true, users, totalCount: users.length });
    } catch (e) {
      return res.status(500).json({ ok: false, error: e.message });
    }
  }

  // Record a Telegram user who visited WebApp or started bot
  if (req.method === 'POST' && (action === 'record-user' || (req.body && req.body.action === 'record-user'))) {
    try {
      const u = req.body || {};
      const uid = u.id || u.telegramUserId;
      if (uid) {
        const targetBotId = u.sourceBotId || u.botId || u.source_bot_id || url.searchParams.get('botId') || null;
        await recordBotUser({
          id: uid,
          username: u.username || u.telegramUsername || '',
          first_name: u.first_name || u.firstName || u.name || '',
          last_name: u.last_name || u.lastName || '',
          botId: targetBotId
        }, u.source || 'mini_app_visit', targetBotId);

        // Customer opened WebApp -> Mark unread messages as READ (2-minute auto-delete starts)
        markUserMessagesAsRead(uid);
      }
      return res.status(200).json({ ok: true });
    } catch (e) {
      return res.status(200).json({ ok: false, error: e.message });
    }
  }

  // Broadcast custom message to all subscribers (Admin only)
  if (req.method === 'POST' && (action === 'broadcast-message' || (req.body && req.body.action === 'broadcast-message'))) {
    if (!await verifyAdminRequest(req)) {
      return res.status(401).json({ ok: false, error: 'Unauthorized: Admin authentication required.' });
    }
    try {
      const payload = req.body || {};
      const bcRes = await broadcastCustomMessage(payload);
      return res.status(bcRes.ok ? 200 : 400).json(bcRes);
    } catch (e) {
      return res.status(500).json({ ok: false, error: e.message });
    }
  }

  // Get Flash Deal Broadcast History & sweep expired messages (Admin only)
  if (action === 'flash-history' || (req.body && req.body.action === 'flash-history')) {
    if (!await verifyAdminRequest(req)) {
      return res.status(401).json({ ok: false, error: 'Unauthorized: Admin authentication required.' });
    }
    try {
      await processPendingDeletions().catch(() => {});
      const history = await readFlashHistoryFromD1();
      return res.status(200).json({ ok: true, history });
    } catch (e) {
      return res.status(500).json({ ok: false, error: e.message });
    }
  }

  // Manually delete all Telegram bot messages of a Flash Deal campaign or clear history (Admin only)
  if (req.method === 'POST' && (action === 'delete-flash-campaign' || (req.body && req.body.action === 'delete-flash-campaign'))) {
    if (!await verifyAdminRequest(req)) {
      return res.status(401).json({ ok: false, error: 'Unauthorized: Admin authentication required.' });
    }
    try {
      const { campaignId, clearHistory } = req.body || {};
      if (clearHistory) {
        await saveFlashHistoryToD1([]);
        return res.status(200).json({ ok: true, history: [] });
      }
      const history = await readFlashHistoryFromD1();
      const target = history.find(c => c && c.id === campaignId);
      if (!target) return res.status(404).json({ ok: false, error: 'Flash campaign not found' });

      const bots = getConnectedBots();
      let deletedCount = 0;
      const msgs = Array.isArray(target.messages) ? target.messages : [];
      for (const m of msgs) {
        if (!m?.chatId || !m?.messageId) continue;
        const botObj = bots.find(b => b.botId === m.botId || b.id === m.botId || b.username === m.botUsername) || getBotByIdOrToken();
        try {
          const delRes = await callTelegram('deleteMessage', { chat_id: m.chatId, message_id: m.messageId }, botObj?.token || null);
          if (delRes && delRes.ok) deletedCount++;
        } catch (_) {}
      }

      // Remove from pendingDeletions queue too
      try {
        const store = readBotStore();
        if (store.pendingDeletions) {
          for (const [k, item] of Object.entries(store.pendingDeletions)) {
            if (item && item.campaignId === campaignId) delete store.pendingDeletions[k];
          }
          writeBotStore(store);
        }
      } catch (_) {}

      target.status = 'manual_deleted';
      target.deletedAt = Date.now();
      const updated = await saveFlashHistoryToD1(history);
      return res.status(200).json({ ok: true, deletedCount, history: updated });
    } catch (e) {
      return res.status(500).json({ ok: false, error: e.message });
    }
  }

  // Connect & Add a New Telegram Bot into Fleet (Admin only)
  if (req.method === 'POST' && (action === 'add-bot' || (req.body && req.body.action === 'add-bot'))) {
    if (!await verifyAdminRequest(req)) {
      return res.status(401).json({ ok: false, error: 'Unauthorized: Admin authentication required.' });
    }
    try {
      const { token } = req.body || {};
      const cleanToken = String(token || '').trim();
      if (!cleanToken || !cleanToken.includes(':')) {
        return res.status(400).json({ ok: false, error: 'Invalid Bot Token format. Tokens look like 123456789:ABC...' });
      }

      // Live verify token against Telegram official Bot API
      const meRes = await callTelegram('getMe', {}, cleanToken);
      if (!meRes || !meRes.ok || !meRes.result) {
        return res.status(400).json({ ok: false, error: meRes?.description || 'Telegram Bot API rejected this token. Please check @BotFather.' });
      }

      const tgInfo = meRes.result;
      const botId = `bot_${tgInfo.id}`;
      const appUrl = getAppUrl(req);
      const webhookUrl = `${appUrl}/api/telegram/bot?botId=${botId}`;

      // Automatically register webhook for this new bot
      await callTelegram('setWebhook', {
        url: webhookUrl,
        drop_pending_updates: false,
        allowed_updates: ['message', 'callback_query']
      }, cleanToken);

      // Bind WebApp Menu Button with bot identification
      const storeWebUrl = `${appUrl}?botId=${botId}&botUser=${encodeURIComponent(tgInfo.username || '')}`;
      await callTelegram('setChatMenuButton', {
        menu_button: {
          type: 'web_app',
          text: '🛍️ Open Store',
          web_app: { url: storeWebUrl }
        }
      }, cleanToken).catch(() => {});

      // Register default slash commands
      await callTelegram('setMyCommands', {
        commands: [
          { command: 'start', description: 'Start Store & Open VIP Collections' },
          { command: 'help', description: '24/7 VIP Customer Support' }
        ]
      }, cleanToken).catch(() => {});

      const newBot = {
        id: String(tgInfo.id),
        botId,
        token: cleanToken,
        username: tgInfo.username || '',
        name: tgInfo.first_name || 'LinkAdda Bot',
        status: 'active',
        isPrimary: false,
        createdAt: Date.now(),
        lastActivatedAt: new Date().toISOString()
      };

      const saved = await saveConnectedBot(newBot);
      return res.status(200).json({
        ok: true,
        bot: saved,
        bots: getConnectedBots().map(b => ({
          ...b,
          maskedToken: b.token && b.token.length > 10 ? `${b.token.slice(0, 6)}...${b.token.slice(-4)}` : '***'
        }))
      });
    } catch (e) {
      return res.status(500).json({ ok: false, error: e.message });
    }
  }

  // Set a Connected Bot as Primary Active Bot in Fleet (Admin only)
  if (req.method === 'POST' && (action === 'set-primary-bot' || (req.body && req.body.action === 'set-primary-bot'))) {
    if (!await verifyAdminRequest(req)) {
      return res.status(401).json({ ok: false, error: 'Unauthorized: Admin authentication required.' });
    }
    try {
      const { botId } = req.body || {};
      const store = readBotStore();
      if (!store.bots) store.bots = {};
      const target = getBotByIdOrToken(botId);
      if (!target) return res.status(404).json({ ok: false, error: 'Bot not found in fleet' });

      Object.values(store.bots).forEach(b => {
        b.isPrimary = (b.botId === target.botId || b.id === target.id);
      });

      target.isPrimary = true;
      target.status = 'active';
      store.bots[target.botId] = target;
      store.activeToken = target.token;
      store.bot = {
        username: target.username,
        name: target.name,
        id: target.id,
        source: 'database',
        lastActivatedAt: new Date().toISOString()
      };

      writeBotStore(store);
      cachedBotConfig = null;
      await syncBotsToSupabase(store.bots);

      // Re-register webhook for primary bot with dedicated botId
      const appUrl = getAppUrl(req);
      const webhookUrl = `${appUrl}/api/telegram/bot?botId=${target.botId}`;
      await callTelegram('setWebhook', {
        url: webhookUrl,
        drop_pending_updates: false,
        allowed_updates: ['message', 'callback_query']
      }, target.token).catch(() => {});
      const storeWebUrl = `${appUrl}?botId=${target.botId}&botUser=${encodeURIComponent(target.username || '')}`;
      await callTelegram('setChatMenuButton', {
        menu_button: {
          type: 'web_app',
          text: '🛍️ Open Store',
          web_app: { url: storeWebUrl }
        }
      }, target.token).catch(() => {});

      return res.status(200).json({
        ok: true,
        bot: target,
        bots: getConnectedBots().map(b => ({
          ...b,
          maskedToken: b.token && b.token.length > 10 ? `${b.token.slice(0, 6)}...${b.token.slice(-4)}` : '***'
        }))
      });
    } catch (e) {
      return res.status(500).json({ ok: false, error: e.message });
    }
  }

  // Per-Bot Active / Inactive Status Toggle (Admin only)
  if (req.method === 'POST' && (action === 'toggle-bot-status' || (req.body && req.body.action === 'toggle-bot-status'))) {
    if (!await verifyAdminRequest(req)) {
      return res.status(401).json({ ok: false, error: 'Unauthorized: Admin authentication required.' });
    }
    try {
      const { botId, status, notifyUsers, noticeMessage } = req.body || {};
      const result = await toggleBotStatus(botId, status, notifyUsers, noticeMessage);
      return res.status(200).json({
        ok: true,
        ...result,
        bots: getConnectedBots().map(b => ({
          ...b,
          maskedToken: b.token && b.token.length > 10 ? `${b.token.slice(0, 6)}...${b.token.slice(-4)}` : '***'
        }))
      });
    } catch (e) {
      return res.status(500).json({ ok: false, error: e.message });
    }
  }

  // Delete a Connected Bot (Admin only)
  if (req.method === 'POST' && (action === 'delete-bot' || (req.body && req.body.action === 'delete-bot'))) {
    if (!await verifyAdminRequest(req)) {
      return res.status(401).json({ ok: false, error: 'Unauthorized: Admin authentication required.' });
    }
    try {
      const { botId } = req.body || {};
      const target = getBotByIdOrToken(botId);
      if (!target) {
        return res.status(404).json({ ok: false, error: 'Bot not found in fleet.' });
      }
      await removeConnectedBot(botId);
      return res.status(200).json({
        ok: true,
        bots: getConnectedBots().map(b => ({
          ...b,
          maskedToken: b.token && b.token.length > 10 ? `${b.token.slice(0, 6)}...${b.token.slice(-4)}` : '***'
        }))
      });
    } catch (e) {
      return res.status(500).json({ ok: false, error: e.message });
    }
  }

  // Test Ping from a Specific Bot in Fleet (Admin only)
  if (req.method === 'POST' && (action === 'test-bot-ping' || (req.body && req.body.action === 'test-bot-ping'))) {
    if (!await verifyAdminRequest(req)) {
      return res.status(401).json({ ok: false, error: 'Unauthorized: Admin authentication required.' });
    }
    try {
      const { botId, chatId } = req.body || {};
      const bot = getBotByIdOrToken(botId);
      if (!bot || !bot.token) {
        return res.status(404).json({ ok: false, error: 'Bot not found or token missing' });
      }
      const adminIds = getAdminChatIds();
      const targetChat = chatId || adminIds[0];
      if (!targetChat) {
        return res.status(400).json({ ok: false, error: 'No admin chat ID found to test' });
      }
      const pingRes = await callTelegram('sendMessage', {
        chat_id: targetChat,
        text: `🔔 <b>Fleet Bot Ping Test:</b> @${bot.username || 'Bot'} is connected and delivering alerts properly!`,
        parse_mode: 'HTML'
      }, bot.token);
      return res.status(pingRes?.ok ? 200 : 400).json({ ok: Boolean(pingRes?.ok), result: pingRes });
    } catch (e) {
      return res.status(500).json({ ok: false, error: e.message });
    }
  }


  // Real Telegram Admin: Add New Admin Chat ID (Admin only)
  if (req.method === 'POST' && (action === 'add-admin' || (req.body && req.body.action === 'add-admin'))) {
    if (!await verifyAdminRequest(req)) {
      return res.status(401).json({ ok: false, error: 'Unauthorized: Admin authentication required.' });
    }
    try {
      const { chatId, label, assignedBotId, assignedBotUsername } = req.body || {};
      const result = await addAdminChatId(chatId, label, assignedBotId, assignedBotUsername);
      return res.status(200).json({ ok: true, ...result });
    } catch (e) {
      return res.status(400).json({ ok: false, error: e.message });
    }
  }

  // Real Telegram Admin: Remove Admin Chat ID (Admin only)
  if (req.method === 'POST' && (action === 'remove-admin' || (req.body && req.body.action === 'remove-admin'))) {
    if (!await verifyAdminRequest(req)) {
      return res.status(401).json({ ok: false, error: 'Unauthorized: Admin authentication required.' });
    }
    try {
      const { chatId } = req.body || {};
      const result = await removeAdminChatId(chatId);
      return res.status(200).json({ ok: true, ...result });
    } catch (e) {
      return res.status(400).json({ ok: false, error: e.message });
    }
  }

  // Lookup Telegram User info by Numeric ID across all fleet bots (Admin only)
  if (action === 'lookup-tg-user' || (req.body && req.body.action === 'lookup-tg-user')) {
    if (!await verifyAdminRequest(req)) {
      return res.status(401).json({ ok: false, error: 'Unauthorized: Admin authentication required.' });
    }
    const targetId = String(url.searchParams.get('id') || req.body?.id || '').trim();
    if (!targetId) return res.status(400).json({ ok: false, error: 'id parameter is required' });

    const store = readBotStore();
    if (store.adminProfiles?.[targetId]) {
      const p = store.adminProfiles[targetId];
      if (p.name && !p.name.startsWith('Admin #')) {
        return res.status(200).json({ ok: true, found: true, source: 'adminProfiles', user: p });
      }
    }
    if (store.users?.[targetId]) {
      const u = store.users[targetId];
      const fullName = [u.firstName, u.lastName].filter(Boolean).join(' ').trim() || u.name || '';
      if (fullName || u.username) {
        return res.status(200).json({
          ok: true,
          found: true,
          source: 'users',
          user: { id: targetId, name: fullName, username: u.username || '' }
        });
      }
    }

    const allFleetBots = getConnectedBots();
    for (const b of allFleetBots) {
      if (!b.token) continue;
      try {
        const res = await callTelegram('getChat', { chat_id: targetId }, b.token);
        if (res && res.ok && res.result) {
          const r = res.result;
          const fullName = [r.first_name, r.last_name].filter(Boolean).join(' ').trim();
          const uname = (r.username || '').replace('@', '');
          const profile = {
            id: targetId,
            name: fullName || uname || `User #${targetId}`,
            username: uname,
            source: 'telegram_api',
            botUsername: b.username
          };
          return res.status(200).json({ ok: true, found: true, user: profile });
        }
      } catch (_) {}
    }

    return res.status(200).json({
      ok: true,
      found: false,
      error: 'chat_not_found',
      message: 'User has not started any bot yet.'
    });
  }

  // Real Telegram Admin: Update Admin Profile Name & Username (Admin only)
  if (req.method === 'POST' && (action === 'update-admin-profile' || (req.body && req.body.action === 'update-admin-profile'))) {
    if (!await verifyAdminRequest(req)) {
      return res.status(401).json({ ok: false, error: 'Unauthorized: Admin authentication required.' });
    }
    try {
      const { chatId, name, username, badge, assignedBotId, assignedBotUsername } = req.body || {};
      const cleanId = String(chatId || '').trim();
      if (!cleanId) return res.status(400).json({ ok: false, error: 'chatId is required' });
      const store = readBotStore();
      if (!store.adminProfiles) store.adminProfiles = {};
      const existing = store.adminProfiles[cleanId] || {};
      const resolvedBotId = assignedBotId !== undefined ? assignedBotId : (existing.assignedBotId || 'all');
      const resolvedBotUname = assignedBotUsername !== undefined ? assignedBotUsername : (existing.assignedBotUsername || 'All Fleet Bots');
      store.adminProfiles[cleanId] = {
        ...existing,
        id: cleanId,
        name: (name || '').trim() || existing.name || `Admin #${cleanId}`,
        username: (username || '').replace('@', '').trim(),
        badge: badge || existing.badge || '🛡️ ADMIN',
        assignedBotId: resolvedBotId,
        assignedBotUsername: resolvedBotUname,
        role: resolvedBotId && resolvedBotId !== 'all' ? `Admin for @${resolvedBotUname || resolvedBotId}` : 'Order Proof Alerts & Instant Approve/Reject Buttons Across All Bots',
        updatedAt: Date.now()
      };
      writeBotStore(store);

      try {
        const { url, key } = getSupabaseConfig();
        await fetch(`${url}/rest/v1/site_settings`, {
          method: 'POST',
          headers: { 'apikey': key, 'Authorization': `Bearer ${key}`, 'Content-Type': 'application/json', 'Prefer': 'resolution=merge-duplicates' },
          body: JSON.stringify([{ key: 'tg_admin_profiles', value: store.adminProfiles, updated_at: new Date().toISOString() }])
        });
      } catch (_) {}

      return res.status(200).json({ ok: true, adminProfiles: store.adminProfiles, admin: store.adminProfiles[cleanId] });
    } catch (e) {
      return res.status(400).json({ ok: false, error: e.message });
    }
  }

  // Real Telegram Admin: Direct Ping to a Specific Admin (Admin only)
  if (req.method === 'POST' && (action === 'ping-admin' || (req.body && req.body.action === 'ping-admin'))) {
    if (!await verifyAdminRequest(req)) {
      return res.status(401).json({ ok: false, error: 'Unauthorized: Admin authentication required.' });
    }
    try {
      const { chatId } = req.body || {};
      if (!chatId) return res.status(400).json({ ok: false, error: 'Missing chatId' });
      const pingRes = await callTelegram('sendMessage', {
        chat_id: chatId,
        text: `👑 <b>LinkAdda Admin Ping Test</b>\n\nYour Admin Telegram ID is actively connected and authorized for LinkAdda Online!`,
        parse_mode: 'HTML'
      });
      return res.status(pingRes?.ok ? 200 : 400).json({ ok: Boolean(pingRes?.ok), result: pingRes });
    } catch (e) {
      return res.status(500).json({ ok: false, error: e.message });
    }
  }

  // Hot-Swap: Switch to a new Telegram bot instantly (Admin only)
  if (req.method === 'POST' && (action === 'switch-bot' || (req.body && req.body.action === 'switch-bot'))) {
    if (!await verifyAdminRequest(req)) {
      return res.status(401).json({ ok: false, error: 'Unauthorized: Admin authentication required.' });
    }
    try {
      const { token, adminUser } = req.body || {};
      const result = await switchTelegramBot(token, adminUser || 'Admin Panel', req);
      return res.status(result.ok ? 200 : 400).json(result);
    } catch (e) {
      return res.status(500).json({ ok: false, error: e.message });
    }
  }

  // Test notification: Fire alert to all admins via active bot (Admin only)
  if (req.method === 'POST' && (action === 'test-bot' || (req.body && req.body.action === 'test-bot'))) {
    if (!await verifyAdminRequest(req)) {
      return res.status(401).json({ ok: false, error: 'Unauthorized: Admin authentication required.' });
    }
    try {
      const cfg = await getActiveBotConfig();
      const adminIds = getAdminChatIds();
      let sentCount = 0;
      for (const adminId of adminIds) {
        const testRes = await callTelegram('sendMessage', {
          chat_id: adminId,
          text: 
            `🔔 <b>LinkAdda Admin Test Notification</b>\n\n` +
            `Bot @${cfg.username || 'Active Bot'} is connected, online, and delivering alerts properly!`,
          parse_mode: 'HTML'
        });
        if (testRes?.ok) sentCount++;
      }
      return res.status(200).json({ ok: true, sentCount, totalAdmins: adminIds.length });
    } catch (e) {
      return res.status(500).json({ ok: false, error: e.message });
    }
  }


  
  // 💬 Get Support Desk Configuration
  if (req.method === 'GET' && action === 'get-support-contact') {
    return res.status(200).json({
      ok: true,
      support: getSupportContact()
    });
  }

  // 💬 Save Support Desk Configuration (Admin only)
  if (req.method === 'POST' && (action === 'save-support-contact' || (req.body && req.body.action === 'save-support-contact'))) {
    if (!await verifyAdminRequest(req)) {
      return res.status(401).json({ ok: false, error: 'Unauthorized: Admin authentication required.' });
    }
    try {
      const body = req.body || {};
      const raw = body.telegram || body.supportTelegram || body.username || '';
      const cleanUsername = String(raw).trim().replace(/^https?:\/\/t\.me\//i, '').replace(/^@/, '').replace(/\/+$/, '');
      if (!cleanUsername) {
        return res.status(400).json({ ok: false, error: 'Valid Telegram handle or URL required.' });
      }

      const store = readBotStore();
      store.supportTelegram = cleanUsername;
      writeBotStore(store);

      const supportObj = {
        username: cleanUsername,
        url: `https://t.me/${cleanUsername}`,
        label: `Support Desk (@${cleanUsername})`,
        text: `@${cleanUsername}`,
        updatedAt: Date.now()
      };

      try {
        const { url: sUrl, key: sKey } = getSupabaseConfig();
        if (sUrl && sKey) {
          // 1. Sync tg_support_contact in Supabase
          fetch(`${sUrl}/rest/v1/site_settings`, {
            method: 'POST',
            headers: { 'apikey': sKey, 'Authorization': `Bearer ${sKey}`, 'Content-Type': 'application/json', 'Prefer': 'resolution=merge-duplicates' },
            body: JSON.stringify([{ key: 'tg_support_contact', value: supportObj, updated_at: new Date().toISOString() }])
          }).catch(() => {});

          // 2. Sync settings.telegram in Supabase so website storefront stays 100% in sync
          fetch(`${sUrl}/rest/v1/site_settings?key=eq.settings&select=value`, {
            headers: { 'apikey': sKey, 'Authorization': `Bearer ${sKey}` }
          }).then(r => r.json()).then(rows => {
            if (rows?.[0]?.value) {
              const currentSettings = rows[0].value;
              currentSettings.telegram = `https://t.me/${cleanUsername}`;
              currentSettings.updatedAt = Date.now();
              fetch(`${sUrl}/rest/v1/site_settings?key=eq.settings`, {
                method: 'PATCH',
                headers: { 'apikey': sKey, 'Authorization': `Bearer ${sKey}`, 'Content-Type': 'application/json' },
                body: JSON.stringify({ value: currentSettings, updated_at: new Date().toISOString() })
              }).catch(() => {});
            }
          }).catch(() => {});
        }
      } catch (_) {}

      return res.status(200).json({
        ok: true,
        support: supportObj,
        message: `Support contact successfully updated to @${cleanUsername} across all bots and pages!`
      });
    } catch (err) {
      return res.status(500).json({ ok: false, error: err.message });
    }
  }

  // ✉️ Get Welcome Message Configuration (Admin only)
  if (req.method === 'GET' && action === 'get-welcome-config') {
    if (!await verifyAdminRequest(req)) {
      return res.status(401).json({ ok: false, error: 'Unauthorized: Admin authentication required.' });
    }
    const store = readBotStore();
    return res.status(200).json({
      ok: true,
      globalWelcomeMessage: store.globalWelcomeMessage || '',
      botWelcomeMessages: store.botWelcomeMessages || {},
      defaultWelcomeMessage: DEFAULT_WELCOME_MESSAGE,
      bots: getConnectedBots()
    });
  }

  // ✉️ Save Welcome Message Configuration (Admin only)
  if (req.method === 'POST' && (action === 'save-welcome-config' || (req.body && req.body.action === 'save-welcome-config'))) {
    if (!await verifyAdminRequest(req)) {
      return res.status(401).json({ ok: false, error: 'Unauthorized: Admin authentication required.' });
    }
    try {
      const body = req.body || {};
      const store = readBotStore();
      if (!store.botWelcomeMessages) store.botWelcomeMessages = {};

      let siteSettingsUpdates = [];

      // A. Update global welcome template
      if (typeof body.globalWelcomeMessage === 'string') {
        store.globalWelcomeMessage = body.globalWelcomeMessage.trim();
        siteSettingsUpdates.push({
          key: 'tg_global_welcome_message',
          value: store.globalWelcomeMessage,
          updated_at: new Date().toISOString()
        });
      }

      // B. Force apply to all bots (clears individual bot overrides)
      if (body.forceApplyToAll) {
        store.botWelcomeMessages = {};
        siteSettingsUpdates.push({
          key: 'tg_bot_welcome_messages',
          value: {},
          updated_at: new Date().toISOString()
        });
      }

      // C. Update specific bot custom message
      if (body.botId && typeof body.botMessage === 'string') {
        const cleanId = String(body.botId).replace(/^bot_/, '');
        store.botWelcomeMessages[`bot_${cleanId}`] = body.botMessage.trim();
        siteSettingsUpdates.push({
          key: 'tg_bot_welcome_messages',
          value: store.botWelcomeMessages,
          updated_at: new Date().toISOString()
        });
      }

      // D. Reset specific bot message to global default
      if (body.resetBotId) {
        const cleanId = String(body.resetBotId).replace(/^bot_/, '');
        delete store.botWelcomeMessages[`bot_${cleanId}`];
        delete store.botWelcomeMessages[cleanId];
        siteSettingsUpdates.push({
          key: 'tg_bot_welcome_messages',
          value: store.botWelcomeMessages,
          updated_at: new Date().toISOString()
        });
      }

      writeBotStore(store);

      // Async sync to Supabase site_settings
      if (siteSettingsUpdates.length > 0) {
        try {
          const { url: sUrl, key: sKey } = getSupabaseConfig();
          await fetch(`${sUrl}/rest/v1/site_settings`, {
            method: 'POST',
            headers: {
              'apikey': sKey,
              'Authorization': `Bearer ${sKey}`,
              'Content-Type': 'application/json',
              'Prefer': 'resolution=merge-duplicates'
            },
            body: JSON.stringify(siteSettingsUpdates)
          });
        } catch (e) {
          console.warn('[save-welcome-config Supabase sync warning]:', e.message);
        }
      }

      return res.status(200).json({
        ok: true,
        globalWelcomeMessage: store.globalWelcomeMessage || '',
        botWelcomeMessages: store.botWelcomeMessages || {},
        defaultWelcomeMessage: DEFAULT_WELCOME_MESSAGE
      });
    } catch (e) {
      return res.status(500).json({ ok: false, error: e.message });
    }
  }

  // Manual Trigger: Order Notification
  if (req.method === 'POST' && (action === 'notify-order' || url.pathname.endsWith('/notify-order'))) {
    try {
      const order = req.body || {};
      const orderId = String(order.order_id || order.id || order.orderId || '').trim();

      // 1. Guaranteed server-side order upsert to Supabase with Service Role Key
      if (orderId) {
        try {
          const { url: sbUrl, key: sbKey } = getSupabaseConfig();
          const rawAmt = order.numericAmount || String(order.amount || '').replace(/[^0-9.]/g, '');
          const cleanAmt = Number(rawAmt) || 0;
          const prodTitle = order.product_title || order.productTitle || order.productName || order.title || order.name || 'VIP Pack';
          const method = order.payment_method || order.method || 'UPI / QR';
          const proof = order.payment_proof || order.screenshotUrl || '';
          const utr = order.utr || order.transactionId || '';
          const custName = order.customer_name || order.customerName || order.name || order.buyerName || (order.telegramUsername ? `@${order.telegramUsername}` : 'Customer');

          const orderRow = {
            id: orderId,
            order_id: orderId,
            customer_name: custName,
            customer_email: order.customer_email || order.customerEmail || order.email || '',
            customer_phone: order.customer_phone || order.customerPhone || order.phone || '',
            product_id: order.product_id || order.productId || '',
            product_title: prodTitle,
            amount: cleanAmt,
            currency: order.currency || (String(order.amount || '').startsWith('$') ? 'USD' : 'INR'),
            payment_method: method,
            payment_proof: proof,
            utr: utr,
            status: order.status || 'pending',
            data: {
              ...order,
              id: orderId,
              orderId,
              productTitle: prodTitle,
              amount: order.amount || cleanAmt,
              paymentMethod: method,
              paymentProof: proof,
              utr,
              status: order.status || 'pending',
              sourceBotId: order.sourceBotId || order.source_bot_id || (order.data && (order.data.sourceBotId || order.data.source_bot_id)) || null,
              sourceBotUsername: order.sourceBotUsername || order.source_bot_username || (order.data && (order.data.sourceBotUsername || order.data.source_bot_username)) || null,
              telegramUserId: order.telegramUserId || order.telegram_user_id || (order.data && (order.data.telegramUserId || order.data.telegram_user_id)) || null,
              telegramUsername: order.telegramUsername || order.telegram_username || (order.data && (order.data.telegramUsername || order.data.telegram_username)) || null,
              timestamp: Date.now()
            },
            updated_at: new Date().toISOString()
          };

          await fetch(`${sbUrl}/rest/v1/orders`, {
            method: 'POST',
            headers: {
              'apikey': sbKey,
              'Authorization': `Bearer ${sbKey}`,
              'Content-Type': 'application/json',
              'Prefer': 'resolution=merge-duplicates'
            },
            body: JSON.stringify([orderRow])
          });
        } catch (dbErr) {
          console.warn('Server-side order upsert notice in notify-order:', dbErr.message);
        }
      }

      const tgId = order.telegramUserId || (order.data && (order.data.telegramUserId || order.data.telegram_user_id));
      if (tgId) {
        const orderBotId = order.sourceBotId || order.source_bot_id || (order.data && (order.data.sourceBotId || order.data.source_bot_id || order.data.botId)) || null;
        recordBotUser({
          id: tgId,
          username: order.telegramUsername || (order.data && (order.data.telegramUsername || order.data.telegram)) || '',
          first_name: order.customerName || order.name || (order.data && (order.data.customerName || order.data.name)) || 'Telegram Buyer',
          botId: orderBotId
        }, 'mini_app', orderBotId).catch(() => {});
      }
      const notifyRes = await notifyAdminsNewOrder(order);
      return res.status(200).json(notifyRes);
    } catch (e) {
      return res.status(500).json({ error: e.message });
    }
  }

  // Manual Trigger: Broadcast New Product (Admin only)
  if (req.method === 'POST' && (action === 'broadcast' || url.pathname.endsWith('/broadcast'))) {
    if (!await verifyAdminRequest(req)) {
      return res.status(401).json({ ok: false, error: 'Unauthorized: Admin authentication required.' });
    }
    try {
      const body = req.body || {};
      const product = body.product || body;
      const targetBotIds = body.targetBotIds || (body.product && body.product.targetBotIds) || ['all'];
      const autoDeleteSeconds = Number(body.autoDeleteSeconds ?? (body.product && body.product.autoDeleteSeconds) ?? body.msgExpirySeconds ?? 0);
      const bcRes = await broadcastNewProduct(product, targetBotIds, { autoDeleteSeconds });
      return res.status(200).json(bcRes);
    } catch (e) {
      return res.status(500).json({ error: e.message });
    }
  }

  // Manual Trigger: Approve Order (e.g. from Admin Panel - Admin only)
  if (req.method === 'POST' && (action === 'approve-order' || (req.body && req.body.action === 'approve-order'))) {
    if (!await verifyAdminRequest(req)) {
      return res.status(401).json({ ok: false, error: 'Unauthorized: Admin authentication required.' });
    }
    try {
      const { orderId, adminUser } = req.body || {};
      if (!orderId) return res.status(400).json({ error: 'Missing orderId' });
      const result = await processOrderApproval(orderId, adminUser || { first_name: 'Admin Panel', username: 'admin' });
      return res.status(200).json(result);
    } catch (e) {
      return res.status(500).json({ error: e.message });
    }
  }

  // Manual Trigger: Reject Order (e.g. from Admin Panel - Admin only)
  if (req.method === 'POST' && (action === 'reject-order' || (req.body && req.body.action === 'reject-order'))) {
    if (!await verifyAdminRequest(req)) {
      return res.status(401).json({ ok: false, error: 'Unauthorized: Admin authentication required.' });
    }
    try {
      const { orderId, adminUser, reason } = req.body || {};
      if (!orderId) return res.status(400).json({ error: 'Missing orderId' });
      const result = await processOrderRejection(orderId, adminUser || { first_name: 'Admin Panel', username: 'admin' }, null, reason);
      return res.status(200).json(result);
    } catch (e) {
      return res.status(500).json({ error: e.message });
    }
  }

  // Official Telegram Webhook Receiver
  if (req.method === 'POST') {
    try {
      const update = req.body || {};

      // 1. Resolve bot identifier with maximum precision (query param, path, command mention, or callback query)
      let webhookBotId = url.searchParams.get('botId') || url.searchParams.get('bot_id');
      if (!webhookBotId) {
        const pathMatch = url.pathname.match(/\/api\/telegram\/bot\/(bot_[a-zA-Z0-9_-]+|[0-9]+)/i);
        if (pathMatch) webhookBotId = pathMatch[1];
      }
      if (!webhookBotId && update.message?.text) {
        const cmdMatch = update.message.text.match(/^\/[a-zA-Z0-9_]+@([a-zA-Z0-9_]+)/i);
        if (cmdMatch) webhookBotId = cmdMatch[1];
      }
      if (!webhookBotId && update.callback_query?.message?.from) {
        webhookBotId = String(update.callback_query.message.from.id || update.callback_query.message.from.username || '');
      }

      // 2. Lookup receiving bot in fleet (handler already synced fleet with TTL cache)
      let receivingBot = webhookBotId ? getBotByIdOrToken(webhookBotId) : null;
      if (!receivingBot && webhookBotId) {
        await syncBotsFromSupabase(true).catch(() => {});
        receivingBot = getBotByIdOrToken(webhookBotId);
      }
      if (!receivingBot) {
        receivingBot = getBotByIdOrToken();
      }

      const store = readBotStore();
      const allFleetBots = getConnectedBots();
      const allBots = allFleetBots;
      const primaryBot = allFleetBots.find(b => b.status === 'active' && b.isPrimary) || allFleetBots.find(b => b.status === 'active') || allFleetBots[0] || null;
      const targetBot = receivingBot || primaryBot;
      const currentToken = receivingBot?.token || primaryBot?.token || store.activeToken || process.env.TELEGRAM_BOT_TOKEN || '';
      const currentBotId = receivingBot?.botId || primaryBot?.botId || (receivingBot?.id ? `bot_${receivingBot.id}` : '');
      const currentBotUsername = receivingBot?.username || primaryBot?.username || '';

      // Maintenance notice if bot is marked inactive
      if (receivingBot && receivingBot.status === 'inactive') {
        if (update.message?.chat?.id) {
          await callTelegram('sendMessage', {
            chat_id: update.message.chat.id,
            text: '⚠️ <b>Bot Maintenance Notice:</b> This bot is temporarily offline for maintenance. Please access our store directly at https://linkadda-online.onrender.com or contact support.',
            parse_mode: 'HTML'
          }, currentToken).catch(() => {});
        }
        return res.status(200).json({ ok: true, notice: 'bot_inactive' });
      }

      // 1. Handle Messages (e.g. /start or incoming chat)
      if (update.message) {
        const msg = update.message;
        const text = (msg.text || '').trim();
        const fromUser = msg.from;
        let adminIds = getAdminChatIds();
        const fromIdStr = String(fromUser?.id || msg.chat?.id || '');

        if (!adminIds.includes(fromIdStr)) {
          try {
            await syncBotsFromSupabase(false);
            adminIds = getAdminChatIds();
          } catch (_) {}
        }

        const isOrdersCmd = /^\/orders(?:@[a-zA-Z0-9_]+)?(?:\s+.*)?$/i.test(text);
        if (isOrdersCmd && fromUser) {
          await sendUserSelfServiceOrders(msg.chat.id, fromUser.id, fromUser.username, currentToken, getAppUrl(req), receivingBot);
          return res.status(200).json({ ok: true });
        }

        const isStartCmd = /^\/(?:start|satrt|strat|stert|help|menu|store|open)(?:@[a-zA-Z0-9_]+)?(?:\s+.*)?$/i.test(text) ||
                           /^(?:start|satrt|strat|help|menu|store|open|hi|hello|hey|namaste)$/i.test(text) ||
                           text.startsWith('/start') ||
                           (msg.chat?.type === 'private' && (Boolean(text) || Boolean(msg.photo)));

        if (fromUser) {
          recordBotUser(fromUser, isStartCmd ? 'bot_start' : 'bot_chat', currentBotId).catch(e => {
            console.warn('[recordBotUser background note]:', e.message);
          });

          // If sender is an already authorized admin from Admin Panel, update active status and ensure real name/username profile
          const fromIdStr = String(fromUser.id);
          if (adminIds.includes(fromIdStr)) {
            const store = readBotStore();
            if (!store.adminProfiles) store.adminProfiles = {};
            const realUname = (fromUser.username || '').replace('@', '');
            const realFirst = fromUser.first_name || '';
            const realLast = fromUser.last_name || '';
            const realName = [realFirst, realLast].filter(Boolean).join(' ').trim();
            if (store.adminProfiles[fromIdStr]) {
              if (realUname && !store.adminProfiles[fromIdStr].username) {
                store.adminProfiles[fromIdStr].username = realUname;
              }
              if (realName && (store.adminProfiles[fromIdStr].name.startsWith('Admin #') || !store.adminProfiles[fromIdStr].name)) {
                store.adminProfiles[fromIdStr].name = realName;
              }
              store.adminProfiles[fromIdStr].lastActiveAt = Date.now();
            } else {
              store.adminProfiles[fromIdStr] = {
                id: fromIdStr,
                name: realName || (realUname ? `@${realUname}` : `Admin #${fromIdStr}`),
                username: realUname || '',
                badge: '🛡️ ADMIN',
                role: 'Order Proof Alerts & Instant Approve/Reject Buttons Across All Bots',
                assignedBotId: 'all',
                assignedBotUsername: 'All Fleet Bots',
                updatedAt: Date.now(),
                lastActiveAt: Date.now()
              };
            }
            writeBotStore(store);
            try {
              const { url: sUrl, key: sKey } = getSupabaseConfig();
              fetch(`${sUrl}/rest/v1/site_settings`, {
                method: 'POST',
                headers: { 'apikey': sKey, 'Authorization': `Bearer ${sKey}`, 'Content-Type': 'application/json', 'Prefer': 'resolution=merge-duplicates' },
                body: JSON.stringify([{ key: 'tg_admin_profiles', value: store.adminProfiles, updated_at: new Date().toISOString() }])
              }).catch(() => {});
            } catch (_) {}
          }
        }

        // ⚡ User entered bot / sent message -> Trigger 2-minute auto-delete on any unread VIP messages!
        if (msg.chat && msg.chat.id) {
          markUserMessagesAsRead(msg.chat.id);
        }

        
        const isFromAdmin = adminIds.includes(fromIdStr) || adminIds.includes(String(msg.chat?.id || ''));

        // ═══════════════════════════════════════════════════════════════════
        // 👑 TELEGRAM IN-BOT ADMIN WELCOME MESSAGE CONTROLLER & ACTIONS
        // ═══════════════════════════════════════════════════════════════════
        if (isFromAdmin) {
          const store = readBotStore();
          const pending = await getPendingAdminAction(fromIdStr);

          // 1b. Pending Interactive Input: Add Demo Videos for a Product (/start adddemo_<productId> or /demo)
          if (pending && pending.action === 'awaiting_demo_videos' && (!pending.expiresAt || pending.expiresAt > Date.now())) {
            const lowerTxt = String(text || '').trim().toLowerCase();
            if (lowerTxt === '/done' || lowerTxt === 'done' || lowerTxt === '/cancel' || lowerTxt === 'cancel') {
              await clearPendingAdminAction(fromIdStr);
              await callTelegram('sendMessage', {
                chat_id: msg.chat.id,
                text: `✅ <b>Demo Video Upload Finished!</b>\nSaved for <b>${escapeTelegramHtml(pending.productTitle || pending.productId)}</b>. Videos never expire — only user chat messages auto-delete.`,
                parse_mode: 'HTML',
                reply_markup: {
                  inline_keyboard: [
                    [{ text: '🎬 Upload More / Other Product', callback_data: 'demo_menu_0' }]
                  ]
                }
              }, currentToken);
              return res.status(200).json({ ok: true });
            }

            const mediaFileId = msg.video?.file_id || msg.video_note?.file_id || msg.animation?.file_id || (msg.document && String(msg.document.mime_type || '').startsWith('video/') ? msg.document.file_id : '');
            const isAnim = Boolean(msg.animation?.file_id);
            const mediaUrl = (!mediaFileId && text && /^https?:\/\//i.test(text.trim())) ? text.trim() : '';
            if (mediaFileId || mediaUrl) {
              try {
                const saveResult = await withProductDemoLock(pending.productId, async () => {
                  const prodRow = await d1First(
                    'SELECT id, title, data FROM products WHERE id = ? OR slug = ? LIMIT 1',
                    [String(pending.productId), String(pending.productId)],
                    'products'
                  );
                  if (!prodRow) return null;
                  const prevData = { ...(prodRow.data || {}) };
                  const list = Array.isArray(prevData.demoVideos) ? [...prevData.demoVideos] : [];
                  const alreadyExists = list.some((v) =>
                    (mediaFileId && (v?.fileId === mediaFileId || v?.file_id === mediaFileId)) ||
                    (mediaUrl && v?.url === mediaUrl)
                  );
                  if (!alreadyExists) {
                    let storedChannelId = '';
                    let storedMsgId = null;
                    try {
                      const gRow = await d1GetSetting('growth_config');
                      const storageCh = String(gRow?.demoStorageChannelId || '').trim();
                      if (storageCh && msg.chat?.id && msg.message_id) {
                        const cpRes = await callTelegram('copyMessage', {
                          chat_id: storageCh,
                          from_chat_id: msg.chat.id,
                          message_id: msg.message_id
                        }, currentToken).catch(() => null);
                        if (cpRes?.ok && cpRes.result?.message_id) {
                          storedChannelId = storageCh;
                          storedMsgId = cpRes.result.message_id;
                        }
                      }
                    } catch (_) {}

                    list.push({
                      ...(mediaFileId ? { fileId: mediaFileId } : { url: mediaUrl }),
                      ...(storedChannelId && storedMsgId ? { channelId: storedChannelId, messageId: storedMsgId } : {}),
                      type: isAnim ? 'animation' : 'video',
                      botId: currentBotId || '',
                      botUsername: currentBotUsername || '',
                      addedAt: Date.now()
                    });
                    prevData.demoVideos = list;
                    await d1Run(
                      'UPDATE products SET data = ?, updated_at = ? WHERE id = ?',
                      [JSON.stringify(prevData), new Date().toISOString(), prodRow.id]
                    );
                    syncStoreCacheToR2().catch(() => {});
                  }
                  return { prodRow, count: list.length, duplicate: alreadyExists };
                });

                if (saveResult) {
                  const mgKey = msg.media_group_id ? `${fromIdStr}:${msg.media_group_id}` : '';
                  const skipAlbumSpam = mgKey && _demoAlbumNotified.has(mgKey);
                  if (mgKey && !skipAlbumSpam) {
                    _demoAlbumNotified.add(mgKey);
                    if (_demoAlbumNotified.size > 500) _demoAlbumNotified.clear();
                  }
                  if (!skipAlbumSpam) {
                    const cbId = Buffer.byteLength(`dtest_${saveResult.prodRow.id}`, 'utf8') <= 64 ? saveResult.prodRow.id : pending.productId;
                    await callTelegram('sendMessage', {
                      chat_id: msg.chat.id,
                      text: `🎬 <b>Demo Video Saved!</b> (Total: <b>${saveResult.count}</b>)\n📦 Product: <b>${escapeTelegramHtml(saveResult.prodRow.title || pending.productId)}</b>\n\nSend/forward aur videos ya <b>Done Uploading</b> dabayein.`,
                      parse_mode: 'HTML',
                      reply_markup: {
                        inline_keyboard: [
                          [
                            { text: `👁️ Preview (${saveResult.count})`, callback_data: `dtest_${cbId}` },
                            { text: '✅ Done Uploading', callback_data: 'demo_done_upload' }
                          ],
                          [{ text: '🔄 Switch Product', callback_data: 'demo_menu_0' }]
                        ]
                      }
                    }, currentToken);
                  }
                  return res.status(200).json({ ok: true });
                }
              } catch (saveDemoErr) {
                console.warn('awaiting_demo_videos save error:', saveDemoErr.message);
              }
            } else if (!text.startsWith('/')) {
              await callTelegram('sendMessage', {
                chat_id: msg.chat.id,
                text: `⚠️ Please send or forward a <b>Video</b> (or a valid <code>https://</code> video URL) for <b>${escapeTelegramHtml(pending.productTitle || pending.productId)}</b>, or tap Done.`,
                parse_mode: 'HTML',
                reply_markup: {
                  inline_keyboard: [
                    [
                      { text: '✅ Done Uploading', callback_data: 'demo_done_upload' },
                      { text: '❌ Cancel', callback_data: 'cancel_admin_action' }
                    ]
                  ]
                }
              }, currentToken);
              return res.status(200).json({ ok: true });
            }
          }

          // 1. Pending Interactive Input: Custom Welcome Message (Supports Telegram Premium Emojis)
          if (pending && pending.action === 'awaiting_welcome_text') {
            if (!pending.expiresAt || pending.expiresAt > Date.now()) {
              if (text && text.trim().toLowerCase() === '/cancel') {
                await clearPendingAdminAction(fromIdStr);
                await callTelegram('sendMessage', {
                  chat_id: msg.chat.id,
                  text: '❌ <b>Edit Cancelled.</b>\nYour welcome message remains unchanged.',
                  parse_mode: 'HTML'
                }, currentToken);
                return res.status(200).json({ ok: true });
              }

              const rawText = msg.text || text || '';
              const formattedHtml = telegramEntitiesToHtml(rawText, msg.entities);
              const targetBotId = pending.botId || currentBotId;
              const cleanTgtId = String(targetBotId).replace(/^bot_/, '');
              if (!store.botWelcomeMessages) store.botWelcomeMessages = {};
              store.botWelcomeMessages[`bot_${cleanTgtId}`] = formattedHtml;
              writeBotStore(store);
              await clearPendingAdminAction(fromIdStr);

              // Persist to D1 site_settings before responding
              try {
                await d1SetSetting('tg_bot_welcome_messages', store.botWelcomeMessages);
              } catch (_) {}

              const preview = formatWelcomeTemplate(formattedHtml, {
                name: fromUser.first_name || 'Alex',
                chatId: fromUser.id,
                botName: currentBotUsername ? `@${currentBotUsername}` : 'This Bot',
                storeName: 'LinkAdda Online Store',
                support: getSupportContact(receivingBot).url
              });

              await callTelegram('sendMessage', {
                chat_id: msg.chat.id,
                text: `✅ <b>Custom Welcome Message Saved!</b>\n\n` +
                      `Active specifically for <b>@${escapeTelegramHtml(currentBotUsername || 'this bot')}</b>.\n` +
                      `💎 <i>Telegram Premium Custom Emojis preserved!</i>\n\n` +
                      `<b>Customer Preview:</b>\n` +
                      `━━━━━━━━━━━━━━━━━━━━\n` +
                      preview + `\n` +
                      `━━━━━━━━━━━━━━━━━━━━`,
                parse_mode: 'HTML',
                reply_markup: {
                  inline_keyboard: [
                    [{ text: '👁️ Test /start Live Preview', callback_data: `preview_welcome_${cleanTgtId}` }],
                    [{ text: '🔄 Reset to Global Default', callback_data: `reset_welcome_${cleanTgtId}` }],
                    [{ text: '⚙️ Admin Control Center', callback_data: `admin_menu_${cleanTgtId}` }]
                  ]
                }
              }, currentToken);
              return res.status(200).json({ ok: true });
            } else {
              await clearPendingAdminAction(fromIdStr);
            }
          }

          // 2. Pending Interactive Input: Global Welcome Message (All Bots)
          if (pending && pending.action === 'awaiting_global_welcome_text') {
            if (!pending.expiresAt || pending.expiresAt > Date.now()) {
              if (text && text.trim().toLowerCase() === '/cancel') {
                await clearPendingAdminAction(fromIdStr);
                await callTelegram('sendMessage', {
                  chat_id: msg.chat.id,
                  text: '❌ <b>Edit Cancelled.</b>',
                  parse_mode: 'HTML'
                }, currentToken);
                return res.status(200).json({ ok: true });
              }

              const rawText = msg.text || text || '';
              const formattedHtml = telegramEntitiesToHtml(rawText, msg.entities);
              store.globalWelcomeMessage = formattedHtml;
              writeBotStore(store);
              await clearPendingAdminAction(fromIdStr);

              try {
                await d1SetSetting('tg_global_welcome_message', formattedHtml);
              } catch (_) {}

              await callTelegram('sendMessage', {
                chat_id: msg.chat.id,
                text: `✅ <b>Global Welcome Message Saved across ALL fleet bots!</b>\n💎 <i>Telegram Premium Custom Emojis preserved!</i>`,
                parse_mode: 'HTML',
                reply_markup: {
                  inline_keyboard: [
                    [{ text: '👁️ Test Live Preview', callback_data: `preview_welcome_${String(currentBotId || '').replace(/^bot_/, '')}` }],
                    [{ text: '⚙️ Admin Control Center', callback_data: `admin_menu_${String(currentBotId || '').replace(/^bot_/, '')}` }]
                  ]
                }
              }, currentToken);
              return res.status(200).json({ ok: true });
            } else {
              await clearPendingAdminAction(fromIdStr);
            }
          }

          // 3. Pending Interactive Input: Broadcast Any Message (Text, Link, Product, Media, Premium Emojis)
          if (pending && pending.action === 'awaiting_broadcast_msg') {
            if (!pending.expiresAt || pending.expiresAt > Date.now()) {
              if (text && text.trim().toLowerCase() === '/cancel') {
                await clearPendingAdminAction(fromIdStr);
                await callTelegram('sendMessage', {
                  chat_id: msg.chat.id,
                  text: '❌ <b>Broadcast Cancelled.</b>',
                  parse_mode: 'HTML'
                }, currentToken);
                return res.status(200).json({ ok: true });
              }

              const targetBotId = pending.botId || currentBotId;
              const cleanTgtId = String(targetBotId).replace(/^bot_/, '');
              const bMatch = allBots.find(b => b.botId === cleanTgtId || b.id === cleanTgtId || b.botId === `bot_${cleanTgtId}`);
              const bUname = bMatch?.username || currentBotUsername || cleanTgtId;

              const allUsers = await getAllBotUsers();
              const thisBotUsers = allUsers.filter(u => doesUserBelongToFleetBot(u, bMatch || { botId: `bot_${cleanTgtId}`, id: cleanTgtId }, allBots));
              const thisBotCount = thisBotUsers.length;
              const totalCount = allUsers.length;

              if (!store.pendingBroadcasts) store.pendingBroadcasts = {};
              const broadcastId = `bc_${Date.now()}`;
              const bcPayload = {
                fromChatId: msg.chat.id,
                messageId: msg.message_id,
                targetBotId: `bot_${cleanTgtId}`,
                expiresAt: Date.now() + 600000
              };
              store.pendingBroadcasts[broadcastId] = bcPayload;
              writeBotStore(store);
              await clearPendingAdminAction(fromIdStr);
              try {
                const bcMap = (await d1GetSetting('tg_pending_broadcasts')) || {};
                bcMap[broadcastId] = bcPayload;
                await d1SetSetting('tg_pending_broadcasts', bcMap);
              } catch (_) {}

              await callTelegram('sendMessage', {
                chat_id: msg.chat.id,
                text:
                  `📢 <b>Message Received & Ready for Broadcast!</b>\n\n` +
                  `📊 <b>Target Audience:</b>\n` +
                  `• 🤖 <b>@${escapeTelegramHtml(bUname)}:</b> ${thisBotCount} customers\n` +
                  `• 🌐 <b>All Connected Bots:</b> ${totalCount} customers\n\n` +
                  `💎 <i>Your Telegram Premium Custom Emojis, photos, videos, formatting & links preserved!</i>\n\n` +
                  `Choose destination below:`,
                parse_mode: 'HTML',
                reply_to_message_id: msg.message_id,
                reply_markup: {
                  inline_keyboard: [
                    [{ text: `🚀 Send to @${bUname} (${thisBotCount} users)`, callback_data: `exec_bc_this_${broadcastId}` }],
                    [{ text: `🌐 Broadcast to ALL Bots (${totalCount} users)`, callback_data: `exec_bc_all_${broadcastId}` }],
                    [{ text: '❌ Cancel Broadcast', callback_data: 'cancel_admin_action' }]
                  ]
                }
              }, currentToken);
              return res.status(200).json({ ok: true });
            } else {
              delete store.pendingAdminActions[fromIdStr];
              writeBotStore(store);
            }
          }

          // 4. Command: /admin or /menu or /panel or /tools
          if (/^\/(?:admin|menu|panel|tools|dashboard)$/i.test(text.trim())) {
            const cleanCurrentId = String(currentBotId || '').replace(/^bot_/, '');
            const welcomeInfo = getWelcomeMessageForBot(currentBotId);
            const statusLabel = welcomeInfo.isCustom ? '🟣 Custom (This bot)' : (welcomeInfo.isGlobal ? '🟢 Global Default' : '⚪ System Default');
            const allUsers = await getAllBotUsers();
            const thisSubs = allUsers.filter(u => doesUserBelongToFleetBot(u, targetBot || { botId: `bot_${cleanCurrentId}`, id: cleanCurrentId }, allBots)).length;

            const appUrl = getAppUrl(req);
            const botParam = currentBotId ? `botId=${encodeURIComponent(currentBotId)}&botUser=${encodeURIComponent(currentBotUsername)}` : '';
            const userParams = `tgUserId=${encodeURIComponent(msg.chat.id)}&tgUsername=${encodeURIComponent(fromUser?.username || '')}&tgName=${encodeURIComponent([fromUser?.first_name, fromUser?.last_name].filter(Boolean).join(' ') || '')}`;
            const fullParams = [botParam, userParams].filter(Boolean).join('&');
            const storeWebUrl = fullParams ? `${appUrl}?${fullParams}` : appUrl;

            await callTelegram('sendMessage', {
              chat_id: msg.chat.id,
              text:
                `👑 <b>Administrator Control Center</b>\n\n` +
                `🤖 <b>Bot:</b> @${escapeTelegramHtml(currentBotUsername || 'LinkAdda Bot')}\n` +
                `👥 <b>Subscribers:</b> ${thisSubs} active users (${allUsers.length} total across fleet)\n` +
                `✉️ <b>Welcome Template:</b> ${statusLabel}\n\n` +
                `<i>Tap an action below to manage this bot:</i>`,
              parse_mode: 'HTML',
              reply_markup: {
                inline_keyboard: [
                  [
                    { text: '✏️ Edit Welcome Message', callback_data: `edit_welcome_${cleanCurrentId}` },
                    { text: '📢 Send / Broadcast', callback_data: `start_broadcast_${cleanCurrentId}` }
                  ],
                  [
                    { text: '👁️ Test /start Preview', callback_data: `preview_welcome_${cleanCurrentId}` },
                    { text: '🔄 Reset Welcome', callback_data: `reset_welcome_${cleanCurrentId}` }
                  ],
                  [
                    { text: '🌐 Set Global Welcome (All Bots)', callback_data: 'edit_global_welcome' },
                    { text: '👥 Subscribers Overview', callback_data: `view_subs_${cleanCurrentId}` }
                  ],
                  [
                    { text: '🎬 Upload Demo Videos', callback_data: 'demo_menu_0' },
                    { text: '🛍️ Open Store (VIP Content)', web_app: { url: storeWebUrl } }
                  ]
                ]
              }
            }, currentToken);
            return res.status(200).json({ ok: true });
          }

          // 4b. Command: /demo [search] or /adddemo or /demos
          if (/^\/(?:demo|adddemo|demos|uploaddemo)(?:@[a-zA-Z0-9_]+)?(?:\s+.*)?$/i.test(text.trim())) {
            const cleanCurrentId = String(currentBotId || '').replace(/^bot_/, '');
            const searchQuery = text.trim().replace(/^\/(?:demo|adddemo|demos|uploaddemo)(?:@[a-zA-Z0-9_]+)?\s*/i, '').trim();
            await sendDemoProductPicker(msg.chat.id, 0, currentToken, null, cleanCurrentId, searchQuery);
            return res.status(200).json({ ok: true });
          }

          // 4c. Command: /setdemochannel <channelId> (links private demo storage channel across all preview bots)
          if (/^\/setdemochannel(?:@[a-zA-Z0-9_]+)?(?:\s+.*)?$/i.test(text.trim())) {
            const chArg = text.trim().replace(/^\/setdemochannel(?:@[a-zA-Z0-9_]+)?\s*/i, '').trim();
            if (!chArg || !/^-?\d{5,}$/.test(chArg)) {
              await callTelegram('sendMessage', {
                chat_id: msg.chat.id,
                text: `📡 <b>Link Private Demo Storage Channel</b>\n\nSend: <code>/setdemochannel -100XXXXXXXXXX</code>\n\n<i>Note: Sabhi 5 Preview Bots ko us channel me Admin bana dein, phir 1 video har bot me play hoga!</i>`,
                parse_mode: 'HTML'
              }, currentToken);
              return res.status(200).json({ ok: true });
            }
            const gCfg = (await d1GetSetting('growth_config')) || {};
            gCfg.demoStorageChannelId = chArg;
            gCfg.updatedAt = Date.now();
            await d1SetSetting('growth_config', gCfg);
            await callTelegram('sendMessage', {
              chat_id: msg.chat.id,
              text: `✅ <b>Demo Storage Channel Linked!</b>\nChannel ID: <code>${escapeTelegramHtml(chArg)}</code>\n\nAb aap jo bhi video upload karoge wo is channel ke through sabhi Preview Bots me play hoga.`,
              parse_mode: 'HTML'
            }, currentToken);
            return res.status(200).json({ ok: true });
          }

          // 5. Command: /broadcast or /send or /announce
          if (/^\/(?:broadcast|send|announce|post)$/i.test(text.trim())) {
            const cleanCurrentId = String(currentBotId || '').replace(/^bot_/, '');
            await setPendingAdminAction(fromIdStr, {
              action: 'awaiting_broadcast_msg',
              botId: `bot_${cleanCurrentId}`,
              expiresAt: Date.now() + 900000
            });

            await callTelegram('sendMessage', {
              chat_id: msg.chat.id,
              text:
                `📢 <b>Broadcast / Send Message to Customers</b>\n\n` +
                `Active Bot: <b>@${escapeTelegramHtml(currentBotUsername || 'this bot')}</b>\n\n` +
                `Send <b>ANY</b> message now that you want to deliver to customers:\n` +
                `• Normal text or formatted messages\n` +
                `• 💎 Telegram Premium Custom Emojis\n` +
                `• Product photos, banners, or demo videos with captions\n` +
                `• Store links or Telegram links\n\n` +
                `<i>Send your message now, or type /cancel to abort.</i>`,
              parse_mode: 'HTML',
              reply_markup: {
                inline_keyboard: [
                  [{ text: '❌ Cancel', callback_data: 'cancel_admin_action' }]
                ]
              }
            }, currentToken);
            return res.status(200).json({ ok: true });
          }

          // 6. Command: /setglobalwelcome <text>
          if (/^\/setglobalwelcome(?:\s+.*)?$/i.test(text)) {
            const customText = text.replace(/^\/setglobalwelcome\s*/i, '').trim();
            if (!customText) {
              await setPendingAdminAction(fromIdStr, {
                action: 'awaiting_global_welcome_text',
                expiresAt: Date.now() + 900000
              });

              await callTelegram('sendMessage', {
                chat_id: msg.chat.id,
                text:
                  `🌐 <b>Set Global Welcome Message for ALL Fleet Bots</b>\n\n` +
                  `Please send your new global welcome message now.\n\n` +
                  `💎 <i>Telegram Premium Custom Emojis supported!</i>\n\n` +
                  `<b>Available Placeholders:</b>\n` +
                  `• <code>{name}</code> - Customer's name\n` +
                  `• <code>{chat_id}</code> - Customer's Telegram ID\n` +
                  `• <code>{bot_name}</code> - This bot's @username\n` +
                  `• <code>{store_name}</code> - LinkAdda Online Store\n` +
                  `• <code>{support}</code> - Support contact link\n\n` +
                  `<i>Send your message now, or type /cancel to abort.</i>`,
                parse_mode: 'HTML'
              }, currentToken);
              return res.status(200).json({ ok: true });
            }

            const rawText = msg.text || text || '';
            const formattedHtml = telegramEntitiesToHtml(rawText, msg.entities);
            store.globalWelcomeMessage = formattedHtml;
            writeBotStore(store);

            try {
              const { url: sUrl, key: sKey } = getSupabaseConfig();
              fetch(`${sUrl}/rest/v1/site_settings`, {
                method: 'POST',
                headers: { 'apikey': sKey, 'Authorization': `Bearer ${sKey}`, 'Content-Type': 'application/json', 'Prefer': 'resolution=merge-duplicates' },
                body: JSON.stringify([{ key: 'tg_global_welcome_message', value: formattedHtml, updated_at: new Date().toISOString() }])
              }).catch(() => {});
            } catch (_) {}

            await callTelegram('sendMessage', {
              chat_id: msg.chat.id,
              text: `✅ <b>Global Welcome Message Saved across ALL fleet bots!</b>\n💎 <i>Telegram Premium Custom Emojis preserved!</i>`,
              parse_mode: 'HTML'
            }, currentToken);
            return res.status(200).json({ ok: true });
          }

          // 7. Command: /setwelcome <text>
          if (/^\/setwelcome(?:\s+.*)?$/i.test(text)) {
            const customText = text.replace(/^\/setwelcome\s*/i, '').trim();
            const cleanCurrentId = String(currentBotId || '').replace(/^bot_/, '');
            if (!customText) {
              await setPendingAdminAction(fromIdStr, {
                action: 'awaiting_welcome_text',
                botId: `bot_${cleanCurrentId}`,
                expiresAt: Date.now() + 900000
              });

              await callTelegram('sendMessage', {
                chat_id: msg.chat.id,
                text: `✏️ <b>Set Welcome Message for @${escapeTelegramHtml(currentBotUsername || 'this bot')}</b>\n\n` +
                      `Please send your new welcome message text now as your next message.\n\n` +
                      `💎 <i>Telegram Premium Custom Emojis supported!</i>\n\n` +
                      `<b>Available Placeholders:</b>\n` +
                      `• <code>{name}</code> - Customer's name\n` +
                      `• <code>{chat_id}</code> - Customer's Telegram ID\n` +
                      `• <code>{bot_name}</code> - This bot's @username\n` +
                      `• <code>{store_name}</code> - LinkAdda Online Store\n` +
                      `• <code>{support}</code> - Support contact link\n\n` +
                      `<i>Send your text now, or type /cancel to abort.</i>`,
                parse_mode: 'HTML'
              }, currentToken);
              return res.status(200).json({ ok: true });
            }

            const rawText = msg.text || text || '';
            const formattedHtml = telegramEntitiesToHtml(rawText, msg.entities);
            if (!store.botWelcomeMessages) store.botWelcomeMessages = {};
            store.botWelcomeMessages[`bot_${cleanCurrentId}`] = formattedHtml;
            writeBotStore(store);

            try {
              const { url: sUrl, key: sKey } = getSupabaseConfig();
              fetch(`${sUrl}/rest/v1/site_settings`, {
                method: 'POST',
                headers: { 'apikey': sKey, 'Authorization': `Bearer ${sKey}`, 'Content-Type': 'application/json', 'Prefer': 'resolution=merge-duplicates' },
                body: JSON.stringify([{ key: 'tg_bot_welcome_messages', value: store.botWelcomeMessages, updated_at: new Date().toISOString() }])
              }).catch(() => {});
            } catch (_) {}

            const preview = formatWelcomeTemplate(formattedHtml, {
              name: fromUser.first_name || 'Alex',
              chatId: fromUser.id,
              botName: currentBotUsername ? `@${currentBotUsername}` : 'This Bot',
              storeName: 'LinkAdda Online Store',
              support: getSupportContact(receivingBot).url
            });

            await callTelegram('sendMessage', {
              chat_id: msg.chat.id,
              text: `✅ <b>Custom Welcome Message Saved!</b>\n\n` +
                    `Active specifically for <b>@${escapeTelegramHtml(currentBotUsername || 'this bot')}</b>.\n` +
                    `💎 <i>Telegram Premium Custom Emojis preserved!</i>\n\n` +
                    `<b>Customer Preview:</b>\n` +
                    `━━━━━━━━━━━━━━━━━━━━\n` +
                    preview + `\n` +
                    `━━━━━━━━━━━━━━━━━━━━`,
              parse_mode: 'HTML',
              reply_markup: {
                inline_keyboard: [
                  [{ text: '👁️ Test /start Live Preview', callback_data: `preview_welcome_${cleanCurrentId}` }],
                  [{ text: '🔄 Reset to Global Default', callback_data: `reset_welcome_${cleanCurrentId}` }],
                  [{ text: '⚙️ Admin Control Center', callback_data: `admin_menu_${cleanCurrentId}` }]
                ]
              }
            }, currentToken);
            return res.status(200).json({ ok: true });
          }

          // 8. Command: /resetwelcome
          if (/^\/resetwelcome$/i.test(text.trim())) {
            const cleanCurrentId = String(currentBotId || '').replace(/^bot_/, '');
            if (store.botWelcomeMessages) {
              delete store.botWelcomeMessages[`bot_${cleanCurrentId}`];
              delete store.botWelcomeMessages[cleanCurrentId];
              writeBotStore(store);
              try {
                const { url: sUrl, key: sKey } = getSupabaseConfig();
                fetch(`${sUrl}/rest/v1/site_settings`, {
                  method: 'POST',
                  headers: { 'apikey': sKey, 'Authorization': `Bearer ${sKey}`, 'Content-Type': 'application/json', 'Prefer': 'resolution=merge-duplicates' },
                  body: JSON.stringify([{ key: 'tg_bot_welcome_messages', value: store.botWelcomeMessages, updated_at: new Date().toISOString() }])
                }).catch(() => {});
              } catch (_) {}
            }

            await callTelegram('sendMessage', {
              chat_id: msg.chat.id,
              text: `🔄 <b>Welcome message reset for @${escapeTelegramHtml(currentBotUsername || 'this bot')}!</b>\n\n` +
                    `This bot will now automatically use the <b>Global Default Template</b> configured in your Admin Panel.`,
              parse_mode: 'HTML',
              reply_markup: {
                inline_keyboard: [
                  [{ text: '👁️ Test /start Live Preview', callback_data: `preview_welcome_${cleanCurrentId}` }],
                  [{ text: '⚙️ Admin Control Center', callback_data: `admin_menu_${cleanCurrentId}` }]
                ]
              }
            }, currentToken);
            return res.status(200).json({ ok: true });
          }

          // 9. Command: /welcome or /getwelcome
          if (/^\/(?:welcome|getwelcome)$/i.test(text.trim())) {
            const cleanCurrentId = String(currentBotId || '').replace(/^bot_/, '');
            const welcomeInfo = getWelcomeMessageForBot(currentBotId);
            const statusLabel = welcomeInfo.isCustom ? '🟣 Custom (Specific to this bot)' : (welcomeInfo.isGlobal ? '🟢 Global Default (Admin Panel)' : '⚪ System Factory Default');
            const preview = formatWelcomeTemplate(welcomeInfo.text, {
              name: fromUser.first_name || 'VIP Member',
              chatId: fromUser.id,
              botName: currentBotUsername ? `@${currentBotUsername}` : 'This Bot',
              storeName: 'LinkAdda Online Store',
              support: getSupportContact(receivingBot).url
            });

            await callTelegram('sendMessage', {
              chat_id: msg.chat.id,
              text: `⚙️ <b>Welcome Message Manager</b>\n` +
                    `🤖 <b>Bot:</b> @${escapeTelegramHtml(currentBotUsername || 'LinkAdda Bot')}\n` +
                    `📊 <b>Status:</b> ${statusLabel}\n\n` +
                    `<b>Current Message Preview:</b>\n` +
                    `━━━━━━━━━━━━━━━━━━━━\n` +
                    preview + `\n` +
                    `━━━━━━━━━━━━━━━━━━━━`,
              parse_mode: 'HTML',
              reply_markup: {
                inline_keyboard: [
                  [{ text: '✏️ Edit Welcome Message', callback_data: `edit_welcome_${cleanCurrentId}` }],
                  [{ text: '📢 Send / Broadcast', callback_data: `start_broadcast_${cleanCurrentId}` }],
                  [{ text: '👁️ Test Customer /start Preview', callback_data: `preview_welcome_${cleanCurrentId}` }],
                  ...(welcomeInfo.isCustom ? [[{ text: '🔄 Reset to Global Default', callback_data: `reset_welcome_${cleanCurrentId}` }]] : []),
                  [{ text: '⚙️ Admin Control Center', callback_data: `admin_menu_${cleanCurrentId}` }]
                ]
              }
            }, currentToken);
            return res.status(200).json({ ok: true });
          }
        }
        if (isStartCmd) {
          const payloadMatch = text.match(/^\/(?:start|satrt|strat|stert)(?:@[a-zA-Z0-9_]+)?\s+(.+)$/i);
          const payload = payloadMatch ? payloadMatch[1].trim() : '';
          const appUrl = getAppUrl(req);
          const botParam = currentBotId ? `botId=${encodeURIComponent(currentBotId)}&botUser=${encodeURIComponent(currentBotUsername)}` : '';
          const userParams = `tgUserId=${encodeURIComponent(msg.chat.id)}&tgUsername=${encodeURIComponent(fromUser?.username || '')}&tgName=${encodeURIComponent([fromUser?.first_name, fromUser?.last_name].filter(Boolean).join(' ') || '')}`;
          const fullParams = [botParam, userParams].filter(Boolean).join('&');
          const storeWebUrl = fullParams ? `${appUrl}?${fullParams}` : appUrl;

          if (payload && /^adddemo_/i.test(payload) && isFromAdmin) {
            const targetProdId = payload.replace(/^adddemo_/i, '').trim();
            await startDemoUploadSession(msg.chat.id, fromIdStr, targetProdId, currentBotId || '', currentToken);
            return res.status(200).json({ ok: true });
          }

async function resolveCrossBotFileToR2(fileId, sourceBotId, prodId, idx, mediaType = 'video') {
  try {
    if (!fileId) return '';
    const cleanSource = String(sourceBotId || '').replace(/^bot_/, '');
    const bots = getConnectedBots();
    let sourceBot = bots.find(b => {
      const bid = String(b.botId || b.id || '').replace(/^bot_/, '');
      return bid && cleanSource && bid === cleanSource;
    });
    let sourceToken = sourceBot?.token || '';
    if (!sourceToken && process.env.TELEGRAM_BOT_TOKEN) {
      const envId = String(process.env.TELEGRAM_BOT_TOKEN).split(':')[0];
      if (!cleanSource || envId === cleanSource) sourceToken = process.env.TELEGRAM_BOT_TOKEN;
    }
    if (!sourceToken) return '';

    const gfRes = await fetch(`https://api.telegram.org/bot${sourceToken}/getFile?file_id=${encodeURIComponent(fileId)}`, {
      signal: AbortSignal.timeout(5000)
    }).catch(() => null);
    if (!gfRes || !gfRes.ok) return '';
    const gfData = await gfRes.json().catch(() => null);
    const filePath = gfData?.result?.file_path;
    const fileSize = Number(gfData?.result?.file_size || 0);
    if (!filePath || fileSize > 20 * 1024 * 1024) return '';

    const dlRes = await fetch(`https://api.telegram.org/file/bot${sourceToken}/${filePath}`, {
      signal: AbortSignal.timeout(15000)
    }).catch(() => null);
    if (!dlRes || !dlRes.ok) return '';
    const buf = Buffer.from(await dlRes.arrayBuffer());
    if (!buf.length) return '';

    const extMatch = filePath.match(/\.([a-z0-9]+)$/i);
    const ext = extMatch ? extMatch[1].toLowerCase() : (mediaType === 'photo' ? 'jpg' : (mediaType === 'animation' ? 'mp4' : 'mp4'));
    const mimeMap = {
      mp4: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm', m4v: 'video/mp4',
      jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif'
    };
    const contentType = mimeMap[ext] || (mediaType === 'photo' ? 'image/jpeg' : 'video/mp4');
    const safeProd = String(prodId || 'prod').replace(/[^a-zA-Z0-9_-]/g, '_');
    const key = `demos/tg_${safeProd}_${idx}_${Date.now()}.${ext}`;
    const uploaded = await uploadBufferToR2(key, buf, contentType);
    return uploaded?.publicUrl || '';
  } catch (e) {
    console.warn('resolveCrossBotFileToR2 error:', e.message);
    return '';
  }
}

          if (payload && /^demo_/i.test(payload)) {
            const demoKey = payload.replace(/^demo_/i, '').trim();
            try {
              callTelegram('sendChatAction', { chat_id: msg.chat.id, action: 'upload_video' }, currentToken).catch(() => {});
              const [prodRow, gCfgRaw] = await Promise.all([
                d1First('SELECT * FROM products WHERE id = ? OR slug = ? LIMIT 1', [demoKey, demoKey], 'products').catch(() => null),
                d1GetSetting('growth_config').catch(() => ({}))
              ]);
              const gCfg = (gCfgRaw && typeof gCfgRaw === 'object') ? gCfgRaw : {};
              const protectContent = gCfg.demoProtectContent !== false;
              const autoDeleteSecs = Math.max(30, Number(gCfg.demoAutoDeleteSeconds ?? 180) || 180);
              const minsLabel = autoDeleteSecs >= 60 ? `${Math.round(autoDeleteSecs / 60)} min` : `${autoDeleteSecs}s`;

              const prod = prodRow || {};
              const pd = (prod.data && typeof prod.data === 'object') ? { ...prod.data } : {};
              const prodId = String(prod.id || demoKey);
              const title = String(prod.title || pd.title || pd.name || demoKey.replace(/[-_]+/g, ' ')).trim();
              const rawInr = prod.price_inr ?? pd.priceINR ?? pd.price_inr ?? prod.price ?? 0;
              const priceInr = Math.round(parseFloat(String(rawInr).replace(/[^0-9.]/g, '')) || 0);
              const rawUsd = prod.price_usd ?? pd.priceUSD ?? pd.price_usd ?? 0;
              const priceUsd = Number(parseFloat(String(rawUsd).replace(/[^0-9.]/g, '')) || 0);

              const demoMediaList = [];
              const cleanCurBot = String(currentBotId || '').replace(/^bot_/, '');
              const crossBotTasks = [];
              const pushDemoItem = (entry, entryIdx = 0) => {
                if (!entry) return;
                if (typeof entry === 'string') {
                  const s = entry.trim();
                  if (!s) return;
                  if (/^https?:\/\//i.test(s)) demoMediaList.push({ url: s, isVideo: /\.(mp4|mov|webm|m4v)(\?|$)/i.test(s) || s.includes('/videos/') });
                  else demoMediaList.push({ fileId: s, isVideo: true });
                } else if (typeof entry === 'object') {
                  const fid = String(entry.fileId || entry.file_id || '').trim();
                  const u = String(entry.url || '').trim();
                  const chId = String(entry.channelId || '').trim();
                  const msgId = Number(entry.messageId || 0) || 0;
                  const entryBot = String(entry.botId || '').replace(/^bot_/, '');
                  if (chId && msgId) {
                    demoMediaList.push({ channelId: chId, messageId: msgId, fileId: (!entryBot || !cleanCurBot || entryBot === cleanCurBot) ? fid : '', isVideo: entry.type !== 'photo', isAnim: entry.type === 'animation' });
                  } else if (fid) {
                    if (!entryBot || !cleanCurBot || entryBot === cleanCurBot) {
                      demoMediaList.push({ fileId: fid, isVideo: entry.type !== 'photo', isAnim: entry.type === 'animation' });
                    } else if (u && /^https?:\/\//i.test(u)) {
                      demoMediaList.push({ url: u, isVideo: /\.(mp4|mov|webm|m4v)(\?|$)/i.test(u) || u.includes('/videos/') });
                    } else {
                      const slotIdx = demoMediaList.length;
                      demoMediaList.push(null);
                      crossBotTasks.push(
                        resolveCrossBotFileToR2(fid, entryBot, prodId, entryIdx, entry.type || 'video').then(r2Url => {
                          if (r2Url) {
                            entry.url = r2Url;
                            demoMediaList[slotIdx] = { url: r2Url, isVideo: entry.type !== 'photo', isAnim: entry.type === 'animation' };
                            return true;
                          }
                          return false;
                        })
                      );
                    }
                  } else if (u && /^https?:\/\//i.test(u)) {
                    demoMediaList.push({ url: u, isVideo: /\.(mp4|mov|webm|m4v)(\?|$)/i.test(u) || u.includes('/videos/') });
                  }
                }
              };

              if (Array.isArray(pd.demoVideos)) pd.demoVideos.forEach((e, i) => pushDemoItem(e, i));
              if (typeof pd.demoVideos === 'string') pd.demoVideos.split(/[\r\n,]+/).forEach((e, i) => pushDemoItem(e, i));
              if (pd.demoVideoUrl) String(pd.demoVideoUrl).split(/[\r\n,]+/).forEach((e, i) => pushDemoItem(e, i));

              if (crossBotTasks.length) {
                const results = await Promise.all(crossBotTasks);
                if (results.some(Boolean) && prod.id) {
                  await d1Run('UPDATE products SET data = ?, updated_at = ? WHERE id = ?', [JSON.stringify(pd), new Date().toISOString(), prod.id]).catch(() => {});
                }
              }
              for (let i = demoMediaList.length - 1; i >= 0; i--) {
                if (!demoMediaList[i]) demoMediaList.splice(i, 1);
              }

              if (!demoMediaList.length) {
                const videosList = Array.isArray(prod.videos) ? prod.videos : (Array.isArray(pd.videos) ? pd.videos : []);
                const imagesList = Array.isArray(prod.images) ? prod.images : (Array.isArray(pd.images) ? pd.images : []);
                const fallbackMedia = String(prod.video || pd.video || videosList[0] || prod.image || pd.image || imagesList[0] || '').trim();
                if (fallbackMedia) pushDemoItem(fallbackMedia);
              }

              const productViewUrl = `${appUrl}/?productId=${encodeURIComponent(prodId)}${fullParams ? `&${fullParams}` : ''}`;
              const buyUrl = `${appUrl}/payment?productId=${encodeURIComponent(prodId)}${fullParams ? `&${fullParams}` : ''}`;
              const addCartUrl = `${appUrl}/?addCart=${encodeURIComponent(prodId)}${fullParams ? `&${fullParams}` : ''}`;

              const demoCaption = [
                `🎬 <b>${escapeTelegramHtml(title)} — Video Demo</b>`,
                priceInr > 0 ? `💰 Price: <b>₹${priceInr}</b>${priceUsd > 0 ? ` ($${priceUsd} USDT)` : ''}` : '',
                ``,
                `🔒 <i>Copy &amp; Forward Protected</i> · ⏳ <i>Auto-deletes in ${minsLabel}</i>`
              ].filter(Boolean).join('\n');

              const finalMarkup = {
                inline_keyboard: [
                  [{ text: '🔙 Back to Product', web_app: { url: productViewUrl } }],
                  [
                    { text: priceInr > 0 ? `⚡ Buy Now (₹${priceInr})` : '⚡ Buy Now', web_app: { url: buyUrl } },
                    { text: '🛒 Add to Cart', web_app: { url: addCartUrl } }
                  ]
                ]
              };

              const itemsToSend = demoMediaList.length ? demoMediaList.slice(0, 10) : [{ textOnly: true }];
              const scheduledD1Batch = [];
              for (let idx = 0; idx < itemsToSend.length; idx++) {
                const item = itemsToSend[idx];
                const isLast = idx === itemsToSend.length - 1;
                const cap = itemsToSend.length > 1
                  ? (isLast ? demoCaption : `🎬 <b>${escapeTelegramHtml(title)}</b> · Demo ${idx + 1}/${itemsToSend.length}`)
                  : demoCaption;
                const extraOpts = {
                  caption: cap,
                  parse_mode: 'HTML',
                  protect_content: protectContent,
                  ...(isLast ? { reply_markup: finalMarkup } : {})
                };

                let sentDemoRes = null;
                const mediaVal = item.fileId || item.url || '';
                if (!item.textOnly && item.channelId && item.messageId) {
                  sentDemoRes = await callTelegram('copyMessage', {
                    chat_id: msg.chat.id,
                    from_chat_id: item.channelId,
                    message_id: item.messageId,
                    caption: cap,
                    parse_mode: 'HTML',
                    protect_content: protectContent,
                    ...(isLast ? { reply_markup: finalMarkup } : {})
                  }, currentToken).catch(() => null);
                }
                if ((!sentDemoRes || !sentDemoRes.ok) && !item.textOnly && mediaVal) {
                  if (item.isAnim) {
                    sentDemoRes = await callTelegram('sendAnimation', {
                      chat_id: msg.chat.id,
                      animation: mediaVal,
                      ...extraOpts
                    }, currentToken).catch(() => null);
                  } else if (item.isVideo) {
                    sentDemoRes = await callTelegram('sendVideo', {
                      chat_id: msg.chat.id,
                      video: mediaVal,
                      supports_streaming: true,
                      ...extraOpts
                    }, currentToken).catch(() => null);
                  }
                  if ((!sentDemoRes || !sentDemoRes.ok) && !item.fileId) {
                    sentDemoRes = await callTelegram('sendPhoto', {
                      chat_id: msg.chat.id,
                      photo: mediaVal,
                      ...extraOpts
                    }, currentToken).catch(() => null);
                  }
                }
                if (!sentDemoRes || !sentDemoRes.ok) {
                  sentDemoRes = await callTelegram('sendMessage', {
                    chat_id: msg.chat.id,
                    text: cap,
                    parse_mode: 'HTML',
                    protect_content: protectContent,
                    ...(isLast ? { reply_markup: finalMarkup } : {})
                  }, currentToken).catch(() => null);
                }

                const sentMsgId = sentDemoRes?.result?.message_id;
                if (sentMsgId && autoDeleteSecs > 0) {
                  const scheduled = scheduleBroadcastMessageDeletion(msg.chat.id, sentMsgId, autoDeleteSecs, currentToken, null, { skipD1: true });
                  if (scheduled) scheduledD1Batch.push(scheduled);
                }
              }
              if (scheduledD1Batch.length) {
                await persistPendingDeletionBatchToD1(scheduledD1Batch);
              }
            } catch (demoErr) {
              console.warn('/start demo_ error:', demoErr.message);
            }
            return res.status(200).json({ ok: true });
          }

          if (payload) {
            // User opened bot via deep link for a specific product e.g. /start prod_123
            const productViewUrl = `${appUrl}/index.html?productId=${encodeURIComponent(payload)}${fullParams ? `&${fullParams}` : ''}`;
            const checkoutUrl = `${appUrl}/payment.html?productId=${encodeURIComponent(payload)}${fullParams ? `&${fullParams}` : ''}`;
            const safeName = escapeTelegramHtml(payload.replace(/[-_]+/g, ' '));

            await callTelegram('sendMessage', {
              chat_id: msg.chat.id,
              text:
                `👋 <b>Welcome ${escapeTelegramHtml(fromUser.first_name || 'VIP Member')}!</b>\n\n` +
                `🔥 You requested VIP Item: <b>${safeName}</b>\n\n` +
                `Tap <b>View Product</b> to check full details & demo inside Telegram, or <b>Buy Now</b> to unlock access instantly:`,
              parse_mode: 'HTML',
              reply_markup: {
                inline_keyboard: [
                  [{ text: '👀 View Product (Photos & Demo)', web_app: { url: productViewUrl } }],
                  [{ text: '⚡ Buy Now & Unlock Access', web_app: { url: checkoutUrl } }],
                  [{ text: '🛍️ Open VIP Store', web_app: { url: storeWebUrl } }],
                  [{ text: `💬 ${getSupportContact(receivingBot).label}`, url: getSupportContact(receivingBot).url }]
                ]
              }
            }, currentToken);
            return res.status(200).json({ ok: true });
          }

          const isAdminSender = isFromAdmin || adminIds.includes(String(msg.chat.id)) || adminIds.includes(fromIdStr);
          const welcomeInfo = getWelcomeMessageForBot(currentBotId);
          const resolvedWelcome = formatWelcomeTemplate(welcomeInfo.text, {
            name: fromUser.first_name || fromUser.username || 'VIP Member',
            chatId: msg.chat.id,
            botName: currentBotUsername ? `@${currentBotUsername}` : (receivingBot?.name || 'LinkAdda Bot'),
            storeName: 'LinkAdda Online Store',
            support: getSupportContact(receivingBot).url
          });

          let couponBanner = '';
          try {
            const { url: gUrl, key: gKey } = getSupabaseConfig();
            const gRes = await fetch(`${gUrl}/rest/v1/site_settings?key=eq.growth_config&select=value`, {
              headers: { apikey: gKey, Authorization: `Bearer ${gKey}` }
            });
            if (gRes.ok) {
              const gRows = await gRes.json();
              const gCfg = gRows?.[0]?.value;
              const welcomeCoupon = (gCfg?.couponsEnabled !== false && Array.isArray(gCfg?.coupons))
                ? gCfg.coupons.find(c => {
                    if (!c || c.active === false || !c.shareInWelcome) return false;
                    if (c.expiresAt && new Date(String(c.expiresAt).trim() + 'T23:59:59').getTime() < Date.now()) return false;
                    const maxU = Number(c.maxUses || 0);
                    const usedU = Number(c.usedCount || 0);
                    if (maxU > 0 && usedU >= maxU) return false;
                    return true;
                  })
                : null;
              if (welcomeCoupon) {
                const discLabel = welcomeCoupon.type === 'flat' ? `₹${welcomeCoupon.value} OFF` : `${welcomeCoupon.value}% OFF`;
                couponBanner = `\n\n🎁 <b>Welcome Gift Coupon:</b> Use code <code>${escapeTelegramHtml(welcomeCoupon.code)}</code> at checkout for <b>${discLabel}</b>!`;
              }
            }
          } catch (_) {}

          const welcomeText = (isAdminSender ? `👑 <b>Administrator Mode Active!</b> Order alerts & approve/reject buttons are connected.\n\n` : '') + resolvedWelcome + couponBanner;
          const cleanCurrentId = String(currentBotId || '').replace(/^bot_/, '');

          const inlineButtons = isAdminSender ? [
            [{ text: '🛍️ Open Store (VIP Content)', web_app: { url: storeWebUrl } }],
            [{ text: '📦 My Purchases (/orders)', callback_data: 'my_orders' }],
            [
              { text: '✏️ Edit Welcome Message', callback_data: `edit_welcome_${cleanCurrentId}` },
              { text: '📢 Send / Broadcast', callback_data: `start_broadcast_${cleanCurrentId}` }
            ],
            [
              { text: '🎬 Upload Demo Videos', callback_data: 'demo_menu_0' },
              { text: '⚙️ Admin Control Center', callback_data: `admin_menu_${cleanCurrentId}` }
            ],
            [
              { text: `💬 ${getSupportContact(receivingBot).label}`, url: getSupportContact(receivingBot).url }
            ]
          ] : [
            [{ text: '🛍️ Open Store (VIP Content)', web_app: { url: storeWebUrl } }],
            [
              { text: '📦 My Purchases', callback_data: 'my_orders' },
              { text: `💬 ${getSupportContact(receivingBot).label}`, url: getSupportContact(receivingBot).url }
            ]
          ];

          await callTelegram('sendMessage', {
            chat_id: msg.chat.id,
            text: welcomeText,
            parse_mode: 'HTML',
            reply_markup: {
              inline_keyboard: inlineButtons
            }
          }, currentToken);
          return res.status(200).json({ ok: true });
        }
      }

      // 2. Handle Inline Button Clicks (Customer View Link OR Admin Approve/Reject)
      if (update.callback_query) {
        const cq = update.callback_query;
        const data = cq.data || '';
        const user = cq.from;
        const adminUser = user;
        const userIdStr = String(user?.id || '');
        let authorizedAdmins = getAdminChatIds();

        if (!authorizedAdmins.includes(userIdStr) && (!cq.message?.chat?.id || !authorizedAdmins.includes(String(cq.message.chat.id)))) {
          try {
            await syncBotsFromSupabase(false);
            authorizedAdmins = getAdminChatIds();
          } catch (_) {}
        }

        if (data === 'my_orders' && user) {
          await callTelegram('answerCallbackQuery', { callback_query_id: cq.id, text: 'Fetching your orders...' }, currentToken).catch(() => {});
          await sendUserSelfServiceOrders(cq.message?.chat?.id || user.id, user.id, user.username, currentToken, getAppUrl(req), receivingBot);
          return res.status(200).json({ ok: true });
        }

        // ⚡ User clicked any inline button -> Record user & trigger 2-minute auto-delete on any unread VIP messages!
        if (user && user.id) {
          await recordBotUser(user, 'inline_interaction', currentBotId).catch(() => {});
          markUserMessagesAsRead(user.id);
        }

        // ── A. Customer Click: Unlock & View VIP Link (Method A: 2-Minute Self-Destruct Timer) ──
        if (data.startsWith('view_link_')) {
          const orderId = data.replace('view_link_', '');
          const store = readBotStore();
          const linkInfo = store.orderLinks?.[orderId] || {};
          const channelLink = linkInfo.channelLink || '';
          const productTitle = linkInfo.productTitle || 'VIP Pack';

          if (!channelLink) {
            await callTelegram('answerCallbackQuery', {
              callback_query_id: cq.id,
              text: '⚠️ Link expired or not found. Please contact support @support.',
              show_alert: true
            }, currentToken);
            return res.status(200).json({ ok: true });
          }

          // User just read/opened the link! Trigger 2-minute timer notice
          await callTelegram('answerCallbackQuery', {
            callback_query_id: cq.id,
            text: '⏳ Link Unlocked! This message will automatically self-destruct in 2 minutes.',
            show_alert: true
          }, currentToken);

          const revealedText = 
            `🎉 <b>Your Order #${orderId} VIP Access Link</b>\n\n` +
            `📦 <b>Product:</b> ${escapeTelegramHtml(productTitle)}\n\n` +
            `🔗 <b>VIP Access Link:</b>\n` +
            `👉 <b>${channelLink}</b>\n\n` +
            `⏳ <b>SELF-DESTRUCT ACTIVE:</b>\n` +
            `This message will be <b>permanently deleted in 2 minutes</b> from this chat!\n\n` +
            `💬 24/7 Lifetime Replacement: @support`;

          if (cq.message) {
            await callTelegram('editMessageText', {
              chat_id: cq.message.chat.id,
              message_id: cq.message.message_id,
              text: revealedText,
              parse_mode: 'HTML',
              reply_markup: {
                inline_keyboard: [
                  [{ text: '🚀 Join / Access VIP Link Now', url: channelLink }],
                  [{ text: `💬 ${getSupportContact(receivingBot).label}`, url: getSupportContact(receivingBot).url }]
                ]
              }
            }, currentToken);

            // Schedule deletion after exactly 120 seconds (2 minutes)
            markUserMessagesAsRead(cq.message.chat.id, orderId);
            scheduleMessageDeletion(cq.message.chat.id, cq.message.message_id, 120);
          }

          return res.status(200).json({ ok: true });
        }

        // ── B. No-op button click (already processed) ──
        if (data === 'noop') {
          await callTelegram('answerCallbackQuery', {
            callback_query_id: cq.id,
            text: 'ℹ️ This order has already been verified & processed.'
          }, currentToken);
          return res.status(200).json({ ok: true });
        }

        // ── C. Admin Only Clicks (Approve / Reject) ──
        const isAuthorizedAdmin = authorizedAdmins.includes(userIdStr) || 
                                 (cq.message?.chat?.id && authorizedAdmins.includes(String(cq.message.chat.id)));

        if (!isAuthorizedAdmin) {
          await callTelegram('answerCallbackQuery', {
            callback_query_id: cq.id,
            text: '⚠️ You are not an authorized Admin for this bot!',
            show_alert: true
          }, currentToken);
          return res.status(200).json({ ok: true });
        }

        // ── Admin In-Bot Interactive Actions ──
        if (data.startsWith('edit_welcome_')) {
          const tgtBotId = data.replace('edit_welcome_', '') || String(currentBotId || '').replace(/^bot_/, '');
          const bMatch = allBots.find(b => b.botId === tgtBotId || b.id === tgtBotId || b.botId === `bot_${tgtBotId}`);
          const bUname = bMatch?.username || currentBotUsername || tgtBotId;

          await setPendingAdminAction(userIdStr, {
            action: 'awaiting_welcome_text',
            botId: `bot_${tgtBotId}`,
            expiresAt: Date.now() + 900000
          });

          await callTelegram('answerCallbackQuery', { callback_query_id: cq.id }, currentToken);

          await callTelegram('sendMessage', {
            chat_id: cq.message.chat.id,
            text:
              `✏️ <b>Edit Welcome Message for @${escapeTelegramHtml(bUname)}</b>\n\n` +
              `Send your new welcome message now as your next message.\n\n` +
              `💎 <i>Telegram Premium Custom Emojis, Bold, Italic, Links & formatting supported!</i>\n\n` +
              `<b>Available Placeholders:</b>\n` +
              `• <code>{name}</code> - Customer's name\n` +
              `• <code>{chat_id}</code> - Customer's Telegram ID\n` +
              `• <code>{bot_name}</code> - @${escapeTelegramHtml(bUname)}\n` +
              `• <code>{store_name}</code> - LinkAdda Online Store\n` +
              `• <code>{support}</code> - Support contact link\n\n` +
              `<i>Send your text now, or send /cancel to abort.</i>`,
            parse_mode: 'HTML',
            reply_markup: {
              inline_keyboard: [
                [{ text: '🌐 Set as Global (All Bots)', callback_data: 'edit_global_welcome' }],
                [{ text: '❌ Cancel', callback_data: 'cancel_admin_action' }]
              ]
            }
          }, currentToken);
          return res.status(200).json({ ok: true });
        }

        if (data === 'edit_global_welcome') {
          await setPendingAdminAction(userIdStr, {
            action: 'awaiting_global_welcome_text',
            expiresAt: Date.now() + 900000
          });

          await callTelegram('answerCallbackQuery', { callback_query_id: cq.id }, currentToken);

          await callTelegram('sendMessage', {
            chat_id: cq.message.chat.id,
            text:
              `🌐 <b>Set Global Welcome Message (All Bots)</b>\n\n` +
              `Send the welcome message that will be used by <b>ALL connected fleet bots</b>.\n\n` +
              `💎 <i>Telegram Premium Custom Emojis, Bold, Italic, Links & formatting supported!</i>\n\n` +
              `<i>Send your text now, or send /cancel to abort.</i>`,
            parse_mode: 'HTML',
            reply_markup: {
              inline_keyboard: [
                [{ text: '❌ Cancel', callback_data: 'cancel_admin_action' }]
              ]
            }
          }, currentToken);
          return res.status(200).json({ ok: true });
        }

        if (data.startsWith('preview_welcome_')) {
          const tgtBotId = data.replace('preview_welcome_', '') || String(currentBotId || '').replace(/^bot_/, '');
          const welcomeInfo = getWelcomeMessageForBot(`bot_${tgtBotId}`);
          const bMatch = allBots.find(b => b.botId === tgtBotId || b.id === tgtBotId || b.botId === `bot_${tgtBotId}`);
          const bUname = bMatch?.username || currentBotUsername || tgtBotId;

          const preview = formatWelcomeTemplate(welcomeInfo.text, {
            name: user.first_name || 'VIP Member',
            chatId: user.id,
            botName: `@${bUname}`,
            storeName: 'LinkAdda Online Store',
            support: getSupportContact(receivingBot).url
          });

          await callTelegram('answerCallbackQuery', { callback_query_id: cq.id }, currentToken);

          await callTelegram('sendMessage', {
            chat_id: cq.message.chat.id,
            text: preview,
            parse_mode: 'HTML',
            reply_markup: {
              inline_keyboard: [
                [{ text: '🛍️ Open Store (VIP Content)', web_app: { url: getAppUrl(req) } }],
                [{ text: `💬 ${getSupportContact(receivingBot).label}`, url: getSupportContact(receivingBot).url }],
                [{ text: '✏️ Edit Welcome Message', callback_data: `edit_welcome_${tgtBotId}` }],
                [{ text: '⚙️ Admin Menu', callback_data: `admin_menu_${tgtBotId}` }]
              ]
            }
          }, currentToken);
          return res.status(200).json({ ok: true });
        }

        if (data.startsWith('reset_welcome_')) {
          const tgtBotId = data.replace('reset_welcome_', '') || String(currentBotId || '').replace(/^bot_/, '');
          const store = readBotStore();
          if (store.botWelcomeMessages) {
            delete store.botWelcomeMessages[`bot_${tgtBotId}`];
            delete store.botWelcomeMessages[tgtBotId];
            writeBotStore(store);
            try {
              const { url: sUrl, key: sKey } = getSupabaseConfig();
              fetch(`${sUrl}/rest/v1/site_settings`, {
                method: 'POST',
                headers: { 'apikey': sKey, 'Authorization': `Bearer ${sKey}`, 'Content-Type': 'application/json', 'Prefer': 'resolution=merge-duplicates' },
                body: JSON.stringify([{ key: 'tg_bot_welcome_messages', value: store.botWelcomeMessages, updated_at: new Date().toISOString() }])
              }).catch(() => {});
            } catch (_) {}
          }

          await callTelegram('answerCallbackQuery', {
            callback_query_id: cq.id,
            text: '🔄 Welcome message reset to Global Default!'
          }, currentToken);

          await callTelegram('sendMessage', {
            chat_id: cq.message.chat.id,
            text: `🔄 <b>Welcome message reset to Global Default!</b>\n\nThis bot will now use the Global Welcome Message configured in your Admin Panel.`,
            parse_mode: 'HTML',
            reply_markup: {
              inline_keyboard: [
                [{ text: '👁️ Test Live Preview', callback_data: `preview_welcome_${tgtBotId}` }],
                [{ text: '⚙️ Back to Admin Menu', callback_data: `admin_menu_${tgtBotId}` }]
              ]
            }
          }, currentToken);
          return res.status(200).json({ ok: true });
        }

        if (data.startsWith('start_broadcast_')) {
          const tgtBotId = data.replace('start_broadcast_', '') || String(currentBotId || '').replace(/^bot_/, '');
          const bMatch = allBots.find(b => b.botId === tgtBotId || b.id === tgtBotId || b.botId === `bot_${tgtBotId}`);
          const bUname = bMatch?.username || currentBotUsername || tgtBotId;

          await setPendingAdminAction(userIdStr, {
            action: 'awaiting_broadcast_msg',
            botId: `bot_${tgtBotId}`,
            expiresAt: Date.now() + 900000
          });

          await callTelegram('answerCallbackQuery', { callback_query_id: cq.id }, currentToken);

          await callTelegram('sendMessage', {
            chat_id: cq.message.chat.id,
            text:
              `📢 <b>Broadcast / Send Message to Customers</b>\n\n` +
              `Active Bot: <b>@${escapeTelegramHtml(bUname)}</b>\n\n` +
              `Send <b>ANY</b> message now that you want to deliver to customers:\n` +
              `• Normal text or formatted message\n` +
              `• 💎 Telegram Premium Custom Emojis\n` +
              `• Product photos, banners, or demo videos with captions\n` +
              `• Store links or Telegram links\n\n` +
              `<i>Send your message now, or type /cancel to abort.</i>`,
            parse_mode: 'HTML',
            reply_markup: {
              inline_keyboard: [
                [{ text: '❌ Cancel', callback_data: 'cancel_admin_action' }]
              ]
            }
          }, currentToken);
          return res.status(200).json({ ok: true });
        }

        if (data.startsWith('exec_bc_this_') || data.startsWith('exec_bc_all_')) {
          const isAll = data.startsWith('exec_bc_all_');
          const bcId = data.replace('exec_bc_all_', '').replace('exec_bc_this_', '');
          const store = readBotStore();
          let bcInfo = store.pendingBroadcasts?.[bcId];
          if (!bcInfo) {
            try {
              const bcMap = (await d1GetSetting('tg_pending_broadcasts')) || {};
              bcInfo = bcMap[bcId];
            } catch (_) {}
          }

          if (!bcInfo) {
            await callTelegram('answerCallbackQuery', {
              callback_query_id: cq.id,
              text: '⚠️ Broadcast session expired or not found. Please send the message again.',
              show_alert: true
            }, currentToken);
            return res.status(200).json({ ok: true });
          }

          if (store.pendingBroadcasts) delete store.pendingBroadcasts[bcId];
          writeBotStore(store);
          try {
            const bcMap = (await d1GetSetting('tg_pending_broadcasts')) || {};
            if (bcMap[bcId]) {
              delete bcMap[bcId];
              await d1SetSetting('tg_pending_broadcasts', bcMap);
            }
          } catch (_) {}

          await callTelegram('answerCallbackQuery', {
            callback_query_id: cq.id,
            text: '🚀 Broadcast started! Delivering messages now...'
          }, currentToken);

          const statusMsg = await callTelegram('sendMessage', {
            chat_id: cq.message.chat.id,
            text: `⏳ <b>Broadcasting in progress...</b>\nPlease wait while messages are delivered.`,
            parse_mode: 'HTML'
          }, currentToken);

          const statusMsgId = statusMsg?.result?.message_id;

          const allUsers = await getAllBotUsers();
          const cleanTgtId = String(bcInfo.targetBotId).replace(/^bot_/, '');
          const bMatch = allBots.find(b => b.botId === cleanTgtId || b.id === cleanTgtId || b.botId === `bot_${cleanTgtId}`);
          
          let recipients = [];
          if (isAll) {
            recipients = allUsers;
          } else {
            recipients = allUsers.filter(u => doesUserBelongToFleetBot(u, bMatch || { botId: `bot_${cleanTgtId}`, id: cleanTgtId }, allBots));
          }

          let delivered = 0;
          let failed = 0;
          const startTime = Date.now();

          for (const u of recipients) {
            const uid = String(u.id);
            if (!uid || authorizedAdmins.includes(uid)) continue;

            try {
              const res = await callTelegram('copyMessage', {
                chat_id: uid,
                from_chat_id: bcInfo.fromChatId,
                message_id: bcInfo.messageId
              }, currentToken);

              if (res && res.ok) {
                delivered++;
              } else {
                failed++;
              }
            } catch (_) {
              failed++;
            }

            // Anti-flood rate limiting: 35ms pause between messages
            await new Promise(r => setTimeout(r, 35));
          }

          const elapsedSec = Math.round((Date.now() - startTime) / 1000);
          const finalReport =
            `✅ <b>Broadcast Completed!</b>\n\n` +
            `🎯 <b>Target:</b> ${isAll ? 'All Connected Fleet Bots' : `@${bMatch?.username || cleanTgtId}`}\n` +
            `👥 <b>Recipients:</b> ${recipients.length}\n` +
            `📥 <b>Delivered:</b> ${delivered}\n` +
            `${failed > 0 ? `⚠️ <b>Failed / Blocked:</b> ${failed}\n` : ''}` +
            `⏱️ <b>Time:</b> ${elapsedSec}s`;

          if (statusMsgId) {
            await callTelegram('editMessageText', {
              chat_id: cq.message.chat.id,
              message_id: statusMsgId,
              text: finalReport,
              parse_mode: 'HTML',
              reply_markup: {
                inline_keyboard: [
                  [{ text: '⚙️ Admin Control Center', callback_data: `admin_menu_${cleanTgtId}` }]
                ]
              }
            }, currentToken);
          } else {
            await callTelegram('sendMessage', {
              chat_id: cq.message.chat.id,
              text: finalReport,
              parse_mode: 'HTML'
            }, currentToken);
          }

          return res.status(200).json({ ok: true });
        }

        if (data.startsWith('admin_menu_') || data === 'admin_menu') {
          const tgtBotId = data.replace('admin_menu_', '') || String(currentBotId || '').replace(/^bot_/, '');
          const bMatch = allBots.find(b => b.botId === tgtBotId || b.id === tgtBotId || b.botId === `bot_${tgtBotId}`);
          const bUname = bMatch?.username || currentBotUsername || tgtBotId;

          const welcomeInfo = getWelcomeMessageForBot(`bot_${tgtBotId}`);
          const statusLabel = welcomeInfo.isCustom ? '🟣 Custom (This bot)' : (welcomeInfo.isGlobal ? '🟢 Global Default' : '⚪ System Default');

          const allUsers = await getAllBotUsers();
          const thisSubs = allUsers.filter(u => doesUserBelongToFleetBot(u, bMatch || { botId: `bot_${tgtBotId}`, id: tgtBotId }, allBots)).length;

          await callTelegram('answerCallbackQuery', { callback_query_id: cq.id }, currentToken);

          await callTelegram('sendMessage', {
            chat_id: cq.message.chat.id,
            text:
              `⚙️ <b>Admin Control Center</b>\n\n` +
              `🤖 <b>Bot:</b> @${escapeTelegramHtml(bUname)}\n` +
              `👥 <b>Subscribers:</b> ${thisSubs} active users (${allUsers.length} total across fleet)\n` +
              `✉️ <b>Welcome Template:</b> ${statusLabel}\n\n` +
              `<i>Choose an action below:</i>`,
            parse_mode: 'HTML',
            reply_markup: {
              inline_keyboard: [
                [
                  { text: '✏️ Edit Welcome Message', callback_data: `edit_welcome_${tgtBotId}` },
                  { text: '📢 Send / Broadcast', callback_data: `start_broadcast_${tgtBotId}` }
                ],
                [
                  { text: '👁️ Test /start Preview', callback_data: `preview_welcome_${tgtBotId}` },
                  { text: '🔄 Reset Welcome', callback_data: `reset_welcome_${tgtBotId}` }
                ],
                [
                  { text: '🌐 Set Global Welcome (All Bots)', callback_data: 'edit_global_welcome' },
                  { text: '👥 Subscribers Overview', callback_data: `view_subs_${tgtBotId}` }
                ],
                [
                  { text: '🎬 Upload Demo Videos', callback_data: 'demo_menu_0' },
                  { text: '🛍️ Open Store (VIP Content)', web_app: { url: getAppUrl(req) } }
                ]
              ]
            }
          }, currentToken);
          return res.status(200).json({ ok: true });
        }

        if (data.startsWith('demo_menu_')) {
          const page = parseInt(data.replace('demo_menu_', ''), 10) || 0;
          const cleanCurrentId = String(currentBotId || '').replace(/^bot_/, '');
          await callTelegram('answerCallbackQuery', { callback_query_id: cq.id }, currentToken);
          await sendDemoProductPicker(cq.message.chat.id, page, currentToken, cq.message.message_id, cleanCurrentId);
          return res.status(200).json({ ok: true });
        }

        if (data.startsWith('adp_')) {
          const targetProdId = data.replace('adp_', '').trim();
          await callTelegram('answerCallbackQuery', { callback_query_id: cq.id, text: '🎬 Ready for demo videos!' }, currentToken);
          await startDemoUploadSession(cq.message.chat.id, userIdStr, targetProdId, currentBotId || '', currentToken);
          return res.status(200).json({ ok: true });
        }

        if (data.startsWith('dtest_')) {
          const targetProdId = data.replace('dtest_', '').trim();
          const prodRow = await d1First('SELECT id, title, data FROM products WHERE id = ? OR slug = ? LIMIT 1', [targetProdId, targetProdId], 'products').catch(() => null);
          const list = Array.isArray(prodRow?.data?.demoVideos) ? prodRow.data.demoVideos : [];
          if (!list.length) {
            await callTelegram('answerCallbackQuery', { callback_query_id: cq.id, text: 'No saved demo videos yet.', show_alert: true }, currentToken);
            return res.status(200).json({ ok: true });
          }
          await callTelegram('answerCallbackQuery', { callback_query_id: cq.id, text: `Sending ${list.length} demo(s)...` }, currentToken);
          for (let i = 0; i < Math.min(list.length, 10); i++) {
            const v = list[i];
            const val = v?.fileId || v?.file_id || v?.url || '';
            if (!val) continue;
            const cap = `👁️ <b>Preview ${i + 1}/${list.length}</b> · ${escapeTelegramHtml(prodRow?.title || targetProdId)}`;
            if (v?.type === 'animation') {
              await callTelegram('sendAnimation', { chat_id: cq.message.chat.id, animation: val, caption: cap, parse_mode: 'HTML' }, currentToken).catch(() => {});
            } else {
              await callTelegram('sendVideo', { chat_id: cq.message.chat.id, video: val, caption: cap, parse_mode: 'HTML', supports_streaming: true }, currentToken).catch(() => {});
            }
          }
          return res.status(200).json({ ok: true });
        }

        if (data.startsWith('dclr_')) {
          const targetProdId = data.replace('dclr_', '').trim();
          await withProductDemoLock(targetProdId, async () => {
            const prodRow = await d1First('SELECT id, title, data FROM products WHERE id = ? OR slug = ? LIMIT 1', [targetProdId, targetProdId], 'products');
            if (prodRow) {
              const prevData = { ...(prodRow.data || {}), demoVideos: [] };
              await d1Run('UPDATE products SET data = ?, updated_at = ? WHERE id = ?', [JSON.stringify(prevData), new Date().toISOString(), prodRow.id]);
              syncStoreCacheToR2().catch(() => {});
            }
          });
          await callTelegram('answerCallbackQuery', { callback_query_id: cq.id, text: '🗑️ Demo videos cleared!' }, currentToken);
          await startDemoUploadSession(cq.message.chat.id, userIdStr, targetProdId, currentBotId || '', currentToken);
          return res.status(200).json({ ok: true });
        }

        if (data === 'demo_done_upload') {
          const pending = await getPendingAdminAction(userIdStr);
          await clearPendingAdminAction(userIdStr);
          await callTelegram('answerCallbackQuery', { callback_query_id: cq.id, text: '✅ Upload completed!' }, currentToken);
          await callTelegram('sendMessage', {
            chat_id: cq.message.chat.id,
            text: `✅ <b>Demo Video Upload Finished!</b>\n${pending?.productTitle ? `Saved for <b>${escapeTelegramHtml(pending.productTitle)}</b>.` : ''} Videos never expire — only user chat messages auto-delete.`,
            parse_mode: 'HTML',
            reply_markup: {
              inline_keyboard: [
                [{ text: '🎬 Upload More / Other Product', callback_data: 'demo_menu_0' }],
                [{ text: '⚙️ Admin Control Center', callback_data: `admin_menu_${String(currentBotId || '').replace(/^bot_/, '')}` }]
              ]
            }
          }, currentToken);
          return res.status(200).json({ ok: true });
        }

        if (data.startsWith('view_subs_')) {
          const tgtBotId = data.replace('view_subs_', '') || String(currentBotId || '').replace(/^bot_/, '');
          const bMatch = allBots.find(b => b.botId === tgtBotId || b.id === tgtBotId || b.botId === `bot_${tgtBotId}`);
          const bUname = bMatch?.username || currentBotUsername || tgtBotId;

          const allUsers = await getAllBotUsers();
          const thisSubs = allUsers.filter(u => doesUserBelongToFleetBot(u, bMatch || { botId: `bot_${tgtBotId}`, id: tgtBotId }, allBots));

          await callTelegram('answerCallbackQuery', { callback_query_id: cq.id }, currentToken);

          const sampleNames = thisSubs.slice(0, 10).map((u, i) => `${i + 1}. ${escapeTelegramHtml(u.firstName || u.username || u.id)} (@${escapeTelegramHtml(u.username || 'user')})`).join('\n');

          await callTelegram('sendMessage', {
            chat_id: cq.message.chat.id,
            text:
              `👥 <b>Subscribers Overview</b>\n\n` +
              `🤖 <b>@${escapeTelegramHtml(bUname)}:</b> ${thisSubs.length} active customers\n` +
              `🌐 <b>Fleet Total:</b> ${allUsers.length} total customers\n\n` +
              `${sampleNames ? `<b>Recent Users:</b>\n${sampleNames}\n\n` : ''}` +
              `<i>Broadcast messages will reach all ${thisSubs.length} users of this bot!</i>`,
            parse_mode: 'HTML',
            reply_markup: {
              inline_keyboard: [
                [{ text: '📢 Send / Broadcast Message', callback_data: `start_broadcast_${tgtBotId}` }],
                [{ text: '⚙️ Back to Admin Menu', callback_data: `admin_menu_${tgtBotId}` }]
              ]
            }
          }, currentToken);
          return res.status(200).json({ ok: true });
        }

        if (data === 'cancel_admin_action' || data === 'cancel_bc') {
          await clearPendingAdminAction(userIdStr);

          await callTelegram('answerCallbackQuery', {
            callback_query_id: cq.id,
            text: '❌ Action cancelled.'
          }, currentToken);

          await callTelegram('sendMessage', {
            chat_id: cq.message.chat.id,
            text: '❌ <b>Action Cancelled.</b>',
            parse_mode: 'HTML'
          }, currentToken);
          return res.status(200).json({ ok: true });
        }

        if (data.startsWith('appr_')) {
          const orderId = data.replace('appr_', '');
          await callTelegram('answerCallbackQuery', {
            callback_query_id: cq.id,
            text: `✅ Order #${orderId} Approved!`
          }, currentToken);

          const triggerMessage = cq.message && cq.message.chat ? {
            chatId: String(cq.message.chat.id),
            messageId: cq.message.message_id,
            isPhoto: Boolean(cq.message.photo),
            caption: cq.message.caption || cq.message.text || `🚨 Order #${orderId}`,
            botToken: currentToken
          } : null;

          if (triggerMessage) {
            try {
              const store = readBotStore();
              if (!store.orderAdminMessages) store.orderAdminMessages = {};
              if (!store.orderAdminMessages[orderId]) store.orderAdminMessages[orderId] = [];
              const exists = store.orderAdminMessages[orderId].some(m => String(m.chatId) === triggerMessage.chatId && String(m.messageId) === String(triggerMessage.messageId));
              if (!exists) {
                store.orderAdminMessages[orderId].push({
                  ...triggerMessage,
                  sentAt: Date.now()
                });
                writeBotStore(store);
              }
            } catch (_) {}
          }

          await processOrderApproval(orderId, adminUser, triggerMessage);
          return res.status(200).json({ ok: true });
        }

        if (data.startsWith('rejc_')) {
          const orderId = data.replace('rejc_', '');
          await callTelegram('answerCallbackQuery', {
            callback_query_id: cq.id,
            text: `❌ Order #${orderId} Rejected!`
          }, currentToken);

          const triggerMessage = cq.message && cq.message.chat ? {
            chatId: String(cq.message.chat.id),
            messageId: cq.message.message_id,
            isPhoto: Boolean(cq.message.photo),
            caption: cq.message.caption || cq.message.text || `🚨 Order #${orderId}`,
            botToken: currentToken
          } : null;

          if (triggerMessage) {
            try {
              const store = readBotStore();
              if (!store.orderAdminMessages) store.orderAdminMessages = {};
              if (!store.orderAdminMessages[orderId]) store.orderAdminMessages[orderId] = [];
              const exists = store.orderAdminMessages[orderId].some(m => String(m.chatId) === triggerMessage.chatId && String(m.messageId) === String(triggerMessage.messageId));
              if (!exists) {
                store.orderAdminMessages[orderId].push({
                  ...triggerMessage,
                  sentAt: Date.now()
                });
                writeBotStore(store);
              }
            } catch (_) {}
          }

          await processOrderRejection(orderId, adminUser, triggerMessage);
          return res.status(200).json({ ok: true });
        }
      }

      return res.status(200).json({ ok: true });
    } catch (webhookErr) {
      console.error('Telegram webhook processing error:', webhookErr);
      return res.status(200).json({ ok: false, error: webhookErr.message });
    }
  }

  return res.status(200).json({ ok: true, message: 'LinkAdda Telegram Bot Endpoint Ready' });
}
