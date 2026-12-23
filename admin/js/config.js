if (typeof window !== 'undefined' && window.location.pathname.endsWith('.js')) {
  window.location.replace('/admin');
}

export const APP_CONFIG = {
  appName: 'Linkadda Admin',
  appSlug: 'linkadda-admin',
  themeKey: 'linkadda_admin_theme',
  sessionKey: 'linkadda_admin_session',
  commandKey: 'linkadda_admin_commands',
  publicBaseUrl: '/',
};

// Legacy config retained for type safety
export const FIREBASE_CONFIG = {};

// Cloudflare R2 public config (Fast global CDN, $0 Egress)
export const R2_CONFIG = {
  bucket: 'linkadda-shop',
  publicUrl: 'https://pub-81f10c1135f54a719e5d96e8d7896960.r2.dev',
};
export const RUSTFS_CONFIG = R2_CONFIG;

// Cloudflare D1 + R2 Backend Config (Zero credentials exposed in browser)
export const SUPABASE_CONFIG = {
  url: '',
  anonKey: '',
  bucket: 'linkadda-shop',
};

export const RTDB_NODES = {
  hero: 'hero',
  categories: 'categories',
  products: 'products',
  events: 'events',
  banner: 'banner',
  faq: 'faq',
  testimonials: 'testimonials',
  settings: 'settings',
  payment: 'payment',
  orders: 'orders',
  analytics: 'analytics',
  media: 'media',
  visitors: 'visitors',
  reviews: 'reviews',
  customers: 'customers',
  growth_config: 'growth_config',
};

export const NAV_ITEMS = [
  // Overview & Sales
  { key: 'dashboard', label: 'Dashboard', icon: 'layout-dashboard', group: 'Overview & Sales', hint: 'Store overview & daily KPIs' },
  { key: 'orders', label: 'Orders', icon: 'receipt-text', group: 'Overview & Sales', hint: 'Verify payments, approve, reject & deliver' },
  { key: 'screenshots', label: 'Screenshots', icon: 'image', group: 'Overview & Sales', hint: 'All uploaded payment screenshots' },
  { key: 'alerts', label: 'Live Alerts', icon: 'bell', group: 'Overview & Sales', hint: 'Live user clicks, views & activity' },
  { key: 'users', label: 'Users & Activity', icon: 'users', group: 'Overview & Sales', hint: 'User activities, interests & personal offers' },

  // Catalog & Storefront
  { key: 'catalog', label: 'Catalog', icon: 'package', group: 'Catalog & Storefront', hint: 'Products, categories & Demo Bot videos' },
  { key: 'banner', label: 'All Collections', icon: 'layers', group: 'Catalog & Storefront', hint: 'Top pinned mega-bundle banner' },
  { key: 'media', label: 'Media', icon: 'image-plus', group: 'Catalog & Storefront', hint: 'Cloudflare R2 images & videos' },
  { key: 'reviews', label: 'Reviews', icon: 'star', group: 'Catalog & Storefront', hint: 'Customer ratings & testimonials' },

  // Marketing & Offers
  { key: 'growth', label: 'Growth & Offers', icon: 'flame', group: 'Marketing & Offers', hint: 'Flash Deals, Bundle Bar, Coupons & Upsell' },
  { key: 'analytics', label: 'Analytics', icon: 'bar-chart-3', group: 'Marketing & Offers', hint: 'Traffic, clicks & revenue graphs' },

  // Telegram & Bots
  { key: 'telegram', label: 'Telegram Bot', icon: 'bot', group: 'Telegram & Bots', hint: 'Bot fleet, subscribers & broadcasts' },
  { key: 'welcome', label: 'Welcome Message', icon: 'message-square-text', group: 'Telegram & Bots', hint: 'Custom /start welcome message per bot' },

  // System & Payments
  { key: 'payment', label: 'Payment', icon: 'credit-card', group: 'System & Payments', hint: 'UPI ID, QR code, Crypto & PayPal' },
  { key: 'settings', label: 'Settings', icon: 'settings-2', group: 'System & Payments', hint: 'Store name, Telegram support & theme' },
];

export const DEFAULT_EMPTY = {
  title: '',
  slug: '',
  description: '',
  category: '',
  priceINR: '',
  priceUSD: '',
  originalPriceINR: '',
  originalPriceUSD: '',
  rating: '4.9',
  reviewsCount: '',
  badge: '',
  image: '',
  images: [],
  galleryImages: [],
  video: '',
  videos: [],
  tiers: [],
  showTrustAssurance: true,
  trustTitle: 'Trust & Discrete Billing Assurance',
  trustPoint1Title: '100% Discrete Billing',
  trustPoint1Desc: 'Your bank statement or UPI app will show a neutral business descriptor. Zero adult keywords or references. 100% anonymous.',
  trustPoint2Title: 'Instant Cloud Access',
  trustPoint2Desc: 'Direct high-speed Mega.nz & Google Drive cloud folders delivered on-screen and via Telegram bot instantly.',
  trustPoint3Title: 'Lifetime Link Replacement',
  trustPoint3Desc: 'If any cloud folder ever gets expired or blocked, our 24/7 VIP helpdesk refreshes your link free forever.',
  trustPoint4Title: '',
  trustPoint4Desc: '',
  showSpecsTable: true,
  specsTitle: 'Pack Specifications',
  specResolution: '4K 2160p Ultra HD (60 FPS HDR)',
  specAudio: 'Original Studio Stereo Clear Audio',
  specDelivery: 'Mega.nz & Google Drive Direct Fast Links',
  specDevices: 'Android, iPhone (iOS), Windows PC, Mac, Smart TV',
  specAccess: 'Lifetime Cloud Access + Free Link Replacement',
  specSupport: '24/7 Instant Telegram VIP Helpdesk',
  specMediaCount: '',
  status: 'active',
  displayOrder: 0,
};
