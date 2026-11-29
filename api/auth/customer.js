import crypto from 'node:crypto';
import { deriveCustomerId, handleCors, verifyAdminRequest } from '../_utils.js';

const ACTIVE_SUPABASE_URL = 'https://xazhsjotzoentrkminol.supabase.co';
const ACTIVE_SERVICE_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Inhhemhzam90em9lbnRya21pbm9sIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImlhdCI6MTc5NDU2MTM2NCwiZXhwIjoyMTEwMTM3MzY0fQ.sO_ZTRbmS7XInvK8YE6XEGz37URqzVmxxtsRABCGfHw';

function getSupabaseHeaders() {
  let supaKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_ANON_KEY || '').trim();
  if (!supaKey || !supaKey.includes('xazhsjotzoentrkminol')) {
    supaKey = ACTIVE_SERVICE_KEY;
  }
  return {
    'apikey': supaKey,
    'Authorization': `Bearer ${supaKey}`,
    'Content-Type': 'application/json',
  };
}

function getSupabaseUrl() {
  let url = (process.env.SUPABASE_URL || '').replace(/\/+$/, '');
  if (!url || !url.includes('xazhsjotzoentrkminol')) {
    url = ACTIVE_SUPABASE_URL;
  }
  return url;
}

export const computeCustomerId = deriveCustomerId;

export async function fetchCustomerRecord(uid) {
  try {
    const supaUrl = getSupabaseUrl();
    const headers = getSupabaseHeaders();
    const res = await fetch(`${supaUrl}/rest/v1/site_settings?key=eq.customers&select=*`, {
      headers,
      cache: 'no-store'
    });
    if (res.ok) {
      const rows = await res.json();
      const all = rows?.[0]?.value || {};
      return all[uid] || null;
    }
  } catch (_) {}
  return null;
}

export async function fetchAllCustomers() {
  try {
    const supaUrl = getSupabaseUrl();
    const headers = getSupabaseHeaders();
    const res = await fetch(`${supaUrl}/rest/v1/site_settings?key=eq.customers&select=*`, {
      headers,
      cache: 'no-store'
    });
    if (res.ok) {
      const rows = await res.json();
      const all = rows?.[0]?.value || {};
      const list = Object.values(all);
      list.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
      return list;
    }
  } catch (err) {
    console.warn('Fetch all customers notice:', err.message);
  }
  return [];
}

export async function saveCustomerRecord(uid, customer) {
  try {
    const supaUrl = getSupabaseUrl();
    const headers = getSupabaseHeaders();
    const res = await fetch(`${supaUrl}/rest/v1/site_settings?key=eq.customers&select=*`, {
      headers,
      cache: 'no-store'
    });
    let all = {};
    if (res.ok) {
      const rows = await res.json();
      all = rows?.[0]?.value || {};
    }
    all[uid] = customer;
    await fetch(`${supaUrl}/rest/v1/site_settings`, {
      method: 'POST',
      headers: { ...headers, 'Prefer': 'resolution=merge-duplicates' },
      body: JSON.stringify([{ key: 'customers', value: all, updated_at: new Date().toISOString() }])
    });
    return true;
  } catch (err) {
    console.warn('Save customer notice:', err.message);
    return false;
  }
}

export async function deleteCustomerRecord(uid) {
  try {
    const supaUrl = getSupabaseUrl();
    const headers = getSupabaseHeaders();
    const res = await fetch(`${supaUrl}/rest/v1/site_settings?key=eq.customers&select=*`, {
      headers,
      cache: 'no-store'
    });
    if (res.ok) {
      const rows = await res.json();
      const all = rows?.[0]?.value || {};
      delete all[uid];
      await fetch(`${supaUrl}/rest/v1/site_settings`, {
        method: 'POST',
        headers: { ...headers, 'Prefer': 'resolution=merge-duplicates' },
        body: JSON.stringify([{ key: 'customers', value: all, updated_at: new Date().toISOString() }])
      });
    }
  } catch (_) {}
}

async function isAuthorizedAdmin(req) {
  return await verifyAdminRequest(req);
}

export default async function handler(req, res) {
  if (handleCors(req, res, 'GET, POST, OPTIONS')) return;

  // Helper to extract query parameters safely
  const query = (() => {
    if (req.query && typeof req.query === 'object') return req.query;
    try {
      const url = new URL(req.url || '', 'http://localhost');
      const params = {};
      for (const [k, v] of url.searchParams.entries()) {
        params[k] = v;
      }
      return params;
    } catch (_) {
      return {};
    }
  })();

  // GET: Fetch all customers (Admin only) or fetch individual customer by email / uid
  if (req.method === 'GET') {
    const wantsListAll = query.all === 'true' || query.list === 'true';

    if (wantsListAll) {
      const authorized = await isAuthorizedAdmin(req);
      if (!authorized) {
        return res.status(403).json({ error: 'Unauthorized. Admin credentials required to list customers.' });
      }

      try {
        const users = await fetchAllCustomers();
        return res.status(200).json({
          success: true,
          count: users.length,
          users,
        });
      } catch (err) {
        return res.status(500).json({ error: err.message || 'Failed to list users.' });
      }
    }

    const email = String(query.email || '').toLowerCase().trim();
    let uid = String(query.uid || '').trim();

    if (!uid && email) {
      uid = computeCustomerId(email);
    }

    if (!uid) {
      return res.status(400).json({ error: 'Please provide email or uid parameter.' });
    }

    try {
      const customer = await fetchCustomerRecord(uid);
      const isAuthorized = await isAuthorizedAdmin(req);

      // Sanitize customer details for unauthenticated requests to prevent PII harvesting
      const safeCustomer = customer ? {
        uid: customer.uid,
        displayName: customer.displayName || 'Customer',
        hasSavedName: customer.hasSavedName !== false,
        email: query.email ? customer.email : undefined,
      } : null;

      return res.status(200).json({
        success: true,
        uid,
        customer: isAuthorized ? customer : safeCustomer,
      });
    } catch (err) {
      return res.status(500).json({ error: err.message || 'Failed to fetch customer record.' });
    }
  }

  // POST: Create, unify, or update customer profile (handles Name and Email edits!)
  if (req.method === 'POST') {
    try {
      let body = req.body;
      if (!body && typeof req.on === 'function') {
        body = await new Promise((resolve) => {
          let data = '';
          req.on('data', chunk => { data += chunk; });
          req.on('end', () => {
            try { resolve(JSON.parse(data)); } catch (_) { resolve({}); }
          });
          req.on('error', () => resolve({}));
        });
      } else if (typeof body === 'string') {
        try { body = JSON.parse(body); } catch (_) { body = {}; }
      }
      body = body || {};
      const action = String(body.action || '').trim();

      // --- ADMIN: BLOCK / UNBLOCK TELEGRAM USER FROM MINI APP ---
      if (action === 'toggle-block') {
        if (!await isAuthorizedAdmin(req)) {
          return res.status(401).json({ error: 'Unauthorized' });
        }
        const tgUserId = String(body.tgUserId || '').trim();
        if (!tgUserId) return res.status(400).json({ error: 'tgUserId is required' });
        const uid = `tg_${tgUserId}`;
        const existing = await fetchCustomerRecord(uid);
        const nextBlocked = !Boolean(existing?.blocked);
        const updated = {
          ...(existing || { uid, tgUserId, provider: 'telegram', createdAt: Date.now() }),
          blocked: nextBlocked,
          updatedAt: Date.now(),
        };
        await saveCustomerRecord(uid, updated);
        return res.status(200).json({ success: true, blocked: nextBlocked, customer: updated });
      }

      // --- TELEGRAM MINI APP 0-CLICK AUTO-LOGIN & CROSS-DEVICE SYNC ---
      if (action === 'telegram-login' || action === 'sync-state' || action === 'update-profile') {
        const initData = String(body.initData || '').trim();
        if (!initData) {
          return res.status(400).json({ error: 'Telegram initData is required' });
        }

        const tokens = [];
        if (process.env.TELEGRAM_BOT_TOKEN) tokens.push(process.env.TELEGRAM_BOT_TOKEN.trim());
        try {
          const supaUrl = getSupabaseUrl();
          const headers = getSupabaseHeaders();
          const bRes = await fetch(`${supaUrl}/rest/v1/site_settings?key=in.(telegram_bots,settings)&select=key,value`, { headers });
          if (bRes.ok) {
            const bRows = await bRes.json();
            bRows.forEach(r => {
              if (r.key === 'telegram_bots' && Array.isArray(r.value)) {
                r.value.forEach(b => { if (b?.token) tokens.push(String(b.token).trim()); });
              }
              if (r.key === 'settings' && r.value?.telegramBotToken) {
                tokens.push(String(r.value.telegramBotToken).trim());
              }
            });
          }
        } catch (_) {}

        const params = new URLSearchParams(initData);
        const hash = params.get('hash') || '';
        params.delete('hash');
        const pairs = [];
        params.forEach((v, k) => pairs.push(`${k}=${v}`));
        pairs.sort();
        const dataCheckString = pairs.join('\n');

        let verifiedUser = null;
        for (const tok of new Set(tokens.filter(Boolean))) {
          const secretKey = crypto.createHmac('sha256', 'WebAppData').update(tok).digest();
          const expectedHash = crypto.createHmac('sha256', secretKey).update(dataCheckString).digest('hex');
          if (expectedHash === hash) {
            try {
              verifiedUser = JSON.parse(params.get('user') || '{}');
            } catch (_) {}
            break;
          }
        }

        if (!verifiedUser || !verifiedUser.id) {
          return res.status(401).json({ error: 'Invalid Telegram initData signature' });
        }

        const tgUserId = String(verifiedUser.id);
        const uid = `tg_${tgUserId}`;
        const existing = await fetchCustomerRecord(uid);

        if (existing?.blocked === true) {
          return res.status(403).json({ error: 'Account blocked by administrator', blocked: true });
        }

        if (action === 'update-profile') {
          if (!existing) return res.status(404).json({ error: 'Customer not found' });
          const newName = String(body.displayName || '').trim().slice(0, 60);
          if (!newName) return res.status(400).json({ error: 'Display name is required' });
          existing.displayName = newName;
          existing.updatedAt = Date.now();
          await saveCustomerRecord(uid, existing);
          return res.status(200).json({ success: true, customer: existing });
        }

        // Detect Country from headers or IP (1.5s timeout, non-blocking fallback)
        let country = String(
          req.headers['cf-ipcountry'] ||
          req.headers['x-vercel-ip-country'] ||
          existing?.country ||
          ''
        ).trim().toUpperCase();
        if (!country || country === 'XX') {
          try {
            const fwd = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
            if (fwd && fwd !== '127.0.0.1' && fwd !== '::1') {
              const gRes = await fetch(`https://ipapi.co/${encodeURIComponent(fwd)}/country/`, { signal: AbortSignal.timeout(1500) });
              if (gRes.ok) {
                const code = (await gRes.text()).trim().toUpperCase();
                if (/^[A-Z]{2}$/.test(code)) country = code;
              }
            }
          } catch (_) {}
        }

        const prevSync = existing?.syncState || { likedIds: [], hiddenIds: [], recentlyViewedIds: [], cartItems: [] };

        const mergeArr = (a, b, max = 100) => Array.from(new Set([...(Array.isArray(b) ? b : []), ...(Array.isArray(a) ? a : [])].map(String))).slice(0, max);

        const nextSync = action === 'sync-state'
          ? {
              likedIds: Array.isArray(body.likedIds) ? body.likedIds.map(String).slice(0, 200) : prevSync.likedIds,
              hiddenIds: Array.isArray(body.hiddenIds) ? body.hiddenIds.map(String).slice(0, 200) : prevSync.hiddenIds,
              recentlyViewedIds: Array.isArray(body.recentlyViewedIds) ? body.recentlyViewedIds.map(String).slice(0, 30) : prevSync.recentlyViewedIds,
              cartItems: Array.isArray(body.cartItems) ? body.cartItems.slice(0, 50) : prevSync.cartItems,
            }
          : {
              likedIds: mergeArr(prevSync.likedIds, body.likedIds, 200),
              hiddenIds: mergeArr(prevSync.hiddenIds, body.hiddenIds, 200),
              recentlyViewedIds: mergeArr(prevSync.recentlyViewedIds, body.recentlyViewedIds, 30),
              cartItems: (Array.isArray(prevSync.cartItems) && prevSync.cartItems.length) ? prevSync.cartItems : (Array.isArray(body.cartItems) ? body.cartItems.slice(0, 50) : []),
            };

        const fullName = [verifiedUser.first_name, verifiedUser.last_name].filter(Boolean).join(' ').trim() || verifiedUser.username || `TG_${tgUserId}`;
        const customer = {
          ...(existing || {}),
          uid,
          tgUserId,
          tgUsername: verifiedUser.username || existing?.tgUsername || '',
          displayName: existing?.displayName || fullName,
          country: country || existing?.country || '',
          photoUrl: verifiedUser.photo_url || existing?.photoUrl || '',
          provider: 'telegram',
          providers: Array.from(new Set([...(existing?.providers || []), 'telegram'])),
          verified: true,
          isTrustedBuyer: Boolean(existing?.isTrustedBuyer),
          syncState: nextSync,
          createdAt: existing?.createdAt || Date.now(),
          lastLoginAt: Date.now(),
          updatedAt: Date.now(),
        };

        await saveCustomerRecord(uid, customer);
        return res.status(200).json({ success: true, customer, syncState: nextSync, isNew: !existing });
      }

      if (action === 'toggle-trusted') {
        if (!await isAuthorizedAdmin(req)) {
          return res.status(401).json({ error: 'Unauthorized' });
        }
        const uid = String(body.uid || '').trim();
        const existing = await fetchCustomerRecord(uid);
        if (!existing) return res.status(404).json({ error: 'Customer not found' });
        existing.isTrustedBuyer = !Boolean(existing.isTrustedBuyer);
        existing.updatedAt = Date.now();
        await saveCustomerRecord(uid, existing);
        return res.status(200).json({ success: true, customer: existing });
      }

      const email = String(body.email || body.newEmail || '').toLowerCase().trim();
      const oldEmail = String(body.oldEmail || '').toLowerCase().trim();
      const oldUid = String(body.oldUid || '').trim() || (oldEmail ? computeCustomerId(oldEmail) : null);

      if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        return res.status(400).json({ error: 'A valid email address is required.' });
      }

      const uid = computeCustomerId(email);
      const fallbackName = email.split('@')[0].replace(/[._-]/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
      const incomingProvider = String(body.provider || 'email_otp').trim();

      // Retrieve existing customer record (checking new UID first, or old UID if email changed)
      let existing = await fetchCustomerRecord(uid);
      if (!existing && oldUid && oldUid !== uid) {
        existing = await fetchCustomerRecord(oldUid);
      }

      // Determine display name:
      // Priority 1: Explicitly provided newName, name, or displayName in current request
      const incomingName = String(body.newName || body.name || body.displayName || '').trim();
      let finalDisplayName = fallbackName;
      if (incomingName && incomingName !== fallbackName) {
        finalDisplayName = incomingName;
      } else if (existing?.displayName && existing.displayName !== fallbackName) {
        finalDisplayName = existing.displayName;
      } else if (incomingName) {
        finalDisplayName = incomingName;
      }

      // Combine auth providers into unified list
      const existingProviders = Array.isArray(existing?.providers)
        ? existing.providers
        : (existing?.provider ? [existing.provider] : []);
      const mergedProviders = Array.from(new Set([...existingProviders, incomingProvider].filter(Boolean)));

      const unifiedCustomer = {
        uid,
        email,
        displayName: finalDisplayName,
        provider: incomingProvider,
        providers: mergedProviders.length ? mergedProviders : [incomingProvider],
        verified: true,
        createdAt: existing?.createdAt || Date.now(),
        lastLoginAt: Date.now(),
        updatedAt: Date.now(),
      };

      await saveCustomerRecord(uid, unifiedCustomer);

      // If email changed and old UID exists, verify caller is authorized before deleting old account!
      if (oldUid && oldUid !== uid) {
        const isMasterAdmin = await isAuthorizedAdmin(req);
        const authHeader = req?.headers?.authorization || req?.headers?.Authorization || '';
        const clientToken = authHeader.replace(/^Bearer\s+/i, '').trim();

        let isAuthorizedSession = isMasterAdmin;
        if (!isAuthorizedSession && clientToken && clientToken.includes('.')) {
          const [expiresStr, sig] = clientToken.split('.');
          const secret = getAuthSecret();
          const expectedSig = crypto.createHmac('sha256', secret).update(`${oldEmail || email}:${expiresStr}`).digest('hex');
          if (Date.now() < Number(expiresStr) && sig === expectedSig) {
            isAuthorizedSession = true;
          }
        }

        if (!isAuthorizedSession) {
          return res.status(403).json({
            error: 'Unauthorized: Valid customer session token required to migrate or delete previous customer account.',
          });
        }

        await deleteCustomerRecord(oldUid);
      }

      return res.status(200).json({
        success: true,
        customer: unifiedCustomer,
        isNew: !existing,
      });
    } catch (err) {
      console.error('Customer handler error:', err);
      return res.status(500).json({ error: err.message || 'Internal server error resolving customer.' });
    }
  }

  return res.status(405).json({ error: 'Method Not Allowed' });
}
