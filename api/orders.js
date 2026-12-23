import { handleCors } from './_utils.js';
import { d1All, d1First, d1Run, d1GetSetting, d1SetSetting, syncStoreCacheToR2 } from './_d1.js';

export default async function handler(req, res) {
  if (handleCors(req, res, 'GET, POST, OPTIONS')) return;

  // GET: Lookup order status or check duplicate UTR
  if (req.method === 'GET') {
    const q = req.query || {};
    const orderId = String(q.orderId || q.order_id || q.id || '').trim();
    const checkUtr = String(q.checkUtr || q.utr || '').trim();
    const customerUid = String(q.customerUid || q.customer_uid || '').trim();
    const visitorId = String(q.visitorId || q.visitor_id || '').trim();
    const tgUserId = String(q.tgUserId || q.telegramUserId || q.tg_user_id || '').trim();
    const email = String(q.email || q.customerEmail || '').trim().toLowerCase();
    const phone = String(q.phone || q.customerPhone || '').trim();

    if (checkUtr) {
      try {
        const rows = await d1All(
          'SELECT id, order_id, status, utr FROM orders WHERE LOWER(utr) = LOWER(?) LIMIT 10',
          [checkUtr]
        );
        const conflicting = (rows || []).find((r) => {
          const rId = String(r.order_id || r.id || '').trim();
          if (orderId && rId === orderId) return false;
          const st = String(r.status || 'pending').toLowerCase();
          return !['rejected', 'failed', 'cancelled', 'trash', 'deleted'].includes(st);
        });
        return res.status(200).json({
          success: true,
          duplicate: Boolean(conflicting),
          duplicateOrderId: conflicting ? (conflicting.order_id || conflicting.id) : null,
        });
      } catch (_) {
        return res.status(200).json({ success: true, duplicate: false });
      }
    }

    if (!orderId && !customerUid && !visitorId && !tgUserId && !email && !phone) {
      return res.status(400).json({ success: false, error: 'Query parameter (orderId, customerUid, visitorId, etc.) required' });
    }

    try {
      if (orderId) {
        const orderRow = await d1First(
          'SELECT * FROM orders WHERE id = ? OR order_id = ? LIMIT 1',
          [orderId, orderId],
          'orders'
        );
        if (!orderRow) {
          return res.status(404).json({ success: false, error: 'Order not found' });
        }

        const data = orderRow.data || {};
        const isApproved =
          orderRow.status === 'approved' ||
          orderRow.status === 'completed' ||
          orderRow.status === 'paid' ||
          data.status === 'approved' ||
          data.orderStatus === 'approved' ||
          data.paymentStatus === 'approved' ||
          data.approved === true;

        let channelLink = orderRow.channel_link || data.channelLink || data.downloadLink || data.fileUrl || data.orderLink || '';
        if (channelLink.includes('VIP_KINK') || channelLink.includes('TRUSTED_BROTHER')) channelLink = '';

        const productId = orderRow.product_id || data.productId;
        if (isApproved && !channelLink && productId) {
          try {
            const prod = await d1First('SELECT * FROM products WHERE id = ? OR slug = ? LIMIT 1', [String(productId), String(productId)], 'products');
            if (prod) {
              const pd = prod.data || {};
              channelLink = pd.channelLink || pd.deliveryLink || pd.fileUrl || '';
            }
          } catch (_) {}
        }

        return res.status(200).json({
          success: true,
          order: {
            orderId: orderRow.order_id || orderRow.id,
            productName: orderRow.product_title || data.productName || data.name || 'VIP Content Pack',
            productTitle: orderRow.product_title || data.productName || data.name || 'VIP Content Pack',
            productId: productId || '',
            image: data.image || data.imageUrl || data.img || '',
            amount: orderRow.amount || data.amountINR || data.amount || 0,
            amountDisplay: data.amountDisplay || `₹${orderRow.amount || data.amountINR || data.amount || 0}`,
            currency: orderRow.currency || data.currency || 'INR',
            paymentMethod: orderRow.payment_method || data.paymentMethod || 'UPI',
            paymentProof: orderRow.payment_proof || data.paymentProof || data.screenshotUrl || '',
            utr: orderRow.utr || data.utr || '',
            status: isApproved ? 'approved' : (orderRow.status === 'rejected' || data.status === 'rejected' ? 'rejected' : 'pending'),
            rejectionReason: orderRow.rejection_reason || data.rejectionReason || data.rejection_reason || data.rejectReason || '',
            channelLink: channelLink || '',
            downloadLink: channelLink || '',
            createdAt: orderRow.created_at || data.createdAt || Date.now(),
            approvedAt: data.approvedAt || orderRow.updated_at || null,
          },
        });
      }

      const rows = await d1All('SELECT * FROM orders ORDER BY created_at DESC LIMIT 150', [], 'orders');
      const customerOrders = (rows || [])
        .filter((r) => {
          const d = r.data || {};
          if (customerUid && (d.customerUid === customerUid || d.uid === customerUid)) return true;
          if (visitorId && (d.visitorId === visitorId || d.visitor_id === visitorId)) return true;
          if (tgUserId && (String(d.telegramUserId) === tgUserId || String(d.tgUserId) === tgUserId)) return true;
          if (email && (String(r.customer_email).toLowerCase() === email || String(d.customerEmail).toLowerCase() === email)) return true;
          if (phone && (String(r.customer_phone) === phone || String(d.customerPhone) === phone)) return true;
          return false;
        })
        .map((r) => {
          const d = r.data || {};
          const isApproved = r.status === 'approved' || d.status === 'approved' || d.approved === true;
          return {
            orderId: r.order_id || r.id,
            productId: r.product_id || d.productId || '',
            productName: r.product_title || d.productName || 'VIP Content Pack',
            productTitle: r.product_title || d.productName || 'VIP Content Pack',
            image: d.image || d.imageUrl || d.img || '',
            amount: r.amount || d.amount || 0,
            amountDisplay: d.amountDisplay || `₹${r.amount || d.amount || 0}`,
            currency: r.currency || 'INR',
            paymentMethod: r.payment_method || d.paymentMethod || 'UPI',
            paymentProof: r.payment_proof || d.paymentProof || '',
            utr: r.utr || d.utr || '',
            status: isApproved ? 'approved' : (r.status === 'rejected' || d.status === 'rejected' ? 'rejected' : (r.status || 'pending')),
            rejectionReason: r.rejection_reason || d.rejectionReason || d.rejection_reason || d.rejectReason || '',
            channelLink: isApproved ? (r.channel_link || d.channelLink || '') : '',
            downloadLink: isApproved ? (r.channel_link || d.channelLink || '') : '',
            createdAt: r.created_at || d.createdAt || Date.now(),
            date: r.created_at ? new Date(r.created_at).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : 'Recently',
          };
        });

      return res.status(200).json({ success: true, orders: customerOrders });
    } catch (err) {
      return res.status(500).json({ success: false, error: err.message });
    }
  }

  // POST: Securely persist / upsert order in D1 OR validate & consume promo coupon
  if (req.method === 'POST') {
    let payload = req.body || {};
    if (typeof payload === 'string') {
      try { payload = JSON.parse(payload); } catch (_) {}
    }

    const action = String(payload.action || req.query?.action || '').trim();
    if (action === 'apply-coupon') {
      try {
        const code = String(payload.code || '').trim().toUpperCase();
        if (!code) {
          return res.status(400).json({ ok: false, reason: 'INVALID', error: 'Please enter a promo code.' });
        }
        const growth = (await d1GetSetting('growth_config')) || {};
        if (growth.couponsEnabled === false) {
          return res.status(400).json({ ok: false, reason: 'DISABLED', error: 'Promo codes are currently paused by admin.' });
        }
        if (payload.hasFlashDeal) {
          return res.status(400).json({ ok: false, reason: 'FLASH_EXCLUDED', error: '⚡ Flash Deal items are already at lowest price — promo codes cannot be applied.' });
        }
        if (Number(payload.bundleDiscountPct || 0) > 0) {
          return res.status(400).json({ ok: false, reason: 'BUNDLE_EXCLUDED', error: '🎁 Bundle discount is already active — promo codes cannot be combined.' });
        }
        const coupons = Array.isArray(growth.coupons) ? growth.coupons : [];
        const idx = coupons.findIndex((c) => c && String(c.code || '').trim().toUpperCase() === code && c.active !== false);
        if (idx < 0) {
          return res.status(400).json({ ok: false, reason: 'INVALID', error: 'Invalid or inactive promo code.' });
        }

        const coupon = { ...coupons[idx] };
        if (coupon.expiresAt) {
          const expEnd = new Date(String(coupon.expiresAt).trim() + 'T23:59:59').getTime();
          if (expEnd && Date.now() > expEnd) {
            return res.status(400).json({ ok: false, reason: 'EXPIRED', error: '⏰ This promo code has expired.' });
          }
        }

        const amountINR = Number(payload.amountINR || 0) || 0;
        const minAmount = Number(coupon.minAmount || 0) || 0;
        if (minAmount > 0 && amountINR < minAmount) {
          return res.status(400).json({
            ok: false,
            reason: 'MIN_AMOUNT',
            error: `Minimum order ₹${minAmount} required for ${code}.`
          });
        }

        const claimKey = String(payload.orderId || payload.visitorId || '').trim();
        const usedKeys = Array.isArray(coupon.usedKeys) ? coupon.usedKeys : [];
        const alreadyClaimed = Boolean(claimKey && usedKeys.includes(claimKey));
        const maxUses = Math.max(0, parseInt(coupon.maxUses || 0, 10) || 0);
        const usedCount = Math.max(0, parseInt(coupon.usedCount || 0, 10) || 0);

        if (maxUses > 0 && !alreadyClaimed && usedCount >= maxUses) {
          return res.status(400).json({
            ok: false,
            reason: 'LIMIT_REACHED',
            error: `🚫 Promo code limit reached (${usedCount}/${maxUses} used).`
          });
        }

        if (!alreadyClaimed) {
          coupon.usedCount = usedCount + 1;
          if (claimKey) {
            coupon.usedKeys = [...usedKeys.slice(-499), claimKey];
          }
          coupons[idx] = coupon;
          growth.coupons = coupons;
          growth.updatedAt = Date.now();
          await d1SetSetting('growth_config', growth);
          syncStoreCacheToR2().catch(() => {});
        }

        return res.status(200).json({
          ok: true,
          coupon: {
            code: coupon.code,
            type: coupon.type === 'flat' ? 'flat' : 'percent',
            value: Number(coupon.value || 0),
            minAmount,
            expiresAt: coupon.expiresAt || '',
            maxUses,
            usedCount: coupon.usedCount || 0,
          },
        });
      } catch (err) {
        return res.status(500).json({ ok: false, error: err.message });
      }
    }

    const orderId = String(payload.orderId || payload.order_id || payload.id || '').trim();
    if (!orderId) {
      return res.status(400).json({ success: false, error: 'orderId is required' });
    }

    try {
      const cleanUtr = String(payload.utr || payload.transactionId || '').replace(/\s+/g, '').trim();
      const cleanProof = String(payload.paymentProof || payload.screenshotUrl || payload.proofUrl || '').trim();
      if (!cleanUtr && !cleanProof) {
        return res.status(400).json({
          success: false,
          code: 'PROOF_OR_UTR_REQUIRED',
          error: 'Payment screenshot or UTR is required to submit an order.',
        });
      }

      if (payload.personalOfferId) {
        const growth = (await d1GetSetting('growth_config')) || {};
        const poList = Array.isArray(growth.personalOffers) ? growth.personalOffers : [];
        const po = poList.find(o => o && o.id === String(payload.personalOfferId) && o.active !== false);
        if (!po || (Number(po.expiresAt || 0) > 0 && Number(po.expiresAt) <= Date.now())) {
          return res.status(400).json({ success: false, code: 'PERSONAL_OFFER_EXPIRED', error: 'This personal offer has expired or is no longer active.' });
        }
      }

      if (cleanUtr) {
        const dupRows = await d1All(
          'SELECT id, order_id, status FROM orders WHERE LOWER(utr) = LOWER(?) LIMIT 10',
          [cleanUtr]
        );
        const existingDup = (dupRows || []).find((r) => {
          const rId = String(r.order_id || r.id || '').trim();
          if (rId === orderId) return false;
          const st = String(r.status || 'pending').toLowerCase();
          return !['rejected', 'failed', 'cancelled', 'trash', 'deleted'].includes(st);
        });
        if (existingDup) {
          return res.status(409).json({
            success: false,
            code: 'DUPLICATE_UTR',
            error: 'This UTR / Transaction ID has already been submitted for another order.',
          });
        }
      }

      const safeData = { ...(payload.data || payload) };
      if (typeof safeData.screenshotRaw === 'string' && safeData.screenshotRaw.startsWith('data:')) {
        delete safeData.screenshotRaw;
      }
      if (typeof safeData.paymentProof === 'string' && safeData.paymentProof.startsWith('data:')) {
        safeData.paymentProof = '';
      }
      delete safeData.approved;
      delete safeData.status;
      delete safeData.orderStatus;
      delete safeData.paymentStatus;
      delete safeData.channelLink;
      delete safeData.downloadLink;
      delete safeData.deliveryLink;
      delete safeData.fileUrl;
      delete safeData.approvedAt;

      const existingOrder = await d1First(
        'SELECT id, status, data FROM orders WHERE id = ? OR order_id = ? LIMIT 1',
        [orderId, orderId],
        'orders'
      ).catch(() => null);
      const existingSt = String(existingOrder?.status || existingOrder?.data?.status || '').toLowerCase();
      const alreadyApproved = ['approved', 'paid', 'completed'].includes(existingSt);
      const preservedStatus = alreadyApproved ? existingSt : 'pending';

      const nowIso = new Date().toISOString();
      const orderRow = {
        id: orderId,
        order_id: orderId,
        customer_name: payload.customerName || payload.name || 'Customer',
        customer_email: payload.customerEmail || payload.email || '',
        customer_phone: payload.customerPhone || payload.phone || '',
        product_id: payload.productId || '',
        product_title: payload.productTitle || payload.productName || payload.title || 'VIP Pack',
        amount: Number(payload.amount || payload.priceINR || 0) || 0,
        currency: payload.currency || 'INR',
        payment_method: payload.paymentMethod || 'UPI',
        payment_proof: payload.paymentProof || payload.screenshotUrl || '',
        utr: cleanUtr,
        status: preservedStatus,
        data: {
          ...safeData,
          utr: cleanUtr,
          transactionId: cleanUtr,
          status: preservedStatus,
          approved: alreadyApproved,
        },
      };

      await d1Run(
        `INSERT INTO orders (
          id, order_id, customer_name, customer_email, customer_phone, product_id, product_title,
          amount, currency, payment_method, payment_proof, utr, status, data, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          order_id = excluded.order_id, customer_name = excluded.customer_name, customer_email = excluded.customer_email,
          customer_phone = excluded.customer_phone, product_id = excluded.product_id, product_title = excluded.product_title,
          amount = excluded.amount, currency = excluded.currency, payment_method = excluded.payment_method,
          payment_proof = excluded.payment_proof, utr = excluded.utr, data = excluded.data, updated_at = excluded.updated_at`,
        [
          orderRow.id,
          orderRow.order_id,
          orderRow.customer_name,
          orderRow.customer_email,
          orderRow.customer_phone,
          orderRow.product_id,
          orderRow.product_title,
          orderRow.amount,
          orderRow.currency,
          orderRow.payment_method,
          orderRow.payment_proof,
          orderRow.utr,
          orderRow.status,
          JSON.stringify(orderRow.data),
          nowIso,
          nowIso,
        ]
      );

      syncStoreCacheToR2().catch(() => {});
      return res.status(200).json({ success: true, orderId, order: orderRow });
    } catch (err) {
      return res.status(500).json({ success: false, error: err.message });
    }
  }

  return res.status(405).json({ success: false, error: 'Method Not Allowed' });
}
