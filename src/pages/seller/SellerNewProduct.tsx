import React, { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ChevronRight } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useToast } from '@/hooks/use-toast';
import { useVerticals, useCategoryTree, type CategoryNode } from '@/hooks/useCatalogTaxonomy';
import SpecFields, { checkSpecs, cleanSpecs, type SpecDef, type SpecValues } from '@/components/catalog/SpecFields';
import { db } from '@/hooks/useWorkspace';

const GST = ['0', '5', '12', '18', '28'];

const SellerNewProduct: React.FC = () => {
  const navigate = useNavigate();
  const { toast } = useToast();
  const { data: verticals = [] } = useVerticals();
  const [vertical, setVertical] = useState('');
  const { data: tree = [] } = useCategoryTree(vertical || undefined);
  const [categoryId, setCategoryId] = useState('');
  const [specs, setSpecs] = useState<SpecValues>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [f, setF] = useState({ name: '', brand_name: '', model_number: '', description: '', hsn_code: '', gst_rate: '18',
    price: '', stock_quantity: '', min_order_quantity: '1', lead_time_days: '', dispatch_city: 'Bengaluru' });
  const [busy, setBusy] = useState(false);

  // Flatten the tree in display order with indentation.
  const options = useMemo(() => {
    const kids = new Map<string | null, CategoryNode[]>();
    tree.forEach((n) => kids.set(n.parent_id, [...(kids.get(n.parent_id) ?? []), n]));
    const out: CategoryNode[] = [];
    const walk = (p: string | null) => (kids.get(p) ?? []).sort((a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name))
      .forEach((n) => { out.push(n); walk(n.id); });
    walk(null);
    return out;
  }, [tree]);

  const defs = useQuery({
    enabled: !!categoryId,
    queryKey: ['category-specs', categoryId],
    queryFn: async (): Promise<SpecDef[]> => {
      const { data, error } = await db.rpc('get_category_attributes', { p_category: categoryId });
      if (error) throw error;
      return (data ?? []).sort((a: SpecDef, b: SpecDef) => Number(b.is_required) - Number(a.is_required) || a.sort_order - b.sort_order || a.label.localeCompare(b.label));
    },
  });

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const errs = checkSpecs(defs.data ?? [], specs);
    setErrors(errs);
    if (!categoryId) return toast({ title: 'Choose a category', variant: 'destructive' });
    if (Object.keys(errs).length) return toast({ title: 'Some specifications need attention', variant: 'destructive' });
    if (!(Number(f.price) > 0)) return toast({ title: 'Enter your price', variant: 'destructive' });
    if (f.hsn_code && !/^\d{4,8}$/.test(f.hsn_code)) return toast({ title: 'HSN code should be 4 to 8 digits', variant: 'destructive' });
    setBusy(true);
    const num = (s: string) => (s.trim() === '' ? null : Number(s));
    const { error } = await db.rpc('submit_product', {
      p: {
        category_id: categoryId, name: f.name, brand_name: f.brand_name, model_number: f.model_number, description: f.description,
        hsn_code: f.hsn_code || null, gst_rate: num(f.gst_rate), price: num(f.price), stock_quantity: num(f.stock_quantity),
        min_order_quantity: num(f.min_order_quantity) ?? 1, lead_time_days: num(f.lead_time_days), dispatch_city: f.dispatch_city,
        specs: cleanSpecs(specs),
      },
    });
    setBusy(false);
    if (error) return toast({ title: 'Not submitted', description: error.message, variant: 'destructive' });
    toast({ title: 'Submitted for review', description: 'We usually review new products within one working day.' });
    navigate('/seller/offers?tab=submissions');
  };

  return (
    <div className="mx-auto max-w-4xl space-y-6 py-2">
      <nav aria-label="Breadcrumb" className="flex items-center gap-1 text-sm text-muted-foreground">
        <Link to="/seller/offers" className="hover:text-primary">Catalogue & prices</Link><ChevronRight className="h-4 w-4" /><span className="text-foreground">New product</span>
      </nav>
      <div>
        <h1 className="text-2xl font-semibold">List a new product</h1>
        <p className="text-muted-foreground">For products not yet in the catalogue. If it’s already listed, add your price to it instead.</p>
      </div>

      <form onSubmit={submit} className="space-y-6">
        <Card>
          <CardHeader><CardTitle className="text-lg">Category</CardTitle></CardHeader>
          <CardContent className="grid gap-4 sm:grid-cols-2">
            <div>
              <Label htmlFor="np-trade">Trade</Label>
              <Select value={vertical} onValueChange={(v) => { setVertical(v); setCategoryId(''); setSpecs({}); setErrors({}); }}>
                <SelectTrigger id="np-trade"><SelectValue placeholder="Choose a trade" /></SelectTrigger>
                <SelectContent>{verticals.map((v) => <SelectItem key={v.code} value={v.code}>{v.name}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <div>
              <Label htmlFor="np-cat">Category</Label>
              <Select value={categoryId} disabled={!vertical} onValueChange={(v) => { setCategoryId(v); setErrors({}); }}>
                <SelectTrigger id="np-cat"><SelectValue placeholder={vertical ? 'Choose a category' : 'Choose a trade first'} /></SelectTrigger>
                <SelectContent>
                  {options.map((n) => <SelectItem key={n.id} value={n.id}>{'\u00a0\u00a0'.repeat(n.depth)}{n.name}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle className="text-lg">Product</CardTitle></CardHeader>
          <CardContent className="grid gap-4 sm:grid-cols-2">
            <div className="sm:col-span-2"><Label htmlFor="np-name">Product name <span className="text-destructive">*</span></Label>
              <Input id="np-name" required minLength={3} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })}
                placeholder="e.g. Century Sainik BWP plywood 18 mm 8×4" /></div>
            <div><Label htmlFor="np-brand">Brand</Label><Input id="np-brand" value={f.brand_name} onChange={(e) => setF({ ...f, brand_name: e.target.value })} /></div>
            <div><Label htmlFor="np-model">Model / part number</Label><Input id="np-model" value={f.model_number} onChange={(e) => setF({ ...f, model_number: e.target.value })} /></div>
            <div><Label htmlFor="np-hsn">HSN code</Label><Input id="np-hsn" inputMode="numeric" maxLength={8} value={f.hsn_code} onChange={(e) => setF({ ...f, hsn_code: e.target.value.replace(/\D/g, '') })} /></div>
            <div><Label htmlFor="np-gst">GST rate</Label>
              <Select value={f.gst_rate} onValueChange={(v) => setF({ ...f, gst_rate: v })}>
                <SelectTrigger id="np-gst"><SelectValue /></SelectTrigger>
                <SelectContent>{GST.map((g) => <SelectItem key={g} value={g}>{g}%</SelectItem>)}</SelectContent>
              </Select></div>
            <div className="sm:col-span-2"><Label htmlFor="np-desc">Description</Label>
              <Textarea id="np-desc" rows={3} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-lg">Specifications</CardTitle>
            <CardDescription>{categoryId ? 'Buyers filter and compare on these.' : 'Choose a category to see its specifications.'}</CardDescription>
          </CardHeader>
          <CardContent>
            {defs.isLoading && <p className="text-sm text-muted-foreground">Loading…</p>}
            {defs.data && defs.data.length === 0 && <p className="text-sm text-muted-foreground">This category has no specifications set yet. Describe the product above.</p>}
            {defs.data && defs.data.length > 0 && <SpecFields specs={defs.data} values={specs} onChange={setSpecs} errors={errors} />}
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle className="text-lg">Your offer</CardTitle></CardHeader>
          <CardContent className="grid gap-4 sm:grid-cols-3">
            <div><Label htmlFor="np-price">Price before GST (₹) <span className="text-destructive">*</span></Label>
              <Input id="np-price" inputMode="decimal" required value={f.price} onChange={(e) => setF({ ...f, price: e.target.value.replace(/[^\d.]/g, '') })} /></div>
            <div><Label htmlFor="np-stock">Stock</Label>
              <Input id="np-stock" inputMode="numeric" value={f.stock_quantity} onChange={(e) => setF({ ...f, stock_quantity: e.target.value.replace(/\D/g, '') })} /></div>
            <div><Label htmlFor="np-moq">Minimum order</Label>
              <Input id="np-moq" inputMode="numeric" value={f.min_order_quantity} onChange={(e) => setF({ ...f, min_order_quantity: e.target.value.replace(/\D/g, '') })} /></div>
            <div><Label htmlFor="np-lead">Dispatch in (days)</Label>
              <Input id="np-lead" inputMode="numeric" value={f.lead_time_days} onChange={(e) => setF({ ...f, lead_time_days: e.target.value.replace(/\D/g, '') })} /></div>
            <div><Label htmlFor="np-city">Dispatch from</Label>
              <Input id="np-city" value={f.dispatch_city} onChange={(e) => setF({ ...f, dispatch_city: e.target.value })} /></div>
          </CardContent>
        </Card>

        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={() => navigate('/seller/offers')}>Cancel</Button>
          <Button type="submit" disabled={busy}>{busy ? 'Submitting…' : 'Submit for review'}</Button>
        </div>
      </form>
    </div>
  );
};

export default SellerNewProduct;
