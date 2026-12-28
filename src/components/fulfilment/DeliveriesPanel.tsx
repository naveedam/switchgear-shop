/* eslint-disable @typescript-eslint/no-explicit-any -- tables not in generated types yet */
import React, { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, CheckCircle2, PackageCheck, Truck } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Textarea } from '@/components/ui/textarea';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { useToast } from '@/hooks/use-toast';
import { db } from '@/hooks/useWorkspace';
import { useOrderLines } from './DispatchDialog';

interface Shipment {
  id: string; shipment_number: string; carrier_name: string | null; tracking_number: string | null; tracking_url: string | null;
  eway_bill_number: string | null; dispatched_at: string; status: string; received_at: string | null; receipt_note: string | null;
  shipment_items: { id: string; order_item_id: string; quantity: number; quantity_received: number | null; quantity_damaged: number; remark: string | null }[];
}
interface Match { order_item_id: string; product_name: string; ordered: number; received: number; invoiced: number; po_unit_price: number; invoice_unit_price: number | null; issue: string | null }

const inr = (n: number) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 }).format(Number(n));
const STATUS: Record<string, { label: string; variant: 'default' | 'secondary' | 'destructive' }> = {
  in_transit: { label: 'On the way', variant: 'secondary' },
  received: { label: 'Received', variant: 'default' },
  received_with_issues: { label: 'Received with issues', variant: 'destructive' },
};

/** Deliveries for one supplier's part of an order: shipments, goods receipt (buyer) and the invoice check. */
const DeliveriesPanel: React.FC<{ sellerOrderId: string; role: 'buyer' | 'seller' }> = ({ sellerOrderId, role }) => {
  const { toast } = useToast();
  const qc = useQueryClient();
  const [receiving, setReceiving] = useState<Shipment | null>(null);
  const [rows, setRows] = useState<Record<string, { received: string; damaged: string; remark: string }>>({});
  const [note, setNote] = useState('');
  const [showMatch, setShowMatch] = useState(false);

  const shipments = useQuery({
    queryKey: ['shipments', sellerOrderId],
    queryFn: async (): Promise<Shipment[]> => {
      const { data, error } = await db.from('shipments').select('*, shipment_items(*)').eq('seller_order_id', sellerOrderId).order('dispatched_at');
      if (error) throw error;
      return data ?? [];
    },
  });
  const lines = useOrderLines(sellerOrderId);
  const match = useQuery({
    enabled: showMatch,
    queryKey: ['invoice-match', sellerOrderId],
    queryFn: async (): Promise<Match[]> => {
      const { data, error } = await db.rpc('invoice_match', { p_so: sellerOrderId });
      if (error) throw error;
      return data ?? [];
    },
  });

  const nameOf = (orderItemId: string) => lines.data?.find((l) => l.order_item_id === orderItemId)?.product_name ?? 'Item';

  const openReceive = (s: Shipment) => {
    setRows(Object.fromEntries(s.shipment_items.map((i) => [i.id, { received: String(i.quantity), damaged: '0', remark: '' }])));
    setNote(''); setReceiving(s);
  };
  const confirm = async () => {
    if (!receiving) return;
    const p_lines = receiving.shipment_items.map((i) => ({
      shipment_item_id: i.id, received: Number(rows[i.id]?.received) || 0, damaged: Number(rows[i.id]?.damaged) || 0, remark: rows[i.id]?.remark || null,
    }));
    const { data, error } = await db.rpc('confirm_receipt', { p_shipment: receiving.id, p_lines, p_note: note || null });
    if (error) return toast({ title: 'Not saved', description: error.message, variant: 'destructive' });
    toast({ title: data === 'received' ? 'Delivery received' : 'Saved with issues', description: data === 'received' ? undefined : 'The supplier can send replacements for damaged or missing items.' });
    setReceiving(null);
    ['shipments', 'order-lines', 'invoice-match'].forEach((k) => qc.invalidateQueries({ queryKey: [k, sellerOrderId] }));
    qc.invalidateQueries({ queryKey: ['orders'] });
  };

  const list = shipments.data ?? [];
  const totalOrdered = (lines.data ?? []).reduce((s, l) => s + l.ordered, 0);
  const totalReceived = (lines.data ?? []).reduce((s, l) => s + l.received, 0);

  return (
    <div className="mt-3 space-y-2">
      {lines.data && totalOrdered > 0 && (
        <p className="text-xs text-muted-foreground">Received {totalReceived} of {totalOrdered} units{list.length ? ` in ${list.length} deliver${list.length === 1 ? 'y' : 'ies'}` : ''}</p>
      )}
      {list.map((s) => (
        <div key={s.id} className="rounded-md border bg-background p-2 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="flex items-center gap-1.5 font-medium"><Truck className="h-3.5 w-3.5" />{s.shipment_number}
              <Badge variant={STATUS[s.status]?.variant ?? 'secondary'} className="text-[10px]">{STATUS[s.status]?.label ?? s.status}</Badge></span>
            <span className="text-muted-foreground">
              {new Date(s.dispatched_at).toLocaleDateString('en-IN')}{s.carrier_name ? ` · ${s.carrier_name}` : ''}
              {s.tracking_number ? ` · LR ${s.tracking_number}` : ''}{s.eway_bill_number ? ` · EWB ${s.eway_bill_number}` : ''}
            </span>
          </div>
          <ul className="mt-1 text-muted-foreground">
            {s.shipment_items.map((i) => (
              <li key={i.id}>
                {nameOf(i.order_item_id)} × {Number(i.quantity)}
                {i.quantity_received != null && (Number(i.quantity_received) < Number(i.quantity) || Number(i.quantity_damaged) > 0)
                  ? <span className="text-destructive"> — received {Number(i.quantity_received)}{Number(i.quantity_damaged) ? `, ${Number(i.quantity_damaged)} damaged` : ''}{i.remark ? ` (${i.remark})` : ''}</span> : null}
              </li>
            ))}
          </ul>
          {s.tracking_url && <a href={s.tracking_url} target="_blank" rel="noopener noreferrer" className="text-primary underline">Track</a>}
          {role === 'buyer' && s.status === 'in_transit' && (
            <Button size="sm" className="mt-2 h-7" onClick={() => openReceive(s)}><PackageCheck className="mr-1 h-3.5 w-3.5" />Confirm receipt</Button>
          )}
        </div>
      ))}

      <button type="button" className="text-xs text-primary underline" onClick={() => setShowMatch((v) => !v)} aria-expanded={showMatch}>
        {showMatch ? 'Hide invoice check' : 'Check invoice against order and delivery'}
      </button>
      {showMatch && (
        <div className="overflow-x-auto rounded-md border bg-background">
          {match.isLoading ? <p className="p-2 text-xs text-muted-foreground">Checking…</p> : (
            <table className="w-full text-xs">
              <thead className="bg-muted/50 text-left">
                <tr><th className="p-2 font-medium">Item</th><th className="p-2 text-right font-medium">Ordered</th><th className="p-2 text-right font-medium">Received</th>
                  <th className="p-2 text-right font-medium">Invoiced</th><th className="p-2 text-right font-medium">Order price</th><th className="p-2 text-right font-medium">Invoice price</th><th className="p-2 font-medium">Check</th></tr>
              </thead>
              <tbody>
                {(match.data ?? []).map((m) => (
                  <tr key={m.order_item_id} className="border-t">
                    <td className="p-2">{m.product_name}</td>
                    <td className="p-2 text-right tabular-nums">{Number(m.ordered)}</td>
                    <td className="p-2 text-right tabular-nums">{Number(m.received)}</td>
                    <td className="p-2 text-right tabular-nums">{Number(m.invoiced)}</td>
                    <td className="p-2 text-right tabular-nums">{inr(m.po_unit_price)}</td>
                    <td className="p-2 text-right tabular-nums">{m.invoice_unit_price != null ? inr(m.invoice_unit_price) : '—'}</td>
                    <td className="p-2">
                      {m.issue
                        ? <span className={`flex items-center gap-1 ${/more than|differs|before/.test(m.issue) ? 'text-destructive' : 'text-muted-foreground'}`}><AlertTriangle className="h-3 w-3 shrink-0" />{m.issue}</span>
                        : <span className="flex items-center gap-1 text-verified"><CheckCircle2 className="h-3 w-3" />Matches</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          <p className="border-t p-2 text-[11px] text-muted-foreground">Compares GST invoices the supplier raised on this platform. Uploaded PDF invoices aren’t read.</p>
        </div>
      )}

      <Dialog open={!!receiving} onOpenChange={(o) => !o && setReceiving(null)}>
        <DialogContent className="max-w-xl">
          <DialogHeader>
            <DialogTitle>Confirm receipt — {receiving?.shipment_number}</DialogTitle>
            <DialogDescription>Enter what actually arrived in good condition. Anything short or damaged is reported to the supplier.</DialogDescription>
          </DialogHeader>
          {receiving && (
            <div className="space-y-3">
              {receiving.shipment_items.map((i) => (
                <div key={i.id} className="grid grid-cols-[1fr_5rem_5rem] items-end gap-2 text-sm">
                  <div className="min-w-0"><p className="truncate font-medium">{nameOf(i.order_item_id)}</p><p className="text-xs text-muted-foreground">Sent {Number(i.quantity)}</p></div>
                  <div><Label htmlFor={`r-${i.id}`} className="text-xs">Good</Label>
                    <Input id={`r-${i.id}`} className="h-8 text-right" inputMode="decimal" value={rows[i.id]?.received ?? ''}
                      onChange={(e) => setRows({ ...rows, [i.id]: { ...rows[i.id], received: e.target.value.replace(/[^\d.]/g, '') } })} /></div>
                  <div><Label htmlFor={`d-${i.id}`} className="text-xs">Damaged</Label>
                    <Input id={`d-${i.id}`} className="h-8 text-right" inputMode="decimal" value={rows[i.id]?.damaged ?? ''}
                      onChange={(e) => setRows({ ...rows, [i.id]: { ...rows[i.id], damaged: e.target.value.replace(/[^\d.]/g, '') } })} /></div>
                  {(Number(rows[i.id]?.received) < Number(i.quantity) || Number(rows[i.id]?.damaged) > 0) && (
                    <Input aria-label="What was wrong" className="col-span-3 h-8" placeholder="What was wrong?" value={rows[i.id]?.remark ?? ''}
                      onChange={(e) => setRows({ ...rows, [i.id]: { ...rows[i.id], remark: e.target.value } })} />
                  )}
                </div>
              ))}
              <div><Label htmlFor="rcpt-note">Note (optional)</Label><Textarea id="rcpt-note" rows={2} value={note} onChange={(e) => setNote(e.target.value)} /></div>
            </div>
          )}
          <DialogFooter><Button variant="outline" onClick={() => setReceiving(null)}>Cancel</Button><Button onClick={confirm}>Confirm receipt</Button></DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
};

export default DeliveriesPanel;
