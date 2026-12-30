/* eslint-disable @typescript-eslint/no-explicit-any -- new columns/RPCs not in generated types yet */
import React, { useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ArrowDown, ArrowUp, Download, FileSpreadsheet, Link2, Link2Off, Plus, Search, Trash2, Upload } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { useToast } from '@/hooks/use-toast';
import { db } from '@/hooks/useWorkspace';
import { BoqMatchButton } from '@/components/ai/AiAssist';

export interface BoqLine {
  id: string; project_id: string; line_no: number | null; section: string | null; item_code: string | null; description: string;
  specification: string | null; brand: string | null; quantity: number; unit: string | null; notes: string | null;
  product_id: string | null; component_type?: string | null; rated_current?: string | null; rated_voltage?: string | null;
  poles?: string | null; breaking_capacity?: string | null; source?: string | null;
  basis?: string | null; net_quantity?: number | null; wastage_pct?: number | null; trade?: string | null;
}

const BASIS: Record<string, { label: string; cls: string; tip: string }> = {
  schedule: { label: 'Schedule', cls: 'bg-verified/10 text-verified', tip: 'Read from a schedule on the drawing' },
  counted: { label: 'Counted', cls: 'bg-verified/10 text-verified', tip: 'Counted from symbols on the drawing' },
  measured: { label: 'Measured', cls: 'bg-primary/10 text-primary', tip: 'Measured from room outlines or written dimensions' },
  estimated: { label: 'Check qty', cls: 'bg-signal/20 text-foreground', tip: 'Estimated — check and edit the quantity' },
  confirmed: { label: 'Checked', cls: 'bg-secondary text-muted-foreground', tip: 'Estimated, then checked by you' },
};
interface Hit { id: string; name: string; brand: string | null; model_number: string | null; category: string | null; price: number; offers: number }

const UNITS = ['Nos', 'Set', 'Lot', 'm', 'rm', 'm²', 'm³', 'sq ft', 'kg', 'L', 'Box', 'Roll', 'Sheet', 'Pair', 'Coil'];
const HEADERS: Record<string, string[]> = {
  description: ['description', 'item description', 'particulars', 'item', 'material', 'name', 'component'],
  quantity: ['qty', 'quantity', 'qnty', 'nos'],
  unit: ['unit', 'uom', 'units'],
  section: ['section', 'head', 'group', 'area', 'location', 'package'],
  brand: ['brand', 'make', 'manufacturer', 'preferred make'],
  specification: ['specification', 'spec', 'specs', 'rating', 'size'],
  item_code: ['item code', 'code', 'sl no', 's no', 'sr no', 'boq ref', 'ref'],
  notes: ['notes', 'remarks', 'remark'],
};
const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();

/** Spreadsheet-style editor for a project's BOQ. Saves each change as you leave the cell. */
const BoqEditor: React.FC<{ projectId: string; lines: BoqLine[]; onChanged: () => void; projectName?: string }> = ({ projectId, lines, onChanged, projectName }) => {
  const { toast } = useToast();
  const fileRef = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState<Record<string, Partial<BoqLine>>>({});
  const [add, setAdd] = useState({ section: '', description: '', quantity: '1', unit: 'Nos', brand: '' });
  const [linkFor, setLinkFor] = useState<BoqLine | null>(null);
  const [q, setQ] = useState('');
  const [importRows, setImportRows] = useState<Partial<BoqLine>[] | null>(null);

  const sorted = useMemo(() => [...lines].sort((a, b) => (a.line_no ?? 1e9) - (b.line_no ?? 1e9)), [lines]);
  const linkedIds = sorted.map((l) => l.product_id).filter(Boolean) as string[];
  const linked = useQuery({
    enabled: linkedIds.length > 0,
    queryKey: ['boq-linked', linkedIds.join()],
    queryFn: async (): Promise<Record<string, string>> => {
      const { data } = await db.from('products').select('id, name').in('id', linkedIds);
      return Object.fromEntries((data ?? []).map((p: any) => [p.id, p.name]));
    },
  });
  const hits = useQuery({
    enabled: !!linkFor && q.trim().length >= 2,
    queryKey: ['catalogue-lookup', q.trim()],
    queryFn: async (): Promise<Hit[]> => {
      const { data, error } = await db.rpc('catalogue_lookup', { p_query: q.trim(), p_limit: 15 });
      if (error) throw error;
      return data ?? [];
    },
  });

  const val = <K extends keyof BoqLine>(l: BoqLine, k: K) => (draft[l.id]?.[k] ?? l[k]) as BoqLine[K];
  const edit = (id: string, patch: Partial<BoqLine>) => setDraft((d) => ({ ...d, [id]: { ...d[id], ...patch } }));
  const fail = (title: string, e: any) => toast({ title, description: e?.message ?? String(e), variant: 'destructive' });

  const save = async (l: BoqLine, keys?: (keyof BoqLine)[]) => {
    const d = draft[l.id];
    if (!d) return;
    const patch: Record<string, unknown> = {};
    (keys ?? (Object.keys(d) as (keyof BoqLine)[])).forEach((k) => { if (k in d) patch[k] = d[k]; });
    if ('quantity' in patch && !(Number(patch.quantity) > 0)) return fail('Quantity must be more than zero', '');
    if ('description' in patch && !String(patch.description ?? '').trim()) return fail('Description can’t be empty', '');
    if (!Object.keys(patch).length) return;
    const { error } = await db.from('project_bom_items').update({ ...patch, updated_at: new Date().toISOString() }).eq('id', l.id);
    if (error) return fail('Not saved', error);
    setDraft((x) => { const c = { ...x }; delete c[l.id]; return c; });
    onChanged();
  };

  const setField = async (l: BoqLine, patch: Partial<BoqLine>) => {
    const { error } = await db.from('project_bom_items').update({ ...patch, updated_at: new Date().toISOString() }).eq('id', l.id);
    if (error) return fail('Not saved', error);
    onChanged();
  };

  const move = async (idx: number, dir: -1 | 1) => {
    const ids = sorted.map((l) => l.id);
    const j = idx + dir;
    if (j < 0 || j >= ids.length) return;
    [ids[idx], ids[j]] = [ids[j], ids[idx]];
    const { error } = await db.rpc('reorder_boq', { p_project: projectId, p_ids: ids });
    if (error) return fail('Not moved', error);
    onChanged();
  };

  const remove = async (l: BoqLine) => {
    if (!window.confirm(`Delete line “${l.description}”?`)) return;
    const { error } = await db.from('project_bom_items').delete().eq('id', l.id);
    if (error) return fail('Not deleted', error);
    onChanged();
  };

  const addLine = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!add.description.trim()) return;
    if (!(Number(add.quantity) > 0)) return fail('Quantity must be more than zero', '');
    const { error } = await db.from('project_bom_items').insert({
      project_id: projectId, description: add.description.trim(), quantity: Number(add.quantity), unit: add.unit,
      section: add.section.trim() || null, brand: add.brand.trim() || null, source: 'manual', confidence_score: 1, validation_status: 'complete',
    });
    if (error) return fail('Line not added', error);
    setAdd({ ...add, description: '', quantity: '1', brand: '' });
    onChanged();
  };

  const linkTo = async (h: Hit | null) => {
    if (!linkFor) return;
    const { error } = await db.from('project_bom_items').update({ product_id: h?.id ?? null, updated_at: new Date().toISOString() }).eq('id', linkFor.id);
    if (error) return fail('Not linked', error);
    setLinkFor(null); setQ(''); onChanged();
  };

  // ------------------------------------------------------------ Excel
  const exportXlsx = async (template = false) => {
    const XLSX = await import('xlsx');
    const rows = template
      ? [{ Section: 'LT Panel', 'Item code': '1.1', Description: 'MCCB 250A 4P 36kA', Specification: 'Thermal-magnetic, adjustable', Brand: 'Schneider', Qty: 2, Unit: 'Nos', Notes: '' }]
      : sorted.map((l, i) => ({
          Line: i + 1, Section: l.section ?? '', 'Item code': l.item_code ?? '', Description: l.description,
          Specification: l.specification ?? [l.rated_current, l.rated_voltage, l.poles, l.breaking_capacity].filter(Boolean).join(', '),
          Brand: l.brand ?? '', Qty: Number(l.quantity), Unit: l.unit ?? 'Nos',
          'Catalogue product': l.product_id ? linked.data?.[l.product_id] ?? '' : '', Notes: l.notes ?? '',
        }));
    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.json_to_sheet(rows);
    ws['!cols'] = [{ wch: 6 }, { wch: 16 }, { wch: 10 }, { wch: 44 }, { wch: 30 }, { wch: 14 }, { wch: 7 }, { wch: 7 }, { wch: 36 }, { wch: 24 }];
    XLSX.utils.book_append_sheet(wb, ws, 'BOQ');
    XLSX.writeFile(wb, template ? 'BOQ-template.xlsx' : `${(projectName || 'project').replace(/[^\w-]+/g, '-')}-BOQ.xlsx`);
  };

  const readXlsx = async (file: File) => {
    try {
      const XLSX = await import('xlsx');
      const wb = XLSX.read(await file.arrayBuffer(), { type: 'array' });
      const sheet = wb.Sheets[wb.SheetNames[0]];
      const grid: unknown[][] = XLSX.utils.sheet_to_json(sheet, { header: 1, blankrows: false, defval: '' });
      // header = first row (within the first 15) that has a description-like and a qty-like column
      let h = -1; let map: Record<string, number> = {};
      for (let r = 0; r < Math.min(grid.length, 15) && h < 0; r++) {
        const cells = grid[r].map((c) => norm(String(c ?? '')));
        const m: Record<string, number> = {};
        Object.entries(HEADERS).forEach(([field, names]) => {
          const i = cells.findIndex((c) => names.includes(c));
          if (i >= 0) m[field] = i;
        });
        if (m.description !== undefined && m.quantity !== undefined) { h = r; map = m; }
      }
      if (h < 0) return fail('Couldn’t find the columns', 'The sheet needs a “Description” column and a “Qty” column. Download the template to see the layout.');
      const rows: Partial<BoqLine>[] = [];
      let section: string | null = null;
      for (const row of grid.slice(h + 1)) {
        const desc = String(row[map.description] ?? '').trim();
        const qty = Number(String(row[map.quantity] ?? '').replace(/[, ]/g, ''));
        if (!desc) continue;
        if (!(qty > 0)) {               // a heading row with no quantity starts a section
          if (map.section === undefined) section = desc;
          continue;
        }
        const get = (k: string) => (map[k] !== undefined ? String(row[map[k]] ?? '').trim() || null : null);
        rows.push({
          description: desc, quantity: qty, unit: get('unit') ?? 'Nos', section: get('section') ?? section,
          brand: get('brand'), specification: get('specification'), item_code: get('item_code'), notes: get('notes'),
        });
      }
      if (!rows.length) return fail('No lines found', 'Every line needs a description and a quantity above zero.');
      setImportRows(rows);
    } catch (e) {
      fail('Couldn’t read the file', e);
    } finally {
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const confirmImport = async () => {
    if (!importRows) return;
    const start = Math.max(0, ...sorted.map((l) => l.line_no ?? 0));
    const payload = importRows.map((r, i) => ({ ...r, project_id: projectId, line_no: start + i + 1, source: 'excel', confidence_score: 1, validation_status: 'complete' }));
    for (let i = 0; i < payload.length; i += 200) {
      const { error } = await db.from('project_bom_items').insert(payload.slice(i, i + 200));
      if (error) return fail(`Imported ${i} of ${payload.length} lines, then stopped`, error);
    }
    toast({ title: `${payload.length} lines imported` });
    setImportRows(null); onChanged();
  };

  const sections = [...new Set(sorted.map((l) => l.section).filter(Boolean))] as string[];
  const linkedCount = sorted.filter((l) => l.product_id).length;
  const cell = 'h-8 rounded-sm border-transparent bg-transparent px-1.5 text-xs shadow-none hover:border-input focus-visible:border-input';

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground">
          {sorted.length} lines{sections.length ? ` in ${sections.length} section${sections.length > 1 ? 's' : ''}` : ''} · {linkedCount} linked to catalogue products
          {linkedCount < sorted.length && sorted.length > 0 && <span> (linked lines get spec-checked against supplier offers)</span>}
        </p>
        <div className="flex flex-wrap gap-2">
          <input ref={fileRef} type="file" accept=".xlsx,.xls,.csv" className="hidden" onChange={(e) => e.target.files?.[0] && readXlsx(e.target.files[0])} />
          <Button size="sm" variant="outline" onClick={() => fileRef.current?.click()}><Upload className="mr-1 h-4 w-4" />Import Excel</Button>
          <Button size="sm" variant="outline" onClick={() => exportXlsx(false)} disabled={!sorted.length}><Download className="mr-1 h-4 w-4" />Export</Button>
          <Button size="sm" variant="ghost" onClick={() => exportXlsx(true)}><FileSpreadsheet className="mr-1 h-4 w-4" />Template</Button>
          <BoqMatchButton projectId={projectId} unlinked={sorted.length - linkedCount} onLinked={onChanged} />
        </div>
      </div>

      <div className="overflow-x-auto rounded-lg border">
        <table className="w-full min-w-[960px] text-xs">
          <thead className="bg-muted/50 text-left">
            <tr>
              <th className="w-16 p-2 font-medium">#</th>
              <th className="w-36 p-2 font-medium">Section</th>
              <th className="p-2 font-medium">Description</th>
              <th className="w-48 p-2 font-medium">Specification</th>
              <th className="w-28 p-2 font-medium">Brand</th>
              <th className="w-20 p-2 text-right font-medium">Qty</th>
              <th className="w-20 p-2 font-medium">Unit</th>
              <th className="w-44 p-2 font-medium">Catalogue</th>
              <th className="w-10 p-2"><span className="sr-only">Delete</span></th>
            </tr>
          </thead>
          <tbody>
            {sorted.map((l, i) => {
              const showSection = l.section && l.section !== sorted[i - 1]?.section;
              return (
                <React.Fragment key={l.id}>
                  {showSection && (
                    <tr className="bg-secondary/50"><td colSpan={9} className="px-2 py-1.5 text-xs font-semibold">{l.section}</td></tr>
                  )}
                  <tr className="border-t align-top">
                    <td className="p-1">
                      <div className="flex items-center gap-0.5">
                        <span className="w-5 text-right font-mono text-muted-foreground">{i + 1}</span>
                        <button type="button" className="rounded p-0.5 hover:bg-secondary disabled:opacity-30" disabled={i === 0} onClick={() => move(i, -1)} aria-label={`Move line ${i + 1} up`}><ArrowUp className="h-3.5 w-3.5" /></button>
                        <button type="button" className="rounded p-0.5 hover:bg-secondary disabled:opacity-30" disabled={i === sorted.length - 1} onClick={() => move(i, 1)} aria-label={`Move line ${i + 1} down`}><ArrowDown className="h-3.5 w-3.5" /></button>
                      </div>
                    </td>
                    <td className="p-1"><Input className={cell} list="boq-sections" value={val(l, 'section') ?? ''} aria-label="Section"
                      onChange={(e) => edit(l.id, { section: e.target.value || null })} onBlur={() => save(l, ['section'])} /></td>
                    <td className="p-1"><Input className={cell} value={val(l, 'description') ?? ''} aria-label="Description"
                      onChange={(e) => edit(l.id, { description: e.target.value })} onBlur={() => save(l, ['description'])} />
                      {(l.basis || l.notes) && (
                        <p className="mt-0.5 flex flex-wrap items-center gap-1.5 px-1.5 text-[11px] text-muted-foreground">
                          {l.basis && BASIS[l.basis] && <span title={BASIS[l.basis].tip} className={`rounded px-1.5 py-0.5 font-medium ${BASIS[l.basis].cls}`}>{BASIS[l.basis].label}</span>}
                          {l.net_quantity != null && l.wastage_pct ? <span>{Number(l.net_quantity)} {l.unit} + {Number(l.wastage_pct)}% wastage</span> : null}
                          {l.notes && <span className="line-clamp-1" title={l.notes}>{l.notes}</span>}
                        </p>
                      )}</td>
                    <td className="p-1"><Input className={cell} aria-label="Specification"
                      value={val(l, 'specification') ?? ''} placeholder={[l.rated_current, l.rated_voltage, l.poles, l.breaking_capacity].filter(Boolean).join(', ')}
                      onChange={(e) => edit(l.id, { specification: e.target.value || null })} onBlur={() => save(l, ['specification'])} /></td>
                    <td className="p-1"><Input className={cell} value={val(l, 'brand') ?? ''} aria-label="Brand"
                      onChange={(e) => edit(l.id, { brand: e.target.value || null })} onBlur={() => save(l, ['brand'])} /></td>
                    <td className="p-1"><Input className={`${cell} text-right`} inputMode="decimal" aria-label="Quantity" value={String(val(l, 'quantity') ?? '')}
                      onChange={(e) => edit(l.id, { quantity: e.target.value.replace(/[^\d.]/g, '') as unknown as number })} onBlur={() => save(l, ['quantity'])} /></td>
                    <td className="p-1">
                      <select className="h-8 w-full rounded-sm border border-transparent bg-transparent px-1 text-xs hover:border-input" aria-label="Unit"
                        value={l.unit ?? 'Nos'} onChange={(e) => setField(l, { unit: e.target.value })}>
                        {[...new Set([...UNITS, l.unit ?? 'Nos'])].map((u) => <option key={u} value={u}>{u}</option>)}
                      </select>
                    </td>
                    <td className="p-1">
                      {l.product_id ? (
                        <button type="button" className="flex w-full items-center gap-1 rounded px-1.5 py-1 text-left hover:bg-secondary" onClick={() => { setLinkFor(l); setQ(''); }}>
                          <Link2 className="h-3.5 w-3.5 shrink-0 text-verified" /><span className="line-clamp-2">{linked.data?.[l.product_id] ?? 'Linked'}</span>
                        </button>
                      ) : (
                        <Button size="sm" variant="ghost" className="h-7 px-1.5 text-xs" onClick={() => { setLinkFor(l); setQ([l.brand, l.description].filter(Boolean).join(' ').slice(0, 40)); }}>
                          <Search className="mr-1 h-3.5 w-3.5" />Link product
                        </Button>
                      )}
                    </td>
                    <td className="p-1">
                      <button type="button" className="rounded p-1.5 text-muted-foreground hover:bg-secondary hover:text-destructive" onClick={() => remove(l)} aria-label={`Delete line ${i + 1}`}><Trash2 className="h-3.5 w-3.5" /></button>
                    </td>
                  </tr>
                </React.Fragment>
              );
            })}
            {sorted.length === 0 && (
              <tr><td colSpan={9} className="p-6 text-center text-sm text-muted-foreground">No lines yet. Upload a drawing, import an Excel BOQ, or add lines below.</td></tr>
            )}
          </tbody>
        </table>
        <datalist id="boq-sections">{sections.map((s) => <option key={s} value={s} />)}</datalist>
      </div>

      <form onSubmit={addLine} className="grid gap-2 rounded-lg border bg-muted/30 p-3 sm:grid-cols-[9rem_1fr_8rem_5rem_6rem_auto] sm:items-end">
        <div><Label htmlFor="boq-new-sec" className="text-xs">Section</Label><Input id="boq-new-sec" list="boq-sections" className="h-8 text-xs" value={add.section} onChange={(e) => setAdd({ ...add, section: e.target.value })} /></div>
        <div><Label htmlFor="boq-new-desc" className="text-xs">Description</Label><Input id="boq-new-desc" className="h-8 text-xs" value={add.description} onChange={(e) => setAdd({ ...add, description: e.target.value })} placeholder="e.g. Vitrified tile 600×600 mm, matt" /></div>
        <div><Label htmlFor="boq-new-brand" className="text-xs">Brand</Label><Input id="boq-new-brand" className="h-8 text-xs" value={add.brand} onChange={(e) => setAdd({ ...add, brand: e.target.value })} /></div>
        <div><Label htmlFor="boq-new-qty" className="text-xs">Qty</Label><Input id="boq-new-qty" className="h-8 text-right text-xs" inputMode="decimal" value={add.quantity} onChange={(e) => setAdd({ ...add, quantity: e.target.value.replace(/[^\d.]/g, '') })} /></div>
        <div><Label htmlFor="boq-new-unit" className="text-xs">Unit</Label>
          <select id="boq-new-unit" className="h-8 w-full rounded-md border border-input bg-background px-2 text-xs" value={add.unit} onChange={(e) => setAdd({ ...add, unit: e.target.value })}>
            {UNITS.map((u) => <option key={u}>{u}</option>)}</select></div>
        <Button type="submit" size="sm" disabled={!add.description.trim()}><Plus className="mr-1 h-4 w-4" />Add line</Button>
      </form>

      <Dialog open={!!linkFor} onOpenChange={(o) => !o && setLinkFor(null)}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Link to a catalogue product</DialogTitle>
            <DialogDescription className="line-clamp-2">{linkFor?.description}</DialogDescription>
          </DialogHeader>
          <div className="relative">
            <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input autoFocus className="pl-9" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Model number, brand or name" aria-label="Search catalogue" />
          </div>
          <ul className="max-h-80 divide-y overflow-y-auto rounded-md border">
            {q.trim().length < 2 && <li className="px-3 py-2 text-sm text-muted-foreground">Type at least two characters.</li>}
            {hits.isLoading && <li className="px-3 py-2 text-sm text-muted-foreground">Searching…</li>}
            {hits.data?.length === 0 && <li className="px-3 py-2 text-sm text-muted-foreground">Nothing found. Suppliers can still quote against your description.</li>}
            {hits.data?.map((h) => (
              <li key={h.id}>
                <button type="button" className="flex w-full items-start justify-between gap-3 px-3 py-2 text-left text-sm hover:bg-secondary" onClick={() => linkTo(h)}>
                  <span className="min-w-0"><span className="block font-medium">{h.name}</span>
                    <span className="text-xs text-muted-foreground">{[h.brand, h.model_number, h.category].filter(Boolean).join(' · ')}</span></span>
                  {Number(h.offers) > 0 && <Badge variant="secondary" className="shrink-0">{Number(h.offers)} offer{Number(h.offers) > 1 ? 's' : ''}</Badge>}
                </button>
              </li>
            ))}
          </ul>
          <DialogFooter>
            {linkFor?.product_id && <Button variant="ghost" onClick={() => linkTo(null)}><Link2Off className="mr-1 h-4 w-4" />Unlink</Button>}
            <Button variant="outline" onClick={() => setLinkFor(null)}>Close</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!importRows} onOpenChange={(o) => !o && setImportRows(null)}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>Import {importRows?.length} lines</DialogTitle>
            <DialogDescription>They’ll be added after your existing {sorted.length} lines. Check the first few:</DialogDescription>
          </DialogHeader>
          <div className="max-h-72 overflow-auto rounded-md border text-xs">
            <table className="w-full">
              <thead className="bg-muted/50 text-left"><tr><th className="p-2">Section</th><th className="p-2">Description</th><th className="p-2">Brand</th><th className="p-2 text-right">Qty</th><th className="p-2">Unit</th></tr></thead>
              <tbody>
                {importRows?.slice(0, 12).map((r, i) => (
                  <tr key={i} className="border-t"><td className="p-2">{r.section}</td><td className="p-2">{r.description}</td><td className="p-2">{r.brand}</td>
                    <td className="p-2 text-right tabular-nums">{r.quantity}</td><td className="p-2">{r.unit}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
          {(importRows?.length ?? 0) > 12 && <p className="text-xs text-muted-foreground">…and {importRows!.length - 12} more.</p>}
          <DialogFooter><Button variant="outline" onClick={() => setImportRows(null)}>Cancel</Button><Button onClick={confirmImport}>Import lines</Button></DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
};

export default BoqEditor;
