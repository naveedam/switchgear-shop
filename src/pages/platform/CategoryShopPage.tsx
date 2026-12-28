import React, { useMemo, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { ChevronRight, Filter, Package, Search, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Checkbox } from '@/components/ui/checkbox';
import { Skeleton } from '@/components/ui/skeleton';
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { usePageMeta } from '@/hooks/usePageMeta';
import { db } from '@/hooks/useWorkspace';
import { productPath } from '@/lib/slug';
import { PARENT_BRAND, platformHomePath } from '@/config/brand';
import { cn } from '@/lib/utils';

interface Facet { code: string; label: string; unit: string | null; type: string; min: number | null; max: number | null; options: { value: string; count: number }[] }
interface Info { id: string; name: string; vertical: { code: string; name: string; status: string }; path: { id: string; name: string }[]; children: { id: string; name: string; products: number }[] }
interface Row { id: string; name: string; brand: string | null; model_number: string | null; image: string | null; best_price: number; offers: number; fastest_dispatch_days: number | null; in_stock: boolean; total: number }

const PAGE = 24;
const inr = (n: number) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(Number(n));

// Filters live in the URL (?f.thickness_mm=12,18&f._brand=Century) so results can be shared.
const readFilters = (sp: URLSearchParams) => {
  const out: Record<string, string[]> = {};
  sp.forEach((v, k) => { if (k.startsWith('f.') && v) out[k.slice(2)] = v.split('|'); });
  return out;
};

const CategoryShopPage: React.FC = () => {
  const { categoryId = '' } = useParams();
  const [sp, setSp] = useSearchParams();
  const [mobileFilters, setMobileFilters] = useState(false);
  const [q, setQ] = useState(sp.get('q') ?? '');
  const filters = useMemo(() => readFilters(sp), [sp]);
  const sort = sp.get('sort') ?? 'relevance';

  const info = useQuery({
    queryKey: ['cat-info', categoryId],
    queryFn: async (): Promise<Info | null> => {
      const { data, error } = await db.rpc('category_info', { p_category: categoryId });
      if (error) throw error;
      return data;
    },
  });
  const facets = useQuery({
    queryKey: ['cat-facets', categoryId],
    queryFn: async (): Promise<{ products: number; brands: { value: string; count: number }[]; facets: Facet[] }> => {
      const { data, error } = await db.rpc('category_facets', { p_category: categoryId });
      if (error) throw error;
      return data ?? { products: 0, brands: [], facets: [] };
    },
  });
  const products = useInfiniteQuery({
    queryKey: ['cat-products', categoryId, filters, sort, sp.get('q') ?? ''],
    initialPageParam: 0,
    queryFn: async ({ pageParam }): Promise<Row[]> => {
      const { data, error } = await db.rpc('category_products', {
        p_category: categoryId, p_filters: filters, p_search: sp.get('q') || null, p_sort: sort, p_limit: PAGE, p_offset: pageParam,
      });
      if (error) throw error;
      return data ?? [];
    },
    getNextPageParam: (last, all) => (last.length === PAGE ? all.length * PAGE : undefined),
  });

  usePageMeta({ title: info.data ? `${info.data.name} — ${PARENT_BRAND.name}` : PARENT_BRAND.name, noindex: PARENT_BRAND.isPlaceholder });

  const rows = products.data?.pages.flat() ?? [];
  const total = rows[0]?.total ?? 0;
  const activeCount = Object.values(filters).reduce((n, v) => n + v.length, 0);

  const toggle = (code: string, value: string) => {
    const next = new URLSearchParams(sp);
    const cur = filters[code] ?? [];
    const vals = cur.includes(value) ? cur.filter((v) => v !== value) : [...cur, value];
    if (vals.length) next.set(`f.${code}`, vals.join('|')); else next.delete(`f.${code}`);
    setSp(next, { replace: true });
  };
  const clearAll = () => {
    const next = new URLSearchParams();
    if (sp.get('q')) next.set('q', sp.get('q')!);
    setSp(next, { replace: true });
  };
  const setSort = (v: string) => { const n = new URLSearchParams(sp); n.set('sort', v); setSp(n, { replace: true }); };
  const runSearch = (e: React.FormEvent) => { e.preventDefault(); const n = new URLSearchParams(sp); if (q.trim()) n.set('q', q.trim()); else n.delete('q'); setSp(n, { replace: true }); };

  const FilterPanel = (
    <div className="space-y-6">
      {(facets.data?.brands.length ?? 0) > 1 && (
        <fieldset>
          <legend className="text-sm font-semibold">Brand</legend>
          <ul className="mt-2 space-y-1.5">
            {facets.data!.brands.slice(0, 12).map((o) => (
              <li key={o.value}>
                <label className="flex cursor-pointer items-center gap-2 text-sm">
                  <Checkbox checked={(filters._brand ?? []).includes(o.value)} onCheckedChange={() => toggle('_brand', o.value)} />
                  <span className="flex-1">{o.value}</span><span className="text-xs text-muted-foreground">{o.count}</span>
                </label>
              </li>
            ))}
          </ul>
        </fieldset>
      )}
      {facets.data?.facets.map((f) => (
        <fieldset key={f.code}>
          <legend className="text-sm font-semibold">{f.label}{f.unit ? ` (${f.unit})` : ''}</legend>
          <ul className="mt-2 space-y-1.5">
            {f.options.slice(0, 12).map((o) => (
              <li key={o.value}>
                <label className="flex cursor-pointer items-center gap-2 text-sm">
                  <Checkbox checked={(filters[f.code] ?? []).includes(o.value)} onCheckedChange={() => toggle(f.code, o.value)} />
                  <span className="flex-1">{o.value}{f.unit && f.type === 'number' ? ` ${f.unit}` : ''}</span>
                  <span className="text-xs text-muted-foreground">{o.count}</span>
                </label>
              </li>
            ))}
          </ul>
        </fieldset>
      ))}
      {facets.data && facets.data.facets.length === 0 && facets.data.brands.length <= 1 && (
        <p className="text-sm text-muted-foreground">No filters for this category yet.</p>
      )}
    </div>
  );

  if (info.isSuccess && !info.data) {
    return <div className="container-wide py-16"><h1 className="text-2xl font-semibold">Category not found</h1>
      <Link to={platformHomePath()} className="mt-3 inline-block text-primary underline">All trades</Link></div>;
  }

  return (
    <div className="container-wide py-6 md:py-8">
      <nav aria-label="Breadcrumb" className="flex flex-wrap items-center gap-1 text-sm text-muted-foreground">
        <Link to={platformHomePath()} className="hover:text-primary">{PARENT_BRAND.name}</Link>
        {info.data && <><ChevronRight className="h-4 w-4" /><Link to={`/platform/${info.data.vertical.code}`} className="hover:text-primary">{info.data.vertical.name}</Link></>}
        {info.data?.path.map((p) => <React.Fragment key={p.id}><ChevronRight className="h-4 w-4" /><Link to={`/platform/c/${p.id}`} className="hover:text-primary">{p.name}</Link></React.Fragment>)}
      </nav>

      <header className="mt-3 flex flex-col gap-3 md:flex-row md:items-end md:justify-between">
        <div>
          <h1 className="text-2xl font-semibold md:text-3xl">{info.data?.name ?? <Skeleton className="h-9 w-64" />}</h1>
          <p className="text-sm text-muted-foreground">{facets.data ? `${facets.data.products.toLocaleString('en-IN')} products` : ' '}
            {info.data?.vertical.status === 'coming_soon' && ' · suppliers are being onboarded; you can already send a requirement'}</p>
        </div>
        <form onSubmit={runSearch} className="relative w-full md:w-80">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input className="pl-9" value={q} onChange={(e) => setQ(e.target.value)} placeholder={`Search in ${info.data?.name ?? 'category'}`} aria-label="Search in this category" />
        </form>
      </header>

      {(info.data?.children.length ?? 0) > 0 && (
        <ul className="mt-4 flex flex-wrap gap-2">
          {info.data!.children.map((c) => (
            <li key={c.id}><Link to={`/platform/c/${c.id}`} className="inline-flex items-center gap-1 rounded-full border px-3 py-1 text-sm hover:border-primary hover:text-primary">
              {c.name}<span className="text-xs text-muted-foreground">{c.products}</span></Link></li>
          ))}
        </ul>
      )}

      <div className="mt-6 grid gap-8 lg:grid-cols-[240px_1fr]">
        <aside className="hidden lg:block" aria-label="Filters">{FilterPanel}</aside>

        <section aria-live="polite">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <Button variant="outline" size="sm" className="lg:hidden" onClick={() => setMobileFilters(true)}>
                <Filter className="mr-1 h-4 w-4" />Filters{activeCount ? ` (${activeCount})` : ''}
              </Button>
              {Object.entries(filters).flatMap(([k, vals]) => vals.map((v) => (
                <Badge key={`${k}-${v}`} variant="secondary" className="gap-1">
                  {v}<button type="button" onClick={() => toggle(k, v)} aria-label={`Remove filter ${v}`}><X className="h-3 w-3" /></button>
                </Badge>
              )))}
              {activeCount > 0 && <button type="button" className="text-xs text-primary underline" onClick={clearAll}>Clear all</button>}
            </div>
            <div className="flex items-center gap-2 text-sm">
              <span className="text-muted-foreground">{products.isLoading ? '' : `${total.toLocaleString('en-IN')} results`}</span>
              <Select value={sort} onValueChange={setSort}>
                <SelectTrigger className="h-8 w-40" aria-label="Sort"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="relevance">In stock first</SelectItem>
                  <SelectItem value="price_asc">Price: low to high</SelectItem>
                  <SelectItem value="price_desc">Price: high to low</SelectItem>
                  <SelectItem value="newest">Newest</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>

          {products.isLoading ? (
            <div className="grid grid-cols-2 gap-4 md:grid-cols-3 xl:grid-cols-4">{Array.from({ length: 8 }).map((_, i) => <Skeleton key={i} className="h-64" />)}</div>
          ) : rows.length === 0 ? (
            <div className="rounded-lg border py-16 text-center">
              <Package className="mx-auto h-8 w-8 text-muted-foreground" />
              <p className="mt-3 font-medium">No products match</p>
              <p className="text-sm text-muted-foreground">Try removing a filter, or send us your requirement and we’ll get quotes.</p>
              <div className="mt-4 flex justify-center gap-2">
                {activeCount > 0 && <Button variant="outline" onClick={clearAll}>Clear filters</Button>}
                <Button asChild><Link to="/buyer/projects">Send a requirement</Link></Button>
              </div>
            </div>
          ) : (
            <>
              <ul className="grid grid-cols-2 gap-4 md:grid-cols-3 xl:grid-cols-4">
                {rows.map((p) => (
                  <li key={p.id}>
                    <Link to={productPath(p)} className="group flex h-full flex-col rounded-lg border bg-card p-3 transition-colors hover:border-primary">
                      <div className="flex aspect-square items-center justify-center overflow-hidden rounded-md bg-muted/40">
                        {p.image ? <img src={p.image} alt="" loading="lazy" className="h-full w-full object-contain" /> : <Package className="h-10 w-10 text-muted-foreground/50" />}
                      </div>
                      <p className="mt-3 text-xs text-muted-foreground">{[p.brand, p.model_number].filter(Boolean).join(' · ') || ' '}</p>
                      <p className="line-clamp-2 text-sm font-medium group-hover:text-primary">{p.name}</p>
                      <div className="mt-auto pt-2">
                        <p className="font-semibold tabular-nums">{Number(p.offers) > 1 ? 'from ' : ''}{inr(p.best_price)}<span className="text-xs font-normal text-muted-foreground"> + GST</span></p>
                        <p className={cn('text-xs', p.in_stock ? 'text-verified' : 'text-muted-foreground')}>
                          {p.in_stock ? 'In stock' : 'On order'}
                          {Number(p.offers) > 1 ? ` · ${p.offers} suppliers` : ''}
                          {p.fastest_dispatch_days != null ? ` · dispatch ${p.fastest_dispatch_days === 0 ? 'today' : `in ${p.fastest_dispatch_days} d`}` : ''}
                        </p>
                      </div>
                    </Link>
                  </li>
                ))}
              </ul>
              {products.hasNextPage && (
                <div className="mt-6 text-center">
                  <Button variant="outline" onClick={() => products.fetchNextPage()} disabled={products.isFetchingNextPage}>
                    {products.isFetchingNextPage ? 'Loading…' : 'Show more'}
                  </Button>
                </div>
              )}
            </>
          )}
        </section>
      </div>

      <Sheet open={mobileFilters} onOpenChange={setMobileFilters}>
        <SheetContent side="left" className="w-80 overflow-y-auto">
          <SheetHeader><SheetTitle>Filters</SheetTitle></SheetHeader>
          <div className="mt-4">{FilterPanel}</div>
          <Button className="mt-6 w-full" onClick={() => setMobileFilters(false)}>Show {total.toLocaleString('en-IN')} results</Button>
        </SheetContent>
      </Sheet>
    </div>
  );
};

export default CategoryShopPage;
