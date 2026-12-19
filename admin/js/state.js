import { db, ref, onValue, get, set, update, remove, auth, onAuthStateChanged, query, limitToLast, adminD1RestFetch } from './firebase.js?v=20261208_d1v3';
import { RTDB_NODES } from './config.js?v=20261208_d1v3';
import { safeJson, slugify, uid } from './utils.js?v=20261208_d1v3';

if (typeof window !== 'undefined' && window.location.pathname.endsWith('.js')) {
  window.location.replace('/admin');
}

const CACHE_KEY = 'linkadda_admin_store_cache_v6';
const DELETED_ORDERS_KEY = 'linkadda_deleted_order_ids_v1';

export function getDeletedOrderIds() {
  try {
    const raw = localStorage.getItem(DELETED_ORDERS_KEY);
    if (raw) {
      const arr = JSON.parse(raw);
      if (Array.isArray(arr)) return new Set(arr.map(String));
    }
  } catch (_) {}
  return new Set();
}

export function markOrderDeleted(id) {
  if (!id) return;
  try {
    const set = getDeletedOrderIds();
    set.add(String(id));
    localStorage.setItem(DELETED_ORDERS_KEY, JSON.stringify(Array.from(set)));
  } catch (_) {}
}

export function unmarkOrderDeleted(id) {
  if (!id) return;
  try {
    const set = getDeletedOrderIds();
    set.delete(String(id));
    localStorage.setItem(DELETED_ORDERS_KEY, JSON.stringify(Array.from(set)));
  } catch (_) {}
}

function loadCachedStore() {
  const initial = {
    categories: {},
    products: {},
    events: {},
    banner: {},
    settings: {},
    payment: {},
    orders: {},
    analytics: {},
    media: {},
    visitors: {},
    customers: {},
    growth_config: {},
  };

  // 1. Seed from window.__preloadedCatalog immediately (instant 0ms bootstrap)
  try {
    const preCatalog = (typeof window !== 'undefined' && window.__preloadedCatalog) ? window.__preloadedCatalog : null;
    if (preCatalog && typeof preCatalog === 'object') {
      ['products', 'categories', 'banner'].forEach((k) => {
        if (preCatalog[k] && typeof preCatalog[k] === 'object' && Object.keys(preCatalog[k]).length > 0) {
          initial[k] = { ...preCatalog[k] };
        }
      });
    }
  } catch (_) {}

  // 2. Merge from live storefront cache if available
  try {
    const rawLive = localStorage.getItem('linkadda_cached_live_data');
    if (rawLive) {
      const parsedLive = JSON.parse(rawLive);
      if (parsedLive && typeof parsedLive === 'object') {
        ['products', 'categories', 'banner'].forEach((k) => {
          if (parsedLive[k] && typeof parsedLive[k] === 'object' && Object.keys(parsedLive[k]).length > 0) {
            initial[k] = { ...(initial[k] || {}), ...parsedLive[k] };
          }
        });
      }
    }
  } catch (_) {}

  // 3. Merge from admin's own saved cache (if it contains actual data)
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        Object.keys(initial).forEach((k) => {
          if (parsed[k] && typeof parsed[k] === 'object' && Object.keys(parsed[k]).length > 0) {
            initial[k] = { ...(initial[k] || {}), ...parsed[k] };
          }
        });
      }
    }
  } catch (_) {}

  // 3b. Merge customer checkout orders from local storage as reliable fallback
  try {
    const rawUserOrders = localStorage.getItem('linkadda_user_orders');
    if (rawUserOrders) {
      const userOrders = JSON.parse(rawUserOrders);
      if (Array.isArray(userOrders)) {
        if (!initial.orders || typeof initial.orders !== 'object') initial.orders = {};
        userOrders.forEach((o) => {
          if (o && (o.orderId || o.id)) {
            const oid = String(o.orderId || o.id);
            if (!initial.orders[oid]) {
              initial.orders[oid] = { id: oid, orderId: oid, ...o };
            }
          }
        });
      }
    }
  } catch (_) {}

  // 4. Sanitize store branding to prevent JaiGram crossover
  try {
    if (initial.settings && typeof initial.settings === 'object') {
      if (!initial.settings.siteName || /jaigram|jai/i.test(initial.settings.siteName)) {
        initial.settings.siteName = 'Linkadda Online';
      }
    }
    // Clean up any legacy JaiGram keys from localStorage
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && /jaigram/i.test(k)) {
        localStorage.removeItem(k);
      }
    }
  } catch (_) {}

  // 5. Clean up any corrupt slash keys (e.g. from previous batch updates)
  try {
    ['products', 'categories'].forEach((k) => {
      if (initial[k] && typeof initial[k] === 'object') {
        Object.keys(initial[k]).forEach((subKey) => {
          if (subKey.includes('/')) {
            delete initial[k][subKey];
          }
        });
      }
    });
  } catch (_) {}

  return initial;
}

const STORE = loadCachedStore();
const subscribers = new Set();
const activeUnsubs = new Map();
let emitTimer = null;
let saveCacheTimer = null;

function syncWebsiteCache() {
  try {
    const cleanProducts = {};
    Object.entries(STORE.products || {}).forEach(([id, p]) => {
      if (!p) return;
      let clean = { ...p };
      if (typeof clean.video === 'string' && clean.video.startsWith('data:')) clean.video = '';
      if (typeof clean.image === 'string' && clean.image.startsWith('data:')) clean.image = '';
      if (typeof clean.imageUrl === 'string' && clean.imageUrl.startsWith('data:')) clean.imageUrl = '';
      if (typeof clean.thumbnail === 'string' && clean.thumbnail.startsWith('data:')) clean.thumbnail = '';
      if (Array.isArray(clean.images)) clean.images = clean.images.filter((u) => typeof u === 'string' && !u.startsWith('data:'));
      if (Array.isArray(clean.galleryImages)) clean.galleryImages = clean.galleryImages.filter((u) => typeof u === 'string' && !u.startsWith('data:'));
      cleanProducts[id] = clean;
    });
    const liveCache = {
      categories: STORE.categories || {},
      products: cleanProducts,
      banner: STORE.banner || {},
      timestamp: Date.now(),
    };
    const payload = JSON.stringify(liveCache);
    try { localStorage.setItem('linkadda_cached_live_data', payload); } catch (_) {}
    try { localStorage.setItem('linkadda_cached_live_data_v5', payload); } catch (_) {}
    try { localStorage.setItem('linkadda_cached_live_data_v4', payload); } catch (_) {}
    if (STORE.payment) {
      try { localStorage.setItem('linkadda_payment_payment', JSON.stringify(STORE.payment)); } catch (_) {}
    }
    if (STORE.settings) {
      try { localStorage.setItem('linkadda_payment_settings', JSON.stringify(STORE.settings)); } catch (_) {}
    }
  } catch (_) {}
}

function saveStoreCache() {
  if (saveCacheTimer) return;
  saveCacheTimer = setTimeout(() => {
    saveCacheTimer = null;
    try {
      // Safety: Never let an empty products/categories object overwrite a rich saved cache in localStorage
      let cachedProducts = STORE.products || {};
      let cachedCategories = STORE.categories || {};
      if (!Object.keys(cachedProducts).length || !Object.keys(cachedCategories).length) {
        try {
          const raw = localStorage.getItem(CACHE_KEY);
          if (raw) {
            const p = JSON.parse(raw);
            if (!Object.keys(cachedProducts).length && p?.products && Object.keys(p.products).length > 0) {
              cachedProducts = p.products;
            }
            if (!Object.keys(cachedCategories).length && p?.categories && Object.keys(p.categories).length > 0) {
              cachedCategories = p.categories;
            }
          }
        } catch (_) {}
      }

      const updatedCache = {
        settings: STORE.settings || {},
        payment: STORE.payment || {},
        banner: STORE.banner || {},
        categories: cachedCategories,
        products: cachedProducts,
        orders: STORE.orders || {},
        events: STORE.events || {},
        visitors: STORE.visitors || {},
        customers: STORE.customers || {},
        analytics: STORE.analytics || {},
        timestamp: Date.now(),
      };
      localStorage.setItem(CACHE_KEY, JSON.stringify(updatedCache));
      syncWebsiteCache();
    } catch (_) {}
  }, 250);
}

let lastEmittedStateDigest = '';

function computeStateDigest() {
  try {
    const prodCount = STORE.products ? Object.keys(STORE.products).length : 0;
    const catCount = STORE.categories ? Object.keys(STORE.categories).length : 0;
    const orderCount = STORE.orders ? Object.keys(STORE.orders).length : 0;
    const visCount = STORE.visitors ? Object.keys(STORE.visitors).length : 0;
    const evCount = STORE.events ? Object.keys(STORE.events).length : 0;
    const srvVis = STORE.serverVisitorsCount || 0;
    const srvEv = STORE.serverEventsCount || 0;
    const settingsUp = STORE.settings?.updatedAt || 0;
    const paymentUp = STORE.payment?.updatedAt || 0;
    let orderSig = '';
    if (STORE.orders) {
      const keys = Object.keys(STORE.orders);
      const sample = keys.slice(0, 8).map((k) => {
        const o = STORE.orders[k];
        return `${k}:${o?.status || ''}:${o?.updated_at || o?.updatedAt || ''}`;
      });
      orderSig = sample.join('|');
    }
    return `${prodCount}_${catCount}_${orderCount}_${visCount}_${evCount}_${srvVis}_${srvEv}_${settingsUp}_${paymentUp}_${orderSig}`;
  } catch (_) {
    return String(Date.now());
  }
}

function emit(force = false) {
  if (emitTimer) clearTimeout(emitTimer);
  emitTimer = setTimeout(() => {
    emitTimer = null;
    const currentDigest = computeStateDigest();
    if (!force && currentDigest === lastEmittedStateDigest) {
      return;
    }
    lastEmittedStateDigest = currentDigest;
    requestAnimationFrame(() => {
      saveStoreCache();
      const snapshot = getSnapshot();
      subscribers.forEach((fn) => {
        try {
          fn(snapshot);
        } catch (err) {
          console.error('Subscriber error:', err);
        }
      });
    });
  }, 35);
}

export function emitImmediate() {
  if (emitTimer) {
    clearTimeout(emitTimer);
    emitTimer = null;
  }
  lastEmittedStateDigest = computeStateDigest();
  saveStoreCache();
  const snapshot = getSnapshot();
  subscribers.forEach((fn) => {
    try {
      fn(snapshot);
    } catch (err) {
      console.error('Subscriber error:', err);
    }
  });
}

export function getSnapshot() {
  const copy = {};
  for (const k in STORE) {
    copy[k] = typeof STORE[k] === 'object' && STORE[k] !== null ? { ...STORE[k] } : STORE[k];
  }
  return copy;
}

export function subscribe(fn) {
  subscribers.add(fn);
  fn(getSnapshot());
  return () => subscribers.delete(fn);
}

function attachNode(key, mode = 'collection') {
  const nodeName = RTDB_NODES[key];
  if (!nodeName) return;

  // Clean up previous subscription if any
  if (activeUnsubs.has(key)) {
    try {
      activeUnsubs.get(key)();
    } catch (_) {}
    activeUnsubs.delete(key);
  }

  try {
    const targetRef = ref(db, nodeName);

    const unsub = onValue(
      targetRef,
      (snap) => {
        if (snap && snap.exists && snap.exists() && snap.val()) {
          const val = snap.val();
          if (['orders', 'visitors', 'events'].includes(key)) {
            if (!STORE[key] || typeof STORE[key] !== 'object') STORE[key] = {};
            if (val && typeof val === 'object') {
              STORE[key] = { ...val };
            }
            emit();
          } else if (key === 'products' || key === 'categories') {
            // SAFE CATALOG MERGE: Keep existing catalog items intact and merge updates
            if (!STORE[key] || typeof STORE[key] !== 'object') STORE[key] = {};
            if (val && typeof val === 'object') {
              const incomingCount = Object.keys(val).length;
              if (incomingCount > 0) {
                Object.entries(val).forEach(([itemId, itemData]) => {
                  if (itemData && typeof itemData === 'object') {
                    STORE[key][itemId] = { ...(STORE[key][itemId] || {}), ...itemData, id: itemId };
                  }
                });
                emit();
              }
            }
          } else if (typeof val === 'object' && Object.keys(val).length > 0) {
            STORE[key] = val;
            emit();
          } else if (mode === 'singleton') {
            STORE[key] = val;
            emit();
          }
        }
        // NOTE: Never wipe store if snapshot is missing or transiently offline
      },
      (err) => {
        console.warn(`RTDB node ${key} subscription notice:`, err?.message || err);
      }
    );
    activeUnsubs.set(key, unsub);
  } catch (err) {
    console.warn(`Attach node ${key} error:`, err);
  }
}

// Seamless on-demand fetch of all historical orders if requested by admin
export async function loadAllHistoricalOrders() {
  try {
    const snap = await get(ref(db, 'orders'));
    if (snap.exists() && snap.val()) {
      if (!STORE.orders || typeof STORE.orders !== 'object') STORE.orders = {};
      Object.assign(STORE.orders, snap.val());
      emitImmediate();
      return Object.keys(STORE.orders).length;
    }
  } catch (err) {
    console.warn('loadAllHistoricalOrders note:', err);
  }
  return 0;
}
if (typeof window !== 'undefined') {
  window.loadAllHistoricalOrders = loadAllHistoricalOrders;
}

function getAdminBearerToken() {
  const FALLBACK = 'cc3843b7abd7d382223640a8556e175a60781c794637c85ca28ec035036b644b';
  try {
    const direct = localStorage.getItem('linkadda_admin_token') || sessionStorage.getItem('linkadda_admin_token');
    if (direct && direct.trim().length > 10) return direct.trim();
    const raw = localStorage.getItem('linkadda_admin_session') || sessionStorage.getItem('linkadda_admin_session');
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed?.token) return String(parsed.token).trim();
    }
  } catch (_) {}
  return FALLBACK;
}

let _bootstrapInFlight = null;
export async function bootstrapAdminStore(force = false) {
  if (_bootstrapInFlight && !force) return _bootstrapInFlight;
  _bootstrapInFlight = (async () => {
    try {
      const base = (typeof window !== 'undefined' && window.location.port && window.location.port !== '80' && window.location.port !== '443' && window.location.port !== '3000')
        ? 'https://linkadda-online.onrender.com'
        : '';
      const res = await fetch(`${base}/api/admin/db`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${getAdminBearerToken()}`
        },
        body: JSON.stringify({ action: 'bootstrap' })
      });
      if (!res.ok) return false;
      const boot = await res.json();
      if (!boot || !boot.ok) return false;

      if (boot.visitorsTotal > 0) STORE.serverVisitorsCount = boot.visitorsTotal;
      if (boot.eventsTotal > 0) STORE.serverEventsCount = boot.eventsTotal;
      if (boot.dailyStats && typeof boot.dailyStats === 'object') STORE.dailyStats = boot.dailyStats;

      // Products & Categories (authoritative replace so deleted/updated items match D1 100%)
      if (Array.isArray(boot.products) && boot.products.length > 0) {
        const nextProds = {};
        boot.products.forEach((r) => {
          const d = { ...(r.data || {}) };
          nextProds[r.id] = { ...d, ...r, id: r.id, timestamp: d.timestamp || (r.created_at ? new Date(r.created_at).getTime() : Date.now()) };
        });
        STORE.products = nextProds;
      }
      if (Array.isArray(boot.categories) && boot.categories.length > 0) {
        const nextCats = {};
        boot.categories.forEach((r) => {
          const d = { ...(r.data || {}) };
          nextCats[r.id] = { ...d, ...r, id: r.id };
        });
        STORE.categories = nextCats;
      }

      // Orders
      if (Array.isArray(boot.orders)) {
        const deletedIds = getDeletedOrderIds();
        const nextOrders = {};
        boot.orders.forEach((r) => {
          const oid = String(r.id || '');
          const rawOid = String(r.order_id || r.data?.orderId || '');
          if (deletedIds.has(oid) || (rawOid && deletedIds.has(rawOid))) return;
          const d = { ...(r.data || {}) };
          if (['approved', 'rejected', 'paid', 'completed', 'trash'].includes(r.status)) {
            d.status = r.status;
            d.orderStatus = r.status;
            d.paymentStatus = r.status;
            d.verified = r.status === 'approved' || r.status === 'paid';
            d.isPaid = r.status === 'approved' || r.status === 'paid';
          }
          nextOrders[r.id] = { ...d, ...r, id: r.id, timestamp: d.timestamp || (r.created_at ? new Date(r.created_at).getTime() : Date.now()) };
        });
        STORE.orders = nextOrders;
      }

      // Events
      const allEv = [...(Array.isArray(boot.nonViewEvents) ? boot.nonViewEvents : []), ...(Array.isArray(boot.viewEvents) ? boot.viewEvents : [])];
      if (allEv.length > 0) {
        const nextEv = {};
        allEv.forEach((r) => {
          const p = (r.data && typeof r.data === 'object') ? r.data : {};
          nextEv[r.id] = {
            ...p, ...r, id: r.id,
            type: r.event_type || p.type || p.event_type || 'order_click',
            eventType: r.event_type || p.eventType || p.event_type || 'order_click',
            productId: r.product_id || p.productId || p.product_id || null,
            productTitle: r.product_title || p.productTitle || p.product_title || p.title || null,
            visitorId: r.visitor_id || p.visitorId || p.visitor_id || null,
            source: p.source || (p.isTg ? 'mini_app' : 'website'),
            name: p.name || p.tgName || '',
            username: p.username || p.tgUsername || '',
            timestamp: p.timestamp || (r.created_at ? new Date(r.created_at).getTime() : Date.now()),
            date: r.created_at ? r.created_at.slice(0, 10) : new Date().toISOString().slice(0, 10),
            page: p.page || 'index'
          };
        });
        STORE.events = nextEv;
      }

      // Visitors
      if (Array.isArray(boot.visitors) && boot.visitors.length > 0) {
        const nextVis = {};
        boot.visitors.forEach((r) => {
          const p = (r.data && typeof r.data === 'object') ? r.data : {};
          nextVis[r.id] = {
            ...p, ...r, id: r.id,
            visitorId: p.visitorId || r.visitor_id || p.visitor_id || r.id,
            source: (p.source && p.source !== 'website') ? p.source : 'mini_app',
            name: p.name || p.tgName || '',
            username: p.username || p.tgUsername || '',
            tgUserId: p.tgUserId || null,
            botId: p.botId || null,
            botUsername: p.botUsername || null,
            timestamp: p.timestamp || (r.created_at ? new Date(r.created_at).getTime() : Date.now()),
            date: r.created_at ? r.created_at.slice(0, 10) : new Date().toISOString().slice(0, 10),
            page: p.page || r.page || 'index',
            referrer: p.referrer || r.referrer || 'direct'
          };
        });
        STORE.visitors = nextVis;
      }

      // Site settings (banner, settings, payment, customers, media + Telegram settings cache)
      if (Array.isArray(boot.siteSettings)) {
        if (typeof window !== 'undefined') {
          window.__adminBootSiteSettings = boot.siteSettings;
          window.dispatchEvent(new CustomEvent('linkadda:boot-settings', { detail: boot.siteSettings }));
        }
        boot.siteSettings.forEach((row) => {
          if (['banner', 'settings', 'payment', 'customers', 'media', 'reviews', 'growth_config'].includes(row.key) && row.value && typeof row.value === 'object') {
            STORE[row.key] = row.value;
          }
        });
      }

      emitImmediate();
      return true;
    } catch (err) {
      console.warn('bootstrapAdminStore fallback:', err);
      return false;
    } finally {
      _bootstrapInFlight = null;
    }
  })();
  return _bootstrapInFlight;
}

let isRealtimeStarted = false;
export function startRealtime(force = false) {
  if (isRealtimeStarted && !force) return;
  isRealtimeStarted = true;
  // Single fast gzipped bootstrap request instead of 25+ concurrent startup calls
  bootstrapAdminStore(force).then((ok) => {
    if (!ok) {
      syncAllFromFirebase(true).catch(() => {});
      syncOrdersEventsVisitors(true).catch(() => {});
    }
  });
}

let isSyncingFirebase = false;
let lastSyncFirebaseTime = 0;

export async function syncAllFromFirebase(force = false) {
  if (isSyncingFirebase) return;
  const now = Date.now();
  if (!force && now - lastSyncFirebaseTime < 5000) return;
  isSyncingFirebase = true;
  lastSyncFirebaseTime = now;

  try {
    const targets = ['products', 'categories', 'customers', 'payment', 'settings', 'media', 'banner', 'growth_config'];

    // Direct D1 REST Hydration (orders, visitors, events are handled exclusively by syncOrdersEventsVisitors)
    let token = null;
    if (auth.currentUser) {
      try {
        token = await auth.currentUser.getIdToken();
      } catch (_) {}
    }
    const results = await Promise.allSettled(
      targets.map(async (key) => {
        try {
          if (key === 'products' || key === 'categories' || key === 'orders') {
            let rows = [];
            try {
              let q = `/rest/v1/${key}?select=*`;
              if (key === 'orders') {
                q = `/rest/v1/orders?select=id,order_id,customer_name,customer_email,customer_phone,product_id,product_title,amount,currency,payment_method,payment_proof,utr,status,created_at,updated_at,data&order=created_at.desc&limit=500`;
              } else if (key === 'products') {
                q = `/rest/v1/products?select=id,slug,title,price_inr,price_usd,original_price_inr,original_price_usd,rating,badge,image,images,gallery_images,status,category,display_order,created_at,updated_at,data&order=display_order.asc&limit=1000`;
              } else if (key === 'categories') {
                q = `/rest/v1/categories?select=id,slug,name,image,badge,display_order,updated_at,data&order=display_order.asc&limit=500`;
              }
              const res = await adminD1RestFetch(q);
              if (res.ok) {
                const fetched = await res.json();
                if (Array.isArray(fetched) && fetched.length > 0) rows = fetched;
              }
            } catch (_) {}

            if (!rows.length) return null;
            const data = {};
            rows.forEach(r => {
              const d = { ...(r.data || {}) };
              if (r.status === 'approved' || r.status === 'rejected' || r.status === 'paid' || r.status === 'completed') {
                d.status = r.status;
                d.orderStatus = r.status;
                d.paymentStatus = r.status;
                d.verified = r.status === 'approved' || r.status === 'paid';
                d.isPaid = r.status === 'approved' || r.status === 'paid';
              }
              const parsedTime = d.timestamp || (r.created_at ? new Date(r.created_at).getTime() : Date.now());
              data[r.id] = { ...d, ...r, id: r.id, timestamp: parsedTime };
            });
            return { key, data };
          }
          if (key === 'visitors') {
            const queryFields = 'id,visitor_id,page,referrer,created_at,data';
            const res = await adminD1RestFetch(`/rest/v1/visitors?select=${queryFields}&order=created_at.desc&limit=1000`, { headers: { Prefer: 'count=exact' } });
            if (!res.ok) return null;
            const cr = res.headers.get('content-range') || '';
            const totalCount = parseInt(cr.split('/')[1], 10) || 0;
            if (totalCount > 0) STORE.serverVisitorsCount = totalCount;
            let rows = await res.json().catch(() => []);
            if (totalCount > 1000) {
              const extraOffsets = [];
              for (let off = 1000; off < Math.min(totalCount, 10000); off += 1000) extraOffsets.push(off);
              const extraPages = await Promise.allSettled(
                extraOffsets.map(off => adminD1RestFetch(`/rest/v1/visitors?select=${queryFields}&order=created_at.desc&limit=1000&offset=${off}`).then(r => r.ok ? r.json() : []))
              );
              extraPages.forEach(p => { if (p.status === 'fulfilled' && Array.isArray(p.value)) rows = rows.concat(p.value); });
            }
            const data = {};
            if (Array.isArray(rows)) {
              rows.forEach(r => {
                const p = (r.data && typeof r.data === 'object') ? r.data : {};
                data[r.id] = {
                  ...p,
                  ...r,
                  id: r.id,
                  visitorId: p.visitorId || r.visitor_id || p.visitor_id || r.id,
                  source: p.source || (p.isTg ? 'mini_app' : 'website'),
                  name: p.name || p.tgName || '',
                  username: p.username || p.tgUsername || '',
                  tgUserId: p.tgUserId || null,
                  botId: p.botId || null,
                  botUsername: p.botUsername || null,
                  timestamp: p.timestamp || (r.created_at ? new Date(r.created_at).getTime() : Date.now()),
                  date: r.created_at ? r.created_at.slice(0, 10) : new Date().toISOString().slice(0, 10),
                  page: p.page || r.page || 'index',
                  referrer: p.referrer || r.referrer || 'direct'
                };
              });
            }
            return { key, data };
          }
          if (key === 'events') {
            const queryFields = 'id,event_type,product_id,product_title,visitor_id,created_at,data';
            const [intRes, viewRes] = await Promise.allSettled([
              adminD1RestFetch(`/rest/v1/events?select=${queryFields}&event_type=neq.product_view&order=created_at.desc&limit=1000`, { headers: { Prefer: 'count=exact' } }),
              adminD1RestFetch(`/rest/v1/events?select=${queryFields}&event_type=eq.product_view&order=created_at.desc&limit=1000`, { headers: { Prefer: 'count=exact' } })
            ]);
            let intRows = (intRes.status === 'fulfilled' && intRes.value.ok) ? await intRes.value.json().catch(() => []) : [];
            let viewRows = (viewRes.status === 'fulfilled' && viewRes.value.ok) ? await viewRes.value.json().catch(() => []) : [];
            if (intRes.status === 'fulfilled' && intRes.value.ok) {
              const cr = intRes.value.headers.get('content-range') || '';
              const intTotal = parseInt(cr.split('/')[1], 10) || 0;
              if (intTotal > 0) STORE.serverEventsCount = intTotal;
              if (intTotal > 1000) {
                const extraOffsets = [];
                for (let off = 1000; off < Math.min(intTotal, 6000); off += 1000) extraOffsets.push(off);
                const extraPages = await Promise.allSettled(
                  extraOffsets.map(off => adminD1RestFetch(`/rest/v1/events?select=${queryFields}&event_type=neq.product_view&order=created_at.desc&limit=1000&offset=${off}`).then(r => r.ok ? r.json() : []))
                );
                extraPages.forEach(p => { if (p.status === 'fulfilled' && Array.isArray(p.value)) intRows = intRows.concat(p.value); });
              }
            }
            const rows = [...intRows, ...viewRows];
            const data = {};
            if (Array.isArray(rows)) {
              rows.forEach(r => {
                const p = (r.data && typeof r.data === 'object') ? r.data : {};
                data[r.id] = {
                  ...p,
                  ...r,
                  id: r.id,
                  type: r.event_type || p.type || p.event_type || 'order_click',
                  eventType: r.event_type || p.eventType || p.event_type || 'order_click',
                  productId: r.product_id || p.productId || p.product_id || null,
                  productTitle: r.product_title || p.productTitle || p.product_title || p.title || null,
                  visitorId: r.visitor_id || p.visitorId || p.visitor_id || null,
                  source: p.source || (p.isTg ? 'mini_app' : 'website'),
                  name: p.name || p.tgName || '',
                  username: p.username || p.tgUsername || '',
                  botId: p.botId || null,
                  botUsername: p.botUsername || null,
                  isLiked: p.isLiked !== undefined ? p.isLiked : (r.data?.isLiked !== undefined ? r.data.isLiked : true),
                  priceINR: p.priceINR ?? p.price_inr ?? r.price_inr ?? null,
                  priceUSD: p.priceUSD ?? p.price_usd ?? r.price_usd ?? null,
                  timestamp: p.timestamp || (r.created_at ? new Date(r.created_at).getTime() : Date.now()),
                  date: r.created_at ? r.created_at.slice(0, 10) : new Date().toISOString().slice(0, 10),
                  page: p.page || 'index'
                };
              });
            }
            return { key, data };
          }
          const res = await adminD1RestFetch(`/rest/v1/site_settings?key=eq.${encodeURIComponent(key)}&select=*`);
          if (!res.ok) return null;
          const rows = await res.json();
          if (rows && rows.length && rows[0].value) return { key, data: rows[0].value };
          return null;
        } catch (_) {
          return null;
        }
      })
    );

    let hasChange = false;
    results.forEach((outcome) => {
      if (outcome.status === 'fulfilled' && outcome.value && outcome.value.data && typeof outcome.value.data === 'object') {
        const { key, data } = outcome.value;
        const count = Object.keys(data).length;
        if (count > 0) {
          if (['orders', 'visitors', 'events'].includes(key)) {
            if (!STORE[key] || typeof STORE[key] !== 'object') STORE[key] = {};
            STORE[key] = { ...data };
            hasChange = true;
          } else if (key === 'products' || key === 'categories') {
            if (!STORE[key] || typeof STORE[key] !== 'object') STORE[key] = {};
            Object.entries(data).forEach(([itemId, itemData]) => {
              if (itemData && typeof itemData === 'object') {
                STORE[key][itemId] = { ...(STORE[key][itemId] || {}), ...itemData, id: itemId };
              }
            });
            hasChange = true;
          } else {
            STORE[key] = data;
            hasChange = true;
          }
        }
      }
    });

    if (hasChange) {
      emitImmediate();
    }
  } catch (err) {
    console.warn('syncAllFromFirebase warning:', err);
  } finally {
    isSyncingFirebase = false;
  }
}

// Proactively start listeners on load
startRealtime();

// Automatically bind listeners to auth state transitions
onAuthStateChanged(auth, (user) => {
  if (user && !isRealtimeStarted) {
    startRealtime();
  }
});

function isSingleton(node) {
  return ['hero', 'banner', 'settings', 'payment', 'analytics'].includes(node);
}

function nodeRef(node, id = null) {
  if (!RTDB_NODES[node]) throw new Error(`Unknown node: ${node}`);
  return id ? ref(db, `${RTDB_NODES[node]}/${id}`) : ref(db, RTDB_NODES[node]);
}

async function upsertToSupabase(node, record) {
  return;
}

export async function saveRecord(node, id, data) {
  const payload = {
    ...data,
    id: id || data.id || uid(node),
    updatedAt: Date.now(),
  };
  if (!payload.createdAt) payload.createdAt = Date.now();
  if (isSingleton(node)) {
    STORE[node] = payload;
    emitImmediate();
    syncWebsiteCache();
    await set(nodeRef(node), payload);
    return payload;
  }
  if (!STORE[node]) STORE[node] = {};
  STORE[node][payload.id] = payload;
  emitImmediate();
  syncWebsiteCache();
  await set(nodeRef(node, payload.id), payload);
  upsertToSupabase(node, payload);
  return payload;
}

export async function createRecord(node, data) {
  const payload = {
    ...data,
    id: data.id || uid(node),
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };
  if (isSingleton(node)) {
    STORE[node] = payload;
    emitImmediate();
    syncWebsiteCache();
    await set(nodeRef(node), payload);
    return payload;
  }
  if (!STORE[node]) STORE[node] = {};
  STORE[node][payload.id] = payload;
  emitImmediate();
  syncWebsiteCache();
  await set(nodeRef(node, payload.id), payload);
  upsertToSupabase(node, payload);
  return payload;
}

export async function updateRecord(node, id, data) {
  if (isSingleton(node)) {
    const next = { ...(STORE[node] || {}), ...data, updatedAt: Date.now() };
    STORE[node] = next;
    emitImmediate();
    syncWebsiteCache();
    await set(nodeRef(node), next);
    return next;
  }
  let targetId = id;
  if (STORE[node] && !STORE[node][targetId]) {
    const foundKey = Object.keys(STORE[node]).find((k) => {
      const item = STORE[node][k];
      return item && (String(item.id) === String(id) || String(item.slug) === String(id));
    });
    if (foundKey) targetId = foundKey;
  }
  const current = STORE[node]?.[targetId] || {};
  const next = { ...current, ...data, id: current.id || targetId, updatedAt: Date.now() };
  if (!STORE[node]) STORE[node] = {};
  STORE[node][targetId] = next;
  emitImmediate();
  syncWebsiteCache();
  await update(nodeRef(node, targetId), { ...data, updatedAt: Date.now() });
  upsertToSupabase(node, next);

  if (node === 'orders') {
    const patchBody = {
      status: data.status || next.status || 'approved',
      updated_at: new Date().toISOString(),
      data: next
    };
    if (data.rejectionReason || data.rejection_reason || next.rejectionReason || next.rejection_reason) {
      patchBody.rejection_reason = data.rejectionReason || data.rejection_reason || next.rejectionReason || next.rejection_reason;
    }
    if (data.channelLink || data.downloadLink) {
      patchBody.channel_link = data.channelLink || data.downloadLink;
    }
    adminD1RestFetch(`/rest/v1/orders?or=(id.eq.${encodeURIComponent(targetId)},order_id.eq.${encodeURIComponent(targetId)})`, {
      method: 'PATCH',
      body: JSON.stringify(patchBody)
    }).catch(() => {});
  }
  return next;
}

export async function updateRecordsBatch(node, batchMap) {
  const nodeName = RTDB_NODES[node];
  if (!nodeName) throw new Error(`Unknown node: ${node}`);
  if (!STORE[node]) STORE[node] = {};

  // Clean up any existing corrupted slash-keys in STORE
  for (const k of Object.keys(STORE[node])) {
    if (k.includes('/')) {
      delete STORE[node][k];
    }
  }

  // Properly apply batch updates in memory (handling multi-path slash keys e.g. "prodId/displayOrder")
  for (const [key, value] of Object.entries(batchMap || {})) {
    if (key.includes('/')) {
      const slashIndex = key.indexOf('/');
      const recordId = key.slice(0, slashIndex);
      const field = key.slice(slashIndex + 1);
      if (!STORE[node][recordId]) {
        STORE[node][recordId] = { id: recordId };
      }
      STORE[node][recordId][field] = value;
    } else {
      STORE[node][key] = { ...(STORE[node][key] || {}), ...(value || {}) };
    }
  }
  emitImmediate();
  syncWebsiteCache();
  await update(ref(db, nodeName), batchMap);
  if (node === 'products' || node === 'categories') {
    const touchedIds = new Set();
    for (const key of Object.keys(batchMap || {})) {
      touchedIds.add(key.includes('/') ? key.slice(0, key.indexOf('/')) : key);
    }
    touchedIds.forEach(id => {
      if (STORE[node]?.[id]) upsertToSupabase(node, STORE[node][id]);
    });
  }
}

export async function deleteRecord(node, id, forcePermanent = false) {
  if (isSingleton(node)) {
    delete STORE[node];
    emitImmediate();
    syncWebsiteCache();
    await set(nodeRef(node), null);
    return;
  }
  if (!id) {
    console.warn(`deleteRecord called on ${node} without valid id`);
    return;
  }

  // Soft Delete / Move to Trash for orders (unless forcePermanent is explicitly true)
  if (node === 'orders' && !forcePermanent) {
    let matchedKey = id;
    if (STORE.orders) {
      if (STORE.orders[id]) {
        STORE.orders[id].status = 'trash';
        STORE.orders[id].orderStatus = 'trash';
        STORE.orders[id].paymentStatus = 'trash';
        STORE.orders[id].deletedAt = Date.now();
      } else {
        for (const k of Object.keys(STORE.orders)) {
          const o = STORE.orders[k];
          if (o && (String(o.id) === String(id) || String(o.orderId) === String(id))) {
            o.status = 'trash';
            o.orderStatus = 'trash';
            o.paymentStatus = 'trash';
            o.deletedAt = Date.now();
            matchedKey = k;
            break;
          }
        }
      }
    }

    try {
      const existingOrder = STORE.orders?.[matchedKey] || {};
      const mergedTrashData = { ...existingOrder, status: 'trash', orderStatus: 'trash', paymentStatus: 'trash', deletedAt: Date.now() };
      delete mergedTrashData.data;
      await adminD1RestFetch(`/rest/v1/orders?or=(id.eq.${encodeURIComponent(id)},order_id.eq.${encodeURIComponent(id)})`, {
        method: 'PATCH',
        body: JSON.stringify({
          status: 'trash',
          updated_at: new Date().toISOString(),
          data: mergedTrashData
        })
      });
    } catch (_) {}

    // Update RTDB status
    try {
      await update(nodeRef('orders', matchedKey), { status: 'trash', orderStatus: 'trash', paymentStatus: 'trash', deletedAt: Date.now() });
    } catch (_) {}

    // Synchronously update CACHE_KEY
    try {
      const raw = localStorage.getItem(CACHE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed?.orders?.[matchedKey]) {
          parsed.orders[matchedKey].status = 'trash';
          localStorage.setItem(CACHE_KEY, JSON.stringify(parsed));
        }
      }
    } catch (_) {}

    emitImmediate();
    syncWebsiteCache();
    return;
  }

  let targetKey = id;
  let alternateId = null;

  if (node === 'orders') {
    markOrderDeleted(id);
    // Also clean linkadda_user_orders immediately
    try {
      const rawUserOrders = localStorage.getItem('linkadda_user_orders');
      if (rawUserOrders) {
        const arr = JSON.parse(rawUserOrders);
        if (Array.isArray(arr)) {
          const filtered = arr.filter((o) => o && String(o.id) !== String(id) && String(o.orderId) !== String(id));
          localStorage.setItem('linkadda_user_orders', JSON.stringify(filtered));
        }
      }
    } catch (_) {}
  }

  if (STORE[node]) {
    if (STORE[node][id]) {
      const item = STORE[node][id];
      if (item?.orderId) alternateId = item.orderId;
      delete STORE[node][id];
    } else {
      // Find matching key if id was an alternate identifier (e.g. orderId or slug)
      for (const k of Object.keys(STORE[node])) {
        const item = STORE[node][k];
        if (item && (String(item.id) === String(id) || String(item.orderId) === String(id) || String(item.slug) === String(id))) {
          if (item?.id) alternateId = item.id;
          if (item?.orderId) markOrderDeleted(item.orderId);
          delete STORE[node][k];
          targetKey = k;
          break;
        }
      }
    }
    if (alternateId) markOrderDeleted(alternateId);

    // Synchronously clean CACHE_KEY so refresh right after delete does not bring it back
    try {
      const raw = localStorage.getItem(CACHE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed?.[node]?.[targetKey]) {
          delete parsed[node][targetKey];
        }
        if (alternateId && parsed?.[node]?.[alternateId]) {
          delete parsed[node][alternateId];
        }
        localStorage.setItem(CACHE_KEY, JSON.stringify(parsed));
      }
    } catch (_) {}

    emitImmediate();
    syncWebsiteCache();
  }

  if (targetKey) {
    try {
      await remove(nodeRef(node, targetKey));
    } catch (err) {
      console.warn(`Failed to delete ${node}/${targetKey}:`, err?.message || err);
    }
    if (alternateId && alternateId !== targetKey) {
      try {
        await remove(nodeRef(node, alternateId));
      } catch (_) {}
    }

    try {
      if (node === 'orders') {
        await Promise.allSettled([
          adminD1RestFetch(`/rest/v1/orders?id=eq.${encodeURIComponent(targetKey)}`, { method: 'DELETE' }),
          adminD1RestFetch(`/rest/v1/orders?order_id=eq.${encodeURIComponent(targetKey)}`, { method: 'DELETE' }),
          ...(alternateId ? [
            adminD1RestFetch(`/rest/v1/orders?id=eq.${encodeURIComponent(alternateId)}`, { method: 'DELETE' }),
            adminD1RestFetch(`/rest/v1/orders?order_id=eq.${encodeURIComponent(alternateId)}`, { method: 'DELETE' })
          ] : [])
        ]);
      } else if (node === 'products' || node === 'categories' || node === 'events' || node === 'visitors') {
        await adminD1RestFetch(`/rest/v1/${node}?id=eq.${encodeURIComponent(targetKey)}`, { method: 'DELETE' }).catch(() => {});
      }
    } catch (supaErr) {
      console.warn(`D1 permanent DELETE error for ${node}:`, supaErr);
    }
  }
}

export async function permanentDeleteOrder(id) {
  if (!id) return;
  return deleteRecord('orders', id, true);
}

export async function restoreOrder(id) {
  if (!id) return;
  unmarkOrderDeleted(id);
  if (STORE.orders) {
    let item = STORE.orders[id];
    if (!item) {
      for (const k of Object.keys(STORE.orders)) {
        const o = STORE.orders[k];
        if (o && (String(o.id) === String(id) || String(o.orderId) === String(id))) {
          item = o;
          break;
        }
      }
    }
    if (item) {
      item.status = 'pending';
      item.orderStatus = 'pending';
      item.paymentStatus = 'pending';
      delete item.deletedAt;
    }
  }

  try {
    let restoredItem = STORE.orders?.[id];
    if (!restoredItem && STORE.orders) {
      for (const k of Object.keys(STORE.orders)) {
        const o = STORE.orders[k];
        if (o && (String(o.id) === String(id) || String(o.orderId) === String(id))) {
          restoredItem = o;
          break;
        }
      }
    }
    const mergedRestoredData = { ...(restoredItem || {}), status: 'pending', orderStatus: 'pending', paymentStatus: 'pending', restoredAt: Date.now() };
    delete mergedRestoredData.data;
    await adminD1RestFetch(`/rest/v1/orders?or=(id.eq.${encodeURIComponent(id)},order_id.eq.${encodeURIComponent(id)})`, {
      method: 'PATCH',
      body: JSON.stringify({
        status: 'pending',
        updated_at: new Date().toISOString(),
        data: mergedRestoredData
      })
    });
  } catch (err) {
    console.warn('D1 restore order notice:', err);
  }

  emitImmediate();
  syncWebsiteCache();
}

export async function duplicateRecord(node, id) {
  const source = getItem(node, id);
  if (!source) throw new Error('Record not found');
  const clone = safeJson(source);
  clone.slug = `${slugify(clone.slug || clone.title || id)}-copy`;
  clone.title = clone.title ? `${clone.title} Copy` : clone.title;
  clone.id = uid(node);
  clone.createdAt = Date.now();
  clone.updatedAt = Date.now();
  if (isSingleton(node)) {
    await set(nodeRef(node), clone);
    return clone;
  }
  await set(nodeRef(node, clone.id), clone);
  return clone;
}

export function listCollection(node) {
  if ((node === 'products' || node === 'categories') && (!STORE[node] || Object.keys(STORE[node]).length === 0)) {
    try {
      const preCatalog = (typeof window !== 'undefined' && window.__preloadedCatalog) ? window.__preloadedCatalog : null;
      if (preCatalog && preCatalog[node] && typeof preCatalog[node] === 'object' && Object.keys(preCatalog[node]).length > 0) {
        STORE[node] = { ...preCatalog[node] };
      } else {
        const rawLive = typeof localStorage !== 'undefined' ? localStorage.getItem('linkadda_cached_live_data') : null;
        if (rawLive) {
          const parsedLive = JSON.parse(rawLive);
          if (parsedLive && parsedLive[node] && typeof parsedLive[node] === 'object' && Object.keys(parsedLive[node]).length > 0) {
            STORE[node] = { ...parsedLive[node] };
          }
        }
      }
    } catch (_) {}
  }
  const value = STORE[node] || {};
  return Object.entries(value).map(([id, item]) => ({ ...(item || {}), id }));
}

export function getItem(node, id) {
  if (!STORE[node] || !id) return null;
  if (STORE[node][id]) {
    const val = STORE[node][id];
    return typeof val === 'object' && val !== null ? { ...val, id: val.id || id } : val;
  }
  // Fallback search by id, orderId, or slug
  for (const [key, val] of Object.entries(STORE[node])) {
    if (val && typeof val === 'object' && (String(val.id) === String(id) || String(val.orderId) === String(id) || String(val.slug) === String(id))) {
      return { ...val, id: val.id || key };
    }
  }
  return null;
}

export function stats() {
  const products = Object.values(STORE.products || {}).filter((item) => item && item.status !== 'deleted').length;
  const categories = Object.values(STORE.categories || {}).filter((item) => item && item.status !== 'deleted').length;
  const orders = Object.values(STORE.orders || {}).filter((item) => {
    if (!item) return false;
    const st = String(item.status || item.orderStatus || '').toLowerCase();
    return st !== 'deleted' && st !== 'trash';
  });
  const visitors = Object.values(STORE.visitors || {}).filter(Boolean);
  const events = Object.values(STORE.events || {}).filter(Boolean);
  const formatLocalDate = (input) => {
    try {
      const d = input instanceof Date ? input : new Date(input);
      if (isNaN(d.getTime())) return '';
      const y = d.getFullYear();
      const m = String(d.getMonth() + 1).padStart(2, '0');
      const day = String(d.getDate()).padStart(2, '0');
      return `${y}-${m}-${day}`;
    } catch (_) {
      return '';
    }
  };

  const today = formatLocalDate(new Date());
  const isOrderClick = (item) => {
    if (!item) return false;
    const t = String(item.type || item.eventType || item.event_type || (item.data && (item.data.type || item.data.eventType)) || '').toLowerCase();
    return t === 'order_click' || t === 'buy_click' || t === 'checkout_click';
  };

  const matchesDate = (item, targetDate) => {
    if (!item) return false;
    const rawDate = item.date || item.created_at || item.createdAt || item.updated_at || item.updatedAt;
    if (rawDate) {
      if (typeof rawDate === 'string' && rawDate.slice(0, 10) === targetDate) return true;
      if (formatLocalDate(rawDate) === targetDate) return true;
    }
    const stamp = Number(item.timestamp || 0);
    if (stamp > 0 && formatLocalDate(stamp) === targetDate) return true;
    return false;
  };

  const isLike = (item) => {
    if (!item) return false;
    const t = String(item.type || item.eventType || item.event_type || (item.data && (item.data.type || item.data.eventType)) || '').toLowerCase();
    if (!t.includes('like')) return false;
    return item.isLiked !== undefined ? item.isLiked !== false : (item.data ? item.data.isLiked !== false : true);
  };

  const todaysOrders = orders.filter((item) => matchesDate(item, today)).length;
  const todaysVisitors = visitors.filter((item) => matchesDate(item, today)).length;
  const todaysClicks = events.filter((item) => matchesDate(item, today) && isOrderClick(item)).length;
  const totalLikes = events.filter(isLike).length;
  const todaysLikes = events.filter((item) => matchesDate(item, today) && isLike(item)).length;
  return {
    products,
    categories,
    orders: Math.max(orders.length, STORE.serverOrdersCount || 0),
    todaysOrders,
    visitors: Math.max(visitors.length, STORE.serverVisitorsCount || 0),
    todaysVisitors,
    clicks: Math.max(events.filter(isOrderClick).length, STORE.serverOrderClicksCount || 0),
    todaysClicks,
    totalLikes,
    todaysLikes,
    serverVisitorsCount: STORE.serverVisitorsCount || 0,
    serverEventsCount: STORE.serverEventsCount || 0,
    serverOrdersCount: STORE.serverOrdersCount || 0,
    serverOrderClicksCount: STORE.serverOrderClicksCount || 0,
    dailyStats: STORE.dailyStats || {},
  };
}

export function recentOrders(limit = 6) {
  return Object.values(STORE.orders || {})
    .filter(Boolean)
    .sort((a, b) => {
      const ta = Number(a.timestamp) || (a.created_at ? new Date(a.created_at).getTime() : 0);
      const tb = Number(b.timestamp) || (b.created_at ? new Date(b.created_at).getTime() : 0);
      return tb - ta;
    })
    .slice(0, limit);
}

export function recentProducts(limit = 6) {
  return Object.values(STORE.products || {})
    .filter(Boolean)
    .sort((a, b) => (Number(b.updatedAt || b.createdAt || 0)) - (Number(a.updatedAt || a.createdAt || 0)))
    .slice(0, limit);
}

export function recentActivity(limit = 12) {
  const prettyPage = (page) => {
    const value = String(page || 'Visit').toLowerCase();
    if (value === 'index' || value === 'home' || value === 'homepage' || value === '/') return 'Storefront Home';
    if (value.includes('payment')) return 'Checkout / Payment';
    return page || 'Visit';
  };
  const allVisitors = listCollection('visitors') || [];
  const visMap = new Map();
  allVisitors.forEach((v) => {
    if (!v) return;
    const vd = v.data || {};
    const vid = String(v.visitor_id || v.visitorId || '').trim();
    if (!vid) return;
    const name = String(v.name || vd.name || vd.tgName || '').trim();
    const username = String(v.username || vd.username || vd.tgUsername || '').replace(/^@/, '').trim();
    const tgUserId = String(v.tgUserId || vd.tgUserId || '').trim();
    const botUsername = String(v.botUsername || v.bot_username || v.source_bot_username || vd.botUsername || vd.sourceBotUsername || '').replace(/^@/, '').trim();
    const botId = String(v.botId || v.bot_id || v.source_bot_id || vd.botId || vd.sourceBotId || '').trim();
    const rawSrc = String(v.source || vd.source || '').trim();
    const source = (rawSrc === 'mini_app' || rawSrc === 'mini_app_visit' || rawSrc === 'bot' || tgUserId || username || botUsername || botId) ? 'mini_app' : 'mini_app';
    const prev = visMap.get(vid);
    if (!prev || (!prev.username && username) || (!prev.name && name) || (!prev.botUsername && botUsername)) {
      visMap.set(vid, { name: name || prev?.name || '', username: username || prev?.username || '', tgUserId: tgUserId || prev?.tgUserId || '', botUsername: botUsername || prev?.botUsername || '', botId: botId || prev?.botId || '', source });
    }
  });

  const resolveActor = (item, fallbackData = {}) => {
    const d = item.data || fallbackData || {};
    const vid = String(item.visitor_id || item.visitorId || d.visitorId || d.visitor_id || '').trim();
    const visInfo = vid ? (visMap.get(vid) || {}) : {};
    const userName = String(item.customer_name || item.customerName || item.name || d.customerName || d.name || d.tgName || visInfo.name || '').trim();
    const userHandle = String(item.telegramUsername || item.username || d.telegramUsername || d.username || d.tgUsername || visInfo.username || '').replace(/^@/, '').trim();
    const tgUserId = String(item.telegramUserId || item.tgUserId || d.telegramUserId || d.tgUserId || visInfo.tgUserId || '').trim();
    const botUsername = String(item.botUsername || item.bot_username || item.source_bot_username || d.botUsername || d.sourceBotUsername || visInfo.botUsername || '').replace(/^@/, '').trim();
    const botId = String(item.botId || item.bot_id || item.source_bot_id || d.botId || d.sourceBotId || visInfo.botId || '').trim();
    const source = 'mini_app';
    return { userName, userHandle, tgUserId, visitorId: vid, botUsername, botId, source };
  };

  const orders = recentOrders(limit).map((item) => {
    const actor = resolveActor(item);
    return {
      type: 'order',
      title: item.package || item.title || item.product_title || item.productName || 'Order',
      meta: item.status || 'pending',
      status: item.status || 'pending',
      amount: item.amount || item.amountINR || '',
      ...actor,
      timestamp: Number(item.timestamp) || (item.created_at ? new Date(item.created_at).getTime() : Date.now()),
    };
  });

  const events = listCollection('events')
    .map((item) => {
      const d = item.data || {};
      const evType = String(item.type || item.eventType || item.event_type || d.eventType || 'event').trim();
      const rawTitle = String(item.product_title || item.productTitle || d.productTitle || item.package || item.title || item.label || '').trim();
      const fallbackTitle = evType === 'product_view' ? 'Viewed Product'
        : (evType === 'product_like' ? 'Liked Pack'
          : (evType === 'cart_add' ? 'Added to Cart'
            : (evType === 'order_click' ? 'Clicked Buy / Order' : 'Store Event')));
      const actor = resolveActor(item, d);
      return {
        type: evType,
        title: rawTitle || fallbackTitle,
        page: item.page || d.page || 'index',
        meta: item.page || d.page || actor.source || 'index',
        ...actor,
        timestamp: Number(item.timestamp) || (item.created_at ? new Date(item.created_at).getTime() : Date.now()),
      };
    })
    .sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0))
    .slice(0, limit);

  const visitors = allVisitors
    .map((item) => {
      const actor = resolveActor(item);
      return {
        type: 'visitor',
        title: prettyPage(item.page),
        page: item.page || 'index',
        meta: item.date || (item.created_at ? String(item.created_at).slice(0, 10) : ''),
        ...actor,
        timestamp: Number(item.timestamp) || (item.created_at ? new Date(item.created_at).getTime() : Date.now()),
      };
    })
    .sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0))
    .slice(0, limit);
  return [...orders, ...events, ...visitors]
    .sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0))
    .slice(0, limit);
}

// ── 2. HIGH-SPEED ORDERS, EVENTS & VISITORS SYNCHRONIZATION ENGINE (SUPABASE) ──
let isSyncingOrdersStream = false;
export async function syncOrdersEventsVisitors(isFull = false) {
  if (isSyncingOrdersStream && !isFull) return;
  isSyncingOrdersStream = true;
  try {
    const ordersLimit = isFull ? 500 : 30;
    const eventsLimit = isFull ? 1000 : 120;
    const visitorsLimit = isFull ? 1000 : 120;

    const countHeaders = { headers: { Prefer: 'count=exact' } };
    const [ordersRes, intEventsRes, viewEventsRes, visitorsRes, orderClicksCountRes] = await Promise.allSettled([
      adminD1RestFetch(`/rest/v1/orders?select=id,order_id,customer_name,customer_email,customer_phone,product_id,product_title,amount,currency,payment_method,payment_proof,utr,status,created_at,updated_at,data&order=created_at.desc&limit=${ordersLimit}`, countHeaders),
      adminD1RestFetch(`/rest/v1/events?select=id,event_type,product_id,product_title,visitor_id,created_at,data&event_type=neq.product_view&order=created_at.desc&limit=${eventsLimit}`, countHeaders),
      adminD1RestFetch(`/rest/v1/events?select=id,event_type,product_id,product_title,visitor_id,created_at,data&event_type=eq.product_view&order=created_at.desc&limit=${Math.min(eventsLimit, 300)}`),
      adminD1RestFetch(`/rest/v1/visitors?select=id,visitor_id,page,referrer,user_agent,created_at,data&order=created_at.desc&limit=${visitorsLimit}`, countHeaders),
      adminD1RestFetch(`/rest/v1/events?select=id&event_type=eq.order_click&limit=1`, countHeaders)
    ]);

    let hasStateChange = false;

    // Capture server grand totals (exact counts regardless of row limit)
    if (visitorsRes.status === 'fulfilled' && visitorsRes.value.ok) {
      const cr = visitorsRes.value.headers.get('content-range') || '';
      const totalCount = parseInt(cr.split('/')[1], 10) || 0;
      if (totalCount > 0) STORE.serverVisitorsCount = totalCount;
    }
    if (intEventsRes.status === 'fulfilled' && intEventsRes.value.ok) {
      const cr = intEventsRes.value.headers.get('content-range') || '';
      const totalEvents = parseInt(cr.split('/')[1], 10) || 0;
      if (totalEvents > 0) STORE.serverEventsCount = totalEvents;
    }
    if (ordersRes.status === 'fulfilled' && ordersRes.value.ok) {
      const cr = ordersRes.value.headers.get('content-range') || '';
      const totalOrders = parseInt(cr.split('/')[1], 10) || 0;
      if (totalOrders > 0) STORE.serverOrdersCount = totalOrders;
    }
    if (orderClicksCountRes.status === 'fulfilled' && orderClicksCountRes.value.ok) {
      const cr = orderClicksCountRes.value.headers.get('content-range') || '';
      const totalClicks = parseInt(cr.split('/')[1], 10) || 0;
      if (totalClicks >= 0) STORE.serverOrderClicksCount = totalClicks;
    }

    // Realtime Orders
    if (ordersRes.status === 'fulfilled' && ordersRes.value.ok) {
      const rows = await ordersRes.value.json().catch(() => []);
      if (Array.isArray(rows) && rows.length > 0) {
        if (!STORE.orders || typeof STORE.orders !== 'object') STORE.orders = {};
        const deletedIds = getDeletedOrderIds();
        rows.forEach(r => {
          const orderIdStr = String(r.id || '');
          const rawOrderId = String(r.order_id || (r.data && (r.data.orderId || r.data.id)) || '');
          if (deletedIds.has(orderIdStr) || (rawOrderId && deletedIds.has(rawOrderId))) {
            if (STORE.orders[r.id]) {
              delete STORE.orders[r.id];
              hasStateChange = true;
            }
            return;
          }
          const d = { ...(r.data || {}) };
          if (r.status === 'approved' || r.status === 'rejected' || r.status === 'paid' || r.status === 'completed' || r.status === 'trash') {
            d.status = r.status;
            d.orderStatus = r.status;
            d.paymentStatus = r.status;
            d.verified = r.status === 'approved' || r.status === 'paid';
            d.isPaid = r.status === 'approved' || r.status === 'paid';
          }
          const existing = STORE.orders[r.id];
          if (!existing || existing.status !== r.status || existing.updated_at !== r.updated_at) {
            hasStateChange = true;
          }
          const parsedTime = d.timestamp || (r.created_at ? new Date(r.created_at).getTime() : Date.now());
          STORE.orders[r.id] = { ...d, ...r, id: r.id, timestamp: parsedTime };
        });
      }
    }

    // Realtime Events (order clicks, product likes, views, shares, etc.)
    const intRows = (intEventsRes.status === 'fulfilled' && intEventsRes.value.ok) ? await intEventsRes.value.json().catch(() => []) : [];
    const viewRows = (viewEventsRes.status === 'fulfilled' && viewEventsRes.value.ok) ? await viewEventsRes.value.json().catch(() => []) : [];
    const allEventRows = [...(Array.isArray(intRows) ? intRows : []), ...(Array.isArray(viewRows) ? viewRows : [])];
    if (allEventRows.length > 0) {
      if (!STORE.events || typeof STORE.events !== 'object') STORE.events = {};
      allEventRows.forEach(r => {
        const p = (r.data && typeof r.data === 'object') ? r.data : {};
        const existing = STORE.events[r.id];
        if (!existing) {
          hasStateChange = true;
        }
        STORE.events[r.id] = {
          ...p,
          ...r,
          id: r.id,
          type: r.event_type || p.type || p.event_type || 'order_click',
          eventType: r.event_type || p.eventType || p.event_type || 'order_click',
          productId: r.product_id || p.productId || p.product_id || null,
          productTitle: r.product_title || p.productTitle || p.product_title || p.title || null,
          visitorId: r.visitor_id || p.visitorId || p.visitor_id || null,
          source: (p.source && p.source !== 'website') ? p.source : 'mini_app',
          name: p.name || p.tgName || '',
          username: p.username || p.tgUsername || '',
          tgUserId: p.tgUserId || p.telegramUserId || null,
          botId: p.botId || p.bot_id || null,
          botUsername: p.botUsername || p.bot_username || null,
          priceINR: p.priceINR ?? p.price_inr ?? r.price_inr ?? null,
          priceUSD: p.priceUSD ?? p.price_usd ?? r.price_usd ?? null,
          isLiked: p.isLiked !== undefined ? p.isLiked : (r.data?.isLiked !== undefined ? r.data.isLiked : true),
          timestamp: p.timestamp || (r.created_at ? new Date(r.created_at).getTime() : Date.now()),
          date: r.created_at ? r.created_at.slice(0, 10) : new Date().toISOString().slice(0, 10),
          page: p.page || 'index'
        };
      });
    }

    // Realtime Visitors
    if (visitorsRes.status === 'fulfilled' && visitorsRes.value.ok) {
      const rows = await visitorsRes.value.json().catch(() => []);
      if (Array.isArray(rows) && rows.length > 0) {
        if (!STORE.visitors || typeof STORE.visitors !== 'object') STORE.visitors = {};
        rows.forEach(r => {
          const p = (r.data && typeof r.data === 'object') ? r.data : {};
          const existing = STORE.visitors[r.id];
          if (!existing) {
            hasStateChange = true;
          }
          STORE.visitors[r.id] = {
            ...p,
            ...r,
            id: r.id,
            visitorId: p.visitorId || r.visitor_id || p.visitor_id || r.id,
            source: (p.source && p.source !== 'website') ? p.source : 'mini_app',
            name: p.name || p.tgName || '',
            username: p.username || p.tgUsername || '',
            tgUserId: p.tgUserId || null,
            botId: p.botId || null,
            botUsername: p.botUsername || null,
            timestamp: p.timestamp || (r.created_at ? new Date(r.created_at).getTime() : Date.now()),
            date: r.created_at ? r.created_at.slice(0, 10) : new Date().toISOString().slice(0, 10),
            page: p.page || r.page || 'index',
            referrer: p.referrer || r.referrer || 'direct'
          };
        });
      }
    }

    if (hasStateChange || isFull) {
      emitImmediate();
    }
  } catch (err) {
    console.warn('syncOrdersEventsVisitors note:', err);
  } finally {
    isSyncingOrdersStream = false;
  }
}

if (typeof window !== 'undefined') {
  window.syncOrdersEventsVisitors = syncOrdersEventsVisitors;

  // 1. Instant 0ms cross-tab broadcast: when customer buys in any tab on same browser
  window.addEventListener('storage', (e) => {
    if (e.key === 'linkadda_new_order_event' && e.newValue) {
      try {
        const data = JSON.parse(e.newValue);
        if (data && (data.orderId || data.payload)) {
          const o = data.payload || data;
          const oid = String(data.orderId || o.id || o.orderId);
          if (oid) {
            if (!STORE.orders || typeof STORE.orders !== 'object') STORE.orders = {};
            STORE.orders[oid] = { id: oid, orderId: oid, ...o };
            emitImmediate();
          }
        }
      } catch (_) {}
    }
  });

  // Calm background auto-poll (every 45 seconds, paused when tab hidden)
  setInterval(() => {
    if (typeof document !== 'undefined' && document.hidden) return;
    syncOrdersEventsVisitors(false).catch(() => {});
  }, 45000);

  // 3. Calm 3-minute background sync for full catalog & site settings (paused when tab hidden)
  setInterval(async () => {
    if (typeof document !== 'undefined' && document.hidden) return;
    syncAllFromFirebase().catch(() => {});
  }, 180000);

  // 4. Instant sync when admin focuses the browser window or changes tab
  let lastFocusSyncTime = 0;
  const throttledFocusSync = () => {
    if (typeof document !== 'undefined' && document.hidden) return;
    const now = Date.now();
    if (now - lastFocusSyncTime < 4000) return;
    lastFocusSyncTime = now;
    syncOrdersEventsVisitors(false).catch(() => {});
    syncAllFromFirebase(false).catch(() => {});
  };
  window.addEventListener('focus', throttledFocusSync);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      throttledFocusSync();
    }
  });

  window.permanentDeleteOrder = permanentDeleteOrder;
  window.restoreOrder = restoreOrder;
  window.unmarkOrderDeleted = unmarkOrderDeleted;
}

