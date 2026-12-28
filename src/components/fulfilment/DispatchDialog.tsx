/* eslint-disable @typescript-eslint/no-explicit-any -- RPCs not in generated types yet */
import React, { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { useToast } from '@/hooks/use-toast';
import { db } from '@/hooks/useWorkspace';

export interface OrderLine {
  order_item_id: string; product_name: string; ordered: number; unit_price: number;
  dispatched: number; received: number; damaged: number; in_transit: number; to_dispatch: number;
}

export const useOrderLines = (sellerOrderId: string | null, enabled = true) =>
  useQuery({
    enabled: !!sellerOrderId && enabled,
    queryKey: ['order-lines', sellerOrderId],
    queryFn: async (): Promise<OrderLine[]> => {
      const { data, error } = await db.rpc('seller_order_lines', { p_so: sellerOrderId });
      if (error) throw error;
      return (data ?? []).map((l: any) => ({ ...l, ordered: Number(l.ordered), dispatched: Number(l.dispatched), received: Number(l.received),
        damaged: Number(l.damaged), in_transit: Number(l.in_transit), to_dispatch: Number(l.to_dispatch) }));
    },
  });

/** Supplier sends some or all of an order. Each dispatch becomes a shipment the buyer confirms. */
const DispatchDialog: React.FC<{ sellerOrderId: string | null; onClose: () => void; onDone: () => void }> = ({ sellerOrderId, onClose, onDone }) => {
  const { toast } = useToast();
  const lines = useOrderLines(sellerOrderId);
  const [qty, setQty] = useState<Record<string, string>>({});
  const [f, setF] = useState({ carrier: '', tracking: '', url: '', eway: '' });
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (lines.data) setQty(Object.fromEntries(lines.data.map((l) => [l.order_item_id, l.to_dispatch ? String(l.to_dispatch) : '0'])));
  }, [lines.data]);

  const send = async () => {
    const items = Object.entries(qty).map(([order_item_id, q]) => ({ order_item_id, quantity: Number(q) || 0 })).filter((i) => i.quantity > 0);
    if (!items.length) return toast({ title: 'Enter a quantity for at least one item', variant: 'destructive' });
    if (f.eway && !/^\d{12}$/.test(f.eway.replace(/\s/g, ''))) return toast({ title: 'E-way bill number has 12 digits', variant: 'destructive' });
    setBusy(true);
    const { error } = await db.rpc('create_shipment', {
      p_so: sellerOrderId, p_items: items, p_carrier: f.carrier || null, p_tracking: f.tracking || null,
      p_tracking_url: f.url || null, p_eway: f.eway || null,
    });
    setBusy(false);
    if (error) return toast({ title: 'Not dispatched', description: error.message, variant: 'destructive' });
    toast({ title: 'Dispatched', description: 'The buyer will confirm what arrives.' });
    setF({ carrier: '', tracking: '', url: '', eway: '' });
    onDone();
  };

  const pending = (lines.data ?? []).filter((l) => l.to_dispatch > 0);

  return (
    <Dialog open={!!sellerOrderId} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle>Dispatch items</DialogTitle>
          <DialogDescription>Send everything at once or in parts. Damaged items the buyer reports can be sent again.</DialogDescription>
        </DialogHeader>
        {lines.isLoading ? <p className="text-sm text-muted-foreground">Loading…</p> : pending.length === 0 ? (
          <p className="text-sm text-muted-foreground">Everything on this order has been dispatched.</p>
        ) : (
          <div className="space-y-4">
            <ul className="divide-y rounded-md border">
              {pending.map((l) => (
                <li key={l.order_item_id} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
                  <span className="min-w-0">
                    <span className="block truncate font-medium">{l.product_name}</span>
                    <span className="text-xs text-muted-foreground">Ordered {l.ordered} · sent {l.dispatched}{l.damaged ? ` · ${l.damaged} damaged` : ''} · {l.to_dispatch} to send</span>
                  </span>
                  <Input aria-label={`Quantity of ${l.product_name}`} className="h-8 w-20 text-right" inputMode="decimal"
                    value={qty[l.order_item_id] ?? ''} onChange={(e) => setQty({ ...qty, [l.order_item_id]: e.target.value.replace(/[^\d.]/g, '') })} />
                </li>
              ))}
            </ul>
            <div className="grid gap-3 sm:grid-cols-2">
              <div><Label htmlFor="d-carrier">Transporter</Label><Input id="d-carrier" value={f.carrier} onChange={(e) => setF({ ...f, carrier: e.target.value })} placeholder="e.g. VRL, own vehicle" /></div>
              <div><Label htmlFor="d-lr">LR / tracking number</Label><Input id="d-lr" value={f.tracking} onChange={(e) => setF({ ...f, tracking: e.target.value })} /></div>
              <div><Label htmlFor="d-eway">E-way bill number</Label><Input id="d-eway" inputMode="numeric" value={f.eway} onChange={(e) => setF({ ...f, eway: e.target.value })} placeholder="12 digits, if needed" /></div>
              <div><Label htmlFor="d-url">Tracking link</Label><Input id="d-url" value={f.url} onChange={(e) => setF({ ...f, url: e.target.value })} placeholder="optional" /></div>
            </div>
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Close</Button>
          {pending.length > 0 && <Button onClick={send} disabled={busy}>{busy ? 'Dispatching…' : 'Dispatch'}</Button>}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

export default DispatchDialog;
