// ============================================================================
// LinkAdda Cloudflare R2 + D1 Universal Storefront Client
// ============================================================================

export const SUPABASE_URL = '';
export const SUPABASE_ANON_KEY = '';
export const R2_CACHE_BASE = 'https://pub-81f10c1135f54a719e5d96e8d7896960.r2.dev/cache';

function getApiBaseUrl() {
  if (typeof window !== 'undefined') {
    if (window.location.port === '5500' || window.location.port === '5501' || window.location.port === '5502' || window.location.protocol === 'file:') {
      return 'https://linkadda-online.onrender.com';
    }
    return '';
  }
  return 'https://linkadda-online.onrender.com';
}

const _r2MemCache = { catalog: null, catalogAt: 0, settings: null, settingsAt: 0 };
async function fetchR2CacheJson(kind) {
  const now = Date.now();
  if (kind === 'catalog' && _r2MemCache.catalog && (now - _r2MemCache.catalogAt < 15000)) {
    return _r2MemCache.catalog;
  }
  if (kind === 'settings' && _r2MemCache.settings && (now - _r2MemCache.settingsAt < 15000)) {
    return _r2MemCache.settings;
  }
  const url = `${R2_CACHE_BASE}/${kind}.json`;
  const res = await fetch(url);
  if (!res.ok) return null;
  const json = await res.json().catch(() => null);
  if (json) {
    if (kind === 'catalog') { _r2MemCache.catalog = json; _r2MemCache.catalogAt = now; }
    if (kind === 'settings') { _r2MemCache.settings = json; _r2MemCache.settingsAt = now; }
  }
  return json;
}

// Map RTDB paths like "products/prod_123" to { table, id, isSingleton }
export function parsePath(pathStr) {
  const clean = String(pathStr || '').replace(/^\/+|\/+$/g, '');
  const parts = clean.split('/').filter(Boolean);
  const node = parts[0] || '';
  const id = parts.slice(1).join('/');

  if (node === 'products') return { table: 'products', id, isSingleton: false };
  if (node === 'categories') return { table: 'categories', id, isSingleton: false };
  if (node === 'orders') return { table: 'orders', id, isSingleton: false };
  if (node === 'visitors') return { table: 'visitors', id, isSingleton: false };
  if (node === 'events') return { table: 'events', id, isSingleton: false };

  // Singletons: settings, payment, banner, hero, faq, testimonials, etc.
  return { table: 'site_settings', id: node, isSingleton: true };
}

export function ref(db, path = '') {
  return { path: String(path) };
}

export async function get(refObj) {
  const { table, id, isSingleton } = parsePath(refObj?.path || '');
  try {
    if (isSingleton) {
      const sJson = await fetchR2CacheJson('settings');
      const val = sJson?.settings?.[id] ?? null;
      return { exists: () => Boolean(val), val: () => val };
    }

    if (table === 'orders' && id) {
      const res = await fetch(`${getApiBaseUrl()}/api/orders?orderId=${encodeURIComponent(id)}`, { cache: 'no-store' });
      if (!res.ok) return { exists: () => false, val: () => null };
      const json = await res.json().catch(() => null);
      const ord = json?.order || null;
      if (!ord) return { exists: () => false, val: () => null };
      return { exists: () => true, val: () => ({ ...ord, id: ord.orderId || id }), key: ord.orderId || id };
    }

    if (table === 'products' || table === 'categories') {
      const cJson = await fetchR2CacheJson('catalog');
      const rows = Array.isArray(cJson?.[table]) ? cJson[table] : [];
      if (id) {
        const r = rows.find((item) => String(item.id) === String(id) || String(item.slug) === String(id));
        if (!r) return { exists: () => false, val: () => null };
        const val = { ...(r.data || {}), ...r, id: r.id };
        return { exists: () => true, val: () => val, key: r.id };
      }
      const data = {};
      rows.forEach((r) => {
        const d = { ...(r.data || {}) };
        data[r.id] = { ...d, ...r, id: r.id };
      });
      return { exists: () => Object.keys(data).length > 0, val: () => data };
    }

    return { exists: () => false, val: () => null };
  } catch (err) {
    console.warn('Storefront get notice:', err?.message);
    return { exists: () => false, val: () => null };
  }
}

export async function set(refObj, data) {
  const { table, id, isSingleton } = parsePath(refObj?.path || '');
  const apiBase = getApiBaseUrl();
  try {
    if (isSingleton) return;

    if (table === 'visitors') {
      const visId = String(data?.visitor_id || data?.visitorId || id || `vis_${Date.now()}`);
      const payload = {
        visitorId: visId,
        visitor_id: visId,
        page: data?.page || 'index',
        referrer: data?.referrer || 'direct',
        source: data?.source || (data?.isTg ? 'mini_app' : 'website'),
        name: data?.name || data?.tgName || '',
        username: data?.username || data?.tgUsername || '',
        tgUserId: data?.tgUserId || null,
        botId: data?.botId || null,
        botUsername: data?.botUsername || null,
        userAgent: (typeof navigator !== 'undefined' ? navigator.userAgent : '') || null,
        data: data || {}
      };
      fetch(`${apiBase}/api/track/visitor`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      }).catch(() => {});
      return;
    }

    if (table === 'events') {
      const evPayload = {
        event_type: data?.event_type || data?.type || 'order_click',
        product_id: data?.product_id || data?.productId || null,
        product_title: data?.product_title || data?.productTitle || data?.title || null,
        visitor_id: data?.visitor_id || data?.visitorId || null,
        source: data?.source || (data?.isTg ? 'mini_app' : 'website'),
        name: data?.name || data?.tgName || '',
        username: data?.username || data?.tgUsername || '',
        botId: data?.botId || null,
        botUsername: data?.botUsername || null,
        price_inr: data?.price_inr ?? data?.priceINR ?? null,
        price_usd: data?.price_usd ?? data?.priceUSD ?? null,
        page: data?.page || 'index',
        data: data || {}
      };
      fetch(`${apiBase}/api/track/event`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(evPayload)
      }).catch(() => {});
      return;
    }

    if (table === 'orders') {
      const orderId = String(id || data?.orderId || data?.id || `ORD-${Date.now()}`);
      await fetch(`${apiBase}/api/orders`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...(data || {}),
          id: orderId,
          orderId,
          productId: data?.productId || data?.product?.id || '',
          productTitle: data?.productTitle || data?.product?.title || '',
          amount: Number(data?.amount || data?.totalAmount || data?.product?.priceINR || 0),
        })
      });
      return;
    }
  } catch (err) {
    console.warn('Storefront set notice:', err?.message);
  }
}

export async function update(refObj, data) {
  const { id, isSingleton } = parsePath(refObj?.path || '');
  if (isSingleton || !id) return;
  try {
    const existingSnap = await get(refObj);
    const existing = existingSnap.val() || {};
    return set(refObj, { ...existing, ...data });
  } catch (err) {
    console.warn('Storefront update notice:', err?.message);
  }
}

export async function remove(refObj) {
  return;
}

export function push(refObj, value) {
  const { table } = parsePath(refObj?.path || '');
  let newId;
  if (table === 'orders') {
    newId = `ORD-${Date.now().toString(36).toUpperCase()}-${Math.random().toString(36).substring(2, 6).toUpperCase()}`;
  } else {
    newId = `${table ? table.slice(0, 4) : 'item'}_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
  }
  const newPath = refObj?.path ? `${refObj.path}/${newId}` : newId;
  const newRef = { path: newPath, key: newId };
  if (value !== undefined) {
    set(newRef, value).catch(() => {});
  }
  return newRef;
}

export function child(refObj, subPath) {
  const cleanSub = String(subPath || '').replace(/^\/+|\/+$/g, '');
  const combined = refObj?.path ? `${refObj.path}/${cleanSub}` : cleanSub;
  return { path: combined, key: cleanSub.split('/').pop() };
}

export function onValue(refObj, callback, errorCallback) {
  let isCancelled = false;
  let lastJson = null;
  const { table, id, isSingleton } = parsePath(refObj?.path || '');
  const isStaticCatalogNode = isSingleton || table === 'products' || table === 'categories' || table === 'site_settings' || !table;

  function tryGetCached() {
    if (typeof localStorage === 'undefined') return null;
    try {
      if (isSingleton || table === 'site_settings') {
        const raw = localStorage.getItem('linkadda_cached_settings');
        if (raw) {
          const s = JSON.parse(raw);
          if (s && s[id] !== undefined) return s[id];
        }
      }
      if (table === 'products') {
        const raw = localStorage.getItem('linkadda_cached_live_data_v6') || localStorage.getItem('linkadda_cached_live_data') || localStorage.getItem('linkadda_cached_live_data_v5');
        if (raw) {
          const parsed = JSON.parse(raw);
          if (parsed?.products && Object.keys(parsed.products).length > 0) {
            if (id) return parsed.products[id] || null;
            return parsed.products;
          }
        }
      }
      if (table === 'categories') {
        const raw = localStorage.getItem('linkadda_cached_live_data_v6') || localStorage.getItem('linkadda_cached_live_data') || localStorage.getItem('linkadda_cached_live_data_v5');
        if (raw) {
          const parsed = JSON.parse(raw);
          if (parsed?.categories && Object.keys(parsed.categories).length > 0) {
            if (id) return parsed.categories[id] || null;
            return parsed.categories;
          }
        }
      }
    } catch (_) {}
    return null;
  }

  async function poll() {
    if (isCancelled) return;
    if (typeof document !== 'undefined' && document.hidden) return;
    try {
      // 1. If static catalog node and we haven't loaded yet, check local cache first (0 KB network egress!)
      if (isStaticCatalogNode && lastJson === null) {
        const cached = tryGetCached();
        if (cached !== null) {
          lastJson = JSON.stringify(cached);
          callback({ exists: () => true, val: () => cached, key: id });
          return;
        }
      }

      // 2. Fallback to network get
      const snap = await get(refObj);
      if (isCancelled) return;
      const jsonStr = JSON.stringify(snap.val() || null);
      if (jsonStr !== lastJson) {
        lastJson = jsonStr;
        callback(snap);
      }
    } catch (e) {
      if (errorCallback) errorCallback(e);
    }
  }

  // Initial immediate call (loads from localStorage cache if available, 0 KB egress)
  poll();

  // Instant cross-tab & local update sync for static catalog nodes (0 KB network egress!)
  let storageHandler = null;
  let localUpdateHandler = null;
  if (typeof window !== 'undefined') {
    storageHandler = (e) => {
      if (isCancelled) return;
      if (e.key && (e.key.includes('cached_live_data') || e.key.includes('cached_settings') || e.key.includes('linkadda_'))) {
        if (isStaticCatalogNode) {
          const cached = tryGetCached();
          if (cached !== null) {
            const jsonStr = JSON.stringify(cached);
            if (jsonStr !== lastJson) {
              lastJson = jsonStr;
              callback({ exists: () => true, val: () => cached, key: id });
              return;
            }
          }
        }
        poll();
      }
    };
    window.addEventListener('storage', storageHandler);

    localUpdateHandler = () => {
      if (isCancelled) return;
      if (isStaticCatalogNode) {
        const cached = tryGetCached();
        if (cached !== null) {
          const jsonStr = JSON.stringify(cached);
          if (jsonStr !== lastJson) {
            lastJson = jsonStr;
            callback({ exists: () => true, val: () => cached, key: id });
          }
        }
      }
    };
    window.addEventListener('linkadda:catalog_updated', localUpdateHandler);
  }

  // Calm background polling ONLY for dynamic transactional tables (e.g., active orders/visitors)
  // NEVER spam 5-second polls for static catalog or settings (prevents 150MB+ daily egress bleed)
  let timer = null;
  if (!isStaticCatalogNode) {
    timer = setInterval(poll, 45000);
  }

  return () => {
    isCancelled = true;
    if (timer) clearInterval(timer);
    if (storageHandler && typeof window !== 'undefined') {
      window.removeEventListener('storage', storageHandler);
    }
    if (localUpdateHandler && typeof window !== 'undefined') {
      window.removeEventListener('linkadda:catalog_updated', localUpdateHandler);
    }
  };
}

// -------------------------------------------------------------
// ANONYMOUS / STOREFRONT AUTH ADAPTER
// -------------------------------------------------------------

function getStoredAnonUser() {
  try {
    let uid = localStorage.getItem('linkadda_anon_uid');
    if (!uid) {
      uid = 'anon_' + Date.now() + '_' + Math.random().toString(36).substring(2, 8);
      localStorage.setItem('linkadda_anon_uid', uid);
    }
    return {
      uid,
      isAnonymous: true,
      getIdToken: async () => 'anon_token_' + uid,
    };
  } catch (_) {
    return {
      uid: 'anon_guest',
      isAnonymous: true,
      getIdToken: async () => 'anon_token_guest',
    };
  }
}

const currentUser = getStoredAnonUser();

export const auth = {
  currentUser,
};

export async function signInAnonymously(authObj) {
  return { user: currentUser };
}

export function onAuthStateChanged(authObj, callback) {
  setTimeout(() => callback(currentUser), 0);
  return () => {};
}

// Global attachment for maximum backwards-compatibility with existing scripts
export const app = { name: 'LinkAdda Cloudflare D1+R2 App' };
export const db = { type: 'cloudflare_d1' };

if (typeof window !== 'undefined') {
  window.__linkaddaApp = app;
  window.__linkaddaAuth = auth;
  window.__linkaddaDb = db;
  window.__linkaddaDbRef = ref;
  window.__linkaddaDbGet = get;
  window.__linkaddaDbPush = push;
  window.__linkaddaDbSet = set;
  window.__linkaddaOnValue = onValue;

  window.ref = ref;
  window.get = get;
  window.set = set;
  window.push = push;
  window.onValue = onValue;

  window._fbDB = db;
  window._fbRef = ref;
  window._fbPush = push;
  window._fbSet = set;
  window._fbGet = get;
  window._fbOnValue = onValue;
  window._firebaseReady = true;

  window.__linkaddaAuthReady = Promise.resolve(currentUser);
  window.getFirebaseCatalogToken = async () => 'anon_token';

  // Dispatch the event that payment.html and other components wait for
  setTimeout(() => {
    window.dispatchEvent(new CustomEvent('linkadda-firebase-ready'));
  }, 10);
}
