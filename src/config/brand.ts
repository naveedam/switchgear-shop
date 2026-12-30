/**
 * Brand configuration.
 *
 * SwitchgearShop is one vertical brand. The parent brand above it is not
 * final, so nothing here hard-codes a name: set these in Vercel →
 * Settings → Environment Variables when the name is approved.
 *
 *   VITE_PARENT_BRAND_NAME   e.g. "Acme Build"           (default: neutral descriptor)
 *   VITE_PARENT_BRAND_TAGLINE
 *   VITE_PARENT_HOSTS        comma-separated hostnames that should open the
 *                            parent experience at "/", e.g. "acmebuild.in,www.acmebuild.in"
 */
const env = import.meta.env;

export const PARENT_BRAND = {
  name: (env.VITE_PARENT_BRAND_NAME as string | undefined)?.trim() || 'Building Procurement Platform',
  isPlaceholder: !(env.VITE_PARENT_BRAND_NAME as string | undefined)?.trim(),
  tagline:
    (env.VITE_PARENT_BRAND_TAGLINE as string | undefined)?.trim() ||
    'One procurement network for the whole building lifecycle',
};

export const VERTICAL_BRAND = {
  name: 'SwitchgearShop',
  domain: 'switchgearshop.in',
  /** Where electrical categories live when the platform runs on its own domain. */
  url: ((env.VITE_SHOP_URL as string | undefined)?.trim() || 'https://www.switchgearshop.in').replace(/\/$/, ''),
};

/**
 * Full address of the separate platform site (e.g. https://acmebuild.in), set on the
 * SwitchgearShop Vercel project as VITE_PLATFORM_URL. When set, /platform pages on
 * SwitchgearShop forward there.
 */
export const PLATFORM_URL = ((env.VITE_PLATFORM_URL as string | undefined)?.trim() || '').replace(/\/$/, '');

/** Optional contact details shown in the platform footer. */
export const PARENT_CONTACT = {
  email: (env.VITE_PARENT_CONTACT_EMAIL as string | undefined)?.trim() || '',
  phone: (env.VITE_PARENT_CONTACT_PHONE as string | undefined)?.trim() || '',
};

const parentHosts = ((env.VITE_PARENT_HOSTS as string | undefined) || '')
  .split(',')
  .map((h) => h.trim().toLowerCase())
  .filter(Boolean);

/** True when the site is opened on a parent-brand domain. */
export const isParentHost = (): boolean =>
  typeof window !== 'undefined' && parentHosts.includes(window.location.hostname.toLowerCase());

/** Where the parent home lives on the current host. */
export const platformHomePath = (): string => (isParentHost() ? '/' : '/platform');

/** Where "shop products" goes: the platform's all-products page on its own site, SwitchgearShop's otherwise. */
export const productsHomePath = (): string => (isParentHost() ? '/platform/products' : '/products');

/** A SwitchgearShop (electrical) page: same site normally, full SwitchgearShop address on the platform's own domain. */
export const shopUrl = (path: string): string => (isParentHost() ? VERTICAL_BRAND.url + path : path);

/**
 * On SwitchgearShop, when the platform has its own site, the address a /platform path
 * should forward to; otherwise null.
 */
export const platformForwardUrl = (pathname: string, search = ''): string | null => {
  if (!PLATFORM_URL || isParentHost() || !pathname.startsWith('/platform')) return null;
  const rest = pathname.replace(/^\/platform\/?$/, '/');
  return PLATFORM_URL + (rest === '/' ? '/' : rest) + search;
};

/**
 * The five customer destinations on the parent home, and which verticals
 * (verticals.code) each one gathers.
 */
export const DESTINATIONS = [
  {
    key: 'industrial',
    title: 'Industrial & Electrical',
    blurb: 'Switchgear, automation, cables and MEP systems for panels, plants and buildings.',
    verticals: ['electrical', 'automation', 'cables', 'mep'],
    audience: 'Electrical & MEP contractors, panel builders, plants',
  },
  {
    key: 'construction',
    title: 'Construction & Finishes',
    blurb: 'Tiles, flooring, paints, waterproofing, gypsum, doors, windows and glass.',
    verticals: ['finishes', 'doors-windows-glass'],
    audience: 'Developers, civil and finishing contractors',
  },
  {
    key: 'interiors',
    title: 'Interiors & Fit-out',
    blurb: 'Plywood, boards, laminates, hardware, kitchens, bathrooms and appliances.',
    verticals: ['interiors', 'kitchen-bath'],
    audience: 'Interior designers and fit-out contractors',
  },
  {
    key: 'facilities',
    title: 'Facilities Procurement',
    blurb: 'Housekeeping, PPE, safety, tools and maintenance consumables for every site you run.',
    verticals: ['facilities'],
    audience: 'Facility management companies and building owners',
  },
  {
    key: 'home',
    title: 'Home & Community',
    blurb: 'Lighting, smart home and upgrades for residents, through their community portal.',
    verticals: ['home'],
    audience: 'Homeowners and apartment residents',
  },
] as const;

/** The four things people come to do. */
export const INTENTS = [
  { key: 'shop', label: 'Shop products', to: '/products', hint: 'Browse and buy at trade prices' },
  { key: 'procure', label: 'Procure for projects', to: '/buyer/projects', hint: 'Drawings and BOQs to RFQs and POs' },
  { key: 'facilities', label: 'Manage facilities', to: '/platform/facilities', hint: 'Recurring buying across sites' },
  { key: 'sell', label: 'Sell on the platform', to: '/register?role=seller', hint: 'Reach contractors and developers' },
] as const;
