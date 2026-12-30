import SmartLink from '@/components/brand/SmartLink';
import React, { useMemo } from 'react';
import { Link, useParams } from 'react-router-dom';
import { usePageMeta } from '@/hooks/usePageMeta';
import { ChevronRight } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { PARENT_BRAND, platformHomePath, productsHomePath, shopUrl } from '@/config/brand';
import { useCategoryTree, useVerticals, shopLinkFor, type CategoryNode } from '@/hooks/useCatalogTaxonomy';

const FULFILMENT_LABEL: Record<string, string> = {
  parcel: 'Parcel',
  pallet_bulk: 'Pallet / bulk',
  fragile_special: 'Special transport',
  delivery_install: 'Delivery + installation',
  sheet_bulk: 'Sheet transport',
  cable_drum: 'Drum / cut length',
};

const INTRO: Record<string, string> = {
  facilities:
    'Recurring buying for every building you manage: approved suppliers per site, budgets and approvals, and one consolidated bill.',
};

const VerticalPage: React.FC<{ code?: string }> = ({ code: fixedCode }) => {
  const params = useParams();
  const code = fixedCode ?? params.verticalCode ?? '';
  const { data: verticals = [], isLoading } = useVerticals();
  const { data: tree = [], isLoading: tLoading } = useCategoryTree(code);
  const vertical = verticals.find((v) => v.code === code);
  const live = vertical?.status === 'live';
  usePageMeta({ title: vertical ? `${vertical.name} — ${PARENT_BRAND.name}` : PARENT_BRAND.name, noindex: !live || PARENT_BRAND.isPlaceholder });

  const { roots, children } = useMemo(() => {
    const kids = new Map<string, CategoryNode[]>();
    tree.forEach((n) => {
      if (n.parent_id) kids.set(n.parent_id, [...(kids.get(n.parent_id) ?? []), n]);
    });
    const r = tree.filter((n) => n.depth === 0).sort((a, b) => b.product_count - a.product_count || a.sort_order - b.sort_order);
    return { roots: r, children: kids };
  }, [tree]);

  if (!isLoading && !vertical) {
    return (
      <div className="container-wide py-16">
        <h1 className="text-2xl font-semibold">We couldn’t find that category of trade</h1>
        <Link to={platformHomePath()} className="mt-4 inline-block text-primary hover:underline">See all categories</Link>
      </div>
    );
  }

  return (
    <>

      <div className="container-wide py-8 md:py-12">
        <nav aria-label="Breadcrumb" className="flex items-center gap-1 text-sm text-muted-foreground">
          <Link to={platformHomePath()} className="hover:text-primary">{PARENT_BRAND.name}</Link>
          <ChevronRight className="h-4 w-4" />
          <span className="text-foreground">{vertical?.name ?? '…'}</span>
        </nav>

        <header className="mt-4 flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
          <div className="max-w-2xl">
            <h1 className="text-3xl font-semibold md:text-4xl">{vertical?.name ?? <Skeleton className="h-10 w-72" />}</h1>
            <p className="mt-2 text-muted-foreground">{INTRO[code] ?? vertical?.description}</p>
            {vertical && !live && (
              <p className="mt-3 text-sm">
                We’re onboarding suppliers for this category now. You can already send us a requirement and we’ll
                source quotes for you.
              </p>
            )}
          </div>
          <div className="flex flex-wrap gap-2">
            {live ? (
              <>
                <Button asChild><SmartLink to={vertical?.brand_name ? shopUrl('/products') : `${productsHomePath()}#${code}`}>Shop products</SmartLink></Button>
                <Button asChild variant="outline"><Link to="/buyer/projects">Upload a BOQ</Link></Button>
              </>
            ) : (
              <>
                <Button asChild><Link to="/buyer/projects">Send a requirement</Link></Button>
                <Button asChild variant="outline"><Link to="/register?role=seller">Supply this category</Link></Button>
              </>
            )}
          </div>
        </header>

        <section className="mt-10">
          <h2 className="sr-only">Categories</h2>
          {tLoading ? (
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {Array.from({ length: 6 }).map((_, i) => <Skeleton key={i} className="h-28" />)}
            </div>
          ) : (
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {roots.map((n) => {
                const href = shopLinkFor(n);
                const subs = (children.get(n.id) ?? []).sort((a, b) => b.product_count - a.product_count);
                return (
                  <div key={n.id} className="rounded-lg border bg-card p-5">
                    <div className="flex items-start justify-between gap-2">
                      <h3 className="font-semibold">
                        {href ? <SmartLink to={href} className="hover:text-primary">{n.name}</SmartLink> : n.name}
                      </h3>
                      {n.product_count > 0 && (
                        <span className="shrink-0 text-xs text-muted-foreground">{n.product_count.toLocaleString('en-IN')}</span>
                      )}
                    </div>
                    <p className="mt-1 text-xs text-muted-foreground">{FULFILMENT_LABEL[n.fulfilment_profile] ?? ''}</p>
                    {subs.length > 0 && (
                      <ul className="mt-3 space-y-1 text-sm">
                        {subs.slice(0, 6).map((s) => {
                          const sh = shopLinkFor(s);
                          return (
                            <li key={s.id}>
                              {sh ? <SmartLink to={sh} className="hover:text-primary">{s.name}</SmartLink>
                                  : <span className="text-muted-foreground">{s.name}</span>}
                            </li>
                          );
                        })}
                        {subs.length > 6 && (
                          <li className="text-xs text-muted-foreground">and {subs.length - 6} more</li>
                        )}
                      </ul>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>
    </>
  );
};

export default VerticalPage;
