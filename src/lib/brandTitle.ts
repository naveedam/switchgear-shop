import { isParentHost, PARENT_BRAND } from '@/config/brand';

const SHOP_NAME = /SwitchgearShop(\.in)?/g;

/**
 * On the platform site (VITE_PARENT_HOSTS) the tab title and share tags must carry the
 * platform name, not SwitchgearShop's. index.html and page titles are written for
 * SwitchgearShop, so we swap the name wherever it appears in <title> and the og/twitter tags,
 * and keep doing so as pages change the title. No effect on SwitchgearShop's own domain.
 */
export function applyParentBranding() {
  if (!isParentHost()) return;
  const name = PARENT_BRAND.name;
  const fixTitle = () => {
    const t = document.title;
    if (!t) return;
    let next = t.replace(SHOP_NAME, name);
    // index.html's default is a switchgear title; on the platform use the platform's own line.
    if (/Switchgear Marketplace/i.test(next)) next = `${name} — ${PARENT_BRAND.tagline}`;
    if (next !== t) document.title = next;
  };
  const fixMeta = () => {
    document.head
      .querySelectorAll<HTMLMetaElement>('meta[property^="og:"], meta[name^="twitter:"], meta[name="description"]')
      .forEach((m) => {
        const c = m.getAttribute('content');
        if (c && SHOP_NAME.test(c)) m.setAttribute('content', c.replace(SHOP_NAME, name));
        SHOP_NAME.lastIndex = 0;
      });
  };
  document.documentElement.classList.add('theme-buildora');
  // Platform's own tab icon, phone icon and install manifest (files in public/buildora/).
  const setLink = (rel: string, href: string, type?: string) => {
    document.head.querySelectorAll<HTMLLinkElement>(`link[rel="${rel}"]`).forEach((l) => l.remove());
    const l = document.createElement('link');
    l.rel = rel; l.href = href; if (type) l.type = type;
    document.head.appendChild(l);
  };
  setLink('icon', '/buildora/favicon.svg', 'image/svg+xml');
  setLink('apple-touch-icon', '/buildora/apple-touch-icon.png');
  setLink('manifest', '/buildora/site.webmanifest');
  document.head.querySelector('meta[name="theme-color"]')?.setAttribute('content', '#1F7A5C');
  fixTitle();
  fixMeta();
  const titleEl = document.head.querySelector('title');
  if (titleEl) new MutationObserver(fixTitle).observe(titleEl, { childList: true, characterData: true, subtree: true });
  new MutationObserver(() => { fixTitle(); fixMeta(); }).observe(document.head, { childList: true });
}
