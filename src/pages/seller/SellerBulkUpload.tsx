import React, { useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ChevronRight, Download, FileSpreadsheet, Upload } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useToast } from '@/hooks/use-toast';
import { useVerticals, useCategoryTree, type CategoryNode } from '@/hooks/useCatalogTaxonomy';
import type { SpecDef } from '@/components/catalog/SpecFields';
import { db } from '@/hooks/useWorkspace';
import { buildColumns, downloadTemplate, parseGrid, type ParsedRow } from '@/lib/bulkTemplate';

interface CheckedRow extends ParsedRow { ok: boolean; problems: string[] }

const SellerBulkUpload: React.FC = () => {
  const navigate = useNavigate();
  const { toast } = useToast();
  const fileRef = useRef<HTMLInputElement>(null);
  const { data: verticals = [] } = useVerticals();
  const [vertical, setVertical] = useState('');
  const { data: tree = [] } = useCategoryTree(vertical || undefined);
  const [categoryId, setCategoryId] = useState('');
  const [fileName, setFileName] = useState('');
  const [rows, setRows] = useState<CheckedRow[] | null>(null);
  const [busy, setBusy] = useState(false);

  const options = useMemo(() => {
    const kids = new Map<string | null, CategoryNode[]>();
    tree.forEach((n) => kids.set(n.parent_id, [...(kids.get(n.parent_id) ?? []), n]));
    const out: CategoryNode[] = [];
    const walk = (p: string | null) => (kids.get(p) ?? []).sort((a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name))
      .forEach((n) => { out.push(n); walk(n.id); });
    walk(null);
    return out;
  }, [tree]);
  const category = options.find((o) => o.id === categoryId);

  const defs = useQuery({
    enabled: !!categoryId,
    queryKey: ['category-specs', categoryId],
    queryFn: async (): Promise<SpecDef[]> => {
      const { data, error } = await db.rpc('get_category_attributes', { p_category: categoryId });
      if (error) throw error;
      return data ?? [];
    },
  });

  const reset = () => { setRows(null); setFileName(''); if (fileRef.current) fileRef.current.value = ''; };

  const onFile = async (file: File) => {
    if (!defs.data) return;
    setBusy(true);
    try {
      const XLSX = await import('xlsx');
      const wb = XLSX.read(await file.arrayBuffer(), { type: 'array' });
      const sheet = wb.Sheets['Products'] ?? wb.Sheets[wb.SheetNames[0]];
      const grid: unknown[][] = XLSX.utils.sheet_to_json(sheet, { header: 1, blankrows: false, defval: '' });
      const { rows: parsed, missingHeaders } = parseGrid(grid, buildColumns(defs.data));
      if (missingHeaders.length) {
        reset();
        return toast({ title: 'This sheet doesn’t match the template', description: `Missing columns: ${missingHeaders.join(', ')}. Download the template for this category and fill that in.`, variant: 'destructive' });
      }
      if (!parsed.length) { reset(); return toast({ title: 'No product rows found', variant: 'destructive' }); }
      if (parsed.length > 500) { reset(); return toast({ title: 'Upload at most 500 products at a time', description: `This sheet has ${parsed.length}. Split it into smaller files.`, variant: 'destructive' }); }

      const { data, error } = await db.rpc('bulk_submit_products', {
        p_category: categoryId, p_rows: parsed.map((r) => r.payload), p_file_name: file.name, p_dry_run: true,
      });
      if (error) throw error;
      const server = new Map<number, string[]>((data.rows as { row: number; problems: string[] }[]).map((r) => [r.row, r.problems]));
      setFileName(file.name);
      setRows(parsed.map((r, i) => {
        const problems = [...new Set([...r.localProblems, ...(server.get(i + 1) ?? [])])];
        return { ...r, problems, ok: problems.length === 0 };
      }));
    } catch (e) {
      reset();
      toast({ title: 'Couldn’t read the file', description: (e as Error).message, variant: 'destructive' });
    } finally {
      setBusy(false);
    }
  };

  const valid = rows?.filter((r) => r.ok) ?? [];
  const invalid = rows?.filter((r) => !r.ok) ?? [];

  const submit = async () => {
    if (!valid.length) return;
    setBusy(true);
    const { data, error } = await db.rpc('bulk_submit_products', {
      p_category: categoryId, p_rows: valid.map((r) => r.payload), p_file_name: fileName, p_dry_run: false,
    });
    setBusy(false);
    if (error) return toast({ title: 'Not submitted', description: error.message, variant: 'destructive' });
    toast({ title: `${data.accepted} products submitted for review`, description: data.rejected ? `${data.rejected} rows were skipped.` : 'We usually review new products within one working day.' });
    navigate('/seller/offers?tab=submissions');
  };

  const downloadProblems = async () => {
    const XLSX = await import('xlsx');
    const cols = buildColumns(defs.data ?? []);
    const aoa = [[...cols.map((c) => c.header), 'Problems'], ...invalid.map((r) => [
      ...cols.map((c) => {
        const v = c.spec ? (r.payload.specs as Record<string, unknown>)[c.spec.code] : r.payload[c.key];
        return Array.isArray(v) ? v.join(', ') : typeof v === 'boolean' ? (v ? 'Yes' : 'No') : (v ?? '');
      }),
      r.problems.join('; '),
    ])];
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), 'Products');
    XLSX.writeFile(wb, fileName.replace(/\.xlsx?$/i, '') + '-to-fix.xlsx');
  };

  return (
    <div className="mx-auto max-w-5xl space-y-6 py-2">
      <nav aria-label="Breadcrumb" className="flex items-center gap-1 text-sm text-muted-foreground">
        <Link to="/seller/offers" className="hover:text-primary">Catalogue & prices</Link><ChevronRight className="h-4 w-4" /><span className="text-foreground">Bulk upload</span>
      </nav>
      <div>
        <h1 className="text-2xl font-semibold">Upload many products at once</h1>
        <p className="text-muted-foreground">Each category has its own sheet with columns for its specifications. Every product is checked by our team before it goes live.</p>
      </div>

      <Card>
        <CardHeader><CardTitle className="text-lg">1. Choose the category</CardTitle></CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="bu-trade">Trade</Label>
            <Select value={vertical} onValueChange={(v) => { setVertical(v); setCategoryId(''); reset(); }}>
              <SelectTrigger id="bu-trade"><SelectValue placeholder="Choose a trade" /></SelectTrigger>
              <SelectContent>{verticals.map((v) => <SelectItem key={v.code} value={v.code}>{v.name}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="bu-cat">Category</Label>
            <Select value={categoryId} disabled={!vertical} onValueChange={(v) => { setCategoryId(v); reset(); }}>
              <SelectTrigger id="bu-cat"><SelectValue placeholder={vertical ? 'Choose a category' : 'Choose a trade first'} /></SelectTrigger>
              <SelectContent>{options.map((n) => <SelectItem key={n.id} value={n.id}>{'\u00a0\u00a0'.repeat(n.depth)}{n.name}</SelectItem>)}</SelectContent>
            </Select>
          </div>
        </CardContent>
      </Card>

      {categoryId && (
        <Card>
          <CardHeader>
            <CardTitle className="text-lg">2. Fill in the template</CardTitle>
            <CardDescription>
              {defs.data ? `${defs.data.length} specification columns for ${category?.name}, plus price, stock and the usual product details.` : 'Loading the specifications…'}
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Button variant="outline" disabled={!defs.data} onClick={() => downloadTemplate(category?.name ?? 'category', defs.data ?? [])}>
              <Download className="mr-1 h-4 w-4" />Download template
            </Button>
          </CardContent>
        </Card>
      )}

      {categoryId && defs.data && (
        <Card>
          <CardHeader>
            <CardTitle className="text-lg">3. Upload the filled sheet</CardTitle>
            <CardDescription>We check every row first. Nothing is submitted until you confirm.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <input ref={fileRef} id="bu-file" type="file" accept=".xlsx,.xls,.csv" className="sr-only"
              onChange={(e) => { const f = e.target.files?.[0]; if (f) onFile(f); }} />
            <Button asChild variant={rows ? 'outline' : 'default'} disabled={busy}>
              <label htmlFor="bu-file" className="cursor-pointer"><Upload className="mr-1 h-4 w-4" />{busy && !rows ? 'Checking…' : rows ? 'Choose another file' : 'Choose file'}</label>
            </Button>

            {rows && (
              <>
                <div className="flex flex-wrap items-center gap-3 text-sm">
                  <FileSpreadsheet className="h-4 w-4 text-muted-foreground" /><span>{fileName}</span>
                  <Badge className="bg-verified/15 text-verified hover:bg-verified/15">{valid.length} ready</Badge>
                  {invalid.length > 0 && <Badge variant="destructive">{invalid.length} need fixing</Badge>}
                </div>
                <div className="max-h-[28rem] overflow-auto rounded-md border">
                  <Table>
                    <TableHeader><TableRow><TableHead className="w-16">Row</TableHead><TableHead>Product</TableHead><TableHead>Result</TableHead></TableRow></TableHeader>
                    <TableBody>
                      {[...invalid, ...valid].map((r) => (
                        <TableRow key={r.sheetRow}>
                          <TableCell className="tabular-nums text-muted-foreground">{r.sheetRow}</TableCell>
                          <TableCell className="font-medium">{r.name || <span className="text-muted-foreground">(no name)</span>}</TableCell>
                          <TableCell>
                            {r.ok ? <span className="text-verified">Ready</span>
                              : <ul className="list-disc pl-4 text-sm text-destructive">{r.problems.map((p) => <li key={p}>{p}</li>)}</ul>}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button onClick={submit} disabled={busy || !valid.length}>
                    {busy ? 'Submitting…' : `Submit ${valid.length} product${valid.length === 1 ? '' : 's'} for review`}
                  </Button>
                  {invalid.length > 0 && <Button variant="outline" onClick={downloadProblems}><Download className="mr-1 h-4 w-4" />Download rows to fix</Button>}
                </div>
                {invalid.length > 0 && valid.length > 0 && (
                  <p className="text-sm text-muted-foreground">Rows that need fixing are skipped. Fix them in the downloaded sheet and upload it again.</p>
                )}
              </>
            )}
          </CardContent>
        </Card>
      )}
    </div>
  );
};

export default SellerBulkUpload;
