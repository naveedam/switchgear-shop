// Vercel serverless function: server-rendered SEO for product pages, category pages and the sitemap.
// Humans still get the normal React app: we inject real <title>, meta tags, JSON-LD and crawlable
// content into the same index.html, and React replaces the fallback content when it mounts.

const SITE = (process.env.SITE_URL || 'https://www.switchgearshop.in').replace(/\/$/, '');
const SUPABASE_URL = process.env.VITE_SUPABASE_URL || 'https://isgicugwpnwdisenzjfd.supabase.co';
// Public anon key from Vercel's environment variables. RLS decides what it can read.
// If it's missing, pages are still served, just without the server-rendered SEO data.
const SUPABASE_KEY = process.env.VITE_SUPABASE_PUBLISHABLE_KEY || '';

const UUID_AT_END = /([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;

const esc = (s: unknown) =>
  String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const slugify = (s: string) =>
  s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80).replace(/-+$/g, '');
const SMALL = new Set(['and', 'of', 'for', 'the', 'to', 'in']);
const titleCase = (s: string) =>
  s.replace(/[-_]+/g, ' ').split(' ').map((w, i) => (i > 0 && SMALL.has(w) ? w : w.charAt(0).toUpperCase() + w.slice(1))).join(' ');
const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1).trimEnd() + '…' : s);
// Catalog names sometimes repeat the brand ("Havells Havells Industrial ..."); collapse consecutive duplicate words.
const cleanName = (n: string) => (n || '').replace(/\b([\w.-]+)(\s+\1\b)+/gi, '$1').replace(/\s+/g, ' ').trim();
const productPath = (p: { id: string; name: string }) => {
  const slug = slugify(cleanName(p.name));
  return `/products/${slug ? slug + '-' : ''}${p.id}`;
};

async function rest(path: string, params: Record<string, string>, extra: Record<string, string> = {}) {
  const url = `${SUPABASE_URL}/rest/v1/${path}?${new URLSearchParams(params).toString()}`;
  const r = await fetch(url, { headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${SUPABASE_KEY}`, ...extra } });
  if (!r.ok) throw new Error(`${path} ${r.status}`);
  return r;
}

async function getTemplate(req: any): Promise<string> {
  const host = req.headers['x-forwarded-host'] || req.headers.host;
  try {
    const r = await fetch(`https://${host}/index.html`);
    if (r.ok) return await r.text();
  } catch { /* fall through */ }
  return `<!DOCTYPE html><html lang="en"><head></head><body><div id="root"></div></body></html>`;
}

interface PageMeta {
  title: string; description: string; canonical: string; image?: string; siteName?: string;
  jsonLd?: object[]; body: string; noindex?: boolean; ogType?: string;
}

function render(tpl: string, m: PageMeta): string {
  const image = m.image || `${SITE}/og-switchgearshop.jpg`;
  let html = tpl
    .replace(/<title>[\s\S]*?<\/title>/i, '')
    .replace(/<meta\s+(?:name|property)="(?:description|og:[^"]+|twitter:[^"]+)"[\s\S]*?\/>/gi, '');
  const head = [
    `<title>${esc(m.title)}</title>`,
    `<meta name="description" content="${esc(m.description)}" />`,
    `<link rel="canonical" href="${esc(m.canonical)}" />`,
    m.noindex ? `<meta name="robots" content="noindex" />` : '',
    `<meta property="og:type" content="${m.ogType || 'website'}" />`,
    `<meta property="og:site_name" content="${esc(m.siteName || 'SwitchgearShop.in')}" />`,
    `<meta property="og:title" content="${esc(m.title)}" />`,
    `<meta property="og:description" content="${esc(m.description)}" />`,
    `<meta property="og:url" content="${esc(m.canonical)}" />`,
    `<meta property="og:image" content="${esc(image)}" />`,
    `<meta name="twitter:card" content="summary_large_image" />`,
    `<meta name="twitter:title" content="${esc(m.title)}" />`,
    `<meta name="twitter:description" content="${esc(m.description)}" />`,
    `<meta name="twitter:image" content="${esc(image)}" />`,
    ...(m.jsonLd || []).map(j => `<script type="application/ld+json">${JSON.stringify(j).replace(/</g, '\\u003c')}</script>`),
  ].join('\n    ');
  html = html.replace('</head>', `    ${head}\n  </head>`);
  html = html.replace('<div id="root"></div>', `<div id="root">${m.body}</div>`);
  return html;
}

function send(res: any, status: number, html: string, cache = 'public, s-maxage=3600, stale-while-revalidate=86400') {
  res.status(status).setHeader('Content-Type', 'text/html; charset=utf-8').setHeader('Cache-Control', cache).send(html);
}

const notFound = async (req: any, res: any) =>
  send(res, 404, render(await getTemplate(req), {
    title: 'Page not found | SwitchgearShop.in', description: 'This page could not be found.',
    canonical: SITE, noindex: true, body: '',
  }), 'public, s-maxage=60');

// ---------- Product ----------
const PRODUCT_SELECT = 'id,name,sku,model_number,description,price,Images,category,hsn_code,tax_rate,series_name,' +
  'rated_current,pole_count,breaking_capacity,rated_voltage,rated_frequency,mounting_type,warranty_period,brands(name),' +
  'stock_quantity,lead_time_days,dispatch_city,companies(name),catalog_category_id';
const PRODUCT_SELECT_FALLBACK = PRODUCT_SELECT.replace(',lead_time_days,dispatch_city', '');

async function productPage(req: any, res: any, rawSlug: string) {
  const m = rawSlug.match(UUID_AT_END);
  if (!m) return notFound(req, res);
  const id = m[1].toLowerCase();
  let p: any;
  try {
    const obj = { Accept: 'application/vnd.pgrst.object+json' };
    const r = await rest('products', { select: PRODUCT_SELECT, id: `eq.${id}`, status: 'eq.active' }, obj)
      .catch(() => rest('products', { select: PRODUCT_SELECT_FALLBACK, id: `eq.${id}`, status: 'eq.active' }, obj));
    p = await r.json();
  } catch { return notFound(req, res); }
  if (!p?.id) return notFound(req, res);

  const path = productPath(p);
  // Each product has one home: electrical trades on SwitchgearShop, every other trade on the platform.
  const trade = await tradeOf(p.catalog_category_id);
  const onPlatform = isPlatform(req);
  if (trade?.platform && !onPlatform && PLATFORM_URL) return redirect(res, PLATFORM_URL + path);
  if (trade && !trade.platform && onPlatform) return redirect(res, SHOP_URL + path);
  if (decodeURIComponent(`/products/${rawSlug}`) !== path) { // old UUID-only or stale slug -> 301
    res.status(301).setHeader('Location', path).setHeader('Cache-Control', 'public, s-maxage=86400').end();
    return;
  }
  if (onPlatform || trade?.platform) return platformProductPage(req, res, p, path, trade);

  let images: string[] = [];
  try { images = Array.isArray(p.Images) ? p.Images : typeof p.Images === 'string' ? JSON.parse(p.Images) : []; } catch { images = []; }
  images = images.filter(u => typeof u === 'string' && /^https?:\/\//.test(u));

  p.name = cleanName(p.name);
  const brand = p.brands?.name as string | undefined;
  const catName = p.category ? titleCase(p.category) : '';
  const catSlug = p.category ? String(p.category).replace(/_/g, '-') : '';
  const price = Number(p.price);
  const specs: [string, unknown][] = ([
    ['Brand', brand], ['Model number', p.model_number], ['SKU', p.sku], ['Series', p.series_name],
    ['Rated current', p.rated_current], ['Poles', p.pole_count ? `${p.pole_count}P` : null],
    ['Breaking capacity', p.breaking_capacity], ['Rated voltage', p.rated_voltage],
    ['Rated frequency', p.rated_frequency], ['Mounting', p.mounting_type], ['Warranty', p.warranty_period],
    ['HSN code', p.hsn_code], ['GST rate', p.tax_rate != null ? `${p.tax_rate}%` : null],
  ] as [string, unknown][]).filter(([, v]) => v != null && v !== '');

  const idBits = [brand, p.model_number || p.sku].filter(Boolean).join(' ');
  const baseTitle = `${p.name}${brand && !p.name.toLowerCase().includes(brand.toLowerCase()) ? ' – ' + brand : ''}`;
  const SUFFIX = ' | SwitchgearShop.in';
  const title = baseTitle.length + SUFFIX.length <= 70 ? baseTitle + SUFFIX : clip(baseTitle, 70);
  const descBase = (p.description && String(p.description).trim()) ||
    `${p.name}${idBits ? ` (${idBits})` : ''}${catName ? `, ${catName.toLowerCase()}` : ''}.`;
  const description = clip(`${descBase} Request a quote from verified sellers on SwitchgearShop.in, India's B2B switchgear marketplace.`, 158);
  const canonical = SITE + path;

  const inStock = p.stock_quantity == null || Number(p.stock_quantity) > 0;
  const offers = price > 0 ? {
    '@type': 'Offer', url: canonical, priceCurrency: 'INR', price: price.toFixed(2), itemCondition: 'https://schema.org/NewCondition',
    availability: inStock ? 'https://schema.org/InStock' : 'https://schema.org/OutOfStock',
    priceValidUntil: new Date(Date.now() + 30 * 864e5).toISOString().slice(0, 10),
    ...(p.companies?.name ? { seller: { '@type': 'Organization', name: p.companies.name } } : {}),
    ...(p.lead_time_days != null ? {
      shippingDetails: {
        '@type': 'OfferShippingDetails',
        shippingDestination: { '@type': 'DefinedRegion', addressCountry: 'IN' },
        deliveryTime: {
          '@type': 'ShippingDeliveryTime',
          handlingTime: { '@type': 'QuantitativeValue', minValue: 0, maxValue: Number(p.lead_time_days), unitCode: 'DAY' },
          transitTime: { '@type': 'QuantitativeValue', minValue: 1, maxValue: 7, unitCode: 'DAY' },
        },
      },
    } : {}),
  } : undefined;
  const jsonLd: object[] = [
    {
      '@context': 'https://schema.org', '@type': 'Product', name: p.name, description: descBase,
      ...(images.length ? { image: images.slice(0, 4) } : {}),
      ...(p.sku ? { sku: p.sku } : {}), ...(p.model_number ? { mpn: p.model_number } : {}),
      ...(brand ? { brand: { '@type': 'Brand', name: brand } } : {}), ...(catName ? { category: catName } : {}),
      ...(offers ? { offers } : {}),
    },
    {
      '@context': 'https://schema.org', '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'Home', item: SITE + '/' },
        ...(catSlug ? [{ '@type': 'ListItem', position: 2, name: catName, item: `${SITE}/categories/${catSlug}` }] : []),
        { '@type': 'ListItem', position: catSlug ? 3 : 2, name: p.name, item: canonical },
      ],
    },
  ];

  const body = `<main style="font-family:system-ui,sans-serif;max-width:960px;margin:0 auto;padding:24px">
<nav><a href="/">Home</a>${catSlug ? ` › <a href="/categories/${esc(catSlug)}">${esc(catName)}</a>` : ''}</nav>
<h1>${esc(p.name)}</h1>
${idBits ? `<p>${esc(idBits)}</p>` : ''}
${images[0] ? `<img src="${esc(images[0])}" alt="${esc(p.name)}" width="400" />` : ''}
${p.description ? `<p>${esc(p.description)}</p>` : ''}
${price > 0 ? `<p>Price: ₹${esc(price.toLocaleString('en-IN'))} (excl. GST)</p>` : '<p>Price on request.</p>'}
${brand ? `<p><a href="/brands/${esc(slugify(brand))}">All ${esc(brand)} products</a>${catSlug ? ` · <a href="/brands/${esc(slugify(brand))}/${esc(catSlug)}">${esc(brand)} ${esc(catName)}</a>` : ''}</p>` : ''}
${specs.length ? `<h2>Specifications</h2><table>${specs.map(([k, v]) => `<tr><th align="left">${esc(k)}</th><td>${esc(v)}</td></tr>`).join('')}</table>` : ''}
<p><a href="/products">Browse all switchgear</a> · <a href="/services">Skilled trades on demand</a></p>
</main>`;

  send(res, 200, render(await getTemplate(req), { title, description, canonical, image: images[0], jsonLd, body, ogType: 'product' }));
}

// ---------- Category ----------
async function categoryPage(req: any, res: any, slug: string) {
  const dbCat = slug.replace(/-/g, '_');
  let items: any[] = []; let total = 0;
  try {
    const r = await rest('products', {
      select: 'id,name,sku,model_number,price,brands(name)', category: `eq.${dbCat}`, status: 'eq.active',
      order: 'name.asc', limit: '60',
    }, { Prefer: 'count=exact' });
    items = await r.json();
    total = Number((r.headers.get('content-range') || '').split('/')[1]) || items.length;
  } catch { return notFound(req, res); }
  if (!items.length) return notFound(req, res);

  const name = titleCase(slug);
  const canonical = `${SITE}/categories/${slug}`;
  const title = clip(`${name} – Buy Online in India | SwitchgearShop.in`, 70);
  const brands = [...new Set(items.map(i => i.brands?.name).filter(Boolean))].slice(0, 6) as string[];
  const description = clip(
    `${total.toLocaleString('en-IN')} ${name.toLowerCase()} products${brands.length ? ` from ${brands.join(', ')} and more` : ''}. ` +
    `Compare specs and request quotes from verified sellers on SwitchgearShop.in.`, 158);

  const jsonLd: object[] = [
    {
      '@context': 'https://schema.org', '@type': 'CollectionPage', name, url: canonical,
      mainEntity: { '@type': 'ItemList', itemListElement: items.slice(0, 30).map((p, i) => ({ '@type': 'ListItem', position: i + 1, url: SITE + productPath(p), name: cleanName(p.name) })) },
    },
    {
      '@context': 'https://schema.org', '@type': 'BreadcrumbList',
      itemListElement: [{ '@type': 'ListItem', position: 1, name: 'Home', item: SITE + '/' }, { '@type': 'ListItem', position: 2, name, item: canonical }],
    },
  ];
  const body = `<main style="font-family:system-ui,sans-serif;max-width:960px;margin:0 auto;padding:24px">
<nav><a href="/">Home</a> › <a href="/categories">Categories</a></nav>
<h1>${esc(name)}</h1>
<p>${total.toLocaleString('en-IN')} products. Request quotes from verified sellers.</p>
<ul>${items.map(p => `<li><a href="${esc(productPath(p))}">${esc(cleanName(p.name))}</a>${p.brands?.name ? ` – ${esc(p.brands.name)}` : ''}</li>`).join('')}</ul>
</main>`;
  send(res, 200, render(await getTemplate(req), { title, description, canonical, jsonLd, body }));
}

// ---------- Brand & brand×category (long-tail landing pages) ----------
async function findBrand(slug: string): Promise<any | null> {
  const r = await rest('brands', { select: 'id,name,description,website' });
  const all: any[] = await r.json();
  return all.find(b => slugify(b.name) === slug) || null;
}

async function brandPage(req: any, res: any, brandSlug: string, catSlug?: string) {
  const brand = await findBrand(brandSlug).catch(() => null);
  if (!brand) return notFound(req, res);
  const params: Record<string, string> = {
    select: 'id,name,model_number,price,category,rated_current,pole_count', brand_id: `eq.${brand.id}`, status: 'eq.active',
    order: 'name.asc', limit: '200',
  };
  if (catSlug) params.category = `eq.${catSlug.replace(/-/g, '_')}`;
  let items: any[] = []; let total = 0;
  try {
    const r = await rest('products', params, { Prefer: 'count=exact' });
    items = await r.json();
    total = Number((r.headers.get('content-range') || '').split('/')[1]) || items.length;
  } catch { return notFound(req, res); }
  if (!items.length) return notFound(req, res);

  const year = new Date().getFullYear();
  const catName = catSlug ? titleCase(catSlug) : '';
  const path = `/brands/${brandSlug}${catSlug ? '/' + catSlug : ''}`;
  const canonical = SITE + path;
  const prices = items.map(i => Number(i.price)).filter(n => n > 0);
  const range = prices.length ? `₹${Math.min(...prices).toLocaleString('en-IN')} – ₹${Math.max(...prices).toLocaleString('en-IN')}` : '';
  const baseT = catSlug ? `${brand.name} ${catName} Price List ${year}` : `${brand.name} Price List ${year} & Dealers`;
  const title = baseT.length + 19 <= 70 ? `${baseT} | SwitchgearShop.in` : clip(baseT, 70);
  const description = clip(`${total.toLocaleString('en-IN')} ${brand.name} ${catSlug ? catName.toLowerCase() : 'products'}` +
    `${range ? `, ${range}` : ''}. Live prices from verified dealers, GST invoice, fast dispatch across India.`, 158);

  const cats = catSlug ? [] : [...new Set(items.map(i => i.category).filter(Boolean))].map((c: string) => c.replace(/_/g, '-'));
  const crumbs = [
    { '@type': 'ListItem', position: 1, name: 'Home', item: SITE + '/' },
    { '@type': 'ListItem', position: 2, name: 'Brands', item: SITE + '/brands' },
    { '@type': 'ListItem', position: 3, name: brand.name, item: `${SITE}/brands/${brandSlug}` },
    ...(catSlug ? [{ '@type': 'ListItem', position: 4, name: catName, item: canonical }] : []),
  ];
  const jsonLd: object[] = [
    {
      '@context': 'https://schema.org', '@type': 'CollectionPage', name: title.replace(/ \| .*$/, ''), url: canonical,
      about: { '@type': 'Brand', name: brand.name },
      mainEntity: { '@type': 'ItemList', numberOfItems: total,
        itemListElement: items.slice(0, 30).map((p, i) => ({ '@type': 'ListItem', position: i + 1, url: SITE + productPath(p), name: cleanName(p.name) })) },
    },
    { '@context': 'https://schema.org', '@type': 'BreadcrumbList', itemListElement: crumbs },
  ];
  const body = `<main style="font-family:system-ui,sans-serif;max-width:960px;margin:0 auto;padding:24px">
<nav><a href="/">Home</a> › <a href="/brands">Brands</a> › ${catSlug ? `<a href="/brands/${esc(brandSlug)}">${esc(brand.name)}</a> › ${esc(catName)}` : esc(brand.name)}</nav>
<h1>${esc(brand.name)} ${catSlug ? esc(catName) : 'switchgear'} price list ${year}</h1>
<p>${esc(brand.description || `Genuine ${brand.name} products from verified dealers with GST invoice.`)}${range ? ` Prices ${esc(range)} (excl. GST).` : ''}</p>
${cats.length ? `<h2>Categories</h2><ul>${cats.map(c => `<li><a href="/brands/${esc(brandSlug)}/${esc(c)}">${esc(brand.name)} ${esc(titleCase(c))}</a></li>`).join('')}</ul>` : ''}
<table><tr><th align="left">Product</th><th align="left">Model</th><th align="right">Price</th></tr>
${items.map(p => `<tr><td><a href="${esc(productPath(p))}">${esc(cleanName(p.name))}</a></td><td>${esc(p.model_number || '')}</td><td align="right">${Number(p.price) > 0 ? '₹' + esc(Number(p.price).toLocaleString('en-IN')) : 'On request'}</td></tr>`).join('')}
</table>
<p><a href="/buyer/bom/upload">Upload your BOM for an instant quote</a></p>
</main>`;
  send(res, 200, render(await getTemplate(req), { title, description, canonical, jsonLd, body }));
}

// ---------- Static pages ----------
const STATIC_META: Record<string, { title: string; description: string; h1: string }> = {
  '/': {
    title: 'SwitchgearShop.in – B2B Switchgear Marketplace | MCB, MCCB, ACB Price List',
    description: "India's B2B marketplace for low-voltage switchgear. Upload your BOM for an instant quote, compare verified dealers, pay securely with escrow.",
    h1: 'B2B switchgear marketplace',
  },
  '/categories': { title: 'All Switchgear Categories | SwitchgearShop.in', description: 'Browse MCBs, MCCBs, ACBs, contactors, relays, cables and panel accessories from verified Indian dealers.', h1: 'All categories' },
  '/products': { title: 'Buy Switchgear Online – Live Dealer Prices | SwitchgearShop.in', description: 'Search thousands of switchgear products with live prices from verified dealers. GST invoice and escrow-protected payment.', h1: 'All products' },
  '/brands': { title: 'Switchgear Brands – Schneider, L&T, Siemens, ABB & more | SwitchgearShop.in', description: 'Price lists for every major switchgear brand in India, from authorised dealers.', h1: 'Brands' },
  '/sellers': { title: 'Verified Switchgear Dealers in India | SwitchgearShop.in', description: 'GST-verified and OEM-authorised switchgear dealers. Compare ratings and dispatch times.', h1: 'Sellers' },
  '/services': { title: 'Electricians, Panel Wiremen & Welders on Demand | SwitchgearShop.in', description: 'Book skilled trades for panel building, installation and maintenance.', h1: 'Services' },
  '/applications': { title: 'Switchgear by Application | SwitchgearShop.in', description: 'Products for panel building, power distribution, MCCs, energy management and industrial automation.', h1: 'Applications' },
  '/applications/panel-building': { title: 'Panel Building Components | SwitchgearShop.in', description: 'Busbars, enclosures, MCCBs, terminals and accessories for LT panel builders.', h1: 'Panel building' },
  '/applications/power-distribution': { title: 'Power Distribution Switchgear | SwitchgearShop.in', description: 'ACBs, MCCBs, changeovers and distribution boards for power distribution.', h1: 'Power distribution' },
  '/applications/motor-control-centers': { title: 'Motor Control Center (MCC) Components | SwitchgearShop.in', description: 'Contactors, overload relays, MPCBs and starters for MCC panels.', h1: 'Motor control centers' },
  '/applications/energy-management': { title: 'Energy Meters & Power Quality | SwitchgearShop.in', description: 'Multifunction meters, APFC relays, capacitors and harmonic filters.', h1: 'Energy management' },
  '/applications/industrial-automation': { title: 'Industrial Automation – PLC, VFD, HMI | SwitchgearShop.in', description: 'Drives, PLCs, HMIs and control gear for industrial automation.', h1: 'Industrial automation' },
  '/contact': { title: 'Contact SwitchgearShop.in', description: 'Talk to our team about bulk orders, dealer onboarding or support.', h1: 'Contact us' },
};

async function staticPage(req: any, res: any, path: string) {
  const meta = STATIC_META[path];
  if (!meta) return send(res, 200, await getTemplate(req), 'public, s-maxage=300');
  const canonical = SITE + (path === '/' ? '/' : path);
  const jsonLd: object[] = path === '/' ? [
    { '@context': 'https://schema.org', '@type': 'Organization', name: 'SwitchgearShop.in', url: SITE + '/', logo: `${SITE}/icon-512.png` },
    { '@context': 'https://schema.org', '@type': 'WebSite', name: 'SwitchgearShop.in', url: SITE + '/',
      potentialAction: { '@type': 'SearchAction', target: `${SITE}/products?search={search_term_string}`, 'query-input': 'required name=search_term_string' } },
  ] : [];
  let links = '';
  if (path === '/brands' || path === '/') {
    try {
      const r = await rest('brands', { select: 'name', order: 'name.asc', limit: '200' });
      const bs: any[] = await r.json();
      links = `<ul>${bs.map(b => `<li><a href="/brands/${esc(slugify(b.name))}">${esc(b.name)}</a></li>`).join('')}</ul>`;
    } catch { /* optional */ }
  }
  const body = `<main style="font-family:system-ui,sans-serif;max-width:960px;margin:0 auto;padding:24px">
<h1>${esc(meta.h1)}</h1><p>${esc(meta.description)}</p>${links}
<p><a href="/categories">Categories</a> · <a href="/brands">Brands</a> · <a href="/buyer/bom/upload">Instant BOM quote</a></p>
</main>`;
  send(res, 200, render(await getTemplate(req), { title: meta.title, description: meta.description, canonical, jsonLd, body }));
}

// ---------- Sitemap ----------
const STATIC_PATHS = ['/', '/categories', '/products', '/brands', '/sellers', '/services', '/services/request', '/services/join',
  '/contact', '/applications', '/applications/panel-building', '/applications/power-distribution',
  '/applications/motor-control-centers', '/applications/energy-management', '/applications/industrial-automation'];

async function sitemap(res: any) {
  const urls: { loc: string; lastmod?: string }[] = STATIC_PATHS.map(p => ({ loc: SITE + p }));
  const cats = new Set<string>();
  const brandCats = new Map<string, number>();
  for (let offset = 0, page = 0; page < 45; page++, offset += 1000) {
    const r = await rest('products', { select: 'id,name,category,updated_at,brands(name)', status: 'eq.active', category: 'not.is.null', order: 'id.asc', limit: '1000', offset: String(offset) });
    const rows: any[] = await r.json();
    for (const p of rows) {
      if (p.category) cats.add(String(p.category).replace(/_/g, '-'));
      if (p.brands?.name) {
        const b = slugify(p.brands.name);
        brandCats.set(b, (brandCats.get(b) || 0) + 1);
        if (p.category) {
          const k = `${b}/${String(p.category).replace(/_/g, '-')}`;
          brandCats.set(k, (brandCats.get(k) || 0) + 1);
        }
      }
      urls.push({ loc: SITE + productPath(p), lastmod: p.updated_at ? String(p.updated_at).slice(0, 10) : undefined });
    }
    if (rows.length < 1000) break;
  }
  for (const c of cats) urls.push({ loc: `${SITE}/categories/${c}` });
  // Brand pages, and brand×category pages with enough products to be useful (thin pages hurt rankings).
  for (const [k, n] of brandCats) if (!k.includes('/') || n >= 3) urls.push({ loc: `${SITE}/brands/${k}` });
  const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n` +
    urls.map(u => `<url><loc>${esc(u.loc)}</loc>${u.lastmod ? `<lastmod>${u.lastmod}</lastmod>` : ''}</url>`).join('\n') + `\n</urlset>`;
  res.status(200).setHeader('Content-Type', 'application/xml; charset=utf-8')
    .setHeader('Cache-Control', 'public, s-maxage=86400, stale-while-revalidate=172800').send(xml);
}

// ---------- The platform's own domain ----------
// The same code runs as a second Vercel project for the multi-trade platform. Its domain is listed in
// VITE_PARENT_HOSTS; on that domain the home page and sitemap describe the platform, and the
// switchgear-only pages (categories, brands, shop listings) forward to SwitchgearShop.
const PARENT_HOSTS = (process.env.VITE_PARENT_HOSTS || '').split(',').map(h => h.trim().toLowerCase()).filter(Boolean);
const PARENT_NAME = (process.env.VITE_PARENT_BRAND_NAME || '').trim() || 'Building Procurement Platform';
const PARENT_TAGLINE = (process.env.VITE_PARENT_BRAND_TAGLINE || '').trim() || 'One procurement network for the whole building lifecycle';
const SHOP_URL = (process.env.VITE_SHOP_URL || 'https://www.switchgearshop.in').replace(/\/$/, '');
const reqHost = (req: any) => String(req.headers['x-forwarded-host'] || req.headers.host || '').toLowerCase().split(':')[0];
const isPlatform = (req: any) => PARENT_HOSTS.includes(reqHost(req));

function redirect(res: any, to: string) {
  res.status(301).setHeader('Location', to).setHeader('Cache-Control', 'public, s-maxage=86400').end();
}

async function platformHome(req: any, res: any) {
  const origin = `https://${reqHost(req)}`;
  let links = '';
  try {
    const r = await rest('verticals', { select: 'code,name,description', status: 'eq.live', order: 'sort_order.asc' });
    const vs: any[] = await r.json();
    links = `<ul>${vs.map(v => `<li><a href="/platform/${esc(v.code)}">${esc(v.name)}</a>${v.description ? ` — ${esc(v.description)}` : ''}</li>`).join('')}</ul>`;
  } catch { /* optional */ }
  const body = `<main style="font-family:system-ui,sans-serif;max-width:960px;margin:0 auto;padding:24px">
<h1>${esc(PARENT_NAME)}</h1><p>${esc(PARENT_TAGLINE)}</p>${links}
<p><a href="/buyer/projects">Projects &amp; BOQs</a> · <a href="/register?role=seller">Sell with us</a> · <a href="${esc(SHOP_URL)}">Electrical at SwitchgearShop</a></p>
</main>`;
  send(res, 200, render(await getTemplate(req), {
    title: `${PARENT_NAME} — ${PARENT_TAGLINE}`,
    description: clip(`${PARENT_TAGLINE}: building materials, finishes, interiors, kitchen & bath, MEP and facility supplies from verified suppliers. Build BOQs, compare quotes and buy across India.`, 158), canonical: origin + '/', siteName: PARENT_NAME,
    image: `${origin}/icon-512.png`,
    jsonLd: [{ '@context': 'https://schema.org', '@type': 'Organization', name: PARENT_NAME, url: origin + '/', logo: `${origin}/icon-512.png`,
               sameAs: [SHOP_URL + '/'] },
             { '@context': 'https://schema.org', '@type': 'WebSite', name: PARENT_NAME, url: origin + '/' }], body,
  }));
}

async function platformSitemap(req: any, res: any) {
  const origin = `https://${reqHost(req)}`;
  const urls: { loc: string; lastmod?: string }[] = [{ loc: origin + '/' }, { loc: origin + '/platform/products' }];
  try {
    const own = await platformVerticals();
    for (const v of own) urls.push({ loc: `${origin}/platform/${v.code}` });
    const codes = own.map(v => v.code);
    if (codes.length) {
      const r = await rest('catalog_category_tree', { select: 'id,product_count', vertical_code: `in.(${codes.join(',')})`,
        status: 'eq.active', product_count: 'gt.0', limit: '5000' });
      const cats: any[] = await r.json();
      for (const c of cats) urls.push({ loc: `${origin}/platform/c/${c.id}` });
      const ids = new Set(cats.map(c => c.id));
      for (let offset = 0, page = 0; page < 20; page++, offset += 1000) {
        const pr = await rest('products', { select: 'id,name,updated_at,catalog_category_id', status: 'eq.active',
          category: 'is.null', catalog_category_id: 'not.is.null', order: 'id.asc', limit: '1000', offset: String(offset) });
        const rows: any[] = await pr.json();
        for (const p of rows) if (ids.has(p.catalog_category_id))
          urls.push({ loc: origin + productPath(p), lastmod: p.updated_at ? String(p.updated_at).slice(0, 10) : undefined });
        if (rows.length < 1000) break;
      }
    }
  } catch { /* partial sitemap is better than none */ }
  const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n` +
    urls.map(u => `<url><loc>${esc(u.loc)}</loc>${u.lastmod ? `<lastmod>${u.lastmod}</lastmod>` : ''}</url>`).join('\n') + `\n</urlset>`;
  res.status(200).setHeader('Content-Type', 'application/xml; charset=utf-8').setHeader('Cache-Control', 'public, s-maxage=86400').send(xml);
}

// ---------- robots.txt (per site, so each points at its own sitemap) ----------
function robots(res: any, origin: string) {
  const txt = ['User-agent: *', 'Allow: /',
    ...['/admin', '/seller/', '/buyer/', '/workspace', '/cart', '/checkout', '/order-success', '/login', '/register',
        '/forgot-password', '/reset-password', '/profile', '/orders', '/warranties', '/seed-catalog-2'].map(d => `Disallow: ${d}`),
    '', `Sitemap: ${origin}/sitemap.xml`, ''].join('\n');
  res.status(200).setHeader('Content-Type', 'text/plain; charset=utf-8').setHeader('Cache-Control', 'public, s-maxage=86400').send(txt);
}

// ---------- Platform pages (server-rendered for search engines) ----------
const PLATFORM_URL = (process.env.VITE_PLATFORM_URL || '').replace(/\/$/, '');

async function platformVerticals(): Promise<{ code: string; name: string; description: string | null }[]> {
  const r = await rest('verticals', { select: 'code,name,description,brand_name', status: 'eq.live', order: 'sort_order.asc' });
  return ((await r.json()) as any[]).filter(v => !v.brand_name);
}

async function tradeOf(catId: string | null): Promise<{ platform: boolean; code: string; vertical: string; catId: string; catName: string } | null> {
  if (!catId) return null;
  try {
    const r = await rest('catalog_category_tree', { select: 'id,name,vertical_code,vertical_name', id: `eq.${catId}` });
    const c = ((await r.json()) as any[])[0];
    if (!c) return null;
    const v = ((await (await rest('verticals', { select: 'brand_name', code: `eq.${c.vertical_code}` })).json()) as any[])[0];
    return { platform: !v?.brand_name, code: c.vertical_code, vertical: c.vertical_name, catId: c.id, catName: c.name };
  } catch { return null; }
}

const pMain = (inner: string) => `<main style="font-family:system-ui,sans-serif;max-width:960px;margin:0 auto;padding:24px">${inner}</main>`;
const crumbs = (origin: string, items: [string, string][]) => ({
  '@context': 'https://schema.org', '@type': 'BreadcrumbList',
  itemListElement: [[PARENT_NAME, '/'] as [string, string], ...items].map(([name, path], i) => ({ '@type': 'ListItem', position: i + 1, name, item: origin + path })),
});
const pageFor = (origin: string, extra: Partial<PageMeta> & { title: string; description: string; canonical: string; body: string }): PageMeta =>
  ({ siteName: PARENT_NAME, image: `${origin}/icon-512.png`, ...extra });

async function platformProductPage(req: any, res: any, p: any, path: string, trade: any) {
  const origin = isPlatform(req) ? `https://${reqHost(req)}` : (PLATFORM_URL || `https://${reqHost(req)}`);
  const canonical = origin + path;
  const brand = p.brands?.name as string | undefined;
  const name = cleanName(p.name);
  const price = Number(p.price);
  const sample = p.companies?.name === 'Buildora Catalogue' || Number(p.stock_quantity ?? 0) <= 0;
  const title = clip(`${name}${brand && !name.toLowerCase().includes(brand.toLowerCase()) ? ' – ' + brand : ''} | ${PARENT_NAME}`, 70);
  const description = clip(`${name}${trade ? ` in ${trade.catName}` : ''}. Compare suppliers, add it to your BOQ and request quotes on ${PARENT_NAME}.`, 158);
  const jsonLd: object[] = [
    { '@context': 'https://schema.org', '@type': 'Product', name, ...(p.sku ? { sku: p.sku } : {}),
      ...(brand ? { brand: { '@type': 'Brand', name: brand } } : {}), ...(trade ? { category: trade.catName } : {}),
      // Catalogue listings carry an indicative price only, so no Offer (avoids misleading price snippets).
      ...(!sample && price > 0 ? { offers: { '@type': 'Offer', url: canonical, priceCurrency: 'INR', price: price.toFixed(2),
          availability: 'https://schema.org/InStock', itemCondition: 'https://schema.org/NewCondition' } } : {}) },
    crumbs(origin, [
      ...(trade ? [[trade.vertical, `/platform/${trade.code}`], [trade.catName, `/platform/c/${trade.catId}`]] as [string, string][] : []),
      [name, path]]),
  ];
  const body = pMain(`<nav><a href="/">${esc(PARENT_NAME)}</a>${trade ? ` › <a href="/platform/${esc(trade.code)}">${esc(trade.vertical)}</a> › <a href="/platform/c/${esc(trade.catId)}">${esc(trade.catName)}</a>` : ''}</nav>
<h1>${esc(name)}</h1>${brand ? `<p>Brand: ${esc(brand)}</p>` : ''}${p.description ? `<p>${esc(p.description)}</p>` : ''}
${price > 0 ? `<p>${sample ? 'Indicative MRP' : 'Price'}: ₹${esc(price.toLocaleString('en-IN'))}</p>` : ''}
<p><a href="/platform/products">All products</a> · <a href="/buyer/projects">Add to a BOQ and request quotes</a></p>`);
  send(res, 200, render(await getTemplate(req), pageFor(origin, { title, description, canonical, jsonLd, body, ogType: 'product' })));
}

async function platformProductsPage(req: any, res: any) {
  const origin = `https://${reqHost(req)}`;
  const vs = await platformVerticals();
  const r = await rest('catalog_category_tree', { select: 'id,name,vertical_code,depth,product_count', depth: 'lte.1', status: 'eq.active',
    product_count: 'gt.0', vertical_code: `in.(${vs.map(v => v.code).join(',') || 'none'})`, order: 'sort_order.asc', limit: '3000' });
  const cats: any[] = await r.json();
  const sections = vs.map(v => {
    const cs = cats.filter(c => c.vertical_code === v.code && c.depth === 0);
    if (!cs.length) return '';
    return `<h2><a href="/platform/${esc(v.code)}">${esc(v.name)}</a></h2><ul>${cs.map(c => `<li><a href="/platform/c/${esc(c.id)}">${esc(c.name)}</a> (${c.product_count})</li>`).join('')}</ul>`;
  }).join('');
  send(res, 200, render(await getTemplate(req), pageFor(origin, {
    title: `All products – building materials, fit-out and facilities | ${PARENT_NAME}`,
    description: clip(`Browse ${vs.map(v => v.name.toLowerCase()).join(', ')} from verified suppliers. Filter by specification, build BOQs and request quotes.`, 158),
    canonical: origin + '/platform/products', jsonLd: [crumbs(origin, [['All products', '/platform/products']])],
    body: pMain(`<h1>All products</h1>${sections}<p><a href="${esc(SHOP_URL)}">Electrical, automation and cables at SwitchgearShop</a></p>`),
  })));
}

async function platformVerticalPage(req: any, res: any, code: string) {
  const origin = `https://${reqHost(req)}`;
  const v = (await platformVerticals()).find(x => x.code === code);
  if (!v) return notFound(req, res);
  const r = await rest('catalog_category_tree', { select: 'id,name,parent_id,depth,product_count', vertical_code: `eq.${code}`,
    status: 'eq.active', depth: 'lte.1', order: 'sort_order.asc', limit: '2000' });
  const cats: any[] = await r.json();
  const roots = cats.filter(c => c.depth === 0);
  const list = roots.map(c => {
    const kids = cats.filter(k => k.parent_id === c.id && k.product_count > 0);
    const link = c.product_count > 0 ? `<a href="/platform/c/${esc(c.id)}">${esc(c.name)}</a>` : esc(c.name);
    return `<li>${link}${kids.length ? `<ul>${kids.map(k => `<li><a href="/platform/c/${esc(k.id)}">${esc(k.name)}</a></li>`).join('')}</ul>` : ''}</li>`;
  }).join('');
  const total = roots.reduce((n, c) => n + Number(c.product_count || 0), 0);
  send(res, 200, render(await getTemplate(req), pageFor(origin, {
    title: clip(`${v.name} – buy online in India | ${PARENT_NAME}`, 70),
    description: clip(`${v.description || v.name}. ${total} products from verified suppliers; compare, build BOQs and request quotes on ${PARENT_NAME}.`, 158),
    canonical: `${origin}/platform/${code}`,
    jsonLd: [crumbs(origin, [[v.name, `/platform/${code}`]]),
      { '@context': 'https://schema.org', '@type': 'CollectionPage', name: v.name, url: `${origin}/platform/${code}` }],
    body: pMain(`<nav><a href="/">${esc(PARENT_NAME)}</a> › ${esc(v.name)}</nav><h1>${esc(v.name)}</h1><p>${esc(v.description || '')}</p><ul>${list}</ul>`),
  })));
}

async function platformCategoryPage(req: any, res: any, id: string) {
  const origin = `https://${reqHost(req)}`;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return notFound(req, res);
  const c = ((await (await rest('catalog_category_tree', { select: 'id,name,path,vertical_code,vertical_name,product_count,name_path', id: `eq.${id}` })).json()) as any[])[0];
  if (!c) return notFound(req, res);
  const v = (await platformVerticals()).find(x => x.code === c.vertical_code);
  if (!v) return redirect(res, SHOP_URL + '/categories');   // electrical categories live on SwitchgearShop
  const sub: any[] = await (await rest('catalog_category_tree', { select: 'id,name,depth,product_count', vertical_code: `eq.${c.vertical_code}`,
    path: `like.${c.path}/*`, status: 'eq.active', limit: '500' })).json();
  const ids = [c.id, ...sub.map(s => s.id)];
  const prods: any[] = await (await rest('products', { select: 'id,name,brands(name)', status: 'eq.active',
    catalog_category_id: `in.(${ids.join(',')})`, order: 'name.asc', limit: '60' })).json();
  const canonical = `${origin}/platform/c/${c.id}`;
  const children = sub.filter(s => s.depth === (sub.reduce((m, x) => Math.min(m, x.depth), 99)) && s.product_count > 0);
  const brands = [...new Set(prods.map(p => p.brands?.name).filter(Boolean))].slice(0, 6);
  send(res, 200, render(await getTemplate(req), pageFor(origin, {
    title: clip(`${c.name} – ${v.name} | ${PARENT_NAME}`, 70),
    description: clip(`Buy ${c.name.toLowerCase()} online${brands.length ? ` from ${brands.join(', ')}` : ''}. ${c.product_count} products; compare specifications and request quotes from verified suppliers.`, 158),
    canonical,
    jsonLd: [crumbs(origin, [[v.name, `/platform/${v.code}`], [c.name, `/platform/c/${c.id}`]]),
      { '@context': 'https://schema.org', '@type': 'CollectionPage', name: c.name, url: canonical,
        mainEntity: { '@type': 'ItemList', itemListElement: prods.slice(0, 30).map((p, i) => ({ '@type': 'ListItem', position: i + 1, url: origin + productPath(p), name: cleanName(p.name) })) } }],
    body: pMain(`<nav><a href="/">${esc(PARENT_NAME)}</a> › <a href="/platform/${esc(v.code)}">${esc(v.name)}</a> › ${esc(c.name)}</nav>
<h1>${esc(c.name)}</h1>
${children.length ? `<h2>Categories</h2><ul>${children.map(s => `<li><a href="/platform/c/${esc(s.id)}">${esc(s.name)}</a></li>`).join('')}</ul>` : ''}
<h2>Products</h2><ul>${prods.map(p => `<li><a href="${esc(productPath(p))}">${esc(cleanName(p.name))}</a></li>`).join('')}</ul>`),
  })));
}

export default async function handler(req: any, res: any) {
  try {
    const type = String(req.query.type || '');
    const slug = String(req.query.slug || '');
    if (isPlatform(req)) {
      if (type === 'sitemap') return await platformSitemap(req, res);
      if (type === 'static' && String(req.query.path || '/') === '/') return await platformHome(req, res);
      if (type === 'static' && /^\/(products|categories)$/.test(String(req.query.path))) return redirect(res, '/platform/products');
      if (type === 'static') return redirect(res, SHOP_URL + String(req.query.path || '/'));
      if (type === 'robots') return robots(res, `https://${reqHost(req)}`);
      if (type === 'platform-products') return await platformProductsPage(req, res);
      if (type === 'platform-vertical') return await platformVerticalPage(req, res, slug);
      if (type === 'platform-category') return await platformCategoryPage(req, res, slug);
      if (type === 'category') return redirect(res, `${SHOP_URL}/categories/${encodeURIComponent(slug)}`);
      if (type === 'brand') return redirect(res, `${SHOP_URL}/brands/${encodeURIComponent(slug)}${req.query.cat ? '/' + encodeURIComponent(String(req.query.cat)) : ''}`);
      // product pages are shared: non-electrical products are sold on the platform too
    }
    if (type === 'robots') return robots(res, SITE);
    if (type.startsWith('platform')) {  // platform pages live on the platform's own site
      const rest_ = String(req.query.path || '');
      if (PLATFORM_URL) return redirect(res, PLATFORM_URL + rest_);
      return send(res, 200, await getTemplate(req), 'public, s-maxage=300');
    }
    if (type === 'sitemap') return await sitemap(res);
    if (type === 'product') return await productPage(req, res, slug);
    if (type === 'category') return await categoryPage(req, res, slug);
    if (type === 'brand') return await brandPage(req, res, slug, req.query.cat ? String(req.query.cat) : undefined);
    if (type === 'static') return await staticPage(req, res, String(req.query.path || '/'));
    return await notFound(req, res);
  } catch (e) {
    // Never break the site: fall back to the plain SPA shell.
    try { send(res, 200, await getTemplate(req), 'public, s-maxage=60'); } catch { res.status(500).end('error'); }
  }
}
