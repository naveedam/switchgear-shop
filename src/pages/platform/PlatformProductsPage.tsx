import SmartLink from '@/components/brand/SmartLink';
import React, { useMemo } from 'react';
import { Link } from 'react-router-dom';
import { ChevronRight } from 'lucide-react';
import { Skeleton } from '@/components/ui/skeleton';
import { usePageMeta } from '@/hooks/usePageMeta';
import { PARENT_BRAND, VERTICAL_BRAND, platformHomePath, shopUrl } from '@/config/brand';
import { useCategoryTree, useVerticals, shopLinkFor, type CategoryNode } from '@/hooks/useCatalogTaxonomy';

/**
 * Every trade the platform sells, with its categories, on one page. Trades run by
 * SwitchgearShop (electrical, automation, cables) are summarised and link out to it.
 */
const PlatformProductsPage: React.FC = () => {
  const { data: verticals = [], isLoading } = useVerticals();
  const { data: tree = [], isLoading: tLoading } = useCategoryTree();
  usePageMeta({ title: `All products — ${PARENT_BRAND.name}`, noindex: PARENT_BRAND.isPlaceholder });

  const kids = useMemo(() => {
    const m = new Map<string, CategoryNode[]>();
    tree.forEach((n) => { if (n.parent_id) m.set(n.parent_id, [...(m.get(n.parent_id) ?? []), n]); });
    return m;
  }, [tree]);

  const own = verticals.filter((v) => !v.brand_name);
  const shop = verticals.filter((v) => v.brand_name);

  return (
    <div className="container-wide py-8 md:py-12">
      <nav aria-label="Breadcrumb" className="flex items-center gap-1 text-sm text-muted-foreground">
        <Link to={platformHomePath()} className="hover:text-primary">{PARENT_BRAND.name}</Link>
        <ChevronRight className="h-4 w-4" />
        <span className="text-foreground">All products</span>
      </nav>
      <h1 className="mt-4 text-3xl font-semibold md:text-4xl">All products</h1>
      <p className="mt-2 max-w-2xl text-muted-foreground">
        Pick a category to see its products, filter by specification and compare suppliers.
      </p>

      {(isLoading || tLoading) ? (
        <div className="mt-10 space-y-4">{Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-40" />)}</div>
      ) : (
        <div className="mt-10 space-y-12">
          {own.map((v) => {
            const roots = tree.filter((n) => n.vertical_code === v.code && n.depth === 0)
                              .sort((a, b) => a.sort_order - b.sort_order);
            if (!roots.length) return null;
            return (
              <section key={v.code} id={v.code} aria-labelledby={`h-${v.code}`} className="scroll-mt-24">
                <div className="flex items-baseline justify-between gap-4 border-b pb-2">
                  <h2 id={`h-${v.code}`} className="text-xl font-semibold">
                    <Link to={`/platform/${v.code}`} className="hover:text-primary">{v.name}</Link>
                  </h2>
                  <span className="text-sm text-muted-foreground">
                    {roots.reduce((s, r) => s + r.product_count, 0).toLocaleString('en-IN')} products
                  </span>
                </div>
                <div className="mt-4 grid gap-x-8 gap-y-6 sm:grid-cols-2 lg:grid-cols-3">
                  {roots.map((r) => {
                    const href = shopLinkFor(r);
                    const subs = (kids.get(r.id) ?? []).sort((a, b) => a.sort_order - b.sort_order);
                    return (
                      <div key={r.id}>
                        <h3 className="font-medium">
                          {href ? <SmartLink to={href} className="hover:text-primary">{r.name}</SmartLink>
                                : <span className="text-muted-foreground">{r.name}</span>}
                        </h3>
                        {subs.length > 0 && (
                          <ul className="mt-1.5 space-y-1 text-sm">
                            {subs.map((s) => {
                              const sh = shopLinkFor(s);
                              return (
                                <li key={s.id}>
                                  {sh ? <SmartLink to={sh} className="text-muted-foreground hover:text-primary">{s.name}</SmartLink>
                                      : <span className="text-muted-foreground/60">{s.name}</span>}
                                </li>
                              );
                            })}
                          </ul>
                        )}
                      </div>
                    );
                  })}
                </div>
              </section>
            );
          })}

          {shop.length > 0 && (
            <section aria-labelledby="h-shop" className="rounded-lg border bg-card p-6">
              <h2 id="h-shop" className="text-xl font-semibold">Electrical, automation and cables</h2>
              <p className="mt-1 text-sm text-muted-foreground">
                {shop.map((v) => v.name).join(', ')} are sold through {VERTICAL_BRAND.name}, our electrical marketplace.
              </p>
              <SmartLink to={shopUrl('/products')} className="mt-3 inline-block text-sm font-semibold text-primary hover:underline">
                Shop on {VERTICAL_BRAND.name}
              </SmartLink>
            </section>
          )}
        </div>
      )}
    </div>
  );
};

export default PlatformProductsPage;
