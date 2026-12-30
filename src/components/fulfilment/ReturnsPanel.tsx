import React, { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Undo2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { useToast } from '@/hooks/use-toast';
import { db } from '@/hooks/useWorkspace';
import { useAuth } from '@/contexts/AuthContext';

interface ReturnItem { id: string; order_item_id: string; quantity: number; unit_price: number; quantity_received: number | null; restocked: number; condition_note: string | null; order_items: { products: { name: string } | null } | null }
interface Ret {
  id: string; return_number: string; seller_order_id: string; status: string; reason: string; note: string | null;
  wanted_resolution: string; resolution: string | null; amount: number; settled_amount: number | null; settlement_ref: string | null;
  seller_note: string | null; pickup_details: string | null; created_at: string; return_items: ReturnItem[];
}
interface Line { order_item_id: string; product_name: string; ordered: number; returnable: number; unit_price: number }

const inr = (n: number) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 }).format(Number(n));
export const RETURN_REASON: Record<string, string> = {
  damaged: 'Arrived damaged', wrong_item: 'Wrong item sent', not_as_described: 'Not as described', defective: 'Doesn’t work',
  excess: 'Ordered too many', other: 'Something else',
};
const RESOLUTION: Record<string, string> = { refund: 'Refund', credit_note: 'Credit note', replacement: 'Replacement' };
const STATUS: Record<string, { label: string; variant: 'default' | 'secondary' | 'destructive' | 'outline' }> = {
  requested: { label: 'Waiting for supplier', variant: 'secondary' }, approved: { label: 'Approved — awaiting pickup', variant: 'default' },
  rejected: { label: 'Not accepted', variant: 'destructive' }, picked_up: { label: 'Picked up', variant: 'default' },
  received: { label: 'Received by supplier', variant: 'default' }, closed: { label: 'Settled', variant: 'outline' },
  cancelled: { label: 'Cancelled', variant: 'outline' },
};

type Step = null | { kind: 'request' } | { kind: 'approve' | 'reject' | 'picked_up' | 'receive' | 'close'; ret: Ret };

/**
 * Returns for one supplier order (buyer or seller view), or — with no sellerOrderId — every return
 * for the signed-in supplier.
 */
const ReturnsPanel: React.FC<{ sellerOrderId?: string; role: 'buyer' | 'seller'; openOnly?: boolean }> = ({ sellerOrderId, role, openOnly }) => {
  const { toast } = useToast();
  const { user } = useAuth();
  const qc = useQueryClient();
  const [step, setStep] = useState<Step>(null);
  const [busy, setBusy] = useState(false);
  const [qty, setQty] = useState<Record<string, string>>({});
  const [f, setF] = useState({ reason: 'damaged', wanted: 'refund', note: '', ref: '', amount: '', resolution: 'refund' });
  const [recv, setRecv] = useState<Record<string, { received: string; restock: string; note: string }>>({});

  const returns = useQuery({
    queryKey: ['returns', sellerOrderId ?? `mine-${role}`, openOnly],
    queryFn: async (): Promise<Ret[]> => {
      let q = db.from('return_requests').select('*, return_items(*, order_items(products(name)))').order('created_at', { ascending: false });
      if (sellerOrderId) q = q.eq('seller_order_id', sellerOrderId);
      else if (user) q = q.eq(role === 'seller' ? 'seller_id' : 'buyer_id', user.id);
      if (openOnly) q = q.not('status', 'in', '(closed,cancelled,rejected)');
      const { data, error } = await q;
      if (error) throw error;
      return data ?? [];
    },
  });
  const lines = useQuery({
    enabled: role === 'buyer' && !!sellerOrderId,
    queryKey: ['returnable', sellerOrderId],
    queryFn: async (): Promise<Line[]> => {
      const { data, error } = await db.rpc('returnable_lines', { p_seller_order: sellerOrderId });
      if (error) throw error;
      return data ?? [];
    },
  });
  const canRequest = role === 'buyer' && (lines.data ?? []).some((l) => Number(l.returnable) > 0);

  const done = (title: string) => {
    toast({ title });
    setStep(null);
    qc.invalidateQueries({ queryKey: ['returns'] });
    qc.invalidateQueries({ queryKey: ['returnable'] });
    qc.invalidateQueries({ queryKey: ['my-stock'] });
  };
  const run = async (fn: () => PromiseLike<{ error: { message: string } | null }>, ok: string) => {
    setBusy(true);
    const { error } = await fn();
    setBusy(false);
    if (error) return toast({ title: 'Not done', description: error.message, variant: 'destructive' });
    done(ok);
  };

  const openStep = (s: Step) => {
    setF({ reason: 'damaged', wanted: 'refund', note: '', ref: '', amount: s && 'ret' in s ? String(s.ret.amount) : '', resolution: s && 'ret' in s ? s.ret.wanted_resolution : 'refund' });
    setQty({});
    if (s && s.kind === 'receive') setRecv(Object.fromEntries(s.ret.return_items.map((i) => [i.id, { received: String(i.quantity), restock: String(i.quantity), note: '' }])));
    setStep(s);
  };

  const submit = () => {
    if (!step) return;
    if (step.kind === 'request') {
      const items = Object.entries(qty).map(([id, v]) => ({ order_item_id: id, quantity: Number(v) || 0 })).filter((i) => i.quantity > 0);
      if (!items.length) return toast({ title: 'Enter how many of each item you’re returning', variant: 'destructive' });
      return run(() => db.rpc('request_return', { p_seller_order: sellerOrderId, p_items: items, p_reason: f.reason, p_note: f.note || null, p_wanted: f.wanted }), 'Return requested');
    }
    const r = step.ret;
    if (step.kind === 'receive') {
      const items = r.return_items.map((i) => ({ return_item_id: i.id, received: Number(recv[i.id]?.received || 0), restock: Number(recv[i.id]?.restock || 0), note: recv[i.id]?.note || null }));
      return run(() => db.rpc('receive_return', { p_id: r.id, p_items: items }), 'Return received');
    }
    return run(() => db.rpc('update_return', {
      p_id: r.id, p_action: step.kind, p_note: f.note || null,
      p_resolution: step.kind === 'close' ? f.resolution : null,
      p_amount: step.kind === 'close' && f.resolution !== 'replacement' ? Number(f.amount) : null,
      p_ref: f.ref || null,
    }), { approve: 'Return approved', reject: 'Return rejected', picked_up: 'Marked as picked up', close: 'Return settled' }[step.kind]);
  };

  const list = returns.data ?? [];
  if (!list.length && !canRequest) return returns.isLoading || !openOnly ? null : <p className="text-muted-foreground">No open returns.</p>;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        {list.length > 0 && <h4 className="font-medium">Returns</h4>}
        {canRequest && <Button size="sm" variant="outline" onClick={() => openStep({ kind: 'request' })}><Undo2 className="mr-1 h-4 w-4" />Request a return</Button>}
      </div>

      {list.map((r) => (
        <div key={r.id} className="space-y-2 rounded-md border p-3 text-sm">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="font-medium">{r.return_number} · {RETURN_REASON[r.reason]} · {inr(r.amount)}</p>
            <Badge variant={STATUS[r.status]?.variant}>{STATUS[r.status]?.label ?? r.status}</Badge>
          </div>
          <ul className="text-muted-foreground">
            {r.return_items.map((i) => (
              <li key={i.id}>
                {i.quantity} × {i.order_items?.products?.name ?? 'Item'}
                {i.quantity_received != null && ` — received ${i.quantity_received}, back in stock ${i.restocked}${i.condition_note ? ` (${i.condition_note})` : ''}`}
              </li>
            ))}
          </ul>
          <p className="text-muted-foreground">
            Buyer wants: {RESOLUTION[r.wanted_resolution]}{r.note ? ` · “${r.note}”` : ''}
            {r.pickup_details ? ` · Pickup: ${r.pickup_details}` : ''}
            {r.seller_note ? ` · Supplier: ${r.seller_note}` : ''}
          </p>
          {r.status === 'closed' && (
            <p>{RESOLUTION[r.resolution!]}{r.resolution !== 'replacement' ? ` of ${inr(r.settled_amount ?? 0)}` : ''} · {r.settlement_ref}</p>
          )}
          <div className="flex flex-wrap gap-2">
            {role === 'buyer' && ['requested', 'approved'].includes(r.status) && (
              <Button size="sm" variant="ghost" disabled={busy} onClick={() => window.confirm('Cancel this return?') && run(() => db.rpc('cancel_return', { p_id: r.id }), 'Return cancelled')}>Cancel return</Button>
            )}
            {role === 'seller' && r.status === 'requested' && (<>
              <Button size="sm" onClick={() => openStep({ kind: 'approve', ret: r })}>Approve</Button>
              <Button size="sm" variant="outline" onClick={() => openStep({ kind: 'reject', ret: r })}>Reject</Button>
            </>)}
            {role === 'seller' && r.status === 'approved' && (<>
              <Button size="sm" variant="outline" onClick={() => openStep({ kind: 'picked_up', ret: r })}>Mark picked up</Button>
              <Button size="sm" onClick={() => openStep({ kind: 'receive', ret: r })}>Record what arrived</Button>
            </>)}
            {role === 'seller' && r.status === 'picked_up' && <Button size="sm" onClick={() => openStep({ kind: 'receive', ret: r })}>Record what arrived</Button>}
            {role === 'seller' && r.status === 'received' && <Button size="sm" onClick={() => openStep({ kind: 'close', ret: r })}>Settle</Button>}
          </div>
        </div>
      ))}

      <Dialog open={!!step} onOpenChange={(o) => !o && setStep(null)}>
        <DialogContent className="max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{step && { request: 'Request a return', approve: 'Approve return', reject: 'Reject return', picked_up: 'Mark picked up', receive: 'Record what arrived', close: 'Settle return' }[step.kind]}</DialogTitle>
            {step?.kind === 'request' && <DialogDescription>Returns are accepted within 30 days of delivery. The supplier approves the return before pickup.</DialogDescription>}
            {step?.kind === 'receive' && <DialogDescription>“Back in stock” goes back into your sellable stock. Leave damaged units out.</DialogDescription>}
          </DialogHeader>

          {step?.kind === 'request' && (
            <div className="space-y-4">
              <div className="space-y-2">
                {(lines.data ?? []).filter((l) => Number(l.returnable) > 0).map((l) => (
                  <div key={l.order_item_id} className="flex items-center justify-between gap-3">
                    <Label htmlFor={`rq-${l.order_item_id}`} className="font-normal">{l.product_name} <span className="text-muted-foreground">(up to {l.returnable})</span></Label>
                    <Input id={`rq-${l.order_item_id}`} className="w-20" inputMode="numeric" value={qty[l.order_item_id] ?? ''} onChange={(e) => setQty({ ...qty, [l.order_item_id]: e.target.value })} />
                  </div>
                ))}
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-1.5"><Label htmlFor="rq-reason">Reason</Label>
                  <Select value={f.reason} onValueChange={(v) => setF({ ...f, reason: v })}>
                    <SelectTrigger id="rq-reason"><SelectValue /></SelectTrigger>
                    <SelectContent>{Object.entries(RETURN_REASON).map(([k, v]) => <SelectItem key={k} value={k}>{v}</SelectItem>)}</SelectContent>
                  </Select></div>
                <div className="space-y-1.5"><Label htmlFor="rq-want">You’d like</Label>
                  <Select value={f.wanted} onValueChange={(v) => setF({ ...f, wanted: v })}>
                    <SelectTrigger id="rq-want"><SelectValue /></SelectTrigger>
                    <SelectContent>{Object.entries(RESOLUTION).map(([k, v]) => <SelectItem key={k} value={k}>{v}</SelectItem>)}</SelectContent>
                  </Select></div>
              </div>
              <div className="space-y-1.5"><Label htmlFor="rq-note">What happened{f.reason === 'other' ? ' (required)' : ''}</Label>
                <Textarea id="rq-note" rows={3} value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></div>
            </div>
          )}

          {(step?.kind === 'approve' || step?.kind === 'picked_up') && (
            <div className="space-y-4">
              <div className="space-y-1.5"><Label htmlFor="rt-ref">Pickup details</Label>
                <Input id="rt-ref" placeholder="e.g. Our van, Friday morning / courier AWB" value={f.ref} onChange={(e) => setF({ ...f, ref: e.target.value })} /></div>
              {step.kind === 'approve' && <div className="space-y-1.5"><Label htmlFor="rt-note">Note to buyer</Label>
                <Textarea id="rt-note" rows={2} value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></div>}
            </div>
          )}

          {step?.kind === 'reject' && (
            <div className="space-y-1.5"><Label htmlFor="rt-why">Reason (the buyer sees this)</Label>
              <Textarea id="rt-why" rows={3} value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></div>
          )}

          {step?.kind === 'receive' && (
            <div className="space-y-3">
              {step.ret.return_items.map((i) => (
                <div key={i.id} className="space-y-2 rounded-md border p-2">
                  <p className="text-sm font-medium">{i.order_items?.products?.name} — {i.quantity} sent back</p>
                  <div className="grid grid-cols-3 gap-2">
                    <div className="space-y-1"><Label htmlFor={`rc-r-${i.id}`} className="text-xs">Received</Label>
                      <Input id={`rc-r-${i.id}`} inputMode="numeric" value={recv[i.id]?.received ?? ''} onChange={(e) => setRecv({ ...recv, [i.id]: { ...recv[i.id], received: e.target.value } })} /></div>
                    <div className="space-y-1"><Label htmlFor={`rc-s-${i.id}`} className="text-xs">Back in stock</Label>
                      <Input id={`rc-s-${i.id}`} inputMode="numeric" value={recv[i.id]?.restock ?? ''} onChange={(e) => setRecv({ ...recv, [i.id]: { ...recv[i.id], restock: e.target.value } })} /></div>
                    <div className="space-y-1"><Label htmlFor={`rc-n-${i.id}`} className="text-xs">Condition</Label>
                      <Input id={`rc-n-${i.id}`} value={recv[i.id]?.note ?? ''} onChange={(e) => setRecv({ ...recv, [i.id]: { ...recv[i.id], note: e.target.value } })} /></div>
                  </div>
                </div>
              ))}
            </div>
          )}

          {step?.kind === 'close' && (
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5"><Label htmlFor="cl-res">Settle by</Label>
                <Select value={f.resolution} onValueChange={(v) => setF({ ...f, resolution: v })}>
                  <SelectTrigger id="cl-res"><SelectValue /></SelectTrigger>
                  <SelectContent>{Object.entries(RESOLUTION).map(([k, v]) => <SelectItem key={k} value={k}>{v}</SelectItem>)}</SelectContent>
                </Select></div>
              {f.resolution !== 'replacement' && <div className="space-y-1.5"><Label htmlFor="cl-amt">Amount (up to {inr(step.ret.amount)})</Label>
                <Input id="cl-amt" inputMode="decimal" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} /></div>}
              <div className="space-y-1.5 sm:col-span-2"><Label htmlFor="cl-ref">{f.resolution === 'refund' ? 'Refund reference (UTR)' : f.resolution === 'credit_note' ? 'Credit note number' : 'Replacement shipment or note'}</Label>
                <Input id="cl-ref" value={f.ref} onChange={(e) => setF({ ...f, ref: e.target.value })} /></div>
            </div>
          )}

          <DialogFooter>
            <Button variant="outline" onClick={() => setStep(null)}>Back</Button>
            <Button onClick={submit} disabled={busy}>{busy ? 'Saving…' : step?.kind === 'request' ? 'Send request' : step?.kind === 'reject' ? 'Reject' : 'Save'}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
};

export default ReturnsPanel;
