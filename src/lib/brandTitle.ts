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
  fixTitle();
  fixMeta();
  const titleEl = document.head.querySelector('title');
  if (titleEl) new MutationObserver(fixTitle).observe(titleEl, { childList: true, characterData: true, subtree: true });
  new MutationObserver(() => { fixTitle(); fixMeta(); }).observe(document.head, { childList: true });
}
