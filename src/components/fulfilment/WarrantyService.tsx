import React, { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ShieldCheck, Wrench } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { useToast } from '@/hooks/use-toast';
import { useAuth } from '@/contexts/AuthContext';
import { db } from '@/hooks/useWorkspace';

interface Line { order_item_id: string; product_id: string; product_name: string; quantity: number; registered: number; warranty_months: number | null; delivered_on: string | null }
export interface Warranty { id: string; warranty_number: string; order_item_id: string; product_id: string; serial_number: string | null; starts_on: string; months: number; expires_on: string; status: string; products?: { name: string } | null }
interface Service {
  id: string; request_number: string; order_item_id: string; warranty_id: string | null; in_warranty: boolean; issue_type: string; description: string;
  site_address: string; site_contact: string; site_phone: string; preferred_date: string | null; status: string; visit_date: string | null;
  technician_name: string | null; technician_phone: string | null; charge: number | null; supplier_note: string | null; resolution: string | null;
  rating: number | null; buyer_feedback: string | null; reopen_count: number; created_at: string; products?: { name: string } | null;
}

export const ISSUE: Record<string, string> = {
  not_working: 'Not working', tripping: 'Tripping / cutting off', noise_heat: 'Noise, heat or smell',
  physical_damage: 'Physical damage', maintenance: 'Routine maintenance', other: 'Something else',
};
const SVC_STATUS: Record<string, [string, 'default' | 'secondary' | 'destructive' | 'outline']> = {
  open: ['Waiting for supplier', 'secondary'], scheduled: ['Visit booked', 'default'], resolved: ['Fixed — please confirm', 'default'],
  closed: ['Closed', 'outline'], declined: ['Declined', 'destructive'], cancelled: ['Cancelled', 'outline'],
};
const fmt = (d: string) => new Date(d + (d.length === 10 ? 'T00:00:00' : '')).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
const today = () => new Date().toISOString().slice(0, 10);
export const warrantyState = (w: Warranty) => {
  if (w.status !== 'active') return { label: 'Void', variant: 'outline' as const };
  const days = Math.round((new Date(w.expires_on + 'T00:00:00').getTime() - Date.now()) / 86400000);
  if (days < 0) return { label: `Expired ${fmt(w.expires_on)}`, variant: 'outline' as const };
  if (days <= 60) return { label: `Ends ${fmt(w.expires_on)}`, variant: 'destructive' as const };
  return { label: `Valid till ${fmt(w.expires_on)}`, variant: 'default' as const };
};

// ------------------------------------------------- brand service contact
interface BrandService { brand_name: string; service_phone: string | null; service_email: string | null; service_url: string | null; service_hours: string | null; service_note: string | null; model_number: string | null }

/** Shown first in a service request: warranty claims usually go to the brand, not the dealer. */
const BrandServiceBox: React.FC<{ productId: string; warranty?: Warranty; onDone: () => void }> = ({ productId, warranty, onDone }) => {
  const q = useQuery({ queryKey: ['brand-service-for', productId], queryFn: async (): Promise<BrandService | null> => {
    const { data, error } = await db.rpc('brand_service_for', { p_product: productId }); if (error) throw error; return data?.[0] ?? null;
  } });
  const b = q.data;
  if (!b || !(b.service_phone || b.service_email || b.service_url)) return null;
  const inWarranty = !!warranty && new Date(warranty.expires_on + 'T23:59:59') >= new Date();
  return (
    <div className="space-y-2 rounded-lg border bg-muted/40 p-3 text-sm">
      <p className="font-medium">{inWarranty ? `Under warranty? ${b.brand_name} service is usually fastest` : `Contact ${b.brand_name} service`}</p>
      <ul className="space-y-0.5">
        {b.service_phone && <li>Helpline: <a className="text-primary underline" href={`tel:${b.service_phone.replace(/[^\d+]/g, '')}`}>{b.service_phone}</a>{b.service_hours ? ` · ${b.service_hours}` : ''}</li>}
        {b.service_email && <li>Email: <a className="text-primary underline" href={`mailto:${b.service_email}`}>{b.service_email}</a></li>}
        {b.service_url && <li><a className="text-primary underline" href={b.service_url} target="_blank" rel="noopener noreferrer">Raise a complaint on the {b.brand_name} website</a></li>}
      </ul>
      <p className="text-muted-foreground">
        Quote: {[b.model_number && `model ${b.model_number}`, warranty?.serial_number && `serial ${warranty.serial_number}`, warranty && `warranty till ${fmt(warranty.expires_on)}`].filter(Boolean).join(', ') || 'the model and your invoice'}.
        {b.service_note ? ` ${b.service_note}` : ''}
      </p>
      <div className="flex flex-wrap items-center gap-2 pt-1">
        <Button size="sm" variant="outline" onClick={onDone}>I’ll contact {b.brand_name}</Button>
        <span className="text-xs text-muted-foreground">Or fill in the form below to ask the supplier (paid service or maintenance contract).</span>
      </div>
    </div>
  );
};

// ------------------------------------------------------------ dialogs
type Step =
  | null
  | { kind: 'register'; line: Line }
  | { kind: 'request'; orderItemId: string; productId: string; productName: string; warranty?: Warranty }
  | { kind: 'schedule' | 'resolve' | 'decline' | 'close' | 'reopen'; svc: Service };

const useServiceActions = () => {
  const { toast } = useToast();
  const qc = useQueryClient();
  const [step, setStep] = useState<Step>(null);
  const [f, setF] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const set = (k: string, v: string) => setF((x) => ({ ...x, [k]: v }));

  const open = (s: Step) => {
    if (s && 'svc' in s && s.kind === 'schedule') setF({ date: s.svc.visit_date ?? s.svc.preferred_date ?? today(), technician_name: s.svc.technician_name ?? '', technician_phone: s.svc.technician_phone ?? '' });
    else setF({ issue: 'not_working', rating: '5' });
    setStep(s);
  };

  const submit = async () => {
    if (!step) return;
    setBusy(true);
    let res;
    if (step.kind === 'register') {
      const serials = (f.serials ?? '').split(/[\n,;]/).map((x) => x.trim()).filter(Boolean);
      res = await db.rpc('register_warranty', { p_order_item: step.line.order_item_id, p_serials: serials, p_months: f.months ? Number(f.months) : null });
    } else if (step.kind === 'request') {
      res = await db.rpc('request_service', {
        p_order_item: step.orderItemId, p_warranty: step.warranty?.id ?? null, p_issue: f.issue, p_description: f.description ?? '',
        p_address: f.address ?? '', p_contact: f.contact ?? '', p_phone: f.phone ?? '', p_date: f.date || null,
      });
    } else {
      res = await db.rpc('update_service', { p_id: step.svc.id, p_action: step.kind, p: f });
    }
    setBusy(false);
    if (res.error) return toast({ title: 'Not done', description: res.error.message, variant: 'destructive' });
    toast({ title: { register: 'Warranty registered', request: 'Service request sent', schedule: 'Visit booked', resolve: 'Marked as fixed', decline: 'Request declined', close: 'Closed — thank you', reopen: 'Request reopened' }[step.kind] });
    setStep(null);
    qc.invalidateQueries({ queryKey: ['warranty-lines'] });
    qc.invalidateQueries({ queryKey: ['warranties'] });
    qc.invalidateQueries({ queryKey: ['service-requests'] });
  };

  const cancel = async (svc: Service) => {
    if (!window.confirm('Cancel this service request?')) return;
    const { error } = await db.rpc('update_service', { p_id: svc.id, p_action: 'cancel', p: {} });
    if (error) return toast({ title: 'Not done', description: error.message, variant: 'destructive' });
    qc.invalidateQueries({ queryKey: ['service-requests'] });
  };

  const titles = { register: 'Register warranty', request: 'Request service', schedule: 'Book a service visit', resolve: 'Mark as fixed', decline: 'Decline request', close: 'Confirm it’s fixed', reopen: 'Still not fixed' };
  const dialog = (
    <Dialog open={!!step} onOpenChange={(o) => !o && setStep(null)}>
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{step && titles[step.kind]}</DialogTitle>
          {step?.kind === 'register' && <DialogDescription>{step.line.product_name} — {step.line.quantity - Number(step.line.registered)} unit(s) left to register. Warranty starts from the delivery date.</DialogDescription>}
          {step?.kind === 'request' && <DialogDescription>{step.productName}{step.warranty ? ` · ${step.warranty.serial_number ?? step.warranty.warranty_number}` : ''}</DialogDescription>}
        </DialogHeader>

        {step?.kind === 'register' && (
          <div className="space-y-4">
            <div className="space-y-1.5"><Label htmlFor="wr-sn">Serial numbers (one per line)</Label>
              <Textarea id="wr-sn" rows={4} placeholder="Leave empty to register one unit without a serial" value={f.serials ?? ''} onChange={(e) => set('serials', e.target.value)} /></div>
            {step.line.warranty_months ? (
              <p className="text-sm text-muted-foreground">Warranty: {step.line.warranty_months} months, as stated by the supplier.</p>
            ) : (
              <div className="space-y-1.5"><Label htmlFor="wr-m">Warranty period (months, from the warranty card)</Label>
                <Input id="wr-m" inputMode="numeric" className="w-32" value={f.months ?? ''} onChange={(e) => set('months', e.target.value)} /></div>
            )}
          </div>
        )}

        {step?.kind === 'request' && (
          <div className="space-y-4">
            <BrandServiceBox productId={step.productId} warranty={step.warranty} onDone={() => setStep(null)} />
            <div className="space-y-1.5"><Label htmlFor="sr-i">What’s wrong</Label>
              <Select value={f.issue} onValueChange={(v) => set('issue', v)}>
                <SelectTrigger id="sr-i"><SelectValue /></SelectTrigger>
                <SelectContent>{Object.entries(ISSUE).map(([k, v]) => <SelectItem key={k} value={k}>{v}</SelectItem>)}</SelectContent>
              </Select></div>
            <div className="space-y-1.5"><Label htmlFor="sr-d">Describe the problem</Label>
              <Textarea id="sr-d" rows={3} placeholder="e.g. Trips every afternoon when the AC load comes on" value={f.description ?? ''} onChange={(e) => set('description', e.target.value)} /></div>
            <div className="space-y-1.5"><Label htmlFor="sr-a">Site address</Label>
              <Textarea id="sr-a" rows={2} value={f.address ?? ''} onChange={(e) => set('address', e.target.value)} /></div>
            <div className="grid gap-4 sm:grid-cols-3">
              <div className="space-y-1.5"><Label htmlFor="sr-c">Person at site</Label><Input id="sr-c" value={f.contact ?? ''} onChange={(e) => set('contact', e.target.value)} /></div>
              <div className="space-y-1.5"><Label htmlFor="sr-p">Mobile</Label><Input id="sr-p" inputMode="tel" value={f.phone ?? ''} onChange={(e) => set('phone', e.target.value)} /></div>
              <div className="space-y-1.5"><Label htmlFor="sr-dt">Preferred date</Label><Input id="sr-dt" type="date" min={today()} value={f.date ?? ''} onChange={(e) => set('date', e.target.value)} /></div>
            </div>
          </div>
        )}

        {step?.kind === 'schedule' && (
          <div className="grid gap-4 sm:grid-cols-3">
            <div className="space-y-1.5"><Label htmlFor="sv-d">Visit date</Label><Input id="sv-d" type="date" min={today()} value={f.date ?? ''} onChange={(e) => set('date', e.target.value)} /></div>
            <div className="space-y-1.5"><Label htmlFor="sv-t">Technician</Label><Input id="sv-t" value={f.technician_name ?? ''} onChange={(e) => set('technician_name', e.target.value)} /></div>
            <div className="space-y-1.5"><Label htmlFor="sv-p">Technician’s mobile</Label><Input id="sv-p" inputMode="tel" value={f.technician_phone ?? ''} onChange={(e) => set('technician_phone', e.target.value)} /></div>
            <div className="space-y-1.5 sm:col-span-3"><Label htmlFor="sv-n">Note to buyer</Label><Textarea id="sv-n" rows={2} value={f.note ?? ''} onChange={(e) => set('note', e.target.value)} /></div>
          </div>
        )}

        {step?.kind === 'resolve' && (
          <div className="space-y-4">
            <div className="space-y-1.5"><Label htmlFor="rs-r">What was done</Label>
              <Textarea id="rs-r" rows={3} value={f.resolution ?? ''} onChange={(e) => set('resolution', e.target.value)} /></div>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5"><Label htmlFor="rs-c">Charge (₹)</Label>
                <Input id="rs-c" inputMode="decimal" placeholder={step.svc.in_warranty ? '0 — under warranty' : '0'} value={f.charge ?? ''} onChange={(e) => set('charge', e.target.value)} /></div>
              <div className="space-y-1.5"><Label htmlFor="rs-n">Note{step.svc.in_warranty && Number(f.charge) > 0 ? ' (why it’s charged)' : ''}</Label>
                <Input id="rs-n" value={f.note ?? ''} onChange={(e) => set('note', e.target.value)} /></div>
            </div>
          </div>
        )}

        {step?.kind === 'decline' && (
          <div className="space-y-1.5"><Label htmlFor="dc-n">Reason (the buyer sees this)</Label>
            <Textarea id="dc-n" rows={3} placeholder="e.g. Damage caused by water ingress is not covered" value={f.note ?? ''} onChange={(e) => set('note', e.target.value)} /></div>
        )}

        {step?.kind === 'close' && (
          <div className="space-y-4">
            <div className="space-y-1.5"><Label htmlFor="cl-r">Rating</Label>
              <Select value={f.rating} onValueChange={(v) => set('rating', v)}>
                <SelectTrigger id="cl-r" className="w-40"><SelectValue /></SelectTrigger>
                <SelectContent>{['5', '4', '3', '2', '1'].map((r) => <SelectItem key={r} value={r}>{r} out of 5</SelectItem>)}</SelectContent>
              </Select></div>
            <div className="space-y-1.5"><Label htmlFor="cl-c">Comment</Label><Textarea id="cl-c" rows={2} value={f.comment ?? ''} onChange={(e) => set('comment', e.target.value)} /></div>
          </div>
        )}

        {step?.kind === 'reopen' && (
          <div className="space-y-1.5"><Label htmlFor="ro-c">What’s still wrong</Label><Textarea id="ro-c" rows={3} value={f.comment ?? ''} onChange={(e) => set('comment', e.target.value)} /></div>
        )}

        <DialogFooter>
          <Button variant="outline" onClick={() => setStep(null)}>Back</Button>
          <Button onClick={submit} disabled={busy}>{busy ? 'Saving…' : step?.kind === 'request' ? 'Send request' : step?.kind === 'decline' ? 'Decline' : 'Save'}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
  return { open, cancel, dialog };
};

// ------------------------------------------------------- service card
const ServiceCard: React.FC<{ s: Service; role: 'buyer' | 'seller'; actions: ReturnType<typeof useServiceActions> }> = ({ s, role, actions }) => (
  <div className="space-y-1.5 rounded-md border p-3 text-sm">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <p className="font-medium">{s.request_number} · {s.products?.name ? `${s.products.name} · ` : ''}{ISSUE[s.issue_type]}</p>
      <div className="flex gap-1">
        {s.in_warranty && <Badge variant="outline">In warranty</Badge>}
        <Badge variant={SVC_STATUS[s.status]?.[1]}>{SVC_STATUS[s.status]?.[0]}</Badge>
      </div>
    </div>
    <p>{s.description}</p>
    <p className="text-muted-foreground">Site: {s.site_address} · {s.site_contact}, {s.site_phone}{s.preferred_date ? ` · prefers ${fmt(s.preferred_date)}` : ''}</p>
    {s.visit_date && <p>Visit {fmt(s.visit_date)} · {s.technician_name}, <a className="text-primary underline" href={`tel:${s.technician_phone}`}>{s.technician_phone}</a></p>}
    {s.resolution && <p>Fixed: {s.resolution}{s.charge ? ` · Charge ₹${Number(s.charge).toLocaleString('en-IN')}` : ''}</p>}
    {s.supplier_note && <p className="text-muted-foreground">Supplier: {s.supplier_note}</p>}
    {s.buyer_feedback && <p className="text-muted-foreground">Buyer: {s.buyer_feedback}{s.reopen_count ? ` (reopened ${s.reopen_count}×)` : ''}</p>}
    <div className="flex flex-wrap gap-2 pt-1">
      {role === 'seller' && ['open', 'scheduled'].includes(s.status) && (<>
        <Button size="sm" variant={s.status === 'open' ? 'default' : 'outline'} onClick={() => actions.open({ kind: 'schedule', svc: s })}>{s.status === 'open' ? 'Book visit' : 'Change visit'}</Button>
        <Button size="sm" variant={s.status === 'scheduled' ? 'default' : 'outline'} onClick={() => actions.open({ kind: 'resolve', svc: s })}>Mark fixed</Button>
        <Button size="sm" variant="ghost" onClick={() => actions.open({ kind: 'decline', svc: s })}>Decline</Button>
      </>)}
      {role === 'buyer' && s.status === 'resolved' && (<>
        <Button size="sm" onClick={() => actions.open({ kind: 'close', svc: s })}>It’s fixed</Button>
        <Button size="sm" variant="outline" onClick={() => actions.open({ kind: 'reopen', svc: s })}>Still not fixed</Button>
      </>)}
      {role === 'buyer' && s.status === 'declined' && <Button size="sm" variant="outline" onClick={() => actions.open({ kind: 'reopen', svc: s })}>Reply and reopen</Button>}
      {role === 'buyer' && ['open', 'scheduled'].includes(s.status) && <Button size="sm" variant="ghost" onClick={() => actions.cancel(s)}>Cancel</Button>}
    </div>
  </div>
);

// --------------------------------------- inside a delivered order (buyer)
export const OrderWarrantyPanel: React.FC<{ sellerOrderId: string }> = ({ sellerOrderId }) => {
  const actions = useServiceActions();
  const lines = useQuery({ queryKey: ['warranty-lines', sellerOrderId], queryFn: async (): Promise<Line[]> => {
    const { data, error } = await db.rpc('warranty_lines', { p_seller_order: sellerOrderId }); if (error) throw error; return data ?? [];
  } });
  const warranties = useQuery({ queryKey: ['warranties', sellerOrderId], queryFn: async (): Promise<Warranty[]> => {
    const { data, error } = await db.from('warranties').select('*').eq('seller_order_id', sellerOrderId).order('created_at'); if (error) throw error; return data ?? [];
  } });
  const services = useQuery({ queryKey: ['service-requests', sellerOrderId], queryFn: async (): Promise<Service[]> => {
    const { data, error } = await db.from('product_service_requests').select('*').eq('seller_order_id', sellerOrderId).order('created_at', { ascending: false }); if (error) throw error; return data ?? [];
  } });
  const delivered = (lines.data ?? []).filter((l) => l.delivered_on);
  if (!delivered.length) return null;

  return (
    <div className="space-y-3">
      <h4 className="font-medium">Warranty & service</h4>
      <ul className="space-y-2 text-sm">
        {delivered.map((l) => {
          const ws = (warranties.data ?? []).filter((w) => w.order_item_id === l.order_item_id);
          const left = l.quantity - Number(l.registered);
          return (
            <li key={l.order_item_id} className="space-y-1.5 rounded-md border p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="font-medium">{l.product_name}</p>
                <div className="flex flex-wrap gap-2">
                  {left > 0 && l.warranty_months !== 0 && <Button size="sm" variant="outline" onClick={() => actions.open({ kind: 'register', line: l })}><ShieldCheck className="mr-1 h-4 w-4" />Register warranty</Button>}
                  <Button size="sm" variant="outline" onClick={() => actions.open({ kind: 'request', orderItemId: l.order_item_id, productId: l.product_id, productName: l.product_name, warranty: (warranties.data ?? []).find((w) => w.order_item_id === l.order_item_id && new Date(w.expires_on) >= new Date()) })}><Wrench className="mr-1 h-4 w-4" />Request service</Button>
                </div>
              </div>
              {ws.map((w) => { const st = warrantyState(w); return (
                <p key={w.id} className="flex flex-wrap items-center gap-2 text-muted-foreground">
                  {w.serial_number ? `S/N ${w.serial_number}` : w.warranty_number} · {w.months} months <Badge variant={st.variant}>{st.label}</Badge>
                </p>); })}
              {l.warranty_months === 0 && <p className="text-muted-foreground">No warranty on this product.</p>}
            </li>
          );
        })}
      </ul>
      {(services.data ?? []).map((s) => <ServiceCard key={s.id} s={s} role="buyer" actions={actions} />)}
      {actions.dialog}
    </div>
  );
};

// ------------------------------------- full lists (buyer page / seller page)
export const ServiceRequestList: React.FC<{ role: 'buyer' | 'seller'; openOnly?: boolean }> = ({ role, openOnly }) => {
  const { user } = useAuth();
  const actions = useServiceActions();
  const q = useQuery({ enabled: !!user, queryKey: ['service-requests', `mine-${role}`, openOnly], queryFn: async (): Promise<Service[]> => {
    let b = db.from('product_service_requests').select('*, products(name)').eq(role === 'seller' ? 'seller_id' : 'buyer_id', user!.id).order('created_at', { ascending: false });
    if (openOnly) b = b.in('status', ['open', 'scheduled', 'resolved']);
    const { data, error } = await b; if (error) throw error; return data ?? [];
  } });
  return (
    <div className="space-y-3">
      {q.isLoading && <p className="text-muted-foreground">Loading…</p>}
      {q.data?.length === 0 && <p className="text-muted-foreground">{openOnly ? 'No open service requests.' : 'No service requests yet.'}</p>}
      {q.data?.map((s) => <ServiceCard key={s.id} s={s} role={role} actions={actions} />)}
      {actions.dialog}
    </div>
  );
};

export const MyWarranties: React.FC = () => {
  const { user } = useAuth();
  const actions = useServiceActions();
  const q = useQuery({ enabled: !!user, queryKey: ['warranties', 'mine'], queryFn: async (): Promise<Warranty[]> => {
    const { data, error } = await db.from('warranties').select('*, products(name)').eq('buyer_id', user!.id).eq('status', 'active').order('expires_on');
    if (error) throw error; return data ?? [];
  } });
  if (q.isLoading) return <p className="text-muted-foreground">Loading…</p>;
  if (!q.data?.length) return <p className="text-muted-foreground">No warranties registered yet. Open a delivered order to register its items.</p>;
  return (
    <>
      <ul className="divide-y rounded-xl border">
        {q.data.map((w) => { const st = warrantyState(w); return (
          <li key={w.id} className="flex flex-wrap items-center justify-between gap-3 p-3 text-sm">
            <div>
              <p className="font-medium">{w.products?.name}</p>
              <p className="text-muted-foreground">{w.serial_number ? `S/N ${w.serial_number} · ` : ''}{w.warranty_number} · {w.months} months from {fmt(w.starts_on)}</p>
            </div>
            <div className="flex items-center gap-2">
              <Badge variant={st.variant}>{st.label}</Badge>
              <Button size="sm" variant="outline" onClick={() => actions.open({ kind: 'request', orderItemId: w.order_item_id, productId: w.product_id, productName: w.products?.name ?? '', warranty: w })}>Request service</Button>
            </div>
          </li>); })}
      </ul>
      {actions.dialog}
    </>
  );
};
