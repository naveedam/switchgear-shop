import React, { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { History, Search } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Textarea } from '@/components/ui/textarea';
import { Card, CardContent } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { useToast } from '@/hooks/use-toast';
import { db } from '@/hooks/useWorkspace';

interface StockRow {
  product_id: string; offer_id: string | null; name: string; model_number: string | null; price: number;
  stock_quantity: number | null; low_stock_threshold: number | null; is_low: boolean; status: string; last_change: string | null;
  warranty_months: number | null;
}
interface Movement { id: string; change: number; balance_after: number | null; reason: string; note: string | null; created_at: string }

const REASONS: Record<string, string> = {
  received: 'Stock received', returned: 'Customer return', damaged: 'Damaged or lost', correction: 'Count correction',
  other: 'Other', sold: 'Sold',
};
const key = (r: StockRow) => `${r.product_id}|${r.offer_id ?? ''}`;

const SellerStock: React.FC = () => {
  const { toast } = useToast();
  const qc = useQueryClient();
  const [q, setQ] = useState('');
  const [onlyLow, setOnlyLow] = useState(false);
  const [editing, setEditing] = useState<StockRow | null>(null);
  const [history, setHistory] = useState<StockRow | null>(null);
  const [form, setForm] = useState({ mode: 'add', qty: '', reason: 'received', note: '', alert: '', warranty: '' });
  const [busy, setBusy] = useState(false);

  const stock = useQuery({
    queryKey: ['my-stock'],
    queryFn: async (): Promise<StockRow[]> => {
      const { data, error } = await db.rpc('my_stock');
      if (error) throw error;
      return data ?? [];
    },
  });
  const moves = useQuery({
    enabled: !!history,
    queryKey: ['stock-moves', history && key(history)],
    queryFn: async (): Promise<Movement[]> => {
      let qb = db.from('stock_movements').select('id, change, balance_after, reason, note, created_at')
        .eq('product_id', history!.product_id).order('created_at', { ascending: false }).limit(100);
      qb = history!.offer_id ? qb.eq('offer_id', history!.offer_id) : qb.is('offer_id', null);
      const { data, error } = await qb;
      if (error) throw error;
      return data ?? [];
    },
  });

  const rows = useMemo(() => (stock.data ?? []).filter((r) =>
    (!onlyLow || r.is_low) &&
    (!q || `${r.name} ${r.model_number ?? ''}`.toLowerCase().includes(q.toLowerCase()))), [stock.data, q, onlyLow]);
  const lowCount = (stock.data ?? []).filter((r) => r.is_low).length;

  const open = (r: StockRow) => {
    setEditing(r);
    setForm({ mode: 'add', qty: '', reason: 'received', note: '', alert: r.low_stock_threshold?.toString() ?? '', warranty: r.warranty_months?.toString() ?? '' });
  };

  const save = async () => {
    if (!editing) return;
    const qty = form.qty.trim();
    const alertChanged = form.alert.trim() !== (editing.low_stock_threshold?.toString() ?? '');
    const warrantyChanged = form.warranty.trim() !== (editing.warranty_months?.toString() ?? '');
    if (!qty && !alertChanged && !warrantyChanged) return setEditing(null);
    if (form.warranty.trim() && !/^\d+$/.test(form.warranty.trim())) return toast({ title: 'Warranty must be a whole number of months', variant: 'destructive' });
    if (qty && !/^\d+$/.test(qty)) return toast({ title: 'Enter a whole number', variant: 'destructive' });
    if (form.alert.trim() && !/^\d+$/.test(form.alert.trim())) return toast({ title: 'Alert level must be a whole number', variant: 'destructive' });
    setBusy(true);
    try {
      if (qty) {
        const { error } = await db.rpc('adjust_stock', {
          p_product: editing.product_id, p_offer: editing.offer_id, p_mode: form.mode, p_qty: Number(qty),
          p_reason: form.reason, p_note: form.note.trim() || null,
        });
        if (error) throw error;
      }
      if (alertChanged) {
        const { error } = await db.rpc('set_low_stock_alert', {
          p_product: editing.product_id, p_offer: editing.offer_id, p_threshold: form.alert.trim() ? Number(form.alert) : null,
        });
        if (error) throw error;
      }
      if (warrantyChanged) {
        const { error } = await db.rpc('set_warranty_months', {
          p_product: editing.product_id, p_offer: editing.offer_id, p_months: form.warranty.trim() ? Number(form.warranty) : null,
        });
        if (error) throw error;
      }
      toast({ title: 'Saved', description: editing.name });
      setEditing(null);
      qc.invalidateQueries({ queryKey: ['my-stock'] });
      qc.invalidateQueries({ queryKey: ['stock-moves'] });
    } catch (e) {
      toast({ title: 'Not saved', description: (e as Error).message, variant: 'destructive' });
    } finally {
      setBusy(false);
    }
  };

  const preview = (() => {
    if (!editing || !/^\d+$/.test(form.qty.trim())) return null;
    const cur = editing.stock_quantity ?? 0, n = Number(form.qty);
    return form.mode === 'set' ? n : form.mode === 'add' ? cur + n : cur - n;
  })();

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Stock</h1>
        <p className="text-muted-foreground">Stock for everything you sell. Orders take stock off automatically; record deliveries, damage and corrections here.</p>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <div className="relative w-full max-w-xs">
          <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" aria-hidden />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search product or model" className="pl-8" aria-label="Search" />
        </div>
        <Button variant={onlyLow ? 'default' : 'outline'} size="sm" onClick={() => setOnlyLow(!onlyLow)}>
          Low or out of stock{lowCount ? ` (${lowCount})` : ''}
        </Button>
      </div>

      <Card>
        <CardContent className="p-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Product</TableHead>
                <TableHead className="text-right">In stock</TableHead>
                <TableHead className="text-right">Alert at</TableHead>
                <TableHead className="text-right">Warranty</TableHead>
                <TableHead>Last change</TableHead>
                <TableHead className="w-48" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {stock.isLoading && <TableRow><TableCell colSpan={6} className="text-muted-foreground">Loading…</TableCell></TableRow>}
              {!stock.isLoading && rows.length === 0 && (
                <TableRow><TableCell colSpan={6} className="text-muted-foreground">{stock.data?.length ? 'Nothing matches.' : 'You don’t sell any products yet.'}</TableCell></TableRow>
              )}
              {rows.map((r) => (
                <TableRow key={key(r)}>
                  <TableCell>
                    <p className="font-medium">{r.name}</p>
                    <p className="text-xs text-muted-foreground">{[r.model_number, r.offer_id ? 'Your offer on a catalogue product' : null, r.status !== 'active' ? 'Paused' : null].filter(Boolean).join(' · ')}</p>
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {r.stock_quantity == null ? <span className="text-muted-foreground">Not tracked</span> : r.stock_quantity}
                    {r.is_low && <Badge variant="destructive" className="ml-2">{r.stock_quantity === 0 ? 'Out' : 'Low'}</Badge>}
                  </TableCell>
                  <TableCell className="text-right tabular-nums text-muted-foreground">{r.low_stock_threshold ?? '—'}</TableCell>
                  <TableCell className="text-right tabular-nums text-muted-foreground">{r.warranty_months == null ? '—' : r.warranty_months === 0 ? 'None' : `${r.warranty_months} mo`}</TableCell>
                  <TableCell className="text-sm text-muted-foreground">{r.last_change ? new Date(r.last_change).toLocaleDateString('en-IN') : '—'}</TableCell>
                  <TableCell className="text-right">
                    <Button size="sm" variant="outline" onClick={() => open(r)}>Update</Button>
                    <Button size="sm" variant="ghost" onClick={() => setHistory(r)} aria-label={`History for ${r.name}`}><History className="h-4 w-4" /></Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <Dialog open={!!editing} onOpenChange={(o) => !o && setEditing(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Update stock & warranty</DialogTitle>
            <DialogDescription>{editing?.name} — now {editing?.stock_quantity ?? 0} in stock</DialogDescription>
          </DialogHeader>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="st-mode">Change</Label>
              <Select value={form.mode} onValueChange={(v) => setForm({ ...form, mode: v, reason: v === 'remove' ? 'damaged' : v === 'set' ? 'correction' : 'received' })}>
                <SelectTrigger id="st-mode"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="add">Add</SelectItem>
                  <SelectItem value="remove">Remove</SelectItem>
                  <SelectItem value="set">Set to an exact count</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="st-qty">Quantity</Label>
              <Input id="st-qty" inputMode="numeric" value={form.qty} onChange={(e) => setForm({ ...form, qty: e.target.value })} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="st-reason">Reason</Label>
              <Select value={form.reason} onValueChange={(v) => setForm({ ...form, reason: v })}>
                <SelectTrigger id="st-reason"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {['received', 'returned', 'damaged', 'correction', 'other'].map((r) => <SelectItem key={r} value={r}>{REASONS[r]}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="st-alert">Alert me at</Label>
              <Input id="st-alert" inputMode="numeric" placeholder="No alert" value={form.alert} onChange={(e) => setForm({ ...form, alert: e.target.value })} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="st-war">Warranty (months)</Label>
              <Input id="st-war" inputMode="numeric" placeholder="Not stated" value={form.warranty} onChange={(e) => setForm({ ...form, warranty: e.target.value })} />
              <p className="text-xs text-muted-foreground">Enter 0 if there’s no warranty.</p>
            </div>
            <div className="space-y-1.5 sm:col-span-2">
              <Label htmlFor="st-note">Note{['correction', 'other'].includes(form.reason) ? ' (required)' : ''}</Label>
              <Textarea id="st-note" rows={2} placeholder="e.g. GRN number, invoice or what happened" value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} />
            </div>
          </div>
          {preview !== null && (
            <p className={preview < 0 ? 'text-sm text-destructive' : 'text-sm text-muted-foreground'}>
              {preview < 0 ? 'Stock can’t go below 0.' : `New stock: ${preview}`}
            </p>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setEditing(null)}>Cancel</Button>
            <Button onClick={save} disabled={busy || (preview !== null && preview < 0)}>{busy ? 'Saving…' : 'Save'}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Sheet open={!!history} onOpenChange={(o) => !o && setHistory(null)}>
        <SheetContent className="w-full overflow-y-auto sm:max-w-md">
          <SheetHeader><SheetTitle>Stock history — {history?.name}</SheetTitle></SheetHeader>
          <ul className="mt-4 divide-y">
            {moves.isLoading && <li className="py-3 text-muted-foreground">Loading…</li>}
            {moves.data?.length === 0 && <li className="py-3 text-muted-foreground">No changes recorded yet.</li>}
            {moves.data?.map((m) => (
              <li key={m.id} className="flex items-start justify-between gap-3 py-3">
                <div>
                  <p className="font-medium">{REASONS[m.reason] ?? m.reason}</p>
                  <p className="text-xs text-muted-foreground">{new Date(m.created_at).toLocaleString('en-IN')}{m.note ? ` · ${m.note}` : ''}</p>
                </div>
                <div className="text-right tabular-nums">
                  <p className={m.change < 0 ? 'text-destructive' : 'text-verified'}>{m.change > 0 ? `+${m.change}` : m.change}</p>
                  <p className="text-xs text-muted-foreground">left {m.balance_after ?? '—'}</p>
                </div>
              </li>
            ))}
          </ul>
        </SheetContent>
      </Sheet>
    </div>
  );
};

export default SellerStock;
