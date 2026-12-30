/* eslint-disable @typescript-eslint/no-explicit-any -- tables not in generated types yet */
import React, { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Search, PackagePlus, FileSpreadsheet } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useToast } from '@/hooks/use-toast';
import { useAuth } from '@/contexts/AuthContext';
import { db } from '@/hooks/useWorkspace';

interface Offer { id: string; product_id: string; price: number; stock_quantity: number | null; min_order_quantity: number; lead_time_days: number | null; dispatch_city: string | null; status: string; source: string; products: { name: string; sku: string | null; model_number: string | null } | null }
interface Sub { id: string; name: string; status: string; review_note: string | null; price: number; created_at: string; product_id: string | null }
interface Prod { id: string; name: string; sku: string | null; model_number: string | null; price: number }
type OfferForm = { product: Prod; price: string; stock: string; moq: string; lead: string; city: string; status: string };

const inr = (n: number) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 }).format(n);
const SUB_BADGE: Record<string, 'default' | 'secondary' | 'destructive' | 'outline'> = { pending: 'secondary', approved: 'default', rejected: 'destructive', withdrawn: 'outline' };

const SellerOffers: React.FC = () => {
  const { user } = useAuth();
  const { toast } = useToast();
  const qc = useQueryClient();
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') ?? 'offers';
  const [q, setQ] = useState('');
  const [form, setForm] = useState<OfferForm | null>(null);

  const offers = useQuery({
    enabled: !!user,
    queryKey: ['my-offers', user?.id],
    queryFn: async (): Promise<Offer[]> => {
      const { data, error } = await db.from('supplier_offers')
        .select('id, product_id, price, stock_quantity, min_order_quantity, lead_time_days, dispatch_city, status, source, products(name, sku, model_number)')
        .eq('supplier_id', user!.id).eq('source', 'supplier').order('updated_at', { ascending: false });
      if (error) throw error;
      return data ?? [];
    },
  });

  const subs = useQuery({
    enabled: !!user,
    queryKey: ['my-submissions', user?.id],
    queryFn: async (): Promise<Sub[]> => {
      const { data, error } = await db.from('product_submissions').select('id, name, status, review_note, price, created_at, product_id')
        .eq('supplier_id', user!.id).order('created_at', { ascending: false });
      if (error) throw error;
      return data ?? [];
    },
  });

  const search = useQuery({
    enabled: q.trim().length >= 2,
    queryKey: ['catalogue-search', q.trim()],
    queryFn: async (): Promise<Prod[]> => {
      const term = q.trim().replace(/[%,()]/g, ' ');
      const { data, error } = await db.from('products').select('id, name, sku, model_number, price')
        .eq('status', 'active').or(`name.ilike.%${term}%,sku.ilike.%${term}%,model_number.ilike.%${term}%`).limit(20);
      if (error) throw error;
      return data ?? [];
    },
  });

  const open = (p: Prod, o?: Offer) => setForm({
    product: p, price: o ? String(o.price) : '', stock: o?.stock_quantity?.toString() ?? '', moq: String(o?.min_order_quantity ?? 1),
    lead: o?.lead_time_days?.toString() ?? '', city: o?.dispatch_city ?? 'Bengaluru', status: o?.status ?? 'active',
  });

  const save = async () => {
    if (!form) return;
    const num = (s: string) => (s.trim() === '' ? null : Number(s));
    const { error } = await db.rpc('upsert_my_offer', {
      p_product: form.product.id, p_price: num(form.price), p_stock: num(form.stock), p_moq: num(form.moq) ?? 1,
      p_lead_days: num(form.lead), p_city: form.city, p_status: form.status,
    });
    if (error) return toast({ title: 'Not saved', description: error.message, variant: 'destructive' });
    toast({ title: 'Offer saved', description: form.product.name });
    setForm(null); setQ('');
    qc.invalidateQueries({ queryKey: ['my-offers'] });
  };

  const withdraw = async (s: Sub) => {
    const { error } = await db.rpc('withdraw_submission', { p_id: s.id });
    if (error) return toast({ title: 'Not withdrawn', description: error.message, variant: 'destructive' });
    qc.invalidateQueries({ queryKey: ['my-submissions'] });
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">Catalogue & prices</h1>
          <p className="text-muted-foreground">Sell products already in the catalogue at your price, or list new ones.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button asChild variant="outline"><Link to="/seller/products/bulk-upload"><FileSpreadsheet className="mr-1 h-4 w-4" />Bulk upload</Link></Button>
        <Button asChild><Link to="/seller/products/new-item"><PackagePlus className="mr-1 h-4 w-4" />List a new product</Link></Button>
        </div>
      </div>

      <Tabs value={tab} onValueChange={(v) => setParams({ tab: v })}>
        <TabsList>
          <TabsTrigger value="offers">My offers</TabsTrigger>
          <TabsTrigger value="submissions">New product requests {subs.data?.some((s) => s.status === 'pending') ? `(${subs.data.filter((s) => s.status === 'pending').length})` : ''}</TabsTrigger>
        </TabsList>

        <TabsContent value="offers" className="mt-4 space-y-6">
          <Card>
            <CardHeader>
              <CardTitle className="text-lg">Sell an existing product</CardTitle>
              <CardDescription>Search the catalogue by name, SKU or model number and add your price.</CardDescription>
            </CardHeader>
            <CardContent>
              <div className="relative max-w-xl">
                <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                <Input className="pl-9" value={q} onChange={(e) => setQ(e.target.value)} placeholder="e.g. NSX 250, LC1D32, BWP 18mm" aria-label="Search catalogue" />
              </div>
              {q.trim().length >= 2 && (
                <ul className="mt-3 max-w-xl divide-y rounded-md border">
                  {search.isLoading && <li className="px-3 py-2 text-sm text-muted-foreground">Searching…</li>}
                  {search.data?.length === 0 && (
                    <li className="px-3 py-2 text-sm text-muted-foreground">
                      Not in the catalogue. <Link to="/seller/products/new-item" className="text-primary underline">List it as a new product</Link>.
                    </li>
                  )}
                  {search.data?.map((p) => (
                    <li key={p.id} className="flex items-center justify-between gap-3 px-3 py-2">
                      <span className="min-w-0">
                        <span className="block truncate text-sm font-medium">{p.name}</span>
                        <span className="text-xs text-muted-foreground">{p.model_number || p.sku || ''} · list price {inr(Number(p.price))}</span>
                      </span>
                      <Button size="sm" variant="outline" onClick={() => open(p, offers.data?.find((o) => o.product_id === p.id))}>
                        <Plus className="mr-1 h-4 w-4" />Add my price
                      </Button>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader><CardTitle className="text-lg">My offers on other listings</CardTitle>
              <CardDescription>Products you list yourself stay under My Products.</CardDescription></CardHeader>
            <CardContent className="overflow-x-auto">
              {offers.data?.length === 0 ? <p className="text-sm text-muted-foreground">No offers yet. Search above to add one.</p> : (
                <Table>
                  <TableHeader><TableRow>
                    <TableHead>Product</TableHead><TableHead className="text-right">Price</TableHead>
                    <TableHead className="text-right">Stock</TableHead><TableHead className="hidden md:table-cell">MOQ · dispatch</TableHead>
                    <TableHead>Status</TableHead><TableHead className="w-20" />
                  </TableRow></TableHeader>
                  <TableBody>
                    {offers.data?.map((o) => (
                      <TableRow key={o.id}>
                        <TableCell className="max-w-xs"><span className="line-clamp-2 text-sm font-medium">{o.products?.name}</span></TableCell>
                        <TableCell className="text-right tabular-nums">{inr(Number(o.price))}</TableCell>
                        <TableCell className="text-right tabular-nums">{o.stock_quantity ?? '—'}</TableCell>
                        <TableCell className="hidden text-sm text-muted-foreground md:table-cell">
                          {o.min_order_quantity} min{o.lead_time_days != null ? ` · ${o.lead_time_days} days` : ''}{o.dispatch_city ? ` · ${o.dispatch_city}` : ''}
                        </TableCell>
                        <TableCell><Badge variant={o.status === 'active' ? 'default' : 'secondary'}>{o.status === 'active' ? 'Live' : 'Paused'}</Badge></TableCell>
                        <TableCell>
                          <Button size="sm" variant="ghost" onClick={() => open({ id: o.product_id, name: o.products?.name ?? '', sku: o.products?.sku ?? null, model_number: o.products?.model_number ?? null, price: o.price }, o)}>Edit</Button>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="submissions" className="mt-4">
          <Card>
            <CardContent className="overflow-x-auto pt-6">
              {subs.data?.length === 0 ? <p className="text-sm text-muted-foreground">No requests yet.</p> : (
                <Table>
                  <TableHeader><TableRow><TableHead>Product</TableHead><TableHead className="text-right">Price</TableHead><TableHead>Status</TableHead><TableHead /></TableRow></TableHeader>
                  <TableBody>
                    {subs.data?.map((s) => (
                      <TableRow key={s.id}>
                        <TableCell>
                          <div className="text-sm font-medium">{s.name}</div>
                          <div className="text-xs text-muted-foreground">Sent {new Date(s.created_at).toLocaleDateString('en-IN')}</div>
                          {s.review_note && <div className="mt-1 text-xs">Reviewer: {s.review_note}</div>}
                        </TableCell>
                        <TableCell className="text-right tabular-nums">{inr(Number(s.price))}</TableCell>
                        <TableCell><Badge variant={SUB_BADGE[s.status] ?? 'outline'} className="capitalize">{s.status === 'pending' ? 'In review' : s.status}</Badge></TableCell>
                        <TableCell className="text-right">
                          {s.status === 'pending' && <Button size="sm" variant="ghost" onClick={() => withdraw(s)}>Withdraw</Button>}
                          {s.status === 'approved' && s.product_id && <Button size="sm" variant="ghost" asChild><Link to="/seller/products">View</Link></Button>}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>

      <Dialog open={!!form} onOpenChange={(o) => !o && setForm(null)}>
        <DialogContent>
          <DialogHeader><DialogTitle className="line-clamp-2">{form?.product.name}</DialogTitle></DialogHeader>
          {form && (
            <div className="grid gap-4 sm:grid-cols-2">
              <div><Label htmlFor="of-price">Your price before GST (₹)</Label>
                <Input id="of-price" autoFocus inputMode="decimal" value={form.price} onChange={(e) => setForm({ ...form, price: e.target.value.replace(/[^\d.]/g, '') })} /></div>
              <div><Label htmlFor="of-stock">Stock</Label>
                <Input id="of-stock" inputMode="numeric" value={form.stock} onChange={(e) => setForm({ ...form, stock: e.target.value.replace(/\D/g, '') })} /></div>
              <div><Label htmlFor="of-moq">Minimum order</Label>
                <Input id="of-moq" inputMode="numeric" value={form.moq} onChange={(e) => setForm({ ...form, moq: e.target.value.replace(/\D/g, '') })} /></div>
              <div><Label htmlFor="of-lead">Dispatch in (days)</Label>
                <Input id="of-lead" inputMode="numeric" value={form.lead} onChange={(e) => setForm({ ...form, lead: e.target.value.replace(/\D/g, '') })} /></div>
              <div className="sm:col-span-2"><Label htmlFor="of-city">Dispatch from</Label>
                <Input id="of-city" value={form.city} onChange={(e) => setForm({ ...form, city: e.target.value })} /></div>
              <label className="flex items-center gap-2 text-sm sm:col-span-2">
                <input type="checkbox" checked={form.status === 'paused'} onChange={(e) => setForm({ ...form, status: e.target.checked ? 'paused' : 'active' })} />
                Pause this offer (hide it from buyers)
              </label>
            </div>
          )}
          <DialogFooter><Button variant="outline" onClick={() => setForm(null)}>Cancel</Button><Button onClick={save}>Save offer</Button></DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
};

export default SellerOffers;
