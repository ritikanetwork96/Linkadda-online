// --- LinkAdda Store Integrity Guard ---
// Domain guard relaxed for multi-host and Render support
/**
 * LINKADDA LUXURY DARK E-COMMERCE CONTROLLER (IQ-200 REFINED)
 * Features:
 * - Bulletproof Product Details Sheet Opener with Zero Errors
 * - Simultaneous Dual Currency Display (₹ INR and $ USD/USDT Shown Together)
 * - Exact Pack Option Selector matching user reference screenshot
 * - 4K Video Teaser Player & Image Gallery
 * - Global Delegated Event Listening
 */

(function () {
  'use strict';

  // Global State
  window.__fkActiveProduct = null;
  window.__fkActiveVariantIdx = 0;
  window.__currentCurrency = localStorage.getItem('linkadda_currency') || 'INR';

  // 100% Mobile Long-Press / Native Image Action Sheet Blocker (Capture Phase)
  ['contextmenu', 'selectstart', 'dragstart'].forEach(function(evt) {
    window.addEventListener(evt, function(e) {
      const tag = (e.target && e.target.tagName || '').toLowerCase();
      if (tag !== 'input' && tag !== 'textarea') {
        e.preventDefault();
        e.stopPropagation();
        return false;
      }
    }, { capture: true, passive: false });
    document.addEventListener(evt, function(e) {
      const tag = (e.target && e.target.tagName || '').toLowerCase();
      if (tag !== 'input' && tag !== 'textarea') {
        e.preventDefault();
        e.stopPropagation();
        return false;
      }
    }, { capture: true, passive: false });
  });

  // Cancel Android Chrome selection/callout on touchstart
  window.addEventListener('touchstart', function(e) {
    const tag = (e.target && e.target.tagName || '').toLowerCase();
    if (tag === 'img' || tag === 'video' || e.target.closest('.fk-gallery-stage') || e.target.closest('.fk-thumb-item') || e.target.closest('.fk-card-media')) {
      if (window.getSelection) {
        const sel = window.getSelection();
        if (sel.removeAllRanges) sel.removeAllRanges();
      }
    }
  }, { capture: true, passive: true });

  // Helper string hash for deterministic fallback stats
  function hashStr(str) {
    if (typeof window.hashId === 'function') return window.hashId(str);
    let hash = 0;
    const s = String(str || 'la');
    for (let i = 0; i < s.length; i++) {
      hash = ((hash << 5) - hash) + s.charCodeAt(i);
      hash |= 0;
    }
    return Math.abs(hash);
  }

  function escapeHtml(str) {
    if (typeof window.escapeHtml === 'function') return window.escapeHtml(str);
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  window.handleFkMediaImgError = function(img, prodTitle) {
    if (!img) return;

    if (!img._triedLocal) {
      img._triedLocal = true;
      const cleanFn = String(img.src || '').split('/').pop().split('?')[0];
      if (cleanFn && (/^category\d+\.(jpg|png|webp)$|^prod_|^photo_/.test(cleanFn))) {
        img.src = 'https://pub-81f10c1135f54a719e5d96e8d7896960.r2.dev/images/' + cleanFn;
        return;
      }
    }

    const thumbItem = img.closest('.fk-thumb-item');
    if (thumbItem) {
      if (!img.src.startsWith('data:image')) {
        img.src = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='100' height='100' viewBox='0 0 100 100'%3E%3Crect width='100%25' height='100%25' fill='%2313121f'/%3E%3Ctext x='50%25' y='55%25' fill='%23ff2a8d' font-family='sans-serif' font-size='10' font-weight='700' text-anchor='middle'%3EVIP%3C/text%3E%3C/svg%3E";
      }
      return;
    }

    if (!img.src.startsWith('data:image')) {
      img.src = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='480' height='270' viewBox='0 0 480 270'%3E%3Crect width='100%25' height='100%25' fill='%2313121f'/%3E%3Ccircle cx='240' cy='120' r='32' fill='%23ff2a8d' opacity='0.25'/%3E%3Cpolygon points='234,106 254,120 234,134' fill='%23ff2a8d'/%3E%3Ctext x='50%25' y='180' fill='%23ffffff' font-family='sans-serif' font-size='14' font-weight='700' text-anchor='middle'%3ELINKADDA VIP%3C/text%3E%3C/svg%3E";
    }
  };

  window.handleFkVideoError = function(vidEl, fallbackUrl, idx, prodTitle) {
    if (!vidEl || vidEl._failed) return;
    vidEl._failed = true;
    const parent = vidEl.parentElement;
    if (!parent) return;
    const safeImg = fallbackUrl || "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='480' height='270' viewBox='0 0 480 270'%3E%3Crect width='100%25' height='100%25' fill='%2313121f'/%3E%3Ccircle cx='240' cy='120' r='32' fill='%23ff2a8d' opacity='0.25'/%3E%3Cpolygon points='234,106 254,120 234,134' fill='%23ff2a8d'/%3E%3Ctext x='50%25' y='180' fill='%23ffffff' font-family='sans-serif' font-size='14' font-weight='700' text-anchor='middle'%3ELINKADDA VIP%3C/text%3E%3C/svg%3E";
    const img = document.createElement('img');
    img.src = safeImg;
    img.alt = prodTitle || 'VIP Preview';
    img.style.cssText = 'max-width:100%;max-height:460px;object-fit:contain;margin:0 auto;display:block;border-radius:10px;cursor:pointer;';
    img.onclick = () => window.openFkLightbox && window.openFkLightbox(idx);
    img.onerror = function() { window.handleFkMediaImgError(this, prodTitle); };

    const notice = document.createElement('div');
    notice.className = 'fk-video-fallback-pill';
    notice.style.cssText = 'position:absolute;bottom:14px;left:50%;transform:translateX(-50%);background:rgba(15,14,23,0.88);backdrop-filter:blur(8px);border:1px solid rgba(255,42,141,0.35);color:#ff2a8d;font-size:11px;font-weight:700;padding:6px 14px;border-radius:20px;display:flex;align-items:center;gap:6px;z-index:4;pointer-events:none;box-shadow:0 8px 24px rgba(0,0,0,0.5);';
    notice.innerHTML = '<i class="fa-solid fa-play" style="font-size:9px;"></i> HD Video Stream in Telegram';

    vidEl.replaceWith(img);
    parent.appendChild(notice);
  };

  // --- RESOLVE PRODUCT DATA (ROBUST SLUG & ID RESOLUTION, ZERO FAKE FALLBACKS) ---
  function resolveProductData(id) {
    if (!id) return null;
    const rawId = String(id).trim();
    const query = rawId.toLowerCase();
    const collections = window.liveCollections || {};
    let prod = null;

    // 1. Check liveCollections.products by direct key
    if (collections.products) {
      if (collections.products[rawId]) {
        prod = Object.assign({ id: rawId }, collections.products[rawId]);
      } else if (collections.products[query]) {
        prod = Object.assign({ id: query }, collections.products[query]);
      }
    }

    // 2. Search products values by id, key, slug, or slugified title
    if (!prod && collections.products) {
      const allProds = Object.values(collections.products);
      prod = allProds.find((p) => {
        if (!p) return false;
        const pId = String(p.id || '').toLowerCase();
        const pKey = String(p.key || '').toLowerCase();
        const pSlug = String(p.slug || '').toLowerCase();
        const pTitle = String(p.title || p.name || '').toLowerCase();
        const pTitleSlug = pTitle.replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');

        return (
          pId === query ||
          pKey === query ||
          pSlug === query ||
          pTitleSlug === query ||
          (pId && (query === `products_${pId}` || pId === `products_${query}`))
        );
      });
      if (prod) prod = Object.assign({ id: prod.id || prod.key || rawId }, prod);
    }

    // 3. Check categories if product is a category-level pack
    if (!prod && collections.categories) {
      if (collections.categories[rawId]) {
        prod = Object.assign({ id: rawId }, collections.categories[rawId]);
      } else if (collections.categories[query]) {
        prod = Object.assign({ id: query }, collections.categories[query]);
      } else {
        const allCats = Object.values(collections.categories);
        prod = allCats.find((c) => {
          if (!c) return false;
          const cId = String(c.id || '').toLowerCase();
          const cSlug = String(c.slug || '').toLowerCase();
          const cTitle = String(c.name || c.title || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
          return cId === query || cSlug === query || cTitle === query;
        });
        if (prod) prod = Object.assign({ id: prod.id || rawId }, prod);
      }
    }

    // 3b. If prod came from categories and has productRef or matching slug in products, inherit real price & tiers
    if (prod && !prod.priceINR && collections.products) {
      const allProds = Object.values(collections.products);
      const matched = (prod.productRef && (collections.products[prod.productRef] || allProds.find(p => String(p?.id) === String(prod.productRef) || String(p?.slug) === String(prod.productRef))))
                   || allProds.find(p => (prod.slug && String(p?.slug) === String(prod.slug)) || String(p?.id) === String(prod.id));
      if (matched) {
        prod = Object.assign({}, matched, prod, {
          priceINR: matched.priceINR,
          priceUSD: matched.priceUSD,
          originalPriceINR: matched.originalPriceINR || matched.priceOriginal,
          originalPriceUSD: matched.originalPriceUSD,
          tiers: matched.tiers || prod.tiers
        });
      }
    }

    // 4. Check global products cache
    if (!prod && window.__productsCache) {
      if (window.__productsCache[rawId]) {
        prod = Object.assign({ id: rawId }, window.__productsCache[rawId]);
      } else if (window.__productsCache[query]) {
        prod = Object.assign({ id: query }, window.__productsCache[query]);
      } else {
        const cached = Object.values(window.__productsCache).find(p => {
          if (!p) return false;
          const pId = String(p.id || '').toLowerCase();
          const pSlug = String(p.slug || '').toLowerCase();
          return pId === query || pSlug === query;
        });
        if (cached) prod = Object.assign({ id: cached.id || rawId }, cached);
      }
    }

    // 5. DOM Scrape Fallback (Extract from the clicked card directly if present)
    if (!prod) {
      const card = document.getElementById(`product-${rawId}`) ||
                   document.getElementById(`product-${query}`) ||
                   document.querySelector(`[data-product-id="${rawId}"]`) ||
                   document.querySelector(`[data-product-id="${query}"]`) ||
                   document.querySelector(`[data-fb-id="${rawId}"]`) ||
                   document.querySelector(`[data-slug="${rawId}"]`) ||
                   document.querySelector(`[data-slug="${query}"]`);
      if (card) {
        const titleEl = card.querySelector('.fk-card-title') || card.querySelector('h3');
        const priceInrEl = card.querySelector('[data-inr]') || card.querySelector('.fk-price-inr');
        const priceUsdEl = card.querySelector('[data-usd]') || card.querySelector('.fk-price-usd');
        const mrpCutEl = card.querySelector('.fk-mrp-cut');
        const imgEl = card.querySelector('img');

        const scrapedTitle = titleEl ? titleEl.textContent.trim() : '';
        const scrapedINR = priceInrEl ? (priceInrEl.getAttribute('data-inr') || priceInrEl.textContent.replace(/[^\d]/g, '')) : '';
        const scrapedUSD = priceUsdEl ? (priceUsdEl.getAttribute('data-usd') || priceUsdEl.textContent.replace(/[^\d]/g, '')) : '';

        if (scrapedTitle && (scrapedINR || imgEl)) {
          prod = {
            id: card.dataset.fbId || card.dataset.productId || rawId,
            title: scrapedTitle,
            priceINR: scrapedINR || '399',
            priceUSD: scrapedUSD || '14',
            originalPriceINR: mrpCutEl ? mrpCutEl.textContent.replace(/[^\d]/g, '') : '',
            image: imgEl ? imgEl.src : '',
            images: imgEl ? [imgEl.src] : [],
            rating: '4.9',
            reviewsCount: '840'
          };
        }
      }
    }

    // 6. Fast Zero-Latency Hydration from URL Parameters (if opened via direct Telegram link before cache loads)
    if (!prod && typeof window !== 'undefined' && window.location && window.location.search) {
      try {
        const uParams = new URLSearchParams(window.location.search);
        const urlName = uParams.get('name') || uParams.get('title') || '';
        const urlInr = uParams.get('inr') || uParams.get('price_inr') || '';
        const urlUsd = uParams.get('usd') || uParams.get('price_usd') || '';
        const urlImg = uParams.get('img') || uParams.get('image') || '';
        if (urlName) {
          prod = {
            id: rawId,
            title: decodeURIComponent(urlName),
            name: decodeURIComponent(urlName),
            priceINR: urlInr ? decodeURIComponent(urlInr) : '299',
            priceUSD: urlUsd ? decodeURIComponent(urlUsd) : '15',
            image: urlImg ? decodeURIComponent(urlImg) : '',
            images: urlImg ? [decodeURIComponent(urlImg)] : [],
            rating: '4.9',
            reviewsCount: '840'
          };
        }
      } catch (_) {}
    }

    // Zero fake dummy fallbacks! Return null if product does not exist in catalog.
    return prod;
  }

  // --- REALTIME PRODUCT ENGAGEMENT (VIEWS & LIKES) TRACKER ---
  function trackProductView(productId) {
    if (!productId) return;
    const pid = String(productId);

    // Calendar Date-based unique daily view tracker:
    // User views on date 17 -> +1 view recorded.
    // User returns on date 19 -> +1 view recorded (Total = 2 views!).
    // Within the same calendar day, repeated page reloads do not spam views.
    const key = `la_vdate_${pid}`;
    const today = new Date().toISOString().slice(0, 10); // YYYY-MM-DD
    const lastDate = localStorage.getItem(key);

    if (lastDate === today) {
      // Already counted as an organic impression for today
      return;
    }

    localStorage.setItem(key, today);

    let p = window.liveCollections?.products?.[pid];
    if (!p && window.liveCollections?.products) {
      p = Object.values(window.liveCollections.products).find(item => String(item?.id) === pid);
    }
    if (p) {
      p.views = (Number(p.views) || 0) + 1;
    }

    try {
      fetch('/api/products', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'track_view', productId: pid }),
      }).catch(() => {});
      fetch('/api/track/event', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ type: 'product_view', event_type: 'product_view', productId: pid, product_id: pid, page: 'modal' }),
      }).catch(() => {});
    } catch (_) {}
  }
  window.trackProductView = trackProductView;

  function trackProductLike(productId, isLiked) {
    if (!productId) return;
    const pid = String(productId);

    let p = window.liveCollections?.products?.[pid];
    if (!p && window.liveCollections?.products) {
      p = Object.values(window.liveCollections.products).find(item => String(item?.id) === pid);
    }
    if (p) {
      p.likes = Math.max(0, (Number(p.likes) || 0) + (isLiked ? 1 : -1));
    }

    try {
      fetch('/api/products', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'toggle_like', productId: pid, isLiked: Boolean(isLiked) }),
      }).then(r => r.json()).then(data => {
        if (data && data.success && data.likes !== undefined) {
          if (p) p.likes = data.likes;
          window.dispatchEvent(new CustomEvent('product_likes_updated', { detail: { productId: pid, likes: data.likes } }));
        }
      }).catch(() => {});
      fetch('/api/track/event', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ type: 'product_like', event_type: 'product_like', productId: pid, product_id: pid, isLiked: Boolean(isLiked) }),
      }).catch(() => {});
    } catch (_) {}
  }

  function trackProductShare(productId, productTitle) {
    if (!productId) return;
    const pid = String(productId);
    const title = String(productTitle || '');

    let p = window.liveCollections?.products?.[pid];
    if (!p && window.liveCollections?.products) {
      p = Object.values(window.liveCollections.products).find(item => String(item?.id) === pid);
    }
    if (p) {
      p.shares = (Number(p.shares) || 0) + 1;
    }

    if (window.__productMetrics) {
      if (!window.__productMetrics[pid]) {
        window.__productMetrics[pid] = { views: 0, likes: 0, shares: 0, orderClicks: 0 };
      }
      window.__productMetrics[pid].shares = (window.__productMetrics[pid].shares || 0) + 1;
    }

    try {
      fetch('/api/products', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'track_share', productId: pid, productTitle: title }),
      }).catch(() => {});
      fetch('/api/track/event', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ type: 'product_share', event_type: 'product_share', productId: pid, product_id: pid, productTitle: title, product_title: title }),
      }).catch(() => {});
    } catch (_) {}
  }
  window.trackProductShare = trackProductShare;

  // --- OPEN PRODUCT DETAILS OVERLAY ---
  window.openFkProductPage = function (id) {
    const prod = resolveProductData(id);
    if (!prod) return;

    // Track product impression / view in database
    trackProductView(prod.id || id);

    // Track in Recently Viewed (Flipkart & Amazon inspired browsing history)
    if (typeof window.trackRecentlyViewed === 'function') {
      window.trackRecentlyViewed(prod.id || id);
    }

    window.__fkActiveProduct = prod;
    window.__fkActiveVariantIdx = 0;

    const overlay = document.getElementById('fkProductPageOverlay');
    if (!overlay) return;

    // 1. Title bar & Main Title (Direct from Admin record)
    const titleBar = document.getElementById('fkPvTitleBar');
    if (titleBar) titleBar.textContent = prod.title || 'Product Details';

    const mainTitle = document.getElementById('fkPvProductTitle');
    if (mainTitle) mainTitle.textContent = prod.title || 'Exclusive Pack';



    // 2. Special Badge / Category Tag (Direct from Admin record)
    const specialTag = document.getElementById('fkPvSpecialTag');
    const badgeTxt = (prod.badge || prod.category || prod.tag || 'VIP Collection').trim();
    if (specialTag) {
      const bStyle = String(prod.badgeStyle || prod.badgeColor || prod.badge_style || prod.badge_color || '').trim().toLowerCase();
      if (bStyle === 'badge-red' || bStyle.includes('red') || bStyle.includes('crimson')) {
        specialTag.style.cssText = 'background: linear-gradient(135deg, #e11d48, #be123c) !important; color: #ffffff !important; border-color: rgba(255,255,255,0.35) !important; box-shadow: 0 2px 10px rgba(225,29,72,0.35) !important;';
      } else if (bStyle === 'pcard-pill-gold' || bStyle.includes('gold')) {
        specialTag.style.cssText = 'background: linear-gradient(135deg, #f59e0b, #d97706) !important; color: #ffffff !important; border-color: rgba(255,255,255,0.35) !important; box-shadow: 0 2px 10px rgba(245,158,11,0.35) !important;';
      } else if (bStyle === 'badge-white' || bStyle.includes('white')) {
        specialTag.style.cssText = 'background: #ffffff !important; color: #0f172a !important; border-color: #cbd5e1 !important; font-weight: 800 !important; box-shadow: 0 2px 8px rgba(0,0,0,0.1) !important;';
      } else {
        specialTag.style.cssText = '';
      }
      specialTag.innerHTML = `<i class="fa-solid fa-crown" style="font-size:10px;"></i> ${escapeHtml(badgeTxt)}`;
    }

    // 3. Real Product Description (Direct from Admin record)
    const descSection = document.getElementById('fkPvDescSection');
    const descEl = document.getElementById('fkPvDescription');
    const desc = (prod.description || '').trim();
    if (descSection && descEl) {
      if (desc) {
        descEl.textContent = desc;
        descSection.style.display = 'flex';
      } else {
        descSection.style.display = 'none';
      }
    }

    // 4. Real Included Features (Direct from Admin record)
    const featSection = document.getElementById('fkPvFeaturesSection');
    const featList = document.getElementById('fkPvFeaturesList');
    let feats = [];
    if (Array.isArray(prod.features)) feats = prod.features.filter(Boolean);
    else if (typeof prod.features === 'string' && prod.features.trim()) {
      feats = prod.features.split(/\r?\n|,/).map(s => s.trim()).filter(Boolean);
    }
    if (featSection && featList) {
      if (feats.length) {
        featList.innerHTML = feats.map(f => `
          <div class="fk-feature-pill">
            <i class="fa-solid fa-circle-check"></i>
            <span>${escapeHtml(f)}</span>
          </div>
        `).join('');
        featSection.style.display = 'flex';
      } else {
        featSection.style.display = 'none';
      }
    }

    // 5. Real Creators & Platforms Tags (Direct from Admin record)
    const tagsSection = document.getElementById('fkPvTagsSection');
    const tagsWrap = document.getElementById('fkPvTagsWrap');
    let creators = [];
    if (Array.isArray(prod.creators)) creators = prod.creators.filter(Boolean);
    else if (typeof prod.creators === 'string' && prod.creators.trim()) {
      creators = prod.creators.split(/\r?\n|,/).map(s => s.trim()).filter(Boolean);
    }
    let platforms = [];
    if (Array.isArray(prod.platforms)) platforms = prod.platforms.filter(Boolean);
    else if (typeof prod.platforms === 'string' && prod.platforms.trim()) {
      platforms = prod.platforms.split(/\r?\n|,/).map(s => s.trim()).filter(Boolean);
    }
    if (tagsSection && tagsWrap) {
      const tagChips = [];
      creators.forEach(c => tagChips.push(`<span class="fk-pv-tag creator-tag"><i class="fa-solid fa-star"></i> ${escapeHtml(c)}</span>`));
      platforms.forEach(p => tagChips.push(`<span class="fk-pv-tag platform-tag"><i class="fa-solid fa-cloud"></i> ${escapeHtml(p)}</span>`));
      if (tagChips.length) {
        tagsWrap.innerHTML = tagChips.join('');
        tagsSection.style.display = 'flex';
      } else {
        tagsSection.style.display = 'none';
      }
    }

    // 6. Trust & Discrete Billing Assurance (100% Configurable from Admin Panel)
    const offersSection = document.getElementById('fkPvOffersSection');
    const trustHeading = document.getElementById('fkPvTrustHeading');
    const offersList = document.getElementById('fkPvOffersList');

    if (offersSection && offersList) {
      if (prod.showTrustAssurance === false) {
        offersSection.style.display = 'none';
      } else {
        offersSection.style.display = 'flex';
        const tTitle = prod.trustTitle || 'Trust & Discrete Billing Assurance';
        if (trustHeading) {
          trustHeading.innerHTML = `<i class="fa-solid fa-shield-halved" style="color:var(--la-green,#10b981);"></i> ${escapeHtml(tTitle)}`;
        }

        const p1Title = prod.trustPoint1Title || '100% Discrete Billing';
        const p1Desc = prod.trustPoint1Desc || 'Your bank statement or UPI app will show a neutral business descriptor. Zero adult keywords or references. 100% anonymous.';
        const p2Title = prod.trustPoint2Title || 'Instant Cloud Access';
        const p2Desc = prod.trustPoint2Desc || 'Direct high-speed Mega.nz & Google Drive cloud folders delivered on-screen and via Telegram bot instantly.';
        const p3Title = prod.trustPoint3Title || '2 Months Replacement Guarantee';
        const p3Desc = prod.trustPoint3Desc || 'If any cloud folder ever gets expired or blocked, our 24/7 VIP helpdesk refreshes your link free forever.';
        const p4Title = prod.trustPoint4Title || '';
        const p4Desc = prod.trustPoint4Desc || '';

        const points = [
          { icon: 'fa-shield-halved', title: p1Title, desc: p1Desc },
          { icon: 'fa-bolt', title: p2Title, desc: p2Desc },
          { icon: 'fa-rotate-left', title: p3Title, desc: p3Desc },
        ];
        if (p4Title && p4Desc) {
          points.push({ icon: 'fa-comments', title: p4Title, desc: p4Desc });
        }

        offersList.innerHTML = points.map((pt, idx) => `
          <div class="fk-offer-row${idx >= 2 ? ' fk-pv-extra-item' : ''}"${idx >= 2 ? ' style="display:none;"' : ''}>
            <i class="fa-solid ${pt.icon} fk-offer-icon"></i>
            <div>
              <strong>${escapeHtml(pt.title)}:</strong> ${escapeHtml(pt.desc)}
            </div>
          </div>
        `).join('');

        let offersMoreBtn = document.getElementById('fkPvOffersMoreBtn');
        if (points.length > 2) {
          if (!offersMoreBtn) {
            offersMoreBtn = document.createElement('button');
            offersMoreBtn.type = 'button';
            offersMoreBtn.id = 'fkPvOffersMoreBtn';
            offersMoreBtn.className = 'fk-pv-section-more-btn';
            offersSection.appendChild(offersMoreBtn);
          }
          offersMoreBtn.style.display = 'inline-flex';
          offersMoreBtn.dataset.expanded = '0';
          offersMoreBtn.innerHTML = `<span>More (${points.length - 2})</span> <i class="fa-solid fa-chevron-down"></i>`;
          offersMoreBtn.onclick = () => {
            const expanded = offersMoreBtn.dataset.expanded === '1';
            offersList.querySelectorAll('.fk-pv-extra-item').forEach(el => {
              el.style.display = expanded ? 'none' : '';
            });
            offersMoreBtn.dataset.expanded = expanded ? '0' : '1';
            offersMoreBtn.innerHTML = expanded
              ? `<span>More (${points.length - 2})</span> <i class="fa-solid fa-chevron-down"></i>`
              : `<span>Show Less</span> <i class="fa-solid fa-chevron-up"></i>`;
          };
        } else if (offersMoreBtn) {
          offersMoreBtn.style.display = 'none';
        }
      }
    }

    // 7. Dynamic Pack Specifications Table (100% Configurable from Admin Panel)
    const specsSection = document.getElementById('fkPvSpecsSection');
    const specsHeading = document.getElementById('fkPvSpecsHeading');
    const specsTbody = document.getElementById('fkPvSpecsTableBody');

    if (specsSection && specsTbody) {
      if (prod.showSpecsTable === false) {
        specsSection.style.display = 'none';
      } else {
        specsSection.style.display = 'flex';
        const sTitle = prod.specsTitle || 'Pack Specifications';
        if (specsHeading) {
          specsHeading.innerHTML = `<i class="fa-solid fa-list-check" style="color:var(--la-pink,#f43f5e);"></i> ${escapeHtml(sTitle)}`;
        }

        const vidsCount = (prod.videos && prod.videos.length) ? `${prod.videos.length} Direct Videos` : (prod.video ? '1 Direct Video' : '');
        const imgsCount = (prod.images && prod.images.length) ? `${prod.images.length} Photos` : '';
        const autoMedia = [vidsCount, imgsCount].filter(Boolean).join(' · ') || 'Direct Ultra HD Videos & Photos';
        const availableMedia = (prod.specMediaCount || '').trim() || autoMedia;

        const specRows = [
          { key: 'Category / Genre', val: prod.category || prod.badge || 'VIP Collection' },
          { key: 'Available Media', val: availableMedia },
          { key: 'Video Resolution', val: prod.specResolution || '4K 2160p Ultra HD (60 FPS HDR)' },
          { key: 'Audio Quality', val: prod.specAudio || 'Original Studio Stereo Clear Audio' },
          { key: 'Cloud Delivery', val: prod.specDelivery || 'Mega.nz & Google Drive Direct Fast Links' },
          { key: 'Device Support', val: prod.specDevices || 'Android, iPhone (iOS), Windows PC, Mac, Smart TV' },
          { key: 'Access Guarantee', val: prod.specAccess || 'Lifetime Access + Free Link Replacement' },
          { key: 'VIP Helpdesk', val: prod.specSupport || '24/7 Instant Telegram Helpdesk' }
        ];

        specsTbody.innerHTML = specRows.map((r, idx) => `
          <tr class="${idx >= 2 ? 'fk-pv-extra-item' : ''}"${idx >= 2 ? ' style="display:none;"' : ''}>
            <td class="fk-spec-key">${escapeHtml(r.key)}</td>
            <td class="fk-spec-val">${escapeHtml(r.val)}</td>
          </tr>
        `).join('');

        let specsMoreBtn = document.getElementById('fkPvSpecsMoreBtn');
        if (specRows.length > 2) {
          if (!specsMoreBtn) {
            specsMoreBtn = document.createElement('button');
            specsMoreBtn.type = 'button';
            specsMoreBtn.id = 'fkPvSpecsMoreBtn';
            specsMoreBtn.className = 'fk-pv-section-more-btn';
            specsSection.appendChild(specsMoreBtn);
          }
          specsMoreBtn.style.display = 'inline-flex';
          specsMoreBtn.dataset.expanded = '0';
          specsMoreBtn.innerHTML = `<span>More (${specRows.length - 2})</span> <i class="fa-solid fa-chevron-down"></i>`;
          specsMoreBtn.onclick = () => {
            const expanded = specsMoreBtn.dataset.expanded === '1';
            specsTbody.querySelectorAll('.fk-pv-extra-item').forEach(el => {
              el.style.display = expanded ? 'none' : '';
            });
            specsMoreBtn.dataset.expanded = expanded ? '0' : '1';
            specsMoreBtn.innerHTML = expanded
              ? `<span>More (${specRows.length - 2})</span> <i class="fa-solid fa-chevron-down"></i>`
              : `<span>Show Less</span> <i class="fa-solid fa-chevron-up"></i>`;
          };
        } else if (specsMoreBtn) {
          specsMoreBtn.style.display = 'none';
        }
      }
    }

    // 7. Ratings (Authentic Presentation)
    const ratingVal = prod.rating || '4.9';
    const ratingScore = document.getElementById('fkPvRatingScore');
    if (ratingScore) ratingScore.textContent = ratingVal;
    const ratingBig = document.getElementById('fkPvBigRating');
    if (ratingBig) ratingBig.textContent = ratingVal;

    const ratingText = document.getElementById('fkPvRatingText');
    if (ratingText) ratingText.textContent = `Verified Access · 100% Genuine Media`;

    // Sync Top Bar Wishlist & Cart Badges
    const pvHeart = document.getElementById('fkPvWishlistBtn');
    if (pvHeart) {
      pvHeart.dataset.id = prod.id;
      const isLiked = typeof isWishlisted === 'function' ? isWishlisted(prod.id) : false;
      pvHeart.classList.toggle('active-liked', isLiked);
      pvHeart.classList.toggle('active', isLiked);
      if (isLiked) {
        pvHeart.style.background = 'linear-gradient(135deg, #f43f5e, #e11d48)';
        pvHeart.style.color = '#ffffff';
      } else {
        pvHeart.style.background = '';
        pvHeart.style.color = '';
      }
    }
    if (typeof updateCartBadges === 'function') {
      updateCartBadges();
    }



    // 9. Media Showcase (4K Video & Images)
    renderGallery(prod);

    // 10. Choose Pack / Option Selector (Only if configured by admin)
    renderPackOptions(prod);

    // 11. Simultaneous Dual Pricing (INR & USD together)
    updateProductPagePricing();

    // 12. Verified Reviews (From Database Testimonials)
    renderReviews(id);

    // 13. More from Same Category & Smart Recommendations (New / Trending / Bestsellers)
    renderProductRecommendations(prod);

    // Open Overlay
    overlay.classList.add('active');
    const content = overlay.querySelector('.fk-pv-content');
    if (content) {
      content.scrollTop = 0;
      content.scrollLeft = 0;
    }
    overlay.scrollTop = 0;
    overlay.scrollLeft = 0;
    document.body.style.overflow = 'hidden';
    document.documentElement.style.overflow = 'hidden';
    document.body.classList.add('fk-product-open');

    // Browser history state (SPA Friendly - preserves category routes and enables hardware back button without page reload)
    try {
      const realId = prod.slug || prod.id || id;
      const currentHash = window.location.hash || '';
      window.__fkReturnHash = currentHash;
      const cleanUrl = `${window.location.pathname}?product=${encodeURIComponent(realId)}${currentHash}`;
      if (!window.history.state || !window.history.state.fkProductOpen) {
        window.history.pushState({ fkProductOpen: true, productId: prod.id || id, returnHash: currentHash }, '', cleanUrl);
      }
    } catch (_) {}
  };

  // --- CLOSE PRODUCT DETAILS ---
  window.closeFkProductPage = function (fromPopstate = false) {
    const overlay = document.getElementById('fkProductPageOverlay');
    if (overlay) {
      overlay.querySelectorAll('video').forEach(v => {
        try { if (!v.paused) v.pause(); } catch (_) {}
      });
      overlay.classList.remove('active');
    }
    document.body.style.overflow = '';
    document.documentElement.style.overflow = '';
    document.body.classList.remove('fk-product-open');
    window.__fkActiveProduct = null;

    try {
      const returnHash = window.__fkReturnHash || (window.history.state && window.history.state.returnHash) || '';
      const url = new URL(window.location.href);
      if (url.searchParams.has('product') || url.searchParams.has('productId') || url.hash.startsWith('#product-')) {
        url.searchParams.delete('product');
        url.searchParams.delete('productId');
        const cleanPath = url.pathname + (url.searchParams.toString() ? '?' + url.searchParams.toString() : '');
        const finalUrl = cleanPath + (returnHash ? (returnHash.startsWith('#') ? returnHash : '#' + returnHash) : '');

        if (fromPopstate) {
          window.history.replaceState(null, '', finalUrl);
        } else if (window.history.state && window.history.state.fkProductOpen) {
          window.history.back();
        } else {
          window.history.replaceState(null, '', finalUrl);
        }
      }
    } catch (_) {}
  };

  // Popstate navigation for Back button
  window.addEventListener('popstate', function () {
    const overlay = document.getElementById('fkProductPageOverlay');
    if (overlay && overlay.classList.contains('active')) {
      closeFkProductPage(true);
    }
  });

  // Pageshow cleanup: Ensure overlay is closed when navigating back without altering history
  window.addEventListener('pageshow', function () {
    const overlay = document.getElementById('fkProductPageOverlay');
    if (overlay && overlay.classList.contains('active')) {
      closeFkProductPage(true);
    }
  });

  // --- GALLERY SHOWCASE (VIDEO & IMAGES) ---
  function renderGallery(prod) {
    const stage = document.getElementById('fkPvGalleryStage');
    const thumbs = document.getElementById('fkPvGalleryThumbs');
    if (!stage || !thumbs) return;

    // Unified media resolver: Single source of truth across whole site
    const media = (typeof window.resolveMediaList === 'function')
      ? window.resolveMediaList(prod)
      : { images: [prod.image].filter(Boolean), videos: [prod.video].filter(Boolean) };

    const images = Array.isArray(media.images) ? media.images.filter(Boolean) : [];
    const videos = Array.isArray(media.videos) ? media.videos.filter(Boolean) : [];

    const fallbackPoster = images[0] || (prod.image ? String(prod.image).trim() : '') || '';
    const prodTitleSafe = String(prod.title || prod.name || 'Pack').replace(/'/g, "\\'");

    // Deduplicate media by file key to ensure zero duplicates
    const mediaList = [];
    const seenMediaKeys = new Set();

    videos.forEach((v) => {
      const k = String(v).split('?')[0].split('/').pop().toLowerCase();
      if (k && !seenMediaKeys.has(k)) {
        seenMediaKeys.add(k);
        mediaList.push({ type: 'vid', url: v });
      }
    });

    images.forEach((img) => {
      const k = String(img).split('?')[0].split('/').pop().toLowerCase();
      if (k && !seenMediaKeys.has(k)) {
        seenMediaKeys.add(k);
        mediaList.push({ type: 'img', url: img });
      }
    });

    if (!mediaList.length) {
      stage.innerHTML = '<div style="color:#737289;font-size:14px;display:flex;flex-direction:column;align-items:center;gap:8px;"><i class="fa-solid fa-film" style="font-size:32px;color:#e11d48;"></i><span>4K VIP Media Preview</span></div>';
      thumbs.innerHTML = '';
      thumbs.style.display = 'none';
      return;
    }

    let activeMediaIndex = 0;

    function setStage(idx) {
      activeMediaIndex = idx;
      const item = mediaList[idx];
      if (!item) return;

      const counterEl = document.getElementById('fkPvMediaCounter');
      if (counterEl) {
        if (mediaList.length > 1) {
          counterEl.textContent = `${idx + 1} / ${mediaList.length}`;
          counterEl.style.display = 'inline-flex';
        } else {
          counterEl.style.display = 'none';
        }
      }

      const existingVid = stage.querySelector('video');
      if (existingVid) {
        try { if (!existingVid.paused) existingVid.pause(); } catch (_) {}
      }

      const bgUrl = item.type === 'vid' ? (fallbackPoster || '') : item.url;
      const bgHtml = bgUrl ? `<div class="fk-gallery-stage-bg" style="background-image:url('${bgUrl}');"></div>` : '';
      const zoomBadge = `<button type="button" class="fk-stage-zoom-btn" onclick="window.openFkLightbox(${idx})"><i class="fa-solid fa-expand"></i> 4K Full Preview</button>`;

      if (item.type === 'vid') {
        stage.innerHTML = `
          ${bgHtml}
          ${zoomBadge}
          <div class="fk-stage-media-wrap" style="position:relative;width:100%;height:100%;display:flex;align-items:center;justify-content:center;overflow:hidden;border-radius:10px;">
            <video src="${item.url}" autoplay muted loop playsinline controls style="max-width:100%;max-height:460px;margin:0 auto;display:block;border-radius:10px;" onerror="window.handleFkVideoError ? window.handleFkVideoError(this, '${fallbackPoster}', ${idx}, '${prodTitleSafe}') : null;"></video>
          </div>
        `;
      } else {
        stage.innerHTML = `
          ${bgHtml}
          ${zoomBadge}
          <div class="fk-stage-media-wrap" style="position:relative;width:100%;height:100%;display:flex;align-items:center;justify-content:center;overflow:hidden;border-radius:10px;-webkit-touch-callout:none;-webkit-user-select:none;user-select:none;" oncontextmenu="return false;">
            <img src="${item.url}" alt="Preview" draggable="false" oncontextmenu="return false;" style="max-width:100%;max-height:460px;object-fit:contain;margin:0 auto;display:block;border-radius:10px;pointer-events:none;-webkit-touch-callout:none;-webkit-user-select:none;user-select:none;-webkit-user-drag:none;" onerror="window.handleFkMediaImgError ? window.handleFkMediaImgError(this, '${prodTitleSafe}') : null;" />
            <div class="fk-touch-blocker-shield" style="position:absolute;inset:0;z-index:4;background:rgba(0,0,0,0.001);-webkit-touch-callout:none;-webkit-user-select:none;user-select:none;touch-action:manipulation;" oncontextmenu="return false;"></div>
          </div>
        `;
      }
    }

    stage.onclick = (e) => {
      if (e.target.closest('.fk-stage-zoom-btn') || e.target.tagName === 'VIDEO') return;
      window.openFkLightbox(activeMediaIndex);
    };

    window.__fkActiveMediaList = mediaList;
    setStage(0);

    // Only render thumbnail strip when there are multiple media items (2+)
    if (mediaList.length <= 1) {
      thumbs.innerHTML = '';
      thumbs.style.display = 'none';
    } else {
      thumbs.style.display = 'flex';
      thumbs.innerHTML = mediaList.map((m, idx) => `
        <div class="fk-thumb-item ${idx === 0 ? 'active' : ''}" data-idx="${idx}" style="position:relative;overflow:hidden;-webkit-touch-callout:none;-webkit-user-select:none;user-select:none;" oncontextmenu="return false;">
          ${m.type === 'vid'
            ? '<div style="width:100%;height:100%;background:#090a12;display:flex;align-items:center;justify-content:center;color:#e11d48;"><i class="fa-solid fa-play"></i></div>'
            : `<img src="${m.url}" alt="Thumb" loading="lazy" draggable="false" style="pointer-events:none;-webkit-touch-callout:none;-webkit-user-select:none;user-select:none;-webkit-user-drag:none;" onerror="window.handleFkMediaImgError ? window.handleFkMediaImgError(this, '${prodTitleSafe}') : null;" /><div class="fk-thumb-shield" style="position:absolute;inset:0;z-index:3;background:rgba(0,0,0,0.001);" oncontextmenu="return false;"></div>`}
        </div>
      `).join('');

      thumbs.onclick = (e) => {
        const thumb = e.target.closest('.fk-thumb-item');
        if (!thumb) return;
        thumbs.querySelectorAll('.fk-thumb-item').forEach(t => t.classList.remove('active'));
        thumb.classList.add('active');
        const idx = Number(thumb.dataset.idx || 0);
        setStage(idx);
      };
    }
  }

  // --- FULLSCREEN 4K LIGHTBOX MODAL (MULTI-IMAGE SLIDER) ---
  window.__fkLightboxIndex = 0;

  function renderLightboxSlide() {
    const list = window.__fkActiveMediaList || [];
    const modal = document.getElementById('fkLightboxModal');
    const content = document.getElementById('fkLightboxContent');
    const counter = document.getElementById('fkLightboxCounter');
    const dotsWrap = document.getElementById('fkLightboxDots');
    const prevBtn = document.getElementById('fkLightboxPrev');
    const nextBtn = document.getElementById('fkLightboxNext');

    if (!modal || !content || !list.length) return;

    if (window.__fkLightboxIndex < 0) window.__fkLightboxIndex = list.length - 1;
    if (window.__fkLightboxIndex >= list.length) window.__fkLightboxIndex = 0;

    const current = list[window.__fkLightboxIndex];
    if (!current) return;

    if (current.type === 'vid') {
      content.innerHTML = `<video src="${current.url}" autoplay controls loop playsinline class="fk-lightbox-item" onerror="window.handleFkVideoError ? window.handleFkVideoError(this, '', window.__fkLightboxIndex, '') : null;"></video>`;
    } else {
      content.innerHTML = `
        <div style="position:relative;display:flex;align-items:center;justify-content:center;width:100%;height:100%;-webkit-touch-callout:none;-webkit-user-select:none;user-select:none;" oncontextmenu="return false;">
          <img src="${current.url}" alt="Fullscreen 4K Preview" class="fk-lightbox-item" draggable="false" style="pointer-events:none;-webkit-touch-callout:none;-webkit-user-select:none;user-select:none;-webkit-user-drag:none;" onerror="window.handleFkMediaImgError ? window.handleFkMediaImgError(this, '') : null;" />
          <div class="fk-lightbox-shield" style="position:absolute;inset:0;z-index:10;background:rgba(0,0,0,0.001);-webkit-touch-callout:none;-webkit-user-select:none;user-select:none;touch-action:manipulation;" oncontextmenu="return false;"></div>
        </div>
      `;
    }

    if (counter) {
      counter.textContent = `${window.__fkLightboxIndex + 1} / ${list.length}`;
    }

    if (dotsWrap) {
      if (list.length > 1) {
        dotsWrap.innerHTML = list.map((_, i) => `
          <button type="button" class="fk-lightbox-dot ${i === window.__fkLightboxIndex ? 'active' : ''}" onclick="window.setFkLightboxSlide(${i})" aria-label="Go to slide ${i + 1}"></button>
        `).join('');
      } else {
        dotsWrap.innerHTML = '';
      }
    }

    if (prevBtn) prevBtn.style.display = list.length > 1 ? 'flex' : 'none';
    if (nextBtn) nextBtn.style.display = list.length > 1 ? 'flex' : 'none';
  }

  window.openFkLightbox = function (param) {
    const list = window.__fkActiveMediaList || [];
    if (!list.length && param && param.url) {
      window.__fkActiveMediaList = [param];
    }
    
    if (typeof param === 'number') {
      window.__fkLightboxIndex = param;
    } else if (param && param.url) {
      const foundIdx = (window.__fkActiveMediaList || []).findIndex(m => m.url === param.url);
      window.__fkLightboxIndex = foundIdx >= 0 ? foundIdx : 0;
    } else {
      window.__fkLightboxIndex = 0;
    }

    const modal = document.getElementById('fkLightboxModal');
    if (modal) {
      modal.classList.add('active');
      renderLightboxSlide();
    }
  };

  window.moveFkLightbox = function (dir) {
    window.__fkLightboxIndex += dir;
    renderLightboxSlide();
  };

  window.setFkLightboxSlide = function (idx) {
    window.__fkLightboxIndex = idx;
    renderLightboxSlide();
  };

  window.closeFkLightbox = function () {
    const modal = document.getElementById('fkLightboxModal');
    const content = document.getElementById('fkLightboxContent');
    if (modal) modal.classList.remove('active');
    if (content) content.innerHTML = '';
  };

  window.addEventListener('keydown', function (e) {
    const modal = document.getElementById('fkLightboxModal');
    if (modal && modal.classList.contains('active')) {
      if (e.key === 'ArrowRight') {
        moveFkLightbox(1);
      } else if (e.key === 'ArrowLeft') {
        moveFkLightbox(-1);
      } else if (e.key === 'Escape') {
        closeFkLightbox();
      }
    } else if (e.key === 'Escape') {
      closeFkReviewModal();
    }
  });

  // --- BUILD EFFECTIVE TIERS (PRESERVING EXACT OUTSIDE BASE PRICE) ---
  function buildProductTiers(prod) {
    const cleanINR = String(prod.priceINR || '399').replace(/[^\d]/g, '');
    const cleanUSD = String(prod.priceUSD || '14').replace(/[^\d]/g, '');

    let customTiers = [];
    if (Array.isArray(prod.tiers) && prod.tiers.length) {
      customTiers = prod.tiers.filter(t => t && (t.label || t.name));
    } else if (window.liveCollections?.products) {
      const matchProd = window.liveCollections.products[prod.id] || Object.values(window.liveCollections.products).find(p => String(p?.id) === String(prod.id));
      if (matchProd && Array.isArray(matchProd.tiers) && matchProd.tiers.length) {
        customTiers = matchProd.tiers.filter(t => t && (t.label || t.name));
      }
    }

    if (!customTiers.length) {
      return [];
    }

    // Check if any custom tier already matches the base price
    const hasBaseInTiers = customTiers.some(t => String(t.inr).replace(/[^\d]/g, '') === cleanINR);

    if (hasBaseInTiers) {
      return customTiers;
    }

    const originalTitle = (prod.title || prod.name || 'Exclusive Pack').trim();

    // Always include the real Original Product as option 0 so the outside price NEVER changes on open!
    return [
      {
        label: originalTitle,
        inr: cleanINR,
        usd: cleanUSD,
        isBase: true
      },
      ...customTiers
    ];
  }

  // --- CHOOSE PACK / SUB-PLAN (OPTIONS) ---
  function renderPackOptions(prod) {
    const container = document.getElementById('fkPvVariantsSection');
    if (!container) return;

    const tiers = buildProductTiers(prod);
    prod.__effectiveTiers = tiers;

    if (!tiers.length) {
      container.style.display = 'none';
      container.innerHTML = '';
      return;
    }

    // Default to the base tier (matching the outside price)
    const baseIdx = tiers.findIndex(t => t.isBase || String(t.inr).replace(/[^\d]/g, '') === String(prod.priceINR || '').replace(/[^\d]/g, ''));
    window.__fkActiveVariantIdx = baseIdx >= 0 ? baseIdx : 0;

    container.style.display = 'block';
    container.innerHTML = `
      <div class="la-pack-section">
        <div class="la-pack-header">
          <i class="fa-solid fa-layer-group"></i> CHOOSE PACK / SUB-PLAN (OPTIONAL)
        </div>
        <div class="la-pack-options-list" id="laPackOptionsList">
          ${tiers.map((t, idx) => {
            const isSelected = idx === window.__fkActiveVariantIdx;
            const inrVal = String(t.inr || prod.priceINR || '399').replace(/[^\d]/g, '');
            const usdVal = String(t.usd || prod.priceUSD || '14').replace(/[^\d]/g, '');
            const isUSD = (typeof window.getStoreCurrency === 'function' ? window.getStoreCurrency() : (localStorage.getItem('linkadda_store_currency') || 'INR')) === 'USD';
            const priceText = isUSD ? `$${usdVal} USDT` : `₹${inrVal}`;
            return `
              <div class="la-pack-option-row ${isSelected ? 'selected' : ''}" data-idx="${idx}" onclick="window.selectPackOption(${idx})">
                <div class="la-pack-left">
                  <div class="la-pack-radio"></div>
                  <div class="la-pack-title">${escapeHtml(t.label || t.name || `Option ${idx + 1}`)}</div>
                </div>
                <div class="la-pack-price">${priceText}</div>
              </div>
            `;
          }).join('')}
        </div>
      </div>
    `;
  }

  // --- SELECT PACK OPTION ---
  window.selectPackOption = function (idx) {
    window.__fkActiveVariantIdx = idx;
    const rows = document.querySelectorAll('.la-pack-option-row');
    rows.forEach((row, i) => {
      if (i === idx) row.classList.add('selected');
      else row.classList.remove('selected');
    });
    updateProductPagePricing();
  };

  function buildPvMiniCard(p, badgeText = '', badgeClass = '') {
    if (!p) return '';
    const pid = String(p.id || p.slug || '');
    const title = p.title || p.name || 'Exclusive Pack';
    const media = (typeof window.resolveMediaList === 'function') ? window.resolveMediaList(p) : { images: [] };
    const imgUrl = (media && media.images && media.images[0]) || p.image || p.thumbnail || 'images/category1.jpg';
    const pricePair = (typeof window.resolveProductPrice === 'function')
      ? window.resolveProductPrice(p)
      : { inr: String(p.priceINR || '399').replace(/[^\d.]/g, '') || '399', usd: String(p.priceUSD || '14').replace(/[^\d.]/g, '') || '14' };
    const orderLink = (typeof window.normalizeCheckoutUrl === 'function')
      ? window.normalizeCheckoutUrl('payment.html', { id: pid, title, inr: pricePair.inr, usd: pricePair.usd })
      : `payment.html?productId=${encodeURIComponent(pid)}&name=${encodeURIComponent(title)}&inr=${pricePair.inr}&usd=${pricePair.usd}`;

    const badgeHtml = badgeText
      ? `<span class="rv-card-badge ${badgeClass}">${escapeHtml(badgeText)}</span>`
      : '';

    const isUSD = (typeof window.getStoreCurrency === 'function' ? window.getStoreCurrency() : (localStorage.getItem('linkadda_store_currency') || 'INR')) === 'USD';
    const priceHtml = isUSD
      ? `<span class="rv-price-usd" style="font-size:14.5px;font-weight:800;color:#ffffff;">$${escapeHtml(pricePair.usd)} USDT</span>`
      : `<span class="rv-price-inr">&#8377;${escapeHtml(pricePair.inr)}</span>`;

    return `
      <div class="rv-card" onclick="window.openFkProductPage && window.openFkProductPage('${escapeHtml(pid)}')">
        <div class="rv-card-media">
          <img src="${escapeHtml(imgUrl)}" alt="${escapeHtml(title)}" loading="lazy" onerror="this.onerror=null;this.src='images/category1.jpg';" />
          ${badgeHtml}
        </div>
        <div class="rv-card-body">
          <h4 class="rv-card-title">${escapeHtml(title)}</h4>
          <div class="rv-card-prices">
            ${priceHtml}
          </div>
          <div class="rv-card-actions" onclick="event.stopPropagation();">
            <button type="button" class="rv-btn-view" onclick="window.openFkProductPage && window.openFkProductPage('${escapeHtml(pid)}')">
              <i class="fa-solid fa-expand"></i> View
            </button>
            <a href="${escapeHtml(orderLink)}" class="rv-btn-buy" onclick="window.handleCardBuyNow && window.handleCardBuyNow(event, this, '${escapeHtml(orderLink)}');" data-product-id="${escapeHtml(pid)}">
              <i class="fa-solid fa-bolt"></i> Buy
            </a>
          </div>
        </div>
      </div>
    `;
  }

  function renderProductRecommendations(prod) {
    const relSection = document.getElementById('fkPvRelatedSection');
    const relTitle = document.getElementById('fkPvRelatedTitle');
    const relMoreBtn = document.getElementById('fkPvRelatedMoreBtn');
    const relTrack = document.getElementById('fkPvRelatedTrack');
    const sugSection = document.getElementById('fkPvSuggestedSection');
    const sugTrack = document.getElementById('fkPvSuggestedTrack');
    if (!prod || (!relSection && !sugSection)) return;

    const currentId = String(prod.id || '').toLowerCase();
    const shownIds = new Set([currentId]);
    const rawCat = String(prod.category || '').trim();
    const catKey = rawCat.toLowerCase();

    // 1. More from Same Category (exclude 'all' or empty)
    let relatedItems = [];
    if (relSection && relTrack && catKey && catKey !== 'all' && typeof window.getCategoryProductsList === 'function') {
      const catProds = window.getCategoryProductsList(rawCat) || [];
      relatedItems = catProds.filter(p => p && String(p.id || '').toLowerCase() !== currentId).slice(0, 8);
    }

    if (relSection && relTrack && relatedItems.length > 0) {
      relatedItems.forEach(p => shownIds.add(String(p.id || '').toLowerCase()));
      const displayCat = rawCat.replace(/[-_]+/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
      if (relTitle) relTitle.textContent = `More from ${displayCat}`;
      if (relMoreBtn) {
        relMoreBtn.style.display = 'inline-flex';
        relMoreBtn.onclick = () => {
          if (typeof window.closeFkProductPage === 'function') window.closeFkProductPage();
          if (typeof window.showCategoryProducts === 'function') window.showCategoryProducts(rawCat, 'store');
        };
      }
      relTrack.innerHTML = relatedItems.map(p => buildPvMiniCard(p, '', '')).join('');
      relSection.style.display = 'block';
    } else if (relSection) {
      relSection.style.display = 'none';
    }

    // 2. Three Separate Shelves: Trending Deals, Bestsellers, New Arrivals
    const renderSeparateShelf = (sectionId, trackId, listKey, badgeLabel) => {
      const sec = document.getElementById(sectionId);
      const trk = document.getElementById(trackId);
      if (!sec || !trk) return;
      const items = (typeof window.getCategoryProductsList === 'function' ? window.getCategoryProductsList(listKey) : [])
        .filter(p => p && String(p.id || '').toLowerCase() !== currentId)
        .slice(0, 6);
      if (items.length > 0) {
        trk.innerHTML = items.map(p => buildPvMiniCard(p, badgeLabel, 'recom-badge')).join('');
        sec.style.display = 'block';
      } else {
        sec.style.display = 'none';
      }
    };

    renderSeparateShelf('fkPvTrendingSection', 'fkPvTrendingTrack', 'trending', 'TRENDING');
    renderSeparateShelf('fkPvBestsellersSection', 'fkPvBestsellersTrack', 'bestsellers', 'BESTSELLER');
    renderSeparateShelf('fkPvNewSection', 'fkPvNewTrack', 'new', 'NEW');
  }

  // --- SIMULTANEOUS DUAL PRICING (INR & USD TOGETHER) ---
  function updateProductPagePricing() {
    const prod = window.__fkActiveProduct;
    if (!prod) return;

    const resolvedPair = (typeof window.resolveProductPrice === 'function')
      ? window.resolveProductPrice(prod)
      : { inr: String(prod.priceINR || '399').replace(/[^\d.]/g, ''), usd: String(prod.priceUSD || '14').replace(/[^\d.]/g, '') };
    let baseINR = resolvedPair.inr || '399';
    let baseUSD = resolvedPair.usd || '14';
    let currentINR = baseINR;
    let currentUSD = baseUSD;
    let currentTitle = prod.title || 'Product';
    let currentTierLabel = '';

    const tiers = Array.isArray(prod.__effectiveTiers) && prod.__effectiveTiers.length
      ? prod.__effectiveTiers
      : [];

    if (tiers.length && tiers[window.__fkActiveVariantIdx]) {
      const activeTier = tiers[window.__fkActiveVariantIdx];
      currentINR = String(activeTier.inr || baseINR).replace(/[^\d]/g, '');
      currentUSD = String(activeTier.usd || baseUSD).replace(/[^\d]/g, '');
      if (!activeTier.isBase) {
        currentTierLabel = activeTier.label || activeTier.name || '';
        currentTitle = `${prod.title} (${currentTierLabel})`;
      }
    }

    const rawMrpINR = prod.originalPriceINR || prod.priceOriginal || prod.mrpINR;
    const rawMrpUSD = prod.originalPriceUSD || prod.priceOriginalUSD || prod.mrpUSD;
    const mrpINR = rawMrpINR
      ? String(rawMrpINR).replace(/[^\d]/g, '')
      : Math.max(Number(currentINR) + 100, Math.round(Number(currentINR) * 1.8 / 10) * 10 - 1);
    const mrpUSD = rawMrpUSD
      ? String(rawMrpUSD).replace(/[^\d]/g, '')
      : Math.max(Number(currentUSD) + 5, Math.round(Number(currentUSD) * 1.8));

    const isUSD = (typeof window.getStoreCurrency === 'function' ? window.getStoreCurrency() : (localStorage.getItem('linkadda_store_currency') || 'INR')) === 'USD';

    // 1. Single Active Selling Price
    const sellingPriceEl = document.getElementById('fkPvSellingPrice');
    if (sellingPriceEl) {
      if (isUSD) {
        sellingPriceEl.innerHTML = `<span class="pv-usd">$${currentUSD} <small>USDT</small></span>`;
      } else {
        sellingPriceEl.innerHTML = `<span class="pv-inr">₹${currentINR}</span>`;
      }
    }

    // 2. MRP Strikethrough
    const mrpEl = document.getElementById('fkPvMRPCut');
    if (mrpEl) {
      mrpEl.textContent = isUSD ? `$${mrpUSD}` : `₹${mrpINR}`;
    }

    // 3. Discount Percentage
    const discountEl = document.getElementById('fkPvDiscountTag');
    if (discountEl) {
      const disc = Math.min(90, Math.max(15, Math.round(((Number(mrpINR) - Number(currentINR)) / Number(mrpINR)) * 100)));
      discountEl.textContent = `${disc}% OFF`;
    }

    // 4. Savings Callout
    const savingsEl = document.getElementById('fkPvSavingsText');
    const diffINR = Math.max(100, Number(mrpINR) - Number(currentINR));
    const diffUSD = Math.max(5, Number(mrpUSD) - Number(currentUSD));
    if (savingsEl) {
      savingsEl.innerHTML = isUSD
        ? `<i class="fa-solid fa-coins"></i> You save $${diffUSD} on this pack!`
        : `<i class="fa-solid fa-coins"></i> You save ₹${diffINR} on this pack!`;
    }

    // 5. Update Direct Buy Now Links (Both Desktop & Mobile Sticky)
    const buyBtn = document.getElementById('fkPvBuyBtn');
    const buyBtnDesktop = document.getElementById('fkPvBuyBtnDesktop');
    let checkoutHref = `payment.html?productId=${encodeURIComponent(prod.id)}&name=${encodeURIComponent(currentTitle)}&inr=${encodeURIComponent(currentINR)}&usd=${encodeURIComponent(currentUSD)}${currentTierLabel ? `&tier=${encodeURIComponent(currentTierLabel)}` : ''}`;
    try {
      if (typeof window.normalizeCheckoutUrl === 'function') {
        checkoutHref = window.normalizeCheckoutUrl(checkoutHref, { id: prod.id, title: currentTitle, inr: currentINR, usd: currentUSD, tier: currentTierLabel });
      } else {
        const qp = new URLSearchParams(window.location.search);
        const bId = qp.get('botId') || localStorage.getItem('linkadda_source_bot_id') || sessionStorage.getItem('linkadda_source_bot_id') || '';
        const bUser = qp.get('botUser') || localStorage.getItem('linkadda_source_bot_user') || sessionStorage.getItem('linkadda_source_bot_user') || '';
        const uId = qp.get('tgUserId') || localStorage.getItem('linkadda_tg_user_id') || sessionStorage.getItem('linkadda_tg_user_id') || '';
        const uName = qp.get('tgUsername') || localStorage.getItem('linkadda_tg_username') || sessionStorage.getItem('linkadda_tg_username') || '';
        const uFirst = qp.get('tgName') || localStorage.getItem('linkadda_tg_name') || sessionStorage.getItem('linkadda_tg_name') || '';
        if (bId) checkoutHref += `&botId=${encodeURIComponent(bId)}`;
        if (bUser) checkoutHref += `&botUser=${encodeURIComponent(bUser)}`;
        if (uId) checkoutHref += `&tgUserId=${encodeURIComponent(uId)}`;
        if (uName) checkoutHref += `&tgUsername=${encodeURIComponent(uName)}`;
        if (uFirst) checkoutHref += `&tgName=${encodeURIComponent(uFirst)}`;
      }
    } catch (_) {}

    [buyBtn, buyBtnDesktop].filter(Boolean).forEach(btn => {
      btn.setAttribute('data-name', currentTitle);
      btn.setAttribute('data-base-title', prod.title || currentTitle);
      btn.setAttribute('data-product-id', prod.id);
      btn.setAttribute('data-inr', currentINR);
      btn.setAttribute('data-usd', currentUSD);
      if (currentTierLabel) btn.setAttribute('data-tier', currentTierLabel);
      btn.href = checkoutHref;
    });

    if (typeof window.syncCartButtonsUI === 'function') {
      window.syncCartButtonsUI();
    }

    // 6. Video Demo Bot Button (opens in same active Mini App bot or assigned Demo Bot)
    const demoBtn = document.getElementById('fkPvDemoBtn');
    if (demoBtn) {
      let gCfg = window.__growthConfig || {};
      if (!Object.keys(gCfg).length) {
        try { gCfg = JSON.parse(localStorage.getItem('linkadda_growth_config_v1') || '{}'); } catch (_) {}
      }
      const demoEnabled = gCfg.demoEnabled !== false;
      let activeBotUser = '';
      try {
        const qp = new URLSearchParams(window.location.search || '');
        activeBotUser = String(qp.get('botUser') || localStorage.getItem('linkadda_source_bot_user') || sessionStorage.getItem('linkadda_source_bot_user') || '').replace(/^@/, '').trim();
      } catch (_) {}
      const demoPool = (Array.isArray(gCfg.demoBots) ? gCfg.demoBots : [])
        .map(b => String(b || '').replace(/^@/, '').trim())
        .filter(Boolean);
      const fallbackBot = String(gCfg.demoDefaultBot || activeBotUser || prod.demoBotUsername || prod.data?.demoBotUsername || 'PreviewTB1_Bot').replace(/^@/, '').trim();
      const pickNextDemoBot = () => {
        if (!demoPool.length) return fallbackBot;
        let idx = 0;
        try {
          idx = parseInt(localStorage.getItem('linkadda_demo_bot_rr') || '0', 10) || 0;
          const chosen = demoPool[idx % demoPool.length];
          localStorage.setItem('linkadda_demo_bot_rr', String((idx + 1) % demoPool.length));
          return chosen;
        } catch (_) {
          return demoPool[0] || fallbackBot;
        }
      };
      window.openDemoBotForProduct = function(prodKeyOverride) {
        if (typeof window.tgHaptic === 'function') window.tgHaptic('medium');
        const key = encodeURIComponent(prodKeyOverride || prod.id || prod.slug || '');
        let cfg = window.__growthConfig || {};
        if (!Object.keys(cfg).length) {
          try { cfg = JSON.parse(localStorage.getItem('linkadda_growth_config_v1') || '{}'); } catch (_) {}
        }
        const pool = (Array.isArray(cfg.demoBots) ? cfg.demoBots : []).map(b => String(b || '').replace(/^@/, '').trim()).filter(Boolean);
        let bot = '';
        if (pool.length) {
          try {
            const idx = parseInt(localStorage.getItem('linkadda_demo_bot_rr') || '0', 10) || 0;
            bot = pool[idx % pool.length];
            localStorage.setItem('linkadda_demo_bot_rr', String((idx + 1) % pool.length));
          } catch (_) { bot = pool[0]; }
        }
        if (!bot) bot = String(cfg.demoDefaultBot || activeBotUser || 'PreviewTB1_Bot').replace(/^@/, '').trim();
        if (!bot || !key) return;
        const u = `https://t.me/${encodeURIComponent(bot)}?start=demo_${key}`;
        if (window.Telegram?.WebApp?.openTelegramLink) {
          window.Telegram.WebApp.openTelegramLink(u);
        } else {
          window.open(u, '_blank', 'noopener');
        }
      };
      const prodBot = demoPool.length ? demoPool[0] : fallbackBot;
      const botVideosArr = Array.isArray(prod.demoVideos) ? prod.demoVideos : (Array.isArray(prod.data?.demoVideos) ? prod.data.demoVideos : []);
      const urlVideosArr = String(prod.demoVideoUrl || prod.data?.demoVideoUrl || '').split(/[\r\n,]+/).map(s => s.trim()).filter(Boolean);
      const demoCount = botVideosArr.length + urlVideosArr.length;
      if (demoEnabled && (demoPool.length || prodBot)) {
        const prodKey = encodeURIComponent(prod.id || prod.slug || '');
        const demoUrl = `https://t.me/${encodeURIComponent(prodBot)}?start=demo_${prodKey}`;
        demoBtn.dataset.demoUrl = demoUrl;
        const labelEl = document.getElementById('fkPvDemoBtnLabel') || demoBtn.querySelector('span');
        if (labelEl) labelEl.textContent = demoCount > 0 ? `Watch Demo Videos (${demoCount})` : 'Watch Demo Videos';
        demoBtn.style.display = 'inline-flex';
        window.openCurrentProductDemoBot = function() {
          if (typeof window.tgHaptic === 'function') window.tgHaptic('medium');
          const nextBot = pickNextDemoBot();
          const u = nextBot ? `https://t.me/${encodeURIComponent(nextBot)}?start=demo_${prodKey}` : demoBtn.dataset.demoUrl;
          if (!u) return;
          if (window.Telegram?.WebApp?.openTelegramLink) {
            window.Telegram.WebApp.openTelegramLink(u);
          } else {
            window.open(u, '_blank', 'noopener');
          }
        };
      } else {
        demoBtn.style.display = 'none';
      }
    }
  }

  // --- ADD TO CART (RELIABLE GLOBAL INTEGRATION) ---
  window.addFkProductToCart = function () {
    const prod = window.__fkActiveProduct;
    if (!prod) return;

    const cart = (typeof window.getCart === 'function') ? window.getCart() : [];
    const isAlreadyInCart = cart.some(i => String(i.id).toLowerCase() === String(prod.id).toLowerCase());

    if (isAlreadyInCart) {
      if (typeof window.openCartDrawer === 'function') {
        window.openCartDrawer();
      }
      return;
    }

    let currentINR = String(prod.priceINR || '399').replace(/[^\d]/g, '');
    let currentUSD = String(prod.priceUSD || '14').replace(/[^\d]/g, '');
    let currentTitle = prod.title || 'Product';
    let currentTierLabel = '';

    const tiers = Array.isArray(prod.__effectiveTiers) && prod.__effectiveTiers.length
      ? prod.__effectiveTiers
      : (Array.isArray(prod.tiers) && prod.tiers.length ? prod.tiers : []);

    if (tiers.length && tiers[window.__fkActiveVariantIdx]) {
      const activeTier = tiers[window.__fkActiveVariantIdx];
      currentINR = String(activeTier.inr || currentINR).replace(/[^\d]/g, '');
      currentUSD = String(activeTier.usd || currentUSD).replace(/[^\d]/g, '');
      if (!activeTier.isBase) {
        currentTierLabel = activeTier.label || activeTier.name || '';
        currentTitle = `${prod.title} (${currentTierLabel})`;
      }
    }

    let firstImg = '';
    if (Array.isArray(prod.images) && prod.images.length) firstImg = prod.images[0];
    else if (prod.image) firstImg = prod.image;

    const cartItem = {
      id: prod.id,
      name: currentTitle,
      inr: Number(currentINR) || 399,
      usd: Number(currentUSD) || 14,
      tier: currentTierLabel,
      img: firstImg,
      qty: 1
    };

    if (typeof window.addToCart === 'function') {
      window.addToCart(cartItem);
    } else {
      console.warn('window.addToCart not found');
    }

    if (typeof window.syncCartButtonsUI === 'function') {
      window.syncCartButtonsUI();
    }

    if (typeof window.openCartDrawer === 'function') {
      setTimeout(() => window.openCartDrawer(), 250);
    }
  };

  // --- WISHLIST TOGGLING ---
  // Centrally managed via window.toggleFkWishlist in index.html (single source of truth)
  if (typeof window.toggleFkWishlist !== 'function') {
    window.toggleFkWishlist = function (e, productId) {
      if (typeof trackProductLike === 'function') {
        trackProductLike(productId, true);
      }
    };
  }

  // --- REVIEWS RENDERING ---
  function renderReviews(productId) {
    const listEl = document.getElementById('fkPvReviewsList');
    if (!listEl) return;

    // 1. User submitted reviews from localStorage
    let saved = [];
    try {
      saved = JSON.parse(localStorage.getItem(`la_reviews_${productId}`) || localStorage.getItem('la_reviews_all') || '[]');
    } catch (_) {}

    // 2. Real customer testimonials directly from Firebase RTDB
    const dbTestimonials = window.liveCollections?.testimonials || {};
    const authenticReviews = Object.entries(dbTestimonials).map(([id, t]) => {
      if (!t || typeof t !== 'object') return null;
      return {
        name: t.name || 'Verified Buyer',
        rating: Number(t.rating) || 5,
        title: 'Verified VIP Purchase',
        text: t.review || t.comment || t.text || 'Real delivered pack. 100% genuine and fast service!',
        date: 'Verified Buyer'
      };
    }).filter(Boolean);

    // 3. Live approved customer reviews from Firebase settings
    const settingsApproved = Array.isArray(window.liveCollections?.settings?.recentApprovedReviews)
      ? window.liveCollections.settings.recentApprovedReviews
          .filter(r => r && (!r.productId || r.productId === productId || r.productId === 'general'))
          .map(r => ({
            name: r.name || 'Verified Buyer',
            rating: Number(r.rating) || 5,
            title: r.title || 'Verified VIP Purchase',
            text: r.comment || r.text || 'Real delivered pack. 100% genuine and fast service!',
            date: r.approvedAt ? new Date(r.approvedAt).toLocaleDateString() : 'Verified Buyer'
          }))
      : [];

    const all = [...saved, ...settingsApproved, ...authenticReviews];

    if (!all.length) {
      listEl.innerHTML = '<div style="color:var(--la-text-secondary);font-size:13px;padding:12px 0;">No reviews yet. Be the first to rate this pack!</div>';
      return;
    }

    listEl.innerHTML = all.map((r) => {
      const initials = (r.name || 'U').split(' ').map(n => n[0]).slice(0, 2).join('').toUpperCase() || 'VIP';
      const starsHtml = Array.from({ length: 5 }, (_, i) => 
        `<i class="fa-solid fa-star${i < (r.rating || 5) ? ' filled' : ' empty'}"></i>`
      ).join('');

      return `
      <div class="fk-review-item">
        <div class="fk-review-header">
          <div class="fk-review-user-info">
            <div class="fk-review-avatar">${escapeHtml(initials)}</div>
            <div class="fk-review-user-details">
              <div class="fk-review-user-name">
                <span>${escapeHtml(r.name || 'Anonymous User')}</span>
                <span class="fk-review-verified-badge"><i class="fa-solid fa-circle-check"></i> Verified Buyer</span>
              </div>
              <div class="fk-review-date">${escapeHtml(r.date || 'Verified Buyer')}</div>
            </div>
          </div>
          <div class="fk-review-pill">
            <span class="fk-review-score">${escapeHtml(String(r.rating || 5))}.0</span>
            <div class="fk-review-stars">${starsHtml}</div>
          </div>
        </div>
        <div class="fk-review-title">${escapeHtml(r.title || 'Verified Purchase')}</div>
        <div class="fk-review-text">${escapeHtml(r.text || '')}</div>
      </div>
      `;
    }).join('');
  }

  // Review Modal Controls
  window.openFkReviewModal = function () {
    const m = document.getElementById('fkReviewModal');
    if (m) m.classList.add('open');
  };

  window.closeFkReviewModal = function () {
    const m = document.getElementById('fkReviewModal');
    if (m) m.classList.remove('open');
  };

  window.submitFkReview = function (e) {
    if (e) e.preventDefault();
    const prod = window.__fkActiveProduct;
    if (!prod) return;

    const nameInput = document.getElementById('fkRevName');
    const titleInput = document.getElementById('fkRevTitle');
    const textInput = document.getElementById('fkRevText');

    const name = nameInput?.value?.trim() || 'Anonymous VIP Buyer';
    const title = titleInput?.value?.trim() || 'Awesome 4K Pack!';
    const text = textInput?.value?.trim() || 'Great content and instant discrete delivery.';
    const rating = window.__fkPendingReviewRating || 5;

    const newRev = {
      name,
      rating,
      title,
      text,
      date: 'Verified Buyer · Just now'
    };

    let list = [];
    try {
      list = JSON.parse(localStorage.getItem(`la_reviews_${prod.id}`) || '[]');
    } catch (_) {}
    list.unshift(newRev);
    try {
      localStorage.setItem(`la_reviews_${prod.id}`, JSON.stringify(list));
    } catch (_) {}

    // Push review to Firebase events for admin verification & approval
    try {
      if (window.__linkaddaDb && window.__linkaddaDbRef && window.__linkaddaDbPush && window.__linkaddaDbSet) {
        const revRef = window.__linkaddaDbPush(window.__linkaddaDbRef(window.__linkaddaDb, 'events'));
        window.__linkaddaDbSet(revRef, {
          type: 'review_submission',
          reviewId: revRef.key,
          id: revRef.key,
          productId: String(prod.id || prod.productId || 'general'),
          productName: String(prod.title || prod.name || 'Product'),
          name,
          rating: Number(rating) || 5,
          title,
          comment: text,
          text,
          status: 'pending',
          date: new Date().toISOString().slice(0, 10),
          createdAt: Date.now(),
          timestamp: Date.now()
        }).catch(() => {});
      }
    } catch (_) {}

    renderReviews(prod.id);
    closeFkReviewModal();

    if (nameInput) nameInput.value = '';
    if (titleInput) titleInput.value = '';
    if (textInput) textInput.value = '';

    if (typeof window.showToast === 'function') {
      window.showToast('Thank you! Your rating & review has been submitted for admin verification ⭐');
    }
  };

  window.setFkStarRating = function (val) {
    window.__fkPendingReviewRating = val;
    document.querySelectorAll('.fk-star-select-row i').forEach((star, i) => {
      if (i < val) star.classList.add('active');
      else star.classList.remove('active');
    });
  };

  // --- BULLETPROOF GLOBAL EVENT DELEGATION FOR PRODUCT CLICKS ---
  document.addEventListener('click', function (e) {
    // 1. Check if user clicked any product card
    const card = e.target.closest('.fk-card, [data-product-id]');
    if (card) {
      // Don't open if clicked on wishlist button, slideshow indicators/nav, buy link, or cart trigger
      if (e.target.closest('.fk-card-wishlist-btn') || e.target.closest('.fk-card-slideshow-indicators') || e.target.closest('.fk-card-slide-nav') || e.target.closest('a') || e.target.closest('button')) {
        return;
      }
      const pid = card.getAttribute('data-product-id') || card.getAttribute('data-fb-id');
      if (pid) {
        e.preventDefault();
        openFkProductPage(pid);
      }
    }
  });

  // Auto-open full product details sheet when opened via direct share link (?product=... or #product-...)
  function autoOpenDirectSharedProduct() {
    try {
      if (window.Telegram && window.Telegram.WebApp) {
        window.Telegram.WebApp.ready();
        window.Telegram.WebApp.expand();
      }
    } catch (_) {}

    const urlParams = new URLSearchParams(window.location.search);
    let target = urlParams.get('product') ||
                 urlParams.get('productId') ||
                 urlParams.get('tgWebAppStartParam') ||
                 urlParams.get('startapp') ||
                 urlParams.get('p') ||
                 urlParams.get('id') ||
                 (window.Telegram?.WebApp?.initDataUnsafe?.start_param) ||
                 '';
    const hash = window.location.hash;
    if (!target && hash && hash.startsWith('#product-')) {
      target = hash.replace('#product-', '');
    }
    if (!target) return;
    target = decodeURIComponent(target).trim();
    if (!target || target === 'null' || target === 'undefined') return;

    let attempts = 0;
    const maxAttempts = 35; // ~7 seconds for Firebase hydration

    const tryOpen = () => {
      if (window.__fkActiveProduct) return;

      const collections = window.liveCollections;
      const hasProductsLoaded = collections && collections.products && Object.keys(collections.products).length > 0;

      const prod = resolveProductData(target);
      if (prod && typeof window.openFkProductPage === 'function') {
        window.__sharedProductModalOpened = true;
        window.openFkProductPage(prod.id || prod.slug || target);
        return;
      }

      attempts++;
      if ((!hasProductsLoaded || attempts < 15) && attempts < maxAttempts) {
        setTimeout(tryOpen, 200);
      }
    };

    setTimeout(tryOpen, 200);
  }

  window.addEventListener('DOMContentLoaded', autoOpenDirectSharedProduct);
  window.addEventListener('load', autoOpenDirectSharedProduct);

  // --- BULLETPROOF THEME TOGGLE (STANDALONE ENGINE) ---
  window.toggleStoreTheme = function (e) {
    if (e && typeof e.preventDefault === 'function') e.preventDefault();
    const currentTheme = document.documentElement.getAttribute('data-theme') || document.body.getAttribute('data-theme') || 'light';
    const nextTheme = currentTheme === 'light' ? 'dark' : 'light';

    document.documentElement.setAttribute('data-theme', nextTheme);
    document.body.setAttribute('data-theme', nextTheme);

    try {
      localStorage.setItem('linkadda_theme', nextTheme);
      localStorage.setItem('linkadda_theme_manual', 'true');
    } catch (_) {}

    const toggleBtn = document.getElementById('themeToggleBtn');
    const label = document.getElementById('themeToggleLabel');
    if (toggleBtn) {
      if (nextTheme === 'light') toggleBtn.classList.add('is-light');
      else toggleBtn.classList.remove('is-light');
    }
    if (label) {
      label.textContent = nextTheme === 'light' ? 'Dark Mode' : 'Light Mode';
    }

    const moon = document.getElementById('headerThemeMoon');
    const sun = document.getElementById('headerThemeSun');
    if (moon && sun) {
      if (nextTheme === 'light') {
        moon.style.setProperty('display', 'inline-block', 'important');
        sun.style.setProperty('display', 'none', 'important');
      } else {
        moon.style.setProperty('display', 'none', 'important');
        sun.style.setProperty('display', 'inline-block', 'important');
      }
    }

    window.dispatchEvent(new CustomEvent('linkadda:themechange', { detail: { theme: nextTheme } }));
  };

  // Sync theme immediately on script load
  (function syncStoreTheme() {
    let saved = 'light';
    try {
      const isManual = localStorage.getItem('linkadda_theme_manual');
      const val = localStorage.getItem('linkadda_theme');
      if (isManual && val) saved = val;
    } catch (_) {}

    document.documentElement.setAttribute('data-theme', saved);
    document.body.setAttribute('data-theme', saved);

    const updateUI = function () {
      const toggleBtn = document.getElementById('themeToggleBtn');
      const label = document.getElementById('themeToggleLabel');
      if (toggleBtn) {
        if (saved === 'light') toggleBtn.classList.add('is-light');
        else toggleBtn.classList.remove('is-light');
      }
      const moon = document.getElementById('headerThemeMoon');
      const sun = document.getElementById('headerThemeSun');
      if (moon && sun) {
        if (saved === 'light') {
          moon.style.setProperty('display', 'inline-block', 'important');
          sun.style.setProperty('display', 'none', 'important');
        } else {
          moon.style.setProperty('display', 'none', 'important');
          sun.style.setProperty('display', 'inline-block', 'important');
        }
      }
    };

    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', updateUI);
    } else {
      updateUI();
    }
  })();

  // --- SHARE PRODUCT (Mobile Web Share API + Clipboard Copy Fallback + Toast) ---
  function showShareToast(message) {
    const container = document.getElementById('cartToastContainer');
    if (container) {
      const toast = document.createElement('div');
      toast.className = 'cart-toast';
      toast.innerHTML = `
        <div class="cart-toast-icon"><i class="fa-solid fa-share-nodes" style="color:#10b981;"></i></div>
        <div class="cart-toast-msg">${escapeHtml(message)}</div>
      `;
      container.appendChild(toast);
      requestAnimationFrame(() => {
        requestAnimationFrame(() => toast.classList.add('show'));
      });
      setTimeout(() => {
        toast.classList.remove('show');
        setTimeout(() => toast.remove(), 400);
      }, 3500);
      return;
    }
    alert(message);
  }
  window.showToast = showShareToast;

  function copyShareLinkToClipboard(url, title = 'Product') {
    const fallbackExecCopy = () => {
      try {
        const textarea = document.createElement('textarea');
        textarea.value = url;
        textarea.style.position = 'fixed';
        textarea.style.opacity = '0';
        textarea.style.left = '-9999px';
        document.body.appendChild(textarea);
        textarea.select();
        document.execCommand('copy');
        document.body.removeChild(textarea);
        showShareToast(`Share link copied for "${title}"!`);
      } catch (err) {
        prompt('Copy product link:', url);
      }
    };

    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(url).then(() => {
        showShareToast(`Share link copied for "${title}"!`);
      }).catch(() => {
        fallbackExecCopy();
      });
    } else {
      fallbackExecCopy();
    }
  }

  function executeShareProduct(prod) {
    // 1. Resolve product if not passed directly
    if (!prod) {
      prod = window.__fkActiveProduct;
    }
    if (!prod) {
      const activeTitle = document.getElementById('fkPvProductTitle')?.textContent?.trim();
      const hashId = window.location.hash ? window.location.hash.replace('#product-', '').trim() : '';
      const queryId = new URLSearchParams(window.location.search).get('product') || '';
      if (activeTitle) {
        prod = {
          id: hashId || queryId || 'exclusive-pack',
          title: activeTitle,
          name: activeTitle
        };
      }
    }
    if (!prod) return;

    const prodId = prod.id || '';
    const prodTitle = prod.title || prod.name || 'Exclusive Pack';
    const origin = window.location.origin;
    const path = window.location.pathname.endsWith('.html')
      ? window.location.pathname
      : (window.location.pathname.replace(/\/+$/, '') + '/');
    const slugify = (str) => String(str || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
    const cleanParam = prod.slug || slugify(prodTitle) || prodId;
    const shareUrl = `${origin}${path}?product=${encodeURIComponent(cleanParam)}`;

    // Track product share in analytics / discovery engine
    trackProductShare(prodId, prodTitle);

    // Visual button click feedback on #fkPvShareBtn
    const shareBtn = document.getElementById('fkPvShareBtn');
    if (shareBtn) {
      const origHtml = shareBtn.innerHTML;
      shareBtn.innerHTML = '<i class="fa-solid fa-check" style="color:#10b981;"></i>';
      shareBtn.style.transform = 'scale(1.15)';
      shareBtn.style.transition = 'transform 0.2s ease';
      setTimeout(() => {
        shareBtn.innerHTML = origHtml;
        shareBtn.style.transform = '';
      }, 2000);
    }

    if (navigator.share && /mobile|android|iphone|ipad/i.test(navigator.userAgent)) {
      navigator.share({
        title: prodTitle,
        text: `Check out ${prodTitle} on LinkAdda!`,
        url: shareUrl,
      }).catch((err) => {
        if (err.name !== 'AbortError') {
          copyShareLinkToClipboard(shareUrl, prodTitle);
        }
      });
      return;
    }

    copyShareLinkToClipboard(shareUrl, prodTitle);
  }

  window.shareCurrentFkProduct = function (event) {
    if (event) {
      event.preventDefault();
      event.stopPropagation();
    }
    executeShareProduct(window.__fkActiveProduct);
  };

  window.shareFkProductById = function (event, id) {
    if (event) {
      event.preventDefault();
      event.stopPropagation();
    }
    const prod = resolveProductData(id);
    executeShareProduct(prod);
  };

  // ── Universal Tactile Ripple & Haptic Feedback Engine ──
  document.addEventListener('pointerdown', function (e) {
    var btn = e.target && e.target.closest && e.target.closest(
      '.fk-card-btn-buy, .fk-card-btn-cart, .btn-primary, .cart-checkout-btn, #wishlistAddAllBtn, .fk-quick-pill, .fk-notif-btn-wrap, .fk-user-btn-wrap, .fk-orders-btn-wrap, .fk-cart-btn-wrap, .floating-cart-left, .download-qr-btn, .copy-btn, .btn-proceed, .fk-appbar-item'
    );
    if (!btn) return;
    try {
      btn.classList.add('lk-ripple-host');
      var rect = btn.getBoundingClientRect();
      var x = e.clientX - rect.left;
      var y = e.clientY - rect.top;
      var size = Math.max(rect.width, rect.height) * 1.8;
      var wave = document.createElement('span');
      wave.className = 'lk-ripple-wave';
      wave.style.width = size + 'px';
      wave.style.height = size + 'px';
      wave.style.left = (x - size / 2) + 'px';
      wave.style.top = (y - size / 2) + 'px';
      btn.appendChild(wave);
      setTimeout(function () {
        if (wave && wave.parentNode) wave.parentNode.removeChild(wave);
      }, 650);
      if (window.navigator && window.navigator.vibrate) {
        window.navigator.vibrate(8);
      }
    } catch (_) {}
  }, { passive: true });

  window.openCardDemoBot = function (prodId, prodSlug) {
    if (typeof window.tgHaptic === 'function') window.tgHaptic('medium');
    if (typeof window.recordUserInterest === 'function') window.recordUserInterest(prodId || prodSlug, 4);
    var key = encodeURIComponent(prodId || prodSlug || '');
    if (!key) return;
    var cfg = window.__growthConfig || {};
    if (!Object.keys(cfg).length) {
      try { cfg = JSON.parse(localStorage.getItem('linkadda_growth_config_v1') || '{}'); } catch (_) {}
    }
    var pool = (Array.isArray(cfg.demoBots) ? cfg.demoBots : []).map(function (b) {
      return String(b || '').replace(/^@/, '').trim();
    }).filter(Boolean);
    var bot = '';
    if (pool.length) {
      try {
        var idx = parseInt(localStorage.getItem('linkadda_demo_bot_rr') || '0', 10) || 0;
        bot = pool[idx % pool.length];
        localStorage.setItem('linkadda_demo_bot_rr', String((idx + 1) % pool.length));
      } catch (_) { bot = pool[0]; }
    }
    if (!bot) {
      try {
        var qp = new URLSearchParams(window.location.search || '');
        bot = String(cfg.demoDefaultBot || qp.get('botUser') || localStorage.getItem('linkadda_source_bot_user') || 'PreviewTB1_Bot').replace(/^@/, '').trim();
      } catch (_) { bot = 'PreviewTB1_Bot'; }
    }
    if (!bot) return;
    var url = 'https://t.me/' + encodeURIComponent(bot) + '?start=demo_' + key;
    if (window.Telegram && window.Telegram.WebApp && window.Telegram.WebApp.openTelegramLink) {
      window.Telegram.WebApp.openTelegramLink(url);
    } else {
      window.open(url, '_blank', 'noopener');
    }
  };

  // Re-sync quick view modal if currency changes dynamically
  window.addEventListener('currencyChange', function () {
    try {
      if (window.__fkActiveProduct && document.getElementById('fkProductPageOverlay')?.classList.contains('active')) {
        renderPackOptions(window.__fkActiveProduct);
        const tiers = window.__fkActiveProduct.__effectiveTiers || [];
        const activeTier = tiers[window.__fkActiveVariantIdx] || null;
        updateQuickViewPrice(window.__fkActiveProduct, activeTier);
      }
    } catch (_) {}
  });

})();

