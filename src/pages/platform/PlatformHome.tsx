import SmartLink from '@/components/brand/SmartLink';
import React, { useMemo } from 'react';
import { Link } from 'react-router-dom';
import { usePageMeta } from '@/hooks/usePageMeta';
import { ArrowUpRight, ShoppingCart, ClipboardList, Building2, Store } from 'lucide-react';
import { DESTINATIONS, INTENTS, PARENT_BRAND, VERTICAL_BRAND, productsHomePath, shopUrl } from '@/config/brand';
import { useCategoryTree, useVerticals, shopLinkFor, type CategoryNode, type Vertical } from '@/hooks/useCatalogTaxonomy';
import { cn } from '@/lib/utils';

const INTENT_ICON: Record<string, React.ReactNode> = {
  shop: <ShoppingCart className="h-5 w-5" />,
  procure: <ClipboardList className="h-5 w-5" />,
  facilities: <Building2 className="h-5 w-5" />,
  sell: <Store className="h-5 w-5" />,
};

const StatusDot: React.FC<{ live: boolean }> = ({ live }) => (
  <span className={cn('inline-flex items-center gap-1.5 text-xs font-medium',
    live ? 'text-verified' : 'text-muted-foreground')}>
    <span className={cn('h-2 w-2 rounded-full', live ? 'bg-verified' : 'bg-muted-foreground/40')} />
    {live ? 'Live' : 'Opening soon'}
  </span>
);

const PlatformHome: React.FC = () => {
  usePageMeta({ title: `${PARENT_BRAND.name} — procurement for the whole building lifecycle`, description: PARENT_BRAND.tagline, noindex: PARENT_BRAND.isPlaceholder });
  const { data: verticals = [], isLoading: vLoading } = useVerticals();
  const { data: tree = [] } = useCategoryTree();

  const byVertical = useMemo(() => {
    const map = new Map<string, { v: Vertical; top: CategoryNode[]; products: number }>();
    verticals.forEach((v) => map.set(v.code, { v, top: [], products: 0 }));
    tree.forEach((n) => {
      const e = map.get(n.vertical_code);
      if (!e) return;
      e.products += n.product_count;
      if (n.depth === 0) e.top.push(n);
    });
    return map;
  }, [verticals, tree]);

  const totalLive = verticals.filter((v) => v.status === 'live').length;
  const totalProducts = Array.from(byVertical.values()).reduce((s, e) => s + e.products, 0);

  return (
    <>

      {/* Hero: what people come to do */}
      <section className="bg-primary text-primary-foreground">
        <div className="container-wide py-12 md:py-16">
          <p className="text-sm text-primary-foreground/70">{PARENT_BRAND.name}</p>
          <h1 className="mt-2 max-w-3xl text-3xl font-semibold leading-tight md:text-5xl">
            Everything a building needs, bought the way builders buy.
          </h1>
          <p className="mt-4 max-w-2xl text-base text-primary-foreground/80 md:text-lg">
            Electrical, finishes, interiors, facilities and home upgrades from verified suppliers in Bengaluru,
            with BOQs, RFQs and purchase orders built in.
          </p>

          <nav aria-label="What would you like to do?" className="mt-8 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {INTENTS.map((i) => (
              <SmartLink
                key={i.key}
                to={i.key === 'shop' ? productsHomePath() : i.to}
                className="group flex items-start gap-3 rounded-lg bg-primary-foreground/10 p-4 transition-colors hover:bg-primary-foreground/15 focus-visible:bg-primary-foreground/15"
              >
                <span className="mt-0.5 text-signal">{INTENT_ICON[i.key]}</span>
                <span className="min-w-0">
                  <span className="flex items-center gap-1 font-semibold">
                    {i.label}
                    <ArrowUpRight className="h-4 w-4 opacity-0 transition-opacity group-hover:opacity-100" />
                  </span>
                  <span className="block text-sm text-primary-foreground/70">{i.hint}</span>
                </span>
              </SmartLink>
            ))}
          </nav>
        </div>
      </section>

      {/* Five destinations */}
      <section className="container-wide py-12 md:py-16">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h2 className="text-2xl font-semibold md:text-3xl">Where do you want to start?</h2>
            <p className="mt-1 text-muted-foreground">
              {vLoading ? 'Loading…' : `${totalLive} of ${verticals.length} categories of trade open today · ${totalProducts.toLocaleString('en-IN')} products listed`}
            </p>
          </div>
        </div>

        <div className="mt-8 grid gap-5 md:grid-cols-2 xl:grid-cols-3">
          {DESTINATIONS.map((d, idx) => {
            const entries = d.verticals.map((c) => byVertical.get(c)).filter(Boolean) as
              { v: Vertical; top: CategoryNode[]; products: number }[];
            const live = entries.some((e) => e.v.status === 'live');
            const products = entries.reduce((s, e) => s + e.products, 0);
            const topCats = entries.flatMap((e) => e.top).slice(0, 6);
            const firstLive = entries.find((e) => e.v.status === 'live') ?? entries[0];
            return (
              <article
                key={d.key}
                className={cn('flex flex-col rounded-xl border bg-card p-6',
                  idx === 0 && 'md:col-span-2 xl:col-span-1 border-primary/30 shadow-sm')}
              >
                <div className="flex items-center justify-between gap-2">
                  <StatusDot live={live} />
                  {products > 0 && (
                    <span className="text-xs text-muted-foreground">{products.toLocaleString('en-IN')} products</span>
                  )}
                </div>
                <h3 className="mt-3 text-xl font-semibold">{d.title}</h3>
                <p className="mt-1 text-sm text-muted-foreground">{d.blurb}</p>

                {topCats.length > 0 && (
                  <ul className="mt-4 flex flex-wrap gap-2">
                    {topCats.map((c) => {
                      const href = shopLinkFor(c);
                      const cls = 'rounded-full border px-3 py-1 text-xs';
                      return (
                        <li key={c.id}>
                          {href ? (
                            <SmartLink to={href} className={cn(cls, 'hover:border-primary hover:text-primary')}>{c.name}</SmartLink>
                          ) : (
                            <span className={cn(cls, 'text-muted-foreground')}>{c.name}</span>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                )}

                <p className="mt-4 text-xs text-muted-foreground">{d.audience}</p>
                <div className="mt-auto pt-5">
                  {firstLive && (
                    <Link
                      to={`/platform/${firstLive.v.code}`}
                      className="inline-flex items-center gap-1 text-sm font-semibold text-primary hover:underline"
                    >
                      {live ? `Browse ${d.title.split(' &')[0].toLowerCase()}` : 'See what’s coming'}
                      <ArrowUpRight className="h-4 w-4" />
                    </Link>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      </section>

      <section className="border-t bg-secondary/40">
        <div className="container-wide flex flex-col gap-3 py-8 md:flex-row md:items-center md:justify-between">
          <p className="text-sm">
            <span className="font-semibold">{VERTICAL_BRAND.name}</span> is our electrical and industrial store,
            open now at {VERTICAL_BRAND.domain}.
          </p>
          <SmartLink to={shopUrl('/')} className="text-sm font-semibold text-primary hover:underline">Go to {VERTICAL_BRAND.name}</SmartLink>
        </div>
      </section>
    </>
  );
};

export default PlatformHome;
