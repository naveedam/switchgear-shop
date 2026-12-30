import React, { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Star, Wrench } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Checkbox } from '@/components/ui/checkbox';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { useToast } from '@/hooks/use-toast';
import { useAuth } from '@/contexts/AuthContext';
import { db } from '@/hooks/useWorkspace';
import { useOrderLines } from './DispatchDialog';

interface Job {
  id: string; job_number: string; seller_order_id: string; order_item_ids: string[]; status: string;
  preferred_date: string; preferred_slot: string; site_address: string; site_contact: string; site_phone: string; buyer_note: string | null;
  scheduled_date: string | null; scheduled_slot: string | null; installer_name: string | null; installer_phone: string | null;
  fee: number | null; seller_note: string | null; work_report: string | null; rating: number | null; buyer_feedback: string | null;
}

const SLOT: Record<string, string> = { morning: 'Morning (9–12)', afternoon: 'Afternoon (12–4)', evening: 'Evening (4–7)' };
const STATUS: Record<string, { label: string; variant: 'default' | 'secondary' | 'destructive' | 'outline' }> = {
  requested: { label: 'Waiting for supplier', variant: 'secondary' }, scheduled: { label: 'Scheduled', variant: 'default' },
  completed: { label: 'Done — please sign off', variant: 'default' }, issue: { label: 'Problem reported', variant: 'destructive' },
  signed_off: { label: 'Signed off', variant: 'outline' }, cancelled: { label: 'Cancelled', variant: 'outline' },
};
const day = (d: string) => new Date(d + 'T00:00:00').toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' });
const tomorrow = () => { const d = new Date(); d.setDate(d.getDate() + 1); return d.toISOString().slice(0, 10); };

type Step = null | { kind: 'book' } | { kind: 'schedule' | 'complete' | 'sign_off' | 'report_issue'; job: Job };

/** Installation jobs for one supplier order, or every job for the signed-in supplier when no sellerOrderId is given. */
const InstallationPanel: React.FC<{ sellerOrderId?: string; role: 'buyer' | 'seller'; openOnly?: boolean; bookable?: boolean }> = ({
  sellerOrderId, role, openOnly, bookable = true,
}) => {
  const { toast } = useToast();
  const { user } = useAuth();
  const qc = useQueryClient();
  const [step, setStep] = useState<Step>(null);
  const [busy, setBusy] = useState(false);
  const [f, setF] = useState<Record<string, string>>({});
  const [picked, setPicked] = useState<string[]>([]);
  const set = (k: string, v: string) => setF((x) => ({ ...x, [k]: v }));

  const jobs = useQuery({
    queryKey: ['installations', sellerOrderId ?? `mine-${role}`, openOnly],
    queryFn: async (): Promise<Job[]> => {
      let q = db.from('installation_jobs').select('*').order('created_at', { ascending: false });
      if (sellerOrderId) q = q.eq('seller_order_id', sellerOrderId);
      else if (user) q = q.eq(role === 'seller' ? 'seller_id' : 'buyer_id', user.id);
      if (openOnly) q = q.not('status', 'in', '(signed_off,cancelled)');
      const { data, error } = await q;
      if (error) throw error;
      return data ?? [];
    },
  });
  const { data: lines = [] } = useOrderLines(sellerOrderId ?? null, role === 'buyer');
  const booked = new Set((jobs.data ?? []).filter((j) => j.status !== 'cancelled').flatMap((j) => j.order_item_ids));
  const free = (lines as { order_item_id: string; product_name: string }[]).filter((l) => !booked.has(l.order_item_id));
  const canBook = role === 'buyer' && bookable && !!sellerOrderId && free.length > 0;

  const open = (s: Step) => {
    setPicked(s?.kind === 'book' ? free.map((l) => l.order_item_id) : []);
    if (s?.kind === 'schedule') {
      const j = s.job;
      setF({ date: j.scheduled_date ?? j.preferred_date, slot: j.scheduled_slot ?? j.preferred_slot, installer_name: j.installer_name ?? '',
             installer_phone: j.installer_phone ?? '', fee: j.fee?.toString() ?? '', note: '' });
    } else setF({ date: tomorrow(), slot: 'morning', rating: '5' });
    setStep(s);
  };

  const submit = async () => {
    if (!step) return;
    setBusy(true);
    const { error } = step.kind === 'book'
      ? await db.rpc('request_installation', {
          p_seller_order: sellerOrderId, p_items: picked, p_date: f.date, p_slot: f.slot,
          p_address: f.address ?? '', p_contact: f.contact ?? '', p_phone: f.phone ?? '', p_note: f.note || null })
      : await db.rpc('update_installation', { p_id: step.job.id, p_action: step.kind, p: f });
    setBusy(false);
    if (error) return toast({ title: 'Not done', description: error.message, variant: 'destructive' });
    toast({ title: { book: 'Installation requested', schedule: 'Installation scheduled', complete: 'Marked as done', sign_off: 'Signed off — thank you', report_issue: 'Problem sent to the supplier' }[step.kind] });
    setStep(null);
    qc.invalidateQueries({ queryKey: ['installations'] });
  };

  const act = async (job: Job, action: string, confirmText: string, ok: string) => {
    if (!window.confirm(confirmText)) return;
    const { error } = await db.rpc('update_installation', { p_id: job.id, p_action: action, p: {} });
    if (error) return toast({ title: 'Not done', description: error.message, variant: 'destructive' });
    toast({ title: ok });
    qc.invalidateQueries({ queryKey: ['installations'] });
  };

  const name = (id: string) => (lines as { order_item_id: string; product_name: string }[]).find((l) => l.order_item_id === id)?.product_name;
  const list = jobs.data ?? [];
  if (!list.length && !canBook) return !openOnly || jobs.isLoading ? null : <p className="text-muted-foreground">No open installation jobs.</p>;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        {list.length > 0 && <h4 className="font-medium">Installation</h4>}
        {canBook && <Button size="sm" variant="outline" onClick={() => open({ kind: 'book' })}><Wrench className="mr-1 h-4 w-4" />Book installation</Button>}
      </div>

      {list.map((j) => (
        <div key={j.id} className="space-y-1.5 rounded-md border p-3 text-sm">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="font-medium">{j.job_number} · {j.scheduled_date ? `${day(j.scheduled_date)}, ${SLOT[j.scheduled_slot!]}` : `Asked for ${day(j.preferred_date)}, ${SLOT[j.preferred_slot]}`}</p>
            <Badge variant={STATUS[j.status]?.variant}>{STATUS[j.status]?.label}</Badge>
          </div>
          {sellerOrderId && role === 'buyer' && <p className="text-muted-foreground">{j.order_item_ids.map(name).filter(Boolean).join(', ')}</p>}
          <p className="text-muted-foreground">Site: {j.site_address} · {j.site_contact}, {j.site_phone}{j.buyer_note ? ` · “${j.buyer_note}”` : ''}</p>
          {j.installer_name && <p>Installer: {j.installer_name}, <a className="text-primary underline" href={`tel:${j.installer_phone}`}>{j.installer_phone}</a>{j.fee != null ? ` · Fee ₹${Number(j.fee).toLocaleString('en-IN')}` : ''}</p>}
          {j.work_report && <p>Work done: {j.work_report}</p>}
          {j.buyer_feedback && <p className={j.status === 'issue' ? 'text-destructive' : 'text-muted-foreground'}>Buyer: {j.buyer_feedback}</p>}
          {j.rating && <p className="flex items-center gap-1 text-muted-foreground">{Array.from({ length: j.rating }, (_, i) => <Star key={i} className="h-3.5 w-3.5 fill-current" aria-hidden />)}<span className="sr-only">{j.rating} out of 5</span></p>}
          <div className="flex flex-wrap gap-2 pt-1">
            {role === 'seller' && ['requested', 'issue'].includes(j.status) && <Button size="sm" onClick={() => open({ kind: 'schedule', job: j })}>Schedule</Button>}
            {role === 'seller' && j.status === 'scheduled' && (<>
              <Button size="sm" onClick={() => open({ kind: 'complete', job: j })}>Mark done</Button>
              <Button size="sm" variant="outline" onClick={() => open({ kind: 'schedule', job: j })}>Reschedule</Button>
            </>)}
            {role === 'buyer' && j.status === 'completed' && (<>
              <Button size="sm" onClick={() => open({ kind: 'sign_off', job: j })}>Sign off</Button>
              <Button size="sm" variant="outline" onClick={() => open({ kind: 'report_issue', job: j })}>Report a problem</Button>
            </>)}
            {role === 'buyer' && ['requested', 'scheduled'].includes(j.status) && (
              <Button size="sm" variant="ghost" onClick={() => act(j, 'cancel', 'Cancel this installation?', 'Installation cancelled')}>Cancel</Button>
            )}
          </div>
        </div>
      ))}

      <Dialog open={!!step} onOpenChange={(o) => !o && setStep(null)}>
        <DialogContent className="max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{step && { book: 'Book installation', schedule: 'Schedule installation', complete: 'Mark installation done', sign_off: 'Sign off installation', report_issue: 'Report a problem' }[step.kind]}</DialogTitle>
            {step?.kind === 'book' && <DialogDescription>The supplier confirms the date, the installer and any fee.</DialogDescription>}
          </DialogHeader>

          {step?.kind === 'book' && (
            <div className="space-y-4">
              <fieldset className="space-y-2">
                <legend className="text-sm font-medium">Items to install</legend>
                {free.map((l) => (
                  <label key={l.order_item_id} className="flex items-center gap-2 text-sm">
                    <Checkbox checked={picked.includes(l.order_item_id)} onCheckedChange={(c) => setPicked(c ? [...picked, l.order_item_id] : picked.filter((x) => x !== l.order_item_id))} />
                    {l.product_name}
                  </label>
                ))}
              </fieldset>
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-1.5"><Label htmlFor="in-date">Preferred date</Label>
                  <Input id="in-date" type="date" min={tomorrow()} value={f.date ?? ''} onChange={(e) => set('date', e.target.value)} /></div>
                <div className="space-y-1.5"><Label htmlFor="in-slot">Time</Label>
                  <Select value={f.slot} onValueChange={(v) => set('slot', v)}>
                    <SelectTrigger id="in-slot"><SelectValue /></SelectTrigger>
                    <SelectContent>{Object.entries(SLOT).map(([k, v]) => <SelectItem key={k} value={k}>{v}</SelectItem>)}</SelectContent>
                  </Select></div>
              </div>
              <div className="space-y-1.5"><Label htmlFor="in-addr">Site address</Label>
                <Textarea id="in-addr" rows={2} value={f.address ?? ''} onChange={(e) => set('address', e.target.value)} /></div>
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-1.5"><Label htmlFor="in-who">Person at site</Label>
                  <Input id="in-who" value={f.contact ?? ''} onChange={(e) => set('contact', e.target.value)} /></div>
                <div className="space-y-1.5"><Label htmlFor="in-ph">Their mobile</Label>
                  <Input id="in-ph" inputMode="tel" value={f.phone ?? ''} onChange={(e) => set('phone', e.target.value)} /></div>
              </div>
              <div className="space-y-1.5"><Label htmlFor="in-note">Notes for the installer</Label>
                <Textarea id="in-note" rows={2} placeholder="e.g. floor, access, power shutdown timing" value={f.note ?? ''} onChange={(e) => set('note', e.target.value)} /></div>
            </div>
          )}

          {step?.kind === 'schedule' && (
            <div className="grid gap-4 sm:grid-cols-2">
              <p className="text-sm text-muted-foreground sm:col-span-2">Buyer asked for {day(step.job.preferred_date)}, {SLOT[step.job.preferred_slot]}.</p>
              <div className="space-y-1.5"><Label htmlFor="sc-date">Date</Label>
                <Input id="sc-date" type="date" value={f.date ?? ''} onChange={(e) => set('date', e.target.value)} /></div>
              <div className="space-y-1.5"><Label htmlFor="sc-slot">Time</Label>
                <Select value={f.slot} onValueChange={(v) => set('slot', v)}>
                  <SelectTrigger id="sc-slot"><SelectValue /></SelectTrigger>
                  <SelectContent>{Object.entries(SLOT).map(([k, v]) => <SelectItem key={k} value={k}>{v}</SelectItem>)}</SelectContent>
                </Select></div>
              <div className="space-y-1.5"><Label htmlFor="sc-name">Installer</Label>
                <Input id="sc-name" value={f.installer_name ?? ''} onChange={(e) => set('installer_name', e.target.value)} /></div>
              <div className="space-y-1.5"><Label htmlFor="sc-ph">Installer’s mobile</Label>
                <Input id="sc-ph" inputMode="tel" value={f.installer_phone ?? ''} onChange={(e) => set('installer_phone', e.target.value)} /></div>
              <div className="space-y-1.5"><Label htmlFor="sc-fee">Fee (₹, leave blank if free)</Label>
                <Input id="sc-fee" inputMode="decimal" value={f.fee ?? ''} onChange={(e) => set('fee', e.target.value)} /></div>
              <div className="space-y-1.5 sm:col-span-2"><Label htmlFor="sc-note">Note to buyer</Label>
                <Textarea id="sc-note" rows={2} value={f.note ?? ''} onChange={(e) => set('note', e.target.value)} /></div>
            </div>
          )}

          {step?.kind === 'complete' && (
            <div className="space-y-1.5"><Label htmlFor="cp-rep">Work done</Label>
              <Textarea id="cp-rep" rows={4} placeholder="e.g. Panel mounted, cables terminated, IR test passed" value={f.report ?? ''} onChange={(e) => set('report', e.target.value)} /></div>
          )}

          {step?.kind === 'sign_off' && (
            <div className="space-y-4">
              <div className="space-y-1.5"><Label htmlFor="so-rate">Rating</Label>
                <Select value={f.rating} onValueChange={(v) => set('rating', v)}>
                  <SelectTrigger id="so-rate" className="w-40"><SelectValue /></SelectTrigger>
                  <SelectContent>{['5', '4', '3', '2', '1'].map((r) => <SelectItem key={r} value={r}>{r} out of 5</SelectItem>)}</SelectContent>
                </Select></div>
              <div className="space-y-1.5"><Label htmlFor="so-com">Comment</Label>
                <Textarea id="so-com" rows={2} value={f.comment ?? ''} onChange={(e) => set('comment', e.target.value)} /></div>
            </div>
          )}

          {step?.kind === 'report_issue' && (
            <div className="space-y-1.5"><Label htmlFor="ri-com">What still needs fixing</Label>
              <Textarea id="ri-com" rows={3} value={f.comment ?? ''} onChange={(e) => set('comment', e.target.value)} /></div>
          )}

          <DialogFooter>
            <Button variant="outline" onClick={() => setStep(null)}>Back</Button>
            <Button onClick={submit} disabled={busy || (step?.kind === 'book' && !picked.length)}>{busy ? 'Saving…' : step?.kind === 'book' ? 'Send request' : 'Save'}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
};

export default InstallationPanel;
