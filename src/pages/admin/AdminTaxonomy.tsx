/* eslint-disable @typescript-eslint/no-explicit-any -- new tables are not in the generated types yet */
import React, { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronRight, Plus, Trash2, Pencil, ListChecks, Link2 } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Switch } from '@/components/ui/switch';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useToast } from '@/hooks/use-toast';
import { cn } from '@/lib/utils';

const db = supabase as unknown as {
  from: (t: string) => any;
  rpc: (fn: string, args?: Record<string, unknown>) => Promise<{ data: any; error: any }>;
};

// ------------------------------------------------------------------ types
interface Vertical { id: string; code: string; name: string; brand_name: string | null; primary_domain: string | null; description: string | null; status: string; sort_order: number }
interface Cat { id: string; vertical_id: string; parent_id: string | null; name: string; slug: string; depth: number; sort_order: number; status: string; fulfilment_profile: string; legacy_enum: string | null; legacy_subcategory_id: string | null }
interface AttrDef { id: string; code: string; label: string; data_type: string; unit: string | null; allowed_values: string[] | null; description: string | null; legacy_column: string | null }
interface CatAttr { attribute_id: string; code: string; label: string; data_type: string; unit: string | null; is_required: boolean; is_filterable: boolean; is_comparable: boolean; sort_order: number; from_category: string }

const FULFILMENT = [
  ['parcel', 'Parcel'], ['pallet_bulk', 'Pallet / bulk'], ['fragile_special', 'Special transport (glass, sanitaryware)'],
  ['delivery_install', 'Delivery + installation'], ['sheet_bulk', 'Sheet transport (boards)'], ['cable_drum', 'Drum / cut length'],
] as const;
const DATA_TYPES = [
  ['text', 'Text'], ['number', 'Number'], ['boolean', 'Yes / no'], ['enum', 'One of a list'],
  ['multi_enum', 'Several from a list'], ['text_list', 'List of text'],
] as const;
const STATUS = [['live', 'Live'], ['coming_soon', 'Coming soon'], ['hidden', 'Hidden']] as const;

const slugify = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
const codify = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');

const useNotify = () => {
  const { toast } = useToast();
  return {
    ok: (title: string) => toast({ title }),
    fail: (title: string, e: any) => toast({ title, description: e?.message ?? String(e), variant: 'destructive' }),
  };
};

// ================================================================ TRADES
const TradesTab: React.FC<{ verticals: Vertical[]; reload: () => void }> = ({ verticals, reload }) => {
  const n = useNotify();
  const [edits, setEdits] = useState<Record<string, Partial<Vertical>>>({});
  const [newName, setNewName] = useState('');

  const val = <K extends keyof Vertical>(v: Vertical, k: K) => (edits[v.id]?.[k] ?? v[k]) as Vertical[K];
  const set = (id: string, patch: Partial<Vertical>) => setEdits((e) => ({ ...e, [id]: { ...e[id], ...patch } }));

  const save = async (v: Vertical) => {
    const patch = edits[v.id];
    if (!patch) return;
    const { error } = await db.from('verticals').update({ ...patch, updated_at: new Date().toISOString() }).eq('id', v.id);
    if (error) return n.fail('Not saved', error);
    setEdits((e) => { const c = { ...e }; delete c[v.id]; return c; });
    n.ok(`${val(v, 'name')} saved`); reload();
  };

  const add = async (e: React.FormEvent) => {
    e.preventDefault();
    const name = newName.trim();
    if (!name) return;
    const { error } = await db.from('verticals').insert({
      code: slugify(name), name, status: 'coming_soon',
      sort_order: Math.max(0, ...verticals.map((v) => v.sort_order)) + 1,
    });
    if (error) return n.fail('Trade not added', error);
    setNewName(''); n.ok(`${name} added`); reload();
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-lg">Trades</CardTitle>
        <CardDescription>The business verticals customers see on the platform home. “Live” trades are open for orders.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-16">Order</TableHead>
                <TableHead>Name</TableHead>
                <TableHead>Sold under brand</TableHead>
                <TableHead className="w-40">Status</TableHead>
                <TableHead className="w-24" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {verticals.map((v) => (
                <TableRow key={v.id}>
                  <TableCell>
                    <Input type="number" className="h-8 w-16" value={val(v, 'sort_order')}
                      onChange={(e) => set(v.id, { sort_order: Number(e.target.value) })} aria-label="Display order" />
                  </TableCell>
                  <TableCell>
                    <Input className="h-8 min-w-48" value={val(v, 'name')} onChange={(e) => set(v.id, { name: e.target.value })} aria-label="Name" />
                    <div className="mt-1 text-xs text-muted-foreground">{v.code}</div>
                  </TableCell>
                  <TableCell>
                    <Input className="h-8 min-w-40" placeholder="Parent brand" value={val(v, 'brand_name') ?? ''}
                      onChange={(e) => set(v.id, { brand_name: e.target.value || null })} aria-label="Brand" />
                  </TableCell>
                  <TableCell>
                    <Select value={val(v, 'status')} onValueChange={(s) => set(v.id, { status: s })}>
                      <SelectTrigger className="h-8"><SelectValue /></SelectTrigger>
                      <SelectContent>{STATUS.map(([k, l]) => <SelectItem key={k} value={k}>{l}</SelectItem>)}</SelectContent>
                    </Select>
                  </TableCell>
                  <TableCell>
                    <Button size="sm" disabled={!edits[v.id]} onClick={() => save(v)}>Save</Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
        <form onSubmit={add} className="flex max-w-md gap-2">
          <Input placeholder="New trade, e.g. Solar & Energy" value={newName} onChange={(e) => setNewName(e.target.value)} aria-label="New trade name" />
          <Button type="submit" variant="outline"><Plus className="mr-1 h-4 w-4" />Add</Button>
        </form>
      </CardContent>
    </Card>
  );
};

// ============================================================ CATEGORIES
interface EditState { mode: 'add' | 'edit'; cat?: Cat; parent_id: string | null; name: string; fulfilment_profile: string; status: string; sort_order: number }

const CategoriesTab: React.FC<{ verticals: Vertical[]; attrs: AttrDef[] }> = ({ verticals, attrs }) => {
  const n = useNotify();
  const qc = useQueryClient();
  const [verticalId, setVerticalId] = useState<string>('');
  const vid = verticalId || verticals[0]?.id || '';
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [selected, setSelected] = useState<string | null>(null);
  const [edit, setEdit] = useState<EditState | null>(null);

  const cats = useQuery({
    enabled: !!vid,
    queryKey: ['admin-cats', vid],
    queryFn: async (): Promise<Cat[]> => {
      const { data, error } = await db.from('catalog_categories')
        .select('id, vertical_id, parent_id, name, slug, depth, sort_order, status, fulfilment_profile, legacy_enum, legacy_subcategory_id')
        .eq('vertical_id', vid).is('deleted_at', null).order('sort_order').order('name');
      if (error) throw error;
      return data ?? [];
    },
  });
  const counts = useQuery({
    enabled: !!vid,
    queryKey: ['admin-cat-counts', vid],
    queryFn: async (): Promise<Record<string, number>> => {
      const v = verticals.find((x) => x.id === vid);
      const { data, error } = await db.from('catalog_category_tree').select('id, product_count').eq('vertical_code', v?.code);
      if (error) throw error;
      return Object.fromEntries((data ?? []).map((r: any) => [r.id, Number(r.product_count) || 0]));
    },
  });
  const reload = () => { qc.invalidateQueries({ queryKey: ['admin-cats', vid] }); qc.invalidateQueries({ queryKey: ['admin-cat-counts', vid] }); qc.invalidateQueries({ queryKey: ['category-tree'] }); };

  const list = useMemo(() => cats.data ?? [], [cats.data]);
  const kids = useMemo(() => {
    const m = new Map<string | null, Cat[]>();
    list.forEach((c) => m.set(c.parent_id, [...(m.get(c.parent_id) ?? []), c]));
    return m;
  }, [list]);
  const byId = useMemo(() => new Map(list.map((c) => [c.id, c])), [list]);
  const descendants = (id: string): string[] => (kids.get(id) ?? []).flatMap((c) => [c.id, ...descendants(c.id)]);
  const count = (id: string) => counts.data?.[id] ?? 0;
  const totalCount = (id: string): number => count(id) + (kids.get(id) ?? []).reduce((s, c) => s + totalCount(c.id), 0);
  const isLinked = (c: Cat) => !!(c.legacy_enum || c.legacy_subcategory_id);

  const startAdd = (parent: Cat | null) => setEdit({
    mode: 'add', parent_id: parent?.id ?? null, name: '', status: 'active',
    fulfilment_profile: parent?.fulfilment_profile ?? 'parcel',
    sort_order: ((kids.get(parent?.id ?? null) ?? []).length + 1) * 10,
  });
  const startEdit = (c: Cat) => setEdit({ mode: 'edit', cat: c, parent_id: c.parent_id, name: c.name, status: c.status, fulfilment_profile: c.fulfilment_profile, sort_order: c.sort_order });

  const saveEdit = async () => {
    if (!edit) return;
    const name = edit.name.trim();
    if (!name) return n.fail('Name is required', '');
    const row = { name, fulfilment_profile: edit.fulfilment_profile, status: edit.status, sort_order: edit.sort_order, parent_id: edit.parent_id };
    const { error } = edit.mode === 'add'
      ? await db.from('catalog_categories').insert({ ...row, vertical_id: vid, slug: slugify(name) })
      : await db.from('catalog_categories').update(
          isLinked(edit.cat!) ? { fulfilment_profile: row.fulfilment_profile, status: row.status, sort_order: row.sort_order } : row,
        ).eq('id', edit.cat!.id);
    if (error) return n.fail(edit.mode === 'add' ? 'Category not added' : 'Not saved', error);
    n.ok(edit.mode === 'add' ? `${name} added` : `${name} saved`);
    if (edit.parent_id) setOpen((o) => ({ ...o, [edit.parent_id!]: true }));
    setEdit(null); reload();
  };

  const remove = async (c: Cat) => {
    if (totalCount(c.id) > 0) return n.fail('Has products', 'Move or hide it instead. Categories with products can’t be deleted.');
    if ((kids.get(c.id) ?? []).length) return n.fail('Has subcategories', 'Delete or move its subcategories first.');
    if (isLinked(c)) return n.fail('Linked to the shop', 'This category comes from the shop’s Categories/Subcategories. Hide it instead.');
    if (!window.confirm(`Delete “${c.name}”?`)) return;
    const { error } = await db.from('catalog_categories').update({ deleted_at: new Date().toISOString() }).eq('id', c.id);
    if (error) return n.fail('Not deleted', error);
    if (selected === c.id) setSelected(null);
    n.ok(`${c.name} deleted`); reload();
  };

  const Row: React.FC<{ c: Cat }> = ({ c }) => {
    const children = kids.get(c.id) ?? [];
    const expanded = open[c.id];
    const total = totalCount(c.id);
    return (
      <li>
        <div className={cn('group flex items-center gap-2 rounded-md px-2 py-1.5 hover:bg-secondary/60',
          selected === c.id && 'bg-secondary')} style={{ paddingLeft: 8 + c.depth * 20 }}>
          <button type="button" className={cn('h-5 w-5 shrink-0 text-muted-foreground', !children.length && 'invisible')}
            onClick={() => setOpen((o) => ({ ...o, [c.id]: !o[c.id] }))} aria-label={expanded ? 'Collapse' : 'Expand'} aria-expanded={!!expanded}>
            <ChevronRight className={cn('h-4 w-4 transition-transform', expanded && 'rotate-90')} />
          </button>
          <button type="button" className="min-w-0 flex-1 truncate text-left text-sm" onClick={() => setSelected(c.id)}>
            <span className={cn(c.status === 'hidden' && 'text-muted-foreground line-through')}>{c.name}</span>
            {isLinked(c) && <Link2 className="ml-1 inline h-3 w-3 text-muted-foreground" aria-label="Linked to shop category" />}
          </button>
          {total > 0 && <span className="shrink-0 text-xs text-muted-foreground">{total.toLocaleString('en-IN')}</span>}
          <div className="flex shrink-0 opacity-60 group-hover:opacity-100">
            <Button size="icon" variant="ghost" className="h-7 w-7" onClick={() => startAdd(c)} aria-label={`Add under ${c.name}`}><Plus className="h-4 w-4" /></Button>
            <Button size="icon" variant="ghost" className="h-7 w-7" onClick={() => startEdit(c)} aria-label={`Edit ${c.name}`}><Pencil className="h-4 w-4" /></Button>
            <Button size="icon" variant="ghost" className="h-7 w-7" onClick={() => setSelected(c.id)} aria-label={`Specs for ${c.name}`}><ListChecks className="h-4 w-4" /></Button>
            <Button size="icon" variant="ghost" className="h-7 w-7" onClick={() => remove(c)} aria-label={`Delete ${c.name}`}><Trash2 className="h-4 w-4" /></Button>
          </div>
        </div>
        {expanded && children.length > 0 && <ul>{children.map((k) => <Row key={k.id} c={k} />)}</ul>}
      </li>
    );
  };

  const parentChoices = edit
    ? list.filter((c) => c.id !== edit.cat?.id && !(edit.cat && descendants(edit.cat.id).includes(c.id)))
    : [];

  return (
    <div className="grid gap-6 xl:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
      <Card>
        <CardHeader className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <CardTitle className="text-lg">Category tree</CardTitle>
            <Button size="sm" onClick={() => startAdd(null)}><Plus className="mr-1 h-4 w-4" />Top-level category</Button>
          </div>
          <Select value={vid} onValueChange={(v) => { setVerticalId(v); setSelected(null); }}>
            <SelectTrigger className="max-w-sm" aria-label="Trade"><SelectValue /></SelectTrigger>
            <SelectContent>{verticals.map((v) => <SelectItem key={v.id} value={v.id}>{v.name}</SelectItem>)}</SelectContent>
          </Select>
          <CardDescription>
            Numbers are products. <Link2 className="inline h-3 w-3" /> marks categories that come from the shop’s
            Categories and Subcategories pages: rename those there; here you can hide, reorder or set delivery type.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {cats.isLoading ? <p className="text-sm text-muted-foreground">Loading…</p>
            : list.length === 0 ? <p className="text-sm text-muted-foreground">No categories yet.</p>
            : <ul className="-mx-2">{(kids.get(null) ?? []).map((c) => <Row key={c.id} c={c} />)}</ul>}
        </CardContent>
      </Card>

      {selected && byId.get(selected)
        ? <CategorySpecs cat={byId.get(selected)!} attrs={attrs} names={byId} />
        : (
          <Card className="h-fit">
            <CardContent className="py-10 text-center text-sm text-muted-foreground">
              Choose a category to see and edit its specifications.
            </CardContent>
          </Card>
        )}

      <Dialog open={!!edit} onOpenChange={(o) => !o && setEdit(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{edit?.mode === 'add' ? 'Add category' : `Edit ${edit?.cat?.name}`}</DialogTitle>
          </DialogHeader>
          {edit && (
            <div className="space-y-4">
              <div>
                <Label htmlFor="cat-name">Name</Label>
                <Input id="cat-name" value={edit.name} disabled={edit.mode === 'edit' && isLinked(edit.cat!)}
                  onChange={(e) => setEdit({ ...edit, name: e.target.value })} autoFocus />
              </div>
              <div>
                <Label htmlFor="cat-parent">Sits under</Label>
                <Select value={edit.parent_id ?? 'none'} disabled={edit.mode === 'edit' && isLinked(edit.cat!)}
                  onValueChange={(v) => setEdit({ ...edit, parent_id: v === 'none' ? null : v })}>
                  <SelectTrigger id="cat-parent"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">Top level</SelectItem>
                    {parentChoices.map((c) => <SelectItem key={c.id} value={c.id}>{'— '.repeat(c.depth)}{c.name}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <Label htmlFor="cat-ful">Delivered as</Label>
                  <Select value={edit.fulfilment_profile} onValueChange={(v) => setEdit({ ...edit, fulfilment_profile: v })}>
                    <SelectTrigger id="cat-ful"><SelectValue /></SelectTrigger>
                    <SelectContent>{FULFILMENT.map(([k, l]) => <SelectItem key={k} value={k}>{l}</SelectItem>)}</SelectContent>
                  </Select>
                </div>
                <div>
                  <Label htmlFor="cat-order">Order</Label>
                  <Input id="cat-order" type="number" value={edit.sort_order} onChange={(e) => setEdit({ ...edit, sort_order: Number(e.target.value) })} />
                </div>
              </div>
              <div className="flex items-center gap-2">
                <Switch id="cat-vis" checked={edit.status === 'active'} onCheckedChange={(on) => setEdit({ ...edit, status: on ? 'active' : 'hidden' })} />
                <Label htmlFor="cat-vis">Visible to customers</Label>
              </div>
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setEdit(null)}>Cancel</Button>
            <Button onClick={saveEdit}>{edit?.mode === 'add' ? 'Add category' : 'Save'}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
};

// ------------------------------------------------- specs of one category
const CategorySpecs: React.FC<{ cat: Cat; attrs: AttrDef[]; names: Map<string, Cat> }> = ({ cat, attrs, names }) => {
  const n = useNotify();
  const qc = useQueryClient();
  const [filter, setFilter] = useState('');
  const key = ['admin-cat-attrs', cat.id];

  const specs = useQuery({
    queryKey: key,
    queryFn: async (): Promise<CatAttr[]> => {
      const { data, error } = await db.rpc('get_category_attributes', { p_category: cat.id });
      if (error) throw error;
      return (data ?? []).sort((a: CatAttr, b: CatAttr) => a.sort_order - b.sort_order || a.label.localeCompare(b.label));
    },
  });
  const reload = () => qc.invalidateQueries({ queryKey: key });
  const own = (specs.data ?? []).filter((s) => s.from_category === cat.id);
  const inherited = (specs.data ?? []).filter((s) => s.from_category !== cat.id);
  const used = new Set((specs.data ?? []).map((s) => s.attribute_id));
  const available = attrs.filter((a) => !used.has(a.id) &&
    (!filter || a.label.toLowerCase().includes(filter.toLowerCase()) || a.code.includes(filter.toLowerCase())));

  const add = async (a: AttrDef) => {
    const { error } = await db.from('category_attributes').insert({ category_id: cat.id, attribute_id: a.id, sort_order: own.length + 1 });
    if (error) return n.fail('Not added', error);
    setFilter(''); reload();
  };
  const toggle = async (s: CatAttr, field: 'is_required' | 'is_filterable' | 'is_comparable') => {
    const { error } = await db.from('category_attributes').update({ [field]: !s[field] }).eq('category_id', cat.id).eq('attribute_id', s.attribute_id);
    if (error) return n.fail('Not saved', error);
    reload();
  };
  const drop = async (s: CatAttr) => {
    const { error } = await db.from('category_attributes').delete().eq('category_id', cat.id).eq('attribute_id', s.attribute_id);
    if (error) return n.fail('Not removed', error);
    reload();
  };

  return (
    <Card className="h-fit xl:sticky xl:top-20">
      <CardHeader>
        <CardTitle className="text-lg">Specifications: {cat.name}</CardTitle>
        <CardDescription>
          What suppliers fill in and buyers filter by. Subcategories inherit these. “Compare” specs are checked when a
          quote offers an alternative product.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        {specs.isLoading ? <p className="text-sm text-muted-foreground">Loading…</p> : (
          <>
            {own.length === 0 && <p className="text-sm text-muted-foreground">No specifications set on this category yet.</p>}
            {own.length > 0 && (
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Spec</TableHead>
                      <TableHead className="text-center">Required</TableHead>
                      <TableHead className="text-center">Filter</TableHead>
                      <TableHead className="text-center">Compare</TableHead>
                      <TableHead className="w-10" />
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {own.map((s) => (
                      <TableRow key={s.attribute_id}>
                        <TableCell>
                          <div className="text-sm font-medium">{s.label}{s.unit ? ` (${s.unit})` : ''}</div>
                          <div className="text-xs text-muted-foreground">{DATA_TYPES.find(([k]) => k === s.data_type)?.[1] ?? s.data_type}</div>
                        </TableCell>
                        {(['is_required', 'is_filterable', 'is_comparable'] as const).map((f) => (
                          <TableCell key={f} className="text-center">
                            <Switch checked={s[f]} onCheckedChange={() => toggle(s, f)} aria-label={`${f.replace('is_', '')} ${s.label}`} />
                          </TableCell>
                        ))}
                        <TableCell>
                          <Button size="icon" variant="ghost" className="h-7 w-7" onClick={() => drop(s)} aria-label={`Remove ${s.label}`}><Trash2 className="h-4 w-4" /></Button>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}
            {inherited.length > 0 && (
              <div>
                <p className="text-sm font-medium">Inherited</p>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {inherited.map((s) => (
                    <Badge key={s.attribute_id} variant="secondary" title={`From ${names.get(s.from_category)?.name ?? 'a parent category'}`}>
                      {s.label}{s.is_required ? ' *' : ''}
                    </Badge>
                  ))}
                </div>
              </div>
            )}
            <div>
              <Label htmlFor="spec-search">Add a specification</Label>
              <Input id="spec-search" placeholder="Search specs, e.g. thickness" value={filter} onChange={(e) => setFilter(e.target.value)} />
              {filter && (
                <ul className="mt-2 max-h-56 overflow-y-auto rounded-md border">
                  {available.slice(0, 30).map((a) => (
                    <li key={a.id}>
                      <button type="button" onClick={() => add(a)} className="flex w-full items-center justify-between px-3 py-2 text-left text-sm hover:bg-secondary">
                        <span>{a.label}{a.unit ? ` (${a.unit})` : ''}</span>
                        <Plus className="h-4 w-4 text-muted-foreground" />
                      </button>
                    </li>
                  ))}
                  {available.length === 0 && <li className="px-3 py-2 text-sm text-muted-foreground">No match. Create it on the Specifications tab.</li>}
                </ul>
              )}
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
};

// ================================================================= SPECS
const emptySpec = { id: '', label: '', code: '', data_type: 'text', unit: '', allowed: '', description: '', legacy: false };

const SpecsTab: React.FC<{ attrs: AttrDef[]; reload: () => void }> = ({ attrs, reload }) => {
  const n = useNotify();
  const [q, setQ] = useState('');
  const [form, setForm] = useState<typeof emptySpec | null>(null);

  const usage = useQuery({
    queryKey: ['admin-attr-usage'],
    queryFn: async (): Promise<Record<string, number>> => {
      const { data, error } = await db.from('category_attributes').select('attribute_id');
      if (error) throw error;
      const m: Record<string, number> = {};
      (data ?? []).forEach((r: any) => { m[r.attribute_id] = (m[r.attribute_id] ?? 0) + 1; });
      return m;
    },
  });

  const shown = attrs.filter((a) => !q || a.label.toLowerCase().includes(q.toLowerCase()) || a.code.includes(q.toLowerCase()));
  const needsList = (t: string) => t === 'enum' || t === 'multi_enum';

  const save = async () => {
    if (!form) return;
    const label = form.label.trim();
    if (!label) return n.fail('Label is required', '');
    const allowed = needsList(form.data_type)
      ? form.allowed.split(',').map((s) => s.trim()).filter(Boolean) : null;
    if (needsList(form.data_type) && !allowed?.length) return n.fail('Add the list of values', 'Separate them with commas.');
    const row = { label, unit: form.unit.trim() || null, allowed_values: allowed, description: form.description.trim() || null, updated_at: new Date().toISOString() };
    const { error } = form.id
      ? await db.from('attribute_definitions').update(form.legacy ? row : { ...row, data_type: form.data_type }).eq('id', form.id)
      : await db.from('attribute_definitions').insert({ ...row, code: codify(form.code || label), data_type: form.data_type });
    if (error) return n.fail('Not saved', error);
    n.ok(`${label} saved`); setForm(null); reload();
  };

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <CardTitle className="text-lg">Specifications</CardTitle>
            <CardDescription>The master list. Attach them to categories on the Categories tab.</CardDescription>
          </div>
          <Button size="sm" onClick={() => setForm({ ...emptySpec })}><Plus className="mr-1 h-4 w-4" />New specification</Button>
        </div>
        <Input className="max-w-sm" placeholder="Search" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search specifications" />
      </CardHeader>
      <CardContent className="overflow-x-auto">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Label</TableHead>
              <TableHead>Type</TableHead>
              <TableHead className="hidden md:table-cell">Values</TableHead>
              <TableHead className="text-right">Categories</TableHead>
              <TableHead className="w-10" />
            </TableRow>
          </TableHeader>
          <TableBody>
            {shown.slice(0, 200).map((a) => (
              <TableRow key={a.id}>
                <TableCell>
                  <div className="font-medium">{a.label}{a.unit ? ` (${a.unit})` : ''}</div>
                  <div className="text-xs text-muted-foreground">{a.code}{a.legacy_column ? ' · from product fields' : ''}</div>
                </TableCell>
                <TableCell className="text-sm">{DATA_TYPES.find(([k]) => k === a.data_type)?.[1] ?? a.data_type}</TableCell>
                <TableCell className="hidden max-w-xs truncate text-sm text-muted-foreground md:table-cell">{a.allowed_values?.join(', ')}</TableCell>
                <TableCell className="text-right text-sm">{usage.data?.[a.id] ?? 0}</TableCell>
                <TableCell>
                  <Button size="icon" variant="ghost" className="h-7 w-7" aria-label={`Edit ${a.label}`}
                    onClick={() => setForm({ id: a.id, label: a.label, code: a.code, data_type: a.data_type, unit: a.unit ?? '', allowed: (a.allowed_values ?? []).join(', '), description: a.description ?? '', legacy: !!a.legacy_column })}>
                    <Pencil className="h-4 w-4" />
                  </Button>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        {shown.length > 200 && <p className="mt-2 text-xs text-muted-foreground">Showing 200 of {shown.length}. Search to narrow down.</p>}
      </CardContent>

      <Dialog open={!!form} onOpenChange={(o) => !o && setForm(null)}>
        <DialogContent>
          <DialogHeader><DialogTitle>{form?.id ? `Edit ${form.label}` : 'New specification'}</DialogTitle></DialogHeader>
          {form && (
            <div className="space-y-4">
              <div>
                <Label htmlFor="sp-label">Label</Label>
                <Input id="sp-label" value={form.label} autoFocus onChange={(e) => setForm({ ...form, label: e.target.value })} placeholder="e.g. Thickness" />
                {!form.id && <p className="mt-1 text-xs text-muted-foreground">Code: {codify(form.code || form.label) || '—'}</p>}
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <Label htmlFor="sp-type">Type</Label>
                  <Select value={form.data_type} disabled={form.legacy} onValueChange={(v) => setForm({ ...form, data_type: v })}>
                    <SelectTrigger id="sp-type"><SelectValue /></SelectTrigger>
                    <SelectContent>{DATA_TYPES.map(([k, l]) => <SelectItem key={k} value={k}>{l}</SelectItem>)}</SelectContent>
                  </Select>
                </div>
                <div>
                  <Label htmlFor="sp-unit">Unit</Label>
                  <Input id="sp-unit" value={form.unit} onChange={(e) => setForm({ ...form, unit: e.target.value })} placeholder="mm, A, kA, L, months…" />
                </div>
              </div>
              {needsList(form.data_type) && (
                <div>
                  <Label htmlFor="sp-vals">Allowed values</Label>
                  <Input id="sp-vals" value={form.allowed} onChange={(e) => setForm({ ...form, allowed: e.target.value })} placeholder="MR, BWR, BWP" />
                  <p className="mt-1 text-xs text-muted-foreground">Separate with commas.</p>
                </div>
              )}
              <div>
                <Label htmlFor="sp-desc">Help text for suppliers</Label>
                <Input id="sp-desc" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
              </div>
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setForm(null)}>Cancel</Button>
            <Button onClick={save}>Save</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
};

// ================================================================== PAGE
const AdminTaxonomy: React.FC = () => {
  const qc = useQueryClient();
  const verticals = useQuery({
    queryKey: ['admin-verticals'],
    queryFn: async (): Promise<Vertical[]> => {
      const { data, error } = await db.from('verticals').select('*').is('deleted_at', null).order('sort_order');
      if (error) throw error;
      return data ?? [];
    },
  });
  const attrs = useQuery({
    queryKey: ['admin-attrs'],
    queryFn: async (): Promise<AttrDef[]> => {
      const { data, error } = await db.from('attribute_definitions')
        .select('id, code, label, data_type, unit, allowed_values, description, legacy_column')
        .is('deleted_at', null).order('label');
      if (error) throw error;
      return data ?? [];
    },
  });

  if (verticals.error || attrs.error) {
    return <p className="text-destructive">{(verticals.error as any)?.message ?? (attrs.error as any)?.message}</p>;
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Trades & categories</h1>
        <p className="text-muted-foreground">Add trades, build the category tree and decide which specifications each category needs. Changes are live immediately.</p>
      </div>
      <Tabs defaultValue="categories">
        <TabsList>
          <TabsTrigger value="categories">Categories</TabsTrigger>
          <TabsTrigger value="specs">Specifications</TabsTrigger>
          <TabsTrigger value="trades">Trades</TabsTrigger>
        </TabsList>
        <TabsContent value="categories" className="mt-4">
          {verticals.data && attrs.data ? <CategoriesTab verticals={verticals.data} attrs={attrs.data} /> : <p className="text-sm text-muted-foreground">Loading…</p>}
        </TabsContent>
        <TabsContent value="specs" className="mt-4">
          <SpecsTab attrs={attrs.data ?? []} reload={() => { qc.invalidateQueries({ queryKey: ['admin-attrs'] }); qc.invalidateQueries({ queryKey: ['admin-attr-usage'] }); }} />
        </TabsContent>
        <TabsContent value="trades" className="mt-4">
          <TradesTab verticals={verticals.data ?? []} reload={() => { qc.invalidateQueries({ queryKey: ['admin-verticals'] }); qc.invalidateQueries({ queryKey: ['verticals'] }); }} />
        </TabsContent>
      </Tabs>
    </div>
  );
};

export default AdminTaxonomy;
